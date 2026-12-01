import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, safeStorage, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { basename, extname } from 'node:path'
import sharp from 'sharp'
import { INVOKE_CHANNELS, type IpcMap } from '../core/ipc'
import { toErrorInfo } from '../core/errors'
import type { DocumentData } from '../core/types'
import { JobQueue } from './jobs'
import {
  closeProject, createProject, currentProject, duplicateProject, openProject, recentProjects, removeProjectFromRecent,
  renameProject, requireProject, type Project
} from './project'
import { flushState, getConfig, getState, setConfig, setState } from './state'
import { providerName, providerKind, getProvider } from './providers'
import { keyStore } from './secrets'
import { readLedger, summarise } from './ledger'
import { exportDocument } from './exporter'
import { runCapabilityChecks } from './capabilities'
import { isTest, userDataDir } from './paths'
import { safeName } from './fsutil'

type Handlers = { [K in keyof IpcMap]: (arg: IpcMap[K][0]) => Promise<IpcMap[K][1]> | IpcMap[K][1] }

export let jobs: JobQueue

function openResult(p: Project) {
  return { project: p.info, documents: p.listDocs(), lastDocumentId: p.getKv('lastDocument') }
}

const dayStart = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function registerIpc(getWindow: () => BrowserWindow | null) {
  jobs = new JobQueue((channel, payload) => getWindow()?.webContents.send(channel, payload))

  const h: Handlers = {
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
    'cap:run': ({ models, items }) => runCapabilityChecks(models, items),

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
      const r = await dialog.showOpenDialog(getWindow()!, { title: 'Open project folder', properties: ['openDirectory'] })
      return r.canceled ? null : r.filePaths[0]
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
      const place = (g.request as { placement?: { x: number; y: number } }).placement
      if (place) { layer.x = place.x; layer.y = place.y }
      if (doc.layers.length === 0) {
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
        return await (h[ch] as (a: unknown) => unknown)(arg)
      } catch (err) {
        const info = toErrorInfo(err)
        console.error(`[ipc ${ch}]`, info.code, (err as Error).message)
        // Error codes do not survive Electron's IPC, so they travel inside the message.
        throw new Error(`LUCENT_ERR:${JSON.stringify(info)}`)
      }
    })
  }
  return h
}

export { flushState }
