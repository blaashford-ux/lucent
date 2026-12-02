import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { DocSummary, DocumentData, GenerationRecord, Layer, ProjectInfo, RecentProject } from '../core/types'
import { openDb, type Db } from './db'
import { ensureDir, exists, safeName, uniquePath, writeFileAtomic } from './fsutil'
import { getState, setState, flushState } from './state'
import { defaultProjectsDir } from './paths'

const DIRS = ['images', 'raw', 'styles', 'versions', 'masks', 'refs'] as const

export class Project {
  constructor(
    public info: ProjectInfo,
    public db: Db
  ) {}

  get folder() {
    return this.info.folder
  }
  abs(rel: string) {
    return join(this.folder, rel)
  }

  // ---- documents
  listDocs() {
    return this.db
      .prepare(`SELECT id, name, updated_at AS updatedAt, json_extract(json, '$.branchedFrom.documentId') AS parentDocumentId FROM document ORDER BY updated_at DESC`)
      .all() as DocSummary[]
  }
  getDoc(id: string): DocumentData {
    const row = this.db.prepare('SELECT json FROM document WHERE id = ?').get(id) as { json: string } | undefined
    if (!row) throw Object.assign(new Error(`Document ${id} not found`), { code: 'ENOENT' })
    return JSON.parse(row.json)
  }
  saveDoc(doc: DocumentData) {
    doc.updatedAt = Date.now()
    this.db
      .prepare(
        'INSERT INTO document (id, name, json, updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, json=excluded.json, updated_at=excluded.updated_at'
      )
      .run(doc.id, doc.name, JSON.stringify(doc), doc.updatedAt)
    this.setKv('lastDocument', doc.id)
  }
  createDoc(name: string, width: number, height: number): DocumentData {
    const doc: DocumentData = {
      id: randomUUID(), name, width, height, layers: [], style: this.info.defaultStyle, styleLocked: false, styleVersion: 1, styleHistory: [], dpi: 300, updatedAt: Date.now()
    }
    this.saveDoc(doc)
    return doc
  }

  deleteDoc(id: string) {
    this.db.prepare('DELETE FROM document WHERE id = ?').run(id)
  }
  deleteGen(id: string) {
    this.db.prepare('DELETE FROM generation WHERE id = ?').run(id)
  }
  /** Every file path any document layer uses, so history deletes never break an image. */
  filesInUse(): Set<string> {
    const used = new Set<string>()
    for (const r of this.db.prepare('SELECT json FROM document').all() as { json: string }[]) {
      for (const l of (JSON.parse(r.json) as DocumentData).layers) used.add(l.file)
    }
    return used
  }

