import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, safeStorage, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, extname, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { INVOKE_CHANNELS, type IpcMap } from '../core/ipc'
import { toErrorInfo } from '../core/errors'
import type { DocumentData } from '../core/types'
import { JobQueue } from './jobs'
import {
  closeProject, createProject, currentProject, duplicateProject, openProject, recentProjects, removeProjectFromRecent,
  renameProject, requireProject, projectsDir, type Project
} from './project'
import { flushState, getConfig, getState, setConfig, setState } from './state'
import { providerName, providerKind, getProvider } from './providers'
import { keyStore } from './secrets'
import { readLedger, summarise } from './ledger'
import { buildProjectCosts } from '../core/costs'
import { exportDocument, renderDocument, renderLayers } from './exporter'
import { runCapabilityChecks } from './capabilities'
import { extractAsset, generateSheet, libraryParams } from './assetgen'
import { Library, type SetupFile } from './library'
import Database from 'better-sqlite3'
import { ensureDir, uniquePath, writeFileAtomic } from './fsutil'
import type { SetupData } from '../core/setup'
import { describeParts } from '../core/setup'
import type { Asset } from '../core/library'
import { isTest, userDataDir } from './paths'
import { safeName } from './fsutil'
import { projectImages, sourcePng } from './gallery'
import { createUpdates } from './updates'
import { autoUpdater } from 'electron-updater'
import { createWebAccess } from './web/access'
import { ALWAYS_ALLOWED, busyElsewhere, createControl } from './web/control'

type Handlers = { [K in keyof IpcMap]: (arg: IpcMap[K][0]) => Promise<IpcMap[K][1]> | IpcMap[K][1] }

const SLOTS_FIRST: Record<string, string> = { character: 'face', clothing: 'front', equipment: 'main', background: 'plate', style: 'ref_1' }
export let jobs: JobQueue
export let updates: ReturnType<typeof createUpdates>
export let web: ReturnType<typeof createWebAccess>

let lib: Library | null = null
export const library = () => (lib ??= new Library(join(userDataDir(), 'library')))
const parsedImports = new Map<string, SetupFile>()

/** Copy a setup's project images into the library so the setup works in any project (P7). */
async function internalizeRefs(parts: SetupData, setupId: string): Promise<SetupData> {
  const out = structuredClone(parts)
  const proj = currentProject()
  const conv = async (ref: string) => {
    if (!ref.startsWith('p:')) return ref
    if (!proj) return ref
    const rel = `setups/${setupId}/${randomUUID().slice(0, 6)}-${safeName(ref.split('/').pop() ?? 'ref.png')}`
    await writeFileAtomic(library().abs(rel), await proj.readFile(ref.slice(2)))
    return `l:${rel}`
  }
  if (out.style) out.style.refs = await Promise.all(out.style.refs.map(conv))
  if (out.keep) out.keep.refs = await Promise.all(out.keep.refs.map(conv))
  return out
}

function openResult(p: Project) {
  return { project: p.info, documents: p.listDocs(), lastDocumentId: p.getKv('lastDocument') }
}

