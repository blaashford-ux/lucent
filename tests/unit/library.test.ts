import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { Library } from '../../src/main/library'
import type { SetupData } from '@core/setup'
import { viewsLabel } from '@core/library'

const libs: Library[] = []
const make = () => { const l = new Library(mkdtempSync(join(tmpdir(), 'lucent-lib-'))); libs.push(l); return l }
afterEach(() => { while (libs.length) libs.pop()!.close() })
const png = (c = '#336699') => sharp({ create: { width: 64, height: 96, channels: 3, background: c } }).png().toBuffer()

describe('assets', () => {
  it('creates, updates and versions an asset, and keeps every version', async () => {
    const lib = make()
    const a = lib.createAsset('character', 'Character A', { traits: 'Auburn braid.' })
    expect(a.version).toBe(1)
    const b = lib.updateAsset(a.id, { traits: 'Auburn braid. Green eyes.' })
    expect(b.version).toBe(2)
    expect(lib.updateAsset(a.id, { name: 'Alice' }).version).toBe(2) // renaming is not a content change
    expect(lib.assetVersion(a.id, 1)!.traits).toBe('Auburn braid.')
    expect(lib.assetVersion(a.id, 2)!.traits).toBe('Auburn braid. Green eyes.')
  })
  it('five views make a complete character, and replacing a slot keeps the old file', async () => {
    const lib = make()
    const a = lib.createAsset('character', 'Alice')
    for (const role of ['face', 'front', 'three_quarter', 'side', 'back']) await lib.setImage(a.id, role, await png())
    const full = lib.getAsset(a.id)!
    expect(full.images).toHaveLength(5)
    expect(viewsLabel(full)).toMatch(/5 of 5 views/)
    const oldFile = full.images.find((i) => i.role === 'front')!.file
    const replaced = await lib.setImage(a.id, 'front', await png('#aa3333'))
    expect(replaced.images).toHaveLength(5)
    expect(replaced.images.find((i) => i.role === 'front')!.file).not.toBe(oldFile)
    expect(readFileSync(lib.abs(oldFile)).length).toBeGreaterThan(0)
    expect(lib.removeImage(replaced.images[0].id).images).toHaveLength(4)
  })
  it('duplicates with images and deletes, returning files for the Recycle Bin', async () => {
    const lib = make()
    const a = lib.createAsset('clothing', 'Travel leathers')
    await lib.setImage(a.id, 'front', await png())
    const d = await lib.duplicateAsset(a.id)
    expect(d.name).toBe('Travel leathers copy')
    expect(d.images).toHaveLength(1)
    expect(d.images[0].file).not.toBe(lib.getAsset(a.id)!.images[0].file)
    expect(lib.deleteAsset(a.id)).toHaveLength(1)
    expect(lib.getAsset(a.id)).toBeNull()
    expect(lib.getAsset(d.id)).not.toBeNull()
  })
  it('sorts by name and filters by type', () => {
    const lib = make()
    lib.createAsset('character', 'b'); lib.createAsset('character', 'A'); lib.createAsset('style', 'S')
    expect(lib.listAssets('character').map((a) => a.name)).toEqual(['A', 'b'])
    expect(lib.listAssets()).toHaveLength(3)
  })
})

describe('setups', () => {
  const parts: SetupData = { style: { text: 'Gritty.', refs: [] }, subject: { text: 'Two travellers.' } }
  it('saves, updates, duplicates by name, and finds name clashes', () => {
    const lib = make()
    const s = lib.saveSetup('Camp', parts)
    expect(lib.getSetup(s.id)!.parts).toEqual(parts)
    expect(lib.setupByName('camp')!.id).toBe(s.id)
    expect(lib.uniqueSetupName('Camp')).toBe('Camp 2')
    expect(lib.updateSetup(s.id, { favourite: true, name: 'Camp!' }).favourite).toBe(true)
    lib.deleteSetup(s.id)
    expect(lib.listSetups()).toHaveLength(0)
  })
  it('reports where an asset is used', () => {
    const lib = make()
    const a = lib.createAsset('character', 'Alice')
    lib.saveSetup('Camp', { cast: { mode: 'per-character', members: [{ id: 'm', assetId: a.id, assetVersion: 1, name: 'Alice', equipmentIds: [], action: '' }] } })
    expect(lib.usageOf(a.id)).toEqual(['Setup “Camp”'])
    expect(lib.usageOf('nothing')).toEqual([])
  })
})

describe('.imgsetup files', () => {
  it('round-trips setups with their images and assets into another library', async () => {
    const src = make()
    const ch = src.createAsset('character', 'Alice', { traits: 'Auburn braid.' })
    await src.setImage(ch.id, 'face', await png())
    const refRel = 'setups/seed/ref.png'
    writeFileSync(src.abs('files/ref.png'), await png('#112233'))
    const ref = 'l:files/ref.png'
    const s = src.saveSetup('Camp', { style: { text: 'Gritty.', refs: [ref] }, cast: { mode: 'per-character', members: [{ id: 'm', assetId: ch.id, assetVersion: 1, name: 'Alice', equipmentIds: [], action: 'waves' }] } }, { favourite: true })
    const buf = await src.packSetups([s.id])
    const file = Library.unpack(buf)
    expect(file.setups).toHaveLength(1)
    expect(file.assets.map((a) => a.name)).toEqual(['Alice'])
    expect(Object.keys(file.setups[0].files)).toEqual([ref])
    void refRel

    const dst = make()
    const imported = await dst.importSetup(file, 'Camp', file.setups[0])
    expect(imported.name).toBe('Camp')
    expect(imported.favourite).toBe(true)
    expect(dst.getAsset(ch.id)!.images).toHaveLength(1) // the character and its face came along
    const newRef = imported.parts.style!.refs[0]
    expect(newRef).toMatch(/^l:setups\//)
    expect(readFileSync(dst.abs(newRef.slice(2))).length).toBeGreaterThan(0)
  })
  it('never contains an API key', async () => {
    const lib = make()
    lib.saveSetup('x', { subject: { text: 'hi' } })
    const buf = await lib.packSetups(lib.listSetups().map((s) => s.id))
    const text = Library.unpack(buf)
    expect(JSON.stringify(text)).not.toMatch(/sk-|apiKey|api_key|Bearer/i)
  })
  it('rejects files that are not setup files', () => {
    expect(() => Library.unpack(Buffer.from('nope'))).toThrow(/not a Lucent setup file/)
  })
  it('replace keeps the id and overwrites the contents', async () => {
    const lib = make()
    const s = lib.saveSetup('Camp', { subject: { text: 'old' } })
    const other = make()
    other.saveSetup('Camp', { subject: { text: 'new' } })
    const file = Library.unpack(await other.packSetups(other.listSetups().map((x) => x.id)))
    const r = await lib.importSetup(file, 'Camp', file.setups[0], { replaceId: s.id })
    expect(r.id).toBe(s.id)
    expect(lib.getSetup(s.id)!.parts.subject!.text).toBe('new')
    expect(lib.listSetups()).toHaveLength(1)
  })
})
