import Database from 'better-sqlite3'
import sharp from 'sharp'
import { mkdirSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Asset, AssetExtras, AssetImage, AssetType } from '../core/library'
import { describeParts, type SetupData, type SetupRecord } from '../core/setup'
import { migrate, type Db } from './db'
import { exists, safeName, writeFileAtomic } from './fsutil'

const MIGRATIONS = [
  `
  CREATE TABLE asset (id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, traits TEXT NOT NULL DEFAULT '', never_change TEXT NOT NULL DEFAULT '',
    extras TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE asset_image (id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES asset(id) ON DELETE CASCADE, role TEXT NOT NULL, file TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '', is_primary INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, current INTEGER NOT NULL DEFAULT 1);
  CREATE INDEX asset_image_asset ON asset_image(asset_id, current);
  CREATE TABLE asset_version (asset_id TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (asset_id, version));
  CREATE TABLE setup (id TEXT PRIMARY KEY, name TEXT NOT NULL, favourite INTEGER NOT NULL DEFAULT 0, parts TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  `
]

export interface ExportedAsset {
  asset: Omit<Asset, 'images'> & { images: (Omit<AssetImage, 'file'> & { file: string; data: string })[] }
}

export interface SetupFile {
  format: 'lucent-setups'
  version: 1
  setups: { id: string; name: string; favourite: boolean; parts: SetupData; files: Record<string, string> }[]
  assets: ExportedAsset['asset'][]
}

/** The shared library: assets and setups, available in every project. Files live next to the database. */
export class Library {
  db: Db
  constructor(public root: string) {
    mkdirSync(join(root, 'files'), { recursive: true }) // better-sqlite3 needs the folder to exist
    this.db = new Database(join(root, 'library.db'))
    this.db.pragma('journal_mode = WAL')
    migrate(this.db, MIGRATIONS)
  }
  abs(rel: string) {
    return join(this.root, rel)
  }
  close() {
    this.db.close()
  }