const dayStart = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function registerIpc(getWindow: () => BrowserWindow | null) {
  /** Job and update events go to the window and to every signed-in browser. */
  const broadcast = (channel: string, payload: unknown) => {
    getWindow()?.webContents.send(channel, payload)
    web?.emit(channel, payload)
  }
  const control = createControl((id) => {
    if (id === 'desktop') getWindow()?.webContents.send('control:lost')
    else web?.emit('control:lost', null, id)
  })
  jobs = new JobQueue(broadcast, async (ref) => {
    if (!ref.startsWith('l:')) return ref
    const abs = library().abs(ref.slice(2))
    return `p:${await requireProject().saveFile('refs', basename(abs), await fs.readFile(abs))}`
  })

  updates = createUpdates(app.isPackaged && !isTest ? autoUpdater : null, (s) => broadcast('update:state', s), () => jobs.runningCount() > 0)

  const h: Handlers = {
    'web:status': () => web.status(),
    'web:configure': (p) => web.configure(p),
    'web:takeControl': () => control.take('desktop'),
    'web:released': () => control.release('desktop'),
    'update:status': () => updates.status(),
    'update:check': () => updates.check(),
    'update:download': () => updates.download(),
    'update:install': () => updates.install(),
    'project:images': () => projectImages(requireProject()),
    'ref:fromProject': async ({ source, name }) => {
      const p = requireProject()
      return { rel: await p.saveFile('refs', `${safeName(name || 'reference')}.png`, await sourcePng(p, source)) }
    },
    // A copy, so building on it never changes the picture it came from.
    'doc:fromProjectImage': async ({ source, name }) => {
      const p = requireProject()
      const buf = await sourcePng(p, source)
      const meta = await sharp(buf).metadata()
      const rel = await p.saveFile('images', `${safeName(name)}.png`, buf)
      const doc = p.createDoc(name, meta.width ?? 1024, meta.height ?? 1024)
      doc.layers.push(await p.layerFromFile(rel, name))
      p.saveDoc(doc)
      return doc
    },
    'app:getState': () => getState(),
    'app:setState': (p) => setState(p),
    'app:getConfig': () => getConfig(),
    'app:setConfig': (p) => setConfig(p),
    'app:quit': () => {
      app.quit()
    },
    'app:info': () => ({ version: app.getVersion(), provider: providerName(), userData: userDataDir(), testMode: isTest }),

    'key:status': async () => ({ hasKey: !!(await keyStore().get()), encryptionAvailable: isTest ? true : safeStorage.isEncryptionAvailable() }),
    'key:set': async ({ key }) => {
      const k = key.trim()
      if (!k) return { ok: false, stored: false, message: 'Paste your API key first.' }
      if (providerKind() === 'mock') {
        await keyStore().set(k)
        return { ok: true, stored: true, message: 'Key saved. It was not checked because the mock provider is on.' }
      }
      // Free check first: GET /v1/models is not billed. The key never leaves the main process.
      const prev = await keyStore().get()
      await keyStore().set(k)
      const check = await getProvider().checkKey!()
      if (!check.ok && /rejected/i.test(check.message)) {
        if (prev) await keyStore().set(prev)
        else await keyStore().remove()
        return { ok: false, stored: false, message: check.message }
      }
      return { ok: check.ok, stored: true, message: check.ok ? 'Key saved and checked.' : `Key saved. ${check.message}` }
    },
    'key:remove': async () => keyStore().remove(),
    'key:check': async () => {
      if (providerKind() === 'mock') return getProvider().checkKey!()
      if (!(await keyStore().get())) return { ok: false, message: 'No API key is set.' }
      return getProvider().checkKey!()
    },
    'dialog:folder': async ({ title }) => {
      if (process.env.LUCENT_TEST_DIALOG_FOLDER) return process.env.LUCENT_TEST_DIALOG_FOLDER
      const r = await dialog.showOpenDialog(getWindow()!, { title, properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? null : r.filePaths[0]
    },
    'file:exists': async ({ path }) => fs.access(path).then(() => true, () => false),
    'export:run': async (r) => {
      const p = requireProject()
      return { path: await exportDocument(p, p.getDoc(r.documentId), r) }
    },
    'ledger:summary': async () => summarise(await readLedger()),
    'cost:project': async () => {
      const p = requireProject()
      const names = Object.fromEntries(p.listDocs().map((d) => [d.id, d.name]))
      const mine = (await readLedger()).filter((e) => e.project === p.info.name && e.kind === 'generation')
      return buildProjectCosts(getConfig(), p.listGens(undefined, 100000), names, mine)
    },
    'cap:run': ({ models, items }) => runCapabilityChecks(models, items),

    'lib:assets': ({ type }) => library().listAssets(type),
    'lib:asset:get': ({ id }) => library().getAsset(id),
    'lib:asset:create': ({ type, name }) => library().createAsset(type, name),
    'lib:asset:update': ({ id, patch }) => library().updateAsset(id, patch),
    'lib:asset:duplicate': ({ id }) => library().duplicateAsset(id),
    'lib:asset:usage': async ({ id }) => {
      const out = library().usageOf(id)
      for (const r of await recentProjects()) {
        try {
          const db = new Database(join(r.folder, 'project.db'), { readonly: true })
          const hit = db.prepare("SELECT COUNT(*) AS n FROM generation WHERE request LIKE ?").get(`%${id}%`) as { n: number }
          db.close()
          if (hit.n) out.push(`Project “${r.name}”: ${hit.n} past image${hit.n === 1 ? '' : 's'} (they keep their own copy)`)
        } catch { /* project missing or busy */ }
      }
      return out
    },
    'lib:asset:delete': async ({ id }) => {
      for (const f of library().deleteAsset(id)) await shell.trashItem(f).catch(() => undefined)
    },
    'lib:image:set': ({ assetId, role, label, data }) => library().setImage(assetId, role, Buffer.from(data), label),
    'lib:image:fromFile': async ({ assetId, role, label, source, rel, crop }) => {
      let buf: Buffer
      if (source === 'project') buf = await requireProject().readFile(rel)
      else if (source === 'path') buf = await fs.readFile(rel)
      else buf = await fs.readFile(library().abs(rel))
      if (crop) buf = await sharp(buf).extract({ left: Math.round(crop.x), top: Math.round(crop.y), width: Math.round(crop.w), height: Math.round(crop.h) }).png().toBuffer()
      return library().setImage(assetId, role, buf, label)
    },
    'lib:image:remove': ({ imageId }) => library().removeImage(imageId),
    'asset:sheet': ({ assetId, kind }) => jobs.runTask(
      { mode: 'sheet', label: `${kind} sheet for ${library().getAsset(assetId)?.name ?? 'a character'}`, params: libraryParams(), request: { assetId } },
      (g, ctx) => generateSheet(library(), assetId, kind, g, ctx)),
    'asset:extract': ({ assetId, role, kind, hint, documentId, selection }) => jobs.runTask(
      { mode: 'extract', label: `extracting into ${library().getAsset(assetId)?.name ?? 'the library'}`, params: libraryParams(), request: { assetId, sourceDocumentId: documentId } },
      (g, ctx) => extractAsset(library(), documentId, assetId, role, kind, hint, selection ? { w: selection.w, h: selection.h, data: new Uint8Array(selection.data) } : null, g, ctx)),
    'doc:fromAsset': async ({ assetId, role }) => {
      const a = library().getAsset(assetId)
      const image = a && (a.images.find((i) => i.role === (role ?? SLOTS_FIRST[a.type])) ?? a.images[0])
      if (!a || !image) throw Object.assign(new Error('That asset has no image to start from.'), { code: 'ENOENT' })
      const p = requireProject()
      const buf = await fs.readFile(library().abs(image.file))
      const meta = await sharp(buf).metadata()
      const rel = await p.saveFile('images', `${safeName(a.name)}.png`, await sharp(buf).png().toBuffer())
      const doc = p.createDoc(a.name, meta.width ?? 1024, meta.height ?? 1024)
      doc.layers.push(await p.layerFromFile(rel, a.name))
      p.saveDoc(doc)
      return doc
    },
    'lib:pick': async ({ multiple }) => {
      if (process.env.LUCENT_TEST_DIALOG_PATHS) return process.env.LUCENT_TEST_DIALOG_PATHS.split('|')
      const r = await dialog.showOpenDialog(getWindow()!, { title: 'Choose images', properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
      return r.canceled ? [] : r.filePaths
    },
    'lib:importImages': async ({ type, paths }) => {
      const out: Asset[] = []
      for (const path of paths) {
        const a = library().createAsset(type, basename(path, extname(path)))
        const first = (await import('../core/library')).SLOTS[type][0].role
        out.push(await library().setImage(a.id, first, await fs.readFile(path)))
      }
      return out
    },
    'setup:list': () => library().listSetups(),
    'setup:save': async ({ id, name, parts, favourite }) => {
      const sid = id ?? randomUUID()
      const clean = await internalizeRefs(parts, sid)
      return library().saveSetup(name, clean, { id: sid, favourite })
    },
    'setup:update': async ({ id, patch }) => {
      const parts = patch.parts ? await internalizeRefs(patch.parts, id) : undefined
      return library().updateSetup(id, { ...patch, parts })
    },
    'setup:duplicate': async ({ id }) => {
      const s = library().getSetup(id)
      if (!s) throw Object.assign(new Error('That setup no longer exists.'), { code: 'ENOENT' })
      const nid = randomUUID()
      // copy its images so editing or deleting one never touches the other
      const parts = structuredClone(s.parts)
      const dup = async (ref: string) => {
        if (!ref.startsWith('l:')) return ref
        const rel = `setups/${nid}/${randomUUID().slice(0, 6)}-${safeName(ref.split('/').pop() ?? 'ref.png')}`
        await writeFileAtomic(library().abs(rel), await fs.readFile(library().abs(ref.slice(2))))
        return `l:${rel}`
      }
      if (parts.style) parts.style.refs = await Promise.all(parts.style.refs.map(dup))
      if (parts.keep) parts.keep.refs = await Promise.all(parts.keep.refs.map(dup))
      return library().saveSetup(library().uniqueSetupName(`${s.name} copy`), parts, { id: nid, favourite: s.favourite })
    },
    'setup:delete': ({ id }) => library().deleteSetup(id),
    'setup:materialize': async ({ parts }) => {
      // The project keeps its own copy of the images it uses, so deleting the setup later changes nothing here (P7).
      const out = structuredClone(parts)
      const p = requireProject()
      const conv = async (ref: string) => {
        if (!ref.startsWith('l:')) return ref
        const abs = library().abs(ref.slice(2))
        try {
          return `p:${await p.saveFile('refs', basename(abs), await fs.readFile(abs))}`
        } catch {
          return ref // missing: the apply step names it
        }
      }
      if (out.style) out.style.refs = await Promise.all(out.style.refs.map(conv))
      if (out.keep) out.keep.refs = await Promise.all(out.keep.refs.map(conv))
      return out
    },
    'setup:export': async ({ ids, path: given }) => {
      let path = given ?? process.env.LUCENT_TEST_DIALOG_SAVE
      if (!path) {
        const r = await dialog.showSaveDialog(getWindow()!, { title: 'Export setups', defaultPath: ids.length === 1 ? `${safeName(library().getSetup(ids[0])?.name ?? 'setup')}.imgsetup` : 'setups.imgsetup', filters: [{ name: 'Lucent setups', extensions: ['imgsetup'] }] })
        if (r.canceled || !r.filePath) return null
        path = r.filePath
      }
      await writeFileAtomic(path, await library().packSetups(ids))
      return { path }
    },
    'setup:importPreview': async (arg) => {
      let path = arg?.path ?? process.env.LUCENT_TEST_DIALOG_SETUP_FILE
      if (!path) {
        const r = await dialog.showOpenDialog(getWindow()!, { title: 'Import setups', properties: ['openFile'], filters: [{ name: 'Lucent setups', extensions: ['imgsetup'] }] })
        if (r.canceled) return null
        path = r.filePaths[0]
      }
      const file = Library.unpack(await fs.readFile(path))
      parsedImports.set(path, file)
      return { path, items: file.setups.map((e) => ({ name: e.name, summary: describeParts(e.parts), clashWith: library().setupByName(e.name)?.id })) }
    },
    'setup:importApply': async ({ path, decisions }) => {
      const file = parsedImports.get(path) ?? Library.unpack(await fs.readFile(path))
      let imported = 0, skipped = 0
      for (const e of file.setups) {
        const d = decisions[e.name] ?? 'both'
        const clash = library().setupByName(e.name)
        if (d === 'skip') { skipped++; continue }
        if (clash && d === 'replace') await library().importSetup(file, e.name, e, { replaceId: clash.id })
        else await library().importSetup(file, clash ? library().uniqueSetupName(e.name) : e.name, e)
        imported++
      }
      return { imported, skipped }
    },
    'project:peek': async ({ folder }) => {
      const db = new Database(join(folder, 'project.db'), { readonly: true })
      try {
        const proj = db.prepare('SELECT name FROM project LIMIT 1').get() as { name: string }
        const last = (db.prepare("SELECT value FROM kv WHERE key = 'lastDocument'").get() as { value: string } | undefined)?.value
        const form = last ? (db.prepare('SELECT value FROM kv WHERE key = ?').get(`form:${last}`) as { value: string } | undefined)?.value ?? null : null
        const doc = last ? (db.prepare('SELECT json FROM document WHERE id = ?').get(last) as { json: string } | undefined) : undefined
        const d = doc ? (JSON.parse(doc.json) as { style: string; dpi: number }) : { style: '', dpi: 300 }
        return { name: proj.name, form, style: d.style, dpi: d.dpi }
      } finally { db.close() }
    },
    'ref:add': async ({ name, data, path }) => {
      const p = requireProject()
      const buf = path ? await fs.readFile(path) : data ? Buffer.from(data) : null
      if (!buf) throw new Error('No image data.')
      const png = await sharp(buf).rotate().png().toBuffer()
      return { rel: await p.saveFile('refs', `${safeName(name || 'reference')}.png`, png) }
    },
    'ref:check': async ({ refs }) => Promise.all(refs.map(async (r) => {
      const abs = r.startsWith('l:') ? library().abs(r.slice(2)) : r.startsWith('p:') ? currentProject()?.abs(r.slice(2)) : undefined
      return abs ? fs.access(abs).then(() => true, () => false) : false
    })),
    'project:recent': () => recentProjects(),
    'project:create': async ({ name }) => openResult(await createProject(name)),
    'project:open': async ({ folder }) => openResult(await openProject(folder)),
    'project:current': () => {
      const p = currentProject()
      return p ? openResult(p) : null
    },
    'project:close': () => closeProject(),
    'project:rename': async ({ folder, name }) => {
      await renameProject(folder, name)
      return recentProjects()
    },
    'project:duplicate': async ({ folder }) => {
      await duplicateProject(folder)
      return recentProjects()
    },
    'project:delete': async ({ folder }) => {
      await removeProjectFromRecent(folder)
      await shell.trashItem(folder) // Recycle Bin (F4)
      return recentProjects()
    },
    'project:reveal': ({ folder }) => {
      shell.showItemInFolder(folder)
    },
    'project:pick': async () => {
      if (process.env.LUCENT_TEST_DIALOG_FOLDER) return process.env.LUCENT_TEST_DIALOG_FOLDER
      await ensureDir(projectsDir())
      const r = await dialog.showOpenDialog(getWindow()!, { title: 'Open project folder', defaultPath: projectsDir(), properties: ['openDirectory'] })
      return r.canceled ? null : r.filePaths[0]
    },
    'project:backup': async ({ folder }) => {
      const p = requireProject()
      p.db.pragma('wal_checkpoint(TRUNCATE)') // fold the write-ahead log in, so the copy is a complete project
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const dest = join(folder, `${safeName(p.info.name)} backup ${stamp}`)
      await fs.cp(p.folder, dest, { recursive: true })
      return { path: dest }
    },
    'project:exportAll': async ({ folder }) => {
      const p = requireProject()
      await fs.mkdir(folder, { recursive: true })
      let count = 0
      for (const d of p.listDocs()) {
        const doc = p.getDoc(d.id)
        if (!doc.layers.length) continue
        const file = await uniquePath(folder, `${safeName(doc.name)}.png`)
        await writeFileAtomic(file, await renderDocument(p, doc))
        count++
      }
      return { count, folder }
    },
    'project:saveVersion': async ({ name }) => {
      const p = requireProject()
      const docId = p.getKv('lastDocument')
      if (!docId) throw new Error('Nothing to save yet.')
      const doc = p.getDoc(docId)
      const file = await p.saveFile('versions', `${safeName(name || doc.name)}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, Buffer.from(JSON.stringify(doc, null, 2)))
      return { file }
    },

    'doc:list': () => requireProject().listDocs(),
    'doc:create': ({ name, width, height }) => requireProject().createDoc(name, width, height),
    'doc:open': ({ id }) => {
      const p = requireProject()
      const d = p.getDoc(id)
      p.setKv('lastDocument', id)
      return d
    },
    'doc:save': (doc) => {
      requireProject().saveDoc(doc)
    },
    'doc:pickImage': async () => {
      if (process.env.LUCENT_TEST_DIALOG_PATH) return process.env.LUCENT_TEST_DIALOG_PATH
      const win = getWindow()
      const r = await dialog.showOpenDialog(win!, {
        title: 'Open image',
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
      })
      return r.canceled ? null : r.filePaths[0]
    },
    'doc:importImage': async ({ name, data, path }) => {
      const p = requireProject()
      let buf: Buffer
      let label = name
      if (path) {
        buf = await fs.readFile(path)
        label = basename(path, extname(path))
      } else if (data) buf = Buffer.from(data)
      else throw new Error('No image data.')
      // Normalise to PNG so every layer file is predictable, and keep the original bytes untouched in raw/.
      const meta = await sharp(buf).metadata()
      if (!meta.width || !meta.height) throw new Error('That file is not a readable image.')
      await p.saveFile('raw', `import-${safeName(label)}${extname(path ?? '') || '.bin'}`, buf)
      const rel = await p.saveFile('images', `${safeName(label)}.png`, await sharp(buf).rotate().png().toBuffer())
      const doc = p.createDoc(label, meta.width, meta.height)
      doc.layers.push(await p.layerFromFile(rel, 'Original'))
      p.saveDoc(doc)
      return doc
    },
    'doc:copyImage': async ({ file }) => {
      const p = requireProject()
      const png = await sharp(p.abs(file)).png().toBuffer()
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
    },

    'gen:run': (req) => jobs.enqueue(req),
    'gen:cancel': ({ id }) => jobs.cancel(id),
    'gen:remove': ({ id }) => jobs.cancel(id),
    'gen:get': ({ id }) => requireProject().getGen(id),
    'gen:list': ({ documentId, limit }) => requireProject().listGens(documentId, limit),
    'gen:delete': async ({ id }) => {
      const p = requireProject()
      const g = p.getGen(id)
      if (!g) return
      const used = p.filesInUse()
      if (g.files.some((f) => used.has(f))) throw Object.assign(new Error('A layer still uses this result. Delete or replace the layer first.'), { code: 'invalid_request' })
      // Files go to the Recycle Bin, so nothing paid-for is destroyed without a way back.
      for (const f of [...g.files, ...g.rawFiles]) await shell.trashItem(p.abs(f)).catch(() => undefined)
      p.deleteGen(id)
    },
    'doc:branch': async ({ genId, index, name, reuse }) => {
      const p = requireProject()
      const g = p.getGen(genId)
      if (!g || !g.files[index]) throw Object.assign(new Error('That version has no image file.'), { code: 'ENOENT' })
      if (reuse) {
        for (const d of p.listDocs()) {
          const doc = p.getDoc(d.id)
          const top = doc.layers.at(-1)
          if (top?.visible && top.generationId === genId && top.file === g.files[index]) return doc
        }
      }
      const rq = g.request as { baseLayers?: DocumentData['layers']; baseSize?: { w: number; h: number }; placement?: { x: number; y: number } }
      const src = g.documentId ? p.getDoc(g.documentId) : null
      const size = rq.baseSize ?? (src ? { w: src.width, h: src.height } : { w: 1024, h: 1024 })
      const doc = p.createDoc(name ?? `${src?.name ?? 'Image'} (branch)`, size.w, size.h)
      doc.layers = (rq.baseLayers ?? []).map((l) => ({ ...l, id: crypto.randomUUID() }))
      const grown = (g.request as { expandResult?: { w: number; h: number; ox: number; oy: number } }).expandResult
      if (g.mode === 'outpaint' && grown) {
        for (const l of doc.layers) { l.x += grown.ox; l.y += grown.oy }
        doc.width = grown.w
        doc.height = grown.h
      }
      const layer = await p.layerFromFile(g.files[index], (g.fields.subject.split('\n')[0] || 'Result').slice(0, 40))
      layer.generationId = g.id
      if (rq.placement && g.mode !== 'new') { layer.x = rq.placement.x; layer.y = rq.placement.y }
      if (doc.layers.length === 0) { doc.width = layer.width; doc.height = layer.height }
      doc.layers.push(layer)
      doc.branchedFrom = { documentId: g.documentId ?? '', generationId: g.id }
      if (src) { doc.style = src.style; doc.styleLocked = src.styleLocked; doc.styleRef = src.styleRef; doc.styleVersion = src.styleVersion; doc.styleHistory = src.styleHistory; doc.dpi = src.dpi }
      p.saveDoc(doc)
      return doc
    },
    'doc:mergeDown': async ({ documentId, layerId }) => {
      const p = requireProject()
      const doc = p.getDoc(documentId)
      const i = doc.layers.findIndex((l) => l.id === layerId)
      if (i < 1) throw Object.assign(new Error('There is no layer below to merge into.'), { code: 'invalid_request' })
      const pair = [doc.layers[i - 1], doc.layers[i]]
      const png = await renderLayers(p, pair, { x: 0, y: 0, w: doc.width, h: doc.height })
      const rel = await p.saveFile('images', `merged-${pair[1].id.slice(0, 8)}.png`, png)
      const merged = await p.layerFromFile(rel, pair[0].name)
      doc.layers.splice(i - 1, 2, merged)
      p.saveDoc(doc)
      return doc
    },
    'doc:flatten': async ({ documentId }) => {
      const p = requireProject()
      const doc = p.getDoc(documentId)
      if (doc.layers.length < 2) return doc
      const png = await renderLayers(p, doc.layers, { x: 0, y: 0, w: doc.width, h: doc.height })
      const rel = await p.saveFile('images', `flattened-${doc.id.slice(0, 8)}.png`, png)
      doc.layers = [await p.layerFromFile(rel, 'Flattened')]
      p.saveDoc(doc)
      return doc
    },
    'doc:delete': ({ id }) => {
      requireProject().deleteDoc(id)
    },
    'doc:rename': ({ id, name }) => {
      const p = requireProject()
      const d = p.getDoc(id)
      d.name = name
      p.saveDoc(d)
    },
    'file:read': async ({ rel }) => {
      const p = requireProject()
      const abs = resolve(p.folder, rel)
      if (!abs.startsWith(p.folder + sep)) throw new Error('Outside the project.')
      const b = await fs.readFile(abs)
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
    },
    'layer:replacePixels': async ({ data, name }) => {
      const p = requireProject()
      return { file: await p.saveFile('images', `${safeName(name)}.png`, Buffer.from(data)) }
    },
    'gen:favourite': ({ id, value }) => {
      const p = requireProject()
      const g = p.getGen(id)
      if (g) p.updateGen({ ...g, favourite: value })
    },
    'gen:discard': ({ id }) => {
      // Discarded results stay in History; paid output is never deleted silently (G5).
      const p = requireProject()
      const g = p.getGen(id)
      if (g) p.updateGen({ ...g, discarded: true })
    },
    'gen:accept': async ({ id, index, documentId }) => {
      const p = requireProject()
      const g = p.getGen(id)
      if (!g || !g.files[index]) throw Object.assign(new Error('Result file missing'), { code: 'ENOENT' })
      await fs.access(p.abs(g.files[index])).catch(() => { throw Object.assign(new Error(`Missing file: ${g.files[index]}`), { code: 'ENOENT' }) })
      const doc: DocumentData = p.getDoc(documentId)
      const layer = await p.layerFromFile(g.files[index], (g.fields.subject.split('\n')[0] || `Result`).slice(0, 40))
      layer.generationId = g.id
      const sc = (g.request as { scene?: { castIds: string[]; names: string[] } }).scene
      if (sc) { layer.castId = sc.castIds.length === 1 ? sc.castIds[0] : undefined; layer.name = sc.names.join(' + ').slice(0, 40) }
      const place = (g.request as { placement?: { x: number; y: number } }).placement
      if (place) { layer.x = place.x; layer.y = place.y }
      const grown = (g.request as { expandResult?: { w: number; h: number; ox: number; oy: number } }).expandResult
      if (g.mode === 'outpaint' && grown) {
        // The canvas gets bigger: existing layers move to where the original sits, then the new area goes on top.
        for (const l of doc.layers) { l.x += grown.ox; l.y += grown.oy }
        doc.width = grown.w
        doc.height = grown.h
      } else if (doc.layers.length === 0) {
        doc.width = layer.width
        doc.height = layer.height
        // First render sets the style and locks it. A blank style makes the render itself the reference.
        doc.style = g.fields.style
        doc.styleLocked = true
        const ref = await sharp(p.abs(g.files[index])).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
        doc.styleRef = await p.saveFile('styles', `${doc.id}-style.png`, ref)
      }
      else if (!doc.styleLocked && (g.fields.style.trim() || doc.styleVersion > 1)) {
        // Style was deliberately unlocked: this accepted result starts a new style version.
        doc.styleHistory.push({ text: doc.style, at: Date.now() })
        doc.style = g.fields.style
        doc.styleVersion += 1
        doc.styleLocked = true
      }
      doc.layers.push(layer)
      p.saveDoc(doc)
      p.updateGen({ ...g, accepted: true, discarded: false })
      return { doc }
    },
    'kv:get': ({ key }) => requireProject().getKv(key),
    'kv:set': ({ key, value }) => {
      requireProject().setKv(key, value)
    },
    'spend:today': () => currentProject()?.spendSince(dayStart()) ?? 0,
    'spend:total': () => currentProject()?.spendTotal() ?? 0
  }

  for (const ch of INVOKE_CHANNELS) {
    ipcMain.handle(ch, async (_e, arg) => {
      try {
        if (!ALWAYS_ALLOWED.has(ch) && control.holder() !== 'desktop') throw busyElsewhere()
        // Only the network side may name files for these two; the window always goes through a system dialog.
        if (ch === 'setup:export') arg = { ids: arg.ids }
        if (ch === 'setup:importPreview') arg = undefined
        return await (h[ch] as (a: unknown) => unknown)(arg)
      } catch (err) {
        const info = toErrorInfo(err)
        console.error(`[ipc ${ch}]`, info.code, (err as Error).message)
        // Error codes do not survive Electron's IPC, so they travel inside the message.
        throw new Error(`LUCENT_ERR:${JSON.stringify(info)}`)
      }
    })
  }
  web = createWebAccess(userDataDir(), {
    staticDir: join(__dirname, '../renderer'),
    control,
    invoke: async (ch, arg) => (h[ch] as (a: unknown) => unknown)(arg),
    fileRoot: (kind) => (kind === 'lib' ? join(userDataDir(), 'library') : currentProject()?.folder),
    recentFolders: async () => (await recentProjects()).map((r) => r.folder)
  })

  return h
}

export { flushState }