  // ---- kv
  getKv(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
    return r?.value ?? null
  }
  setKv(key: string, value: string) {
    this.db.prepare('INSERT INTO kv (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value)
  }

  // ---- files
  /** Saves bytes under a folder in the project, never overwriting. Returns the relative path. */
  async saveFile(dir: (typeof DIRS)[number], name: string, data: Buffer): Promise<string> {
    const p = await uniquePath(this.abs(dir), safeName(name))
    await writeFileAtomic(p, data)
    return p.slice(this.folder.length + 1).split('\\').join('/')
  }
  async readFile(rel: string): Promise<Buffer> {
    return fs.readFile(this.abs(rel))
  }

  async layerFromFile(rel: string, name: string): Promise<Layer> {
    const m = await sharp(this.abs(rel)).metadata()
    return {
      id: randomUUID(), name, file: rel, visible: true, opacity: 1, x: 0, y: 0, width: m.width ?? 0, height: m.height ?? 0
    }
  }

  // ---- generations
  rowToGen(r: any): GenerationRecord {
    return {
      id: r.id,
      documentId: r.document_id,
      parentId: r.parent_id,
      mode: r.mode,
      status: r.status,
      prompt: r.prompt,
      fields: JSON.parse(r.fields),
      request: JSON.parse(r.request),
      files: JSON.parse(r.files),
      rawFiles: JSON.parse(r.raw_files),
      usage: r.usage ? JSON.parse(r.usage) : null,
      costUsd: r.cost,
      error: r.error ? JSON.parse(r.error) : null,
      accepted: !!r.accepted,
      discarded: !!r.discarded,
      favourite: !!r.favourite,
      createdAt: r.created_at,
      finishedAt: r.finished_at
    }
  }
  getGen(id: string): GenerationRecord | null {
    const r = this.db.prepare('SELECT * FROM generation WHERE id = ?').get(id)
    return r ? this.rowToGen(r) : null
  }
  listGens(documentId?: string, limit = 200): GenerationRecord[] {
    const rows = documentId
      ? this.db.prepare('SELECT * FROM generation WHERE document_id = ? ORDER BY created_at DESC LIMIT ?').all(documentId, limit)
      : this.db.prepare('SELECT * FROM generation ORDER BY created_at DESC LIMIT ?').all(limit)
    return rows.map((r) => this.rowToGen(r))
  }
  insertGen(g: GenerationRecord, clientId?: string) {
    this.db
      .prepare(
        `INSERT INTO generation (id, client_id, document_id, parent_id, mode, status, prompt, fields, request, files, raw_files, usage, cost, error, accepted, discarded, favourite, created_at, finished_at)
         VALUES (@id,@client_id,@document_id,@parent_id,@mode,@status,@prompt,@fields,@request,@files,@raw_files,@usage,@cost,@error,@accepted,@discarded,@favourite,@created_at,@finished_at)`
      )
      .run(this.genToRow(g, clientId))
  }
  updateGen(g: GenerationRecord) {
    this.db
      .prepare(
        `UPDATE generation SET status=@status, prompt=@prompt, request=@request, files=@files, raw_files=@raw_files, usage=@usage, cost=@cost,
         error=@error, accepted=@accepted, discarded=@discarded, favourite=@favourite, finished_at=@finished_at WHERE id=@id`
      )
      .run(this.genToRow(g))
  }
  private genToRow(g: GenerationRecord, clientId?: string) {
    return {
      id: g.id, client_id: clientId ?? null, document_id: g.documentId, parent_id: g.parentId, mode: g.mode, status: g.status,
      prompt: g.prompt, fields: JSON.stringify(g.fields), request: JSON.stringify(g.request), files: JSON.stringify(g.files),
      raw_files: JSON.stringify(g.rawFiles), usage: g.usage ? JSON.stringify(g.usage) : null, cost: g.costUsd,
      error: g.error ? JSON.stringify(g.error) : null, accepted: g.accepted ? 1 : 0, discarded: g.discarded ? 1 : 0,
      favourite: g.favourite ? 1 : 0, created_at: g.createdAt, finished_at: g.finishedAt
    }
  }
  genByClientId(clientId: string): GenerationRecord | null {
    const r = this.db.prepare('SELECT * FROM generation WHERE client_id = ?').get(clientId)
    return r ? this.rowToGen(r) : null
  }
  spendSince(ts: number): number {
    const r = this.db.prepare('SELECT COALESCE(SUM(cost),0) AS s FROM generation WHERE created_at >= ?').get(ts) as { s: number }
    return r.s
  }
  spendTotal(): number {
    return (this.db.prepare('SELECT COALESCE(SUM(cost),0) AS s FROM generation').get() as { s: number }).s
  }
  /** Jobs that were queued or running when the app died are marked failed, never silently lost. */
  recoverInterrupted() {
    this.db
      .prepare(
        `UPDATE generation SET status='failed', finished_at=?, error=? WHERE status IN ('queued','running')`
      )
      .run(
        Date.now(),
        JSON.stringify({
          code: 'unknown', message: 'Lucent closed while this was running.', mayHaveBeenBilled: true, retryable: true,
          advice: 'It may have been billed. Check your OpenAI usage before retrying.', details: ''
        })
      )
  }
  close() {
    this.db.close()
  }
}

// ---------------- manager

let current: Project | null = null
export const currentProject = () => current

export function requireProject(): Project {
  if (!current) throw new Error('No project is open.')
  return current
}

export function projectsDir(): string {
  return getState().projectsDir || defaultProjectsDir()
}

function touchRecent(info: ProjectInfo) {
  const st = getState()
  const rest = st.recent.filter((r) => r.folder !== info.folder)
  setState({
    recent: [{ name: info.name, folder: info.folder, openedAt: Date.now() }, ...rest].slice(0, 15),
    lastProject: info.folder
  })
}

export async function createProject(name: string): Promise<Project> {
  const clean = safeName(name)
  const root = projectsDir()
  await ensureDir(root)
  let folder = join(root, clean)
  for (let i = 2; await exists(folder); i++) folder = join(root, `${clean} ${i}`)
  await ensureDir(folder)
  for (const d of DIRS) await ensureDir(join(folder, d))
  const db = openDb(join(folder, 'project.db'))
  const info: ProjectInfo = { id: randomUUID(), name: clean, folder, createdAt: Date.now(), defaultStyle: '' }
  db.prepare('INSERT INTO project (id,name,created_at,default_style) VALUES (?,?,?,?)').run(info.id, info.name, info.createdAt, '')
  return activate(new Project(info, db))
}

export async function openProject(folder: string): Promise<Project> {
  const dbFile = join(folder, 'project.db')
  if (!(await exists(dbFile))) throw Object.assign(new Error(`No Lucent project found in ${folder}`), { code: 'ENOENT' })
  for (const d of DIRS) await ensureDir(join(folder, d))
  const db = openDb(dbFile)
  const row = db.prepare('SELECT * FROM project LIMIT 1').get() as any
  const info: ProjectInfo = { id: row.id, name: row.name, folder, createdAt: row.created_at, defaultStyle: row.default_style }
  return activate(new Project(info, db))
}

function activate(p: Project): Project {
  current?.close()
  current = p
  p.recoverInterrupted()
  touchRecent(p.info)
  return p
}

export function closeProject() {
  current?.close()
  current = null
  setState({ lastProject: undefined })
}

export async function recentProjects(): Promise<RecentProject[]> {
  const out: RecentProject[] = []
  for (const r of getState().recent) if (await exists(join(r.folder, 'project.db'))) out.push(r)
  if (out.length !== getState().recent.length) setState({ recent: out })
  return out
}

export async function renameProject(folder: string, name: string): Promise<void> {
  const clean = safeName(name)
  const db = current?.folder === folder ? current.db : openDb(join(folder, 'project.db'))
  db.prepare('UPDATE project SET name = ?').run(clean)
  if (current?.folder === folder) current.info.name = clean
  else db.close()
  setState({ recent: getState().recent.map((r) => (r.folder === folder ? { ...r, name: clean } : r)) })
}

export async function duplicateProject(folder: string): Promise<void> {
  if (current?.folder === folder) current.db.pragma('wal_checkpoint(TRUNCATE)')
  let dest = `${folder} copy`
  for (let i = 2; await exists(dest); i++) dest = `${folder} copy ${i}`
  await fs.cp(folder, dest, { recursive: true })
  const db = openDb(join(dest, 'project.db'))
  db.prepare('UPDATE project SET name = ?, id = ?').run(`${safeName(dest.split(/[\\/]/).pop()!)}`, randomUUID())
  db.close()
  const info = { name: dest.split(/[\\/]/).pop()!, folder: dest, openedAt: Date.now() }
  setState({ recent: [info, ...getState().recent] })
}

export async function removeProjectFromRecent(folder: string) {
  if (current?.folder === folder) closeProject()
  setState({ recent: getState().recent.filter((r) => r.folder !== folder) })
  await flushState()
}