  // ---------------- assets
  private imagesOf(assetId: string): AssetImage[] {
    return (this.db.prepare('SELECT * FROM asset_image WHERE asset_id = ? AND current = 1 ORDER BY created_at').all(assetId) as any[]).map((r) => ({
      id: r.id, assetId: r.asset_id, role: r.role, file: r.file, label: r.label, primary: !!r.is_primary, createdAt: r.created_at
    }))
  }
  private row(r: any): Asset {
    return { id: r.id, type: r.type, name: r.name, traits: r.traits, neverChange: r.never_change, extras: JSON.parse(r.extras), version: r.version, createdAt: r.created_at, updatedAt: r.updated_at, images: this.imagesOf(r.id) }
  }
  listAssets(type?: AssetType): Asset[] {
    const rows = type ? this.db.prepare('SELECT * FROM asset WHERE type = ? ORDER BY name COLLATE NOCASE').all(type) : this.db.prepare('SELECT * FROM asset ORDER BY name COLLATE NOCASE').all()
    return rows.map((r) => this.row(r))
  }
  getAsset(id: string): Asset | null {
    const r = this.db.prepare('SELECT * FROM asset WHERE id = ?').get(id)
    return r ? this.row(r) : null
  }
  private snapshot(a: Asset) {
    this.db.prepare('INSERT OR REPLACE INTO asset_version (asset_id, version, snapshot, created_at) VALUES (?,?,?,?)').run(a.id, a.version, JSON.stringify(a), Date.now())
  }
  /** Versions kept so a request can record exactly which version of an asset it used. */
  assetVersion(id: string, version: number): Asset | null {
    const r = this.db.prepare('SELECT snapshot FROM asset_version WHERE asset_id = ? AND version = ?').get(id, version) as { snapshot: string } | undefined
    return r ? (JSON.parse(r.snapshot) as Asset) : null
  }
  createAsset(type: AssetType, name: string, init: Partial<Asset> = {}): Asset {
    const id = init.id ?? randomUUID()
    const now = Date.now()
    this.db.prepare('INSERT INTO asset (id,type,name,traits,never_change,extras,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, type, name, init.traits ?? '', init.neverChange ?? '', JSON.stringify(init.extras ?? {}), 1, now, now)
    const a = this.getAsset(id)!
    this.snapshot(a)
    return a
  }
  updateAsset(id: string, patch: Partial<Pick<Asset, 'name' | 'traits' | 'neverChange' | 'extras'>>): Asset {
    const a = this.getAsset(id)
    if (!a) throw Object.assign(new Error('That asset no longer exists.'), { code: 'ENOENT' })
    const next = { ...a, ...patch, extras: { ...a.extras, ...(patch.extras ?? {}) } as AssetExtras }
    const changed = next.traits !== a.traits || next.neverChange !== a.neverChange || JSON.stringify(next.extras) !== JSON.stringify(a.extras)
    const version = changed ? a.version + 1 : a.version
    this.db.prepare('UPDATE asset SET name=?, traits=?, never_change=?, extras=?, version=?, updated_at=? WHERE id=?')
      .run(next.name, next.traits, next.neverChange, JSON.stringify(next.extras), version, Date.now(), id)
    const out = this.getAsset(id)!
    if (changed) this.snapshot(out)
    return out
  }
  /** Add or replace the image in a slot. The old file stays on disk and in the version snapshot. */
  async setImage(assetId: string, role: string, buf: Buffer, label = ''): Promise<Asset> {
    const a = this.getAsset(assetId)
    if (!a) throw Object.assign(new Error('That asset no longer exists.'), { code: 'ENOENT' })
    const png = await sharp(buf).rotate().png().toBuffer()
    const rel = `files/${assetId}/${safeName(role)}-${Date.now()}.png`
    await writeFileAtomic(this.abs(rel), png)
    this.db.transaction(() => {
      this.db.prepare('UPDATE asset_image SET current = 0 WHERE asset_id = ? AND role = ?').run(assetId, role)
      this.db.prepare('INSERT INTO asset_image (id,asset_id,role,file,label,is_primary,created_at,current) VALUES (?,?,?,?,?,?,?,1)').run(randomUUID(), assetId, role, rel, label, 1, Date.now())
      this.db.prepare('UPDATE asset SET version = version + 1, updated_at = ? WHERE id = ?').run(Date.now(), assetId)
    })()
    const out = this.getAsset(assetId)!
    this.snapshot(out)
    return out
  }
  removeImage(imageId: string): Asset {
    const r = this.db.prepare('SELECT asset_id FROM asset_image WHERE id = ?').get(imageId) as { asset_id: string } | undefined
    if (!r) throw Object.assign(new Error('That image no longer exists.'), { code: 'ENOENT' })
    this.db.prepare('UPDATE asset_image SET current = 0 WHERE id = ?').run(imageId)
    this.db.prepare('UPDATE asset SET version = version + 1, updated_at = ? WHERE id = ?').run(Date.now(), r.asset_id)
    const out = this.getAsset(r.asset_id)!
    this.snapshot(out)
    return out
  }
  async duplicateAsset(id: string): Promise<Asset> {
    const a = this.getAsset(id)
    if (!a) throw Object.assign(new Error('That asset no longer exists.'), { code: 'ENOENT' })
    const copy = this.createAsset(a.type, `${a.name} copy`, { traits: a.traits, neverChange: a.neverChange, extras: a.extras })
    for (const i of a.images) await this.setImage(copy.id, i.role, await fs.readFile(this.abs(i.file)), i.label)
    return this.getAsset(copy.id)!
  }
  /** Returns the files to move to the Recycle Bin. */
  deleteAsset(id: string): string[] {
    const files = (this.db.prepare('SELECT file FROM asset_image WHERE asset_id = ?').all(id) as { file: string }[]).map((r) => this.abs(r.file))
    this.db.prepare('DELETE FROM asset WHERE id = ?').run(id)
    return files
  }

  // ---------------- setups
  private setupRow(r: any): SetupRecord {
    return { id: r.id, name: r.name, favourite: !!r.favourite, parts: JSON.parse(r.parts), createdAt: r.created_at, updatedAt: r.updated_at }
  }
  listSetups(): SetupRecord[] {
    return (this.db.prepare('SELECT * FROM setup ORDER BY favourite DESC, updated_at DESC').all() as any[]).map((r) => this.setupRow(r))
  }
  getSetup(id: string): SetupRecord | null {
    const r = this.db.prepare('SELECT * FROM setup WHERE id = ?').get(id)
    return r ? this.setupRow(r) : null
  }
  saveSetup(name: string, parts: SetupData, opts: { id?: string; favourite?: boolean } = {}): SetupRecord {
    const id = opts.id ?? randomUUID()
    const now = Date.now()
    this.db.prepare('INSERT INTO setup (id,name,favourite,parts,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, name, opts.favourite ? 1 : 0, JSON.stringify(parts), now, now)
    return this.getSetup(id)!
  }
  updateSetup(id: string, patch: { name?: string; favourite?: boolean; parts?: SetupData }): SetupRecord {
    const s = this.getSetup(id)
    if (!s) throw Object.assign(new Error('That setup no longer exists.'), { code: 'ENOENT' })
    this.db.prepare('UPDATE setup SET name=?, favourite=?, parts=?, updated_at=? WHERE id=?')
      .run(patch.name ?? s.name, (patch.favourite ?? s.favourite) ? 1 : 0, JSON.stringify(patch.parts ?? s.parts), Date.now(), id)
    return this.getSetup(id)!
  }
  deleteSetup(id: string) {
    this.db.prepare('DELETE FROM setup WHERE id = ?').run(id)
  }
  setupByName(name: string): SetupRecord | null {
    const r = this.db.prepare('SELECT * FROM setup WHERE name = ? COLLATE NOCASE').get(name)
    return r ? this.setupRow(r) : null
  }
  uniqueSetupName(base: string): string {
    let n = base, i = 2
    while (this.setupByName(n)) n = `${base} ${i++}`
    return n
  }

  /** Asset ids a setup refers to, so exports carry them and usage checks find them. */
  static assetIdsOf(p: SetupData): string[] {
    const ids = new Set<string>()
    if (p.background?.assetId) ids.add(p.background.assetId)
    for (const m of p.cast?.members ?? []) { ids.add(m.assetId); if (m.outfitId) ids.add(m.outfitId); for (const e of m.equipmentIds) ids.add(e) }
    return [...ids]
  }
  /** Library file refs ("l:...") used by a setup. */
  static refsOf(p: SetupData): string[] {
    return [...(p.style?.refs ?? []), ...(p.keep?.refs ?? [])].filter((r) => r.startsWith('l:'))
  }

  /** Where an asset is used, in words (A3). Past images keep their own copy, so this is only about what would break next time. */
  usageOf(assetId: string): string[] {
    const out: string[] = []
    for (const s of this.listSetups()) if (Library.assetIdsOf(s.parts).includes(assetId)) out.push(`Setup “${s.name}”`)
    for (const a of this.listAssets()) if (a.id !== assetId && (a.extras.outfitId === assetId || a.extras.equipmentIds?.includes(assetId))) out.push(`Character “${a.name}” (default outfit or equipment)`)
    return out
  }

  // ---------------- export and import (.imgsetup)
  async packSetups(ids: string[]): Promise<Buffer> {
    const setups: SetupFile['setups'] = []
    const assetIds = new Set<string>()
    for (const id of ids) {
      const s = this.getSetup(id)
      if (!s) continue
      const files: Record<string, string> = {}
      for (const ref of Library.refsOf(s.parts)) if (await exists(this.abs(ref.slice(2)))) files[ref] = (await fs.readFile(this.abs(ref.slice(2)))).toString('base64')
      setups.push({ id: s.id, name: s.name, favourite: s.favourite, parts: s.parts, files })
      for (const a of Library.assetIdsOf(s.parts)) assetIds.add(a)
    }
    const assets: SetupFile['assets'] = []
    const seen = new Set<string>()
    const add = async (id: string) => {
      if (seen.has(id)) return
      seen.add(id)
      const a = this.getAsset(id)
      if (!a) return
      const images = []
      for (const i of a.images) if (await exists(this.abs(i.file))) images.push({ ...i, data: (await fs.readFile(this.abs(i.file))).toString('base64') })
      assets.push({ ...a, images })
      for (const dep of [a.extras.outfitId, ...(a.extras.equipmentIds ?? [])]) if (dep) await add(dep)
    }
    for (const id of assetIds) await add(id)
    // Nothing here ever reads the API key: it lives in a separate encrypted file that export never touches.
    const file: SetupFile = { format: 'lucent-setups', version: 1, setups, assets }
    return gzipSync(Buffer.from(JSON.stringify(file)))
  }

  static unpack(buf: Buffer): SetupFile {
    let json: SetupFile
    try {
      json = JSON.parse(gunzipSync(buf).toString('utf8')) as SetupFile
    } catch {
      throw Object.assign(new Error('That file is not a Lucent setup file.'), { code: 'invalid_request' })
    }
    if (json.format !== 'lucent-setups') throw Object.assign(new Error('That file is not a Lucent setup file.'), { code: 'invalid_request' })
    return json
  }

  /** Import one setup from a file, with its images and the assets it needs. Existing assets are kept as they are. */
  async importSetup(file: SetupFile, name: string, entry: SetupFile['setups'][number], opts: { replaceId?: string } = {}): Promise<SetupRecord> {
    for (const a of file.assets) {
      if (this.getAsset(a.id)) continue
      this.db.prepare('INSERT INTO asset (id,type,name,traits,never_change,extras,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(a.id, a.type, a.name, a.traits, a.neverChange, JSON.stringify(a.extras), a.version, a.createdAt, a.updatedAt)
      for (const i of a.images) {
        const rel = `files/${a.id}/${safeName(i.role)}-${Date.now()}-${i.id.slice(0, 6)}.png`
        await writeFileAtomic(this.abs(rel), Buffer.from(i.data, 'base64'))
        this.db.prepare('INSERT INTO asset_image (id,asset_id,role,file,label,is_primary,created_at,current) VALUES (?,?,?,?,?,?,?,1)').run(i.id, a.id, i.role, rel, i.label, i.primary ? 1 : 0, i.createdAt)
      }
      this.snapshot(this.getAsset(a.id)!)
    }
    const id = opts.replaceId ?? randomUUID()
    const parts = structuredClone(entry.parts)
    // restore embedded files into this library under the new setup id
    const remap = new Map<string, string>()
    for (const [ref, b64] of Object.entries(entry.files)) {
      const rel = `setups/${id}/${safeName(ref.split('/').pop() ?? 'ref.png')}`
      await writeFileAtomic(this.abs(rel), Buffer.from(b64, 'base64'))
      remap.set(ref, `l:${rel}`)
    }
    const fix = (r: string) => remap.get(r) ?? r
    if (parts.style) parts.style.refs = parts.style.refs.map(fix)
    if (parts.keep) parts.keep.refs = parts.keep.refs.map(fix)
    if (opts.replaceId) return this.updateSetup(id, { name, parts, favourite: entry.favourite })
    return this.saveSetup(name, parts, { id, favourite: entry.favourite })
  }

  summaryOf(entry: { parts: SetupData }) {
    return describeParts(entry.parts)
  }
}
