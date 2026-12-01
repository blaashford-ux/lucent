import { describe, expect, it } from 'vitest'
import { applySetup, describeParts, isPromptOnly, mergeSetups, nonEmptyParts, partSummary, pick, previewChanges, type SetupData } from '@core/setup'
import { paramsForPreset } from '@core/config'

const base: SetupData = {
  style: { text: 'Old style.', refs: [] },
  subject: { text: 'A fox.' },
  background: { text: 'A field.' },
  keep: { chips: ['Face'], refs: ['refs/a.png'] },
  cast: { members: [{ id: 'm1', assetId: 'A', assetVersion: 1, name: 'Alice', equipmentIds: [], action: 'waves' }], mode: 'per-character' },
  generation: { preset: 'edit', params: paramsForPreset('edit') },
  size: { width: 1024, height: 1024, dpi: 300, format: 'png', transparency: false }
}
const setup: SetupData = {
  style: { text: 'Gritty painterly.', refs: ['s/x.png'] },
  subject: { text: 'Two travellers.' },
  background: { text: 'A mountain pass.', assetId: 'PLATE' },
  cast: { members: [{ id: 'z', assetId: 'B', assetVersion: 2, name: 'Bob', outfitId: 'OUT', equipmentIds: ['EQ'], action: 'stands' }], mode: 'combined' },
  size: { width: 1920, height: 1080, dpi: 300, format: 'png', transparency: false }
}
const all = (apply = true) => Object.fromEntries(['style', 'subject', 'background', 'keep', 'cast', 'generation', 'size'].map((p) => [p, { apply, mode: 'replace' as const }]))
const ctx = { styleLocked: false, allowStyle: false }

describe('describe and pick', () => {
  it('summarises like the mockups', () => {
    expect(describeParts(setup)).toBe('Style, subject, background, cast (1), size')
    expect(describeParts({ subject: { text: 'x' } })).toBe('Subject prompt')
    expect(describeParts({})).toBe('Empty')
  })
  it('a saved prompt is a setup holding only one text part', () => {
    expect(isPromptOnly({ subject: { text: 'x' } })).toBe(true)
    expect(isPromptOnly(setup)).toBe(false)
  })
  it('non-empty parts start ticked', () => {
    const d: SetupData = { style: { text: '', refs: [] }, subject: { text: 'x' }, keep: { chips: [], refs: [] }, cast: { members: [], mode: 'per-character' }, size: base.size }
    expect(nonEmptyParts(d)).toEqual(['subject', 'size'])
  })
  it('pick keeps only ticked parts', () => {
    expect(Object.keys(pick(base, ['style', 'size']))).toEqual(['style', 'size'])
  })
  it('summaries name the values', () => {
    expect(partSummary(setup, 'size')).toBe('1920 × 1080, 300 DPI, PNG')
    expect(partSummary(base, 'generation')).toContain('Edit preset, Sunburst, medium')
  })
})

describe('applySetup', () => {
  it('changes only the ticked parts', () => {
    const r = applySetup(base, setup, { subject: { apply: true, mode: 'replace' } }, ctx)
    expect(r.applied).toEqual(['subject'])
    expect(r.next.subject!.text).toBe('Two travellers.')
    expect(r.next.style).toEqual(base.style)
    expect(r.next.size).toEqual(base.size)
  })
  it('text can replace or append; references and cast can replace or add', () => {
    const rep = applySetup(base, setup, { background: { apply: true, mode: 'replace' } }, ctx)
    expect(rep.next.background!.text).toBe('A mountain pass.')
    const app = applySetup(base, setup, { background: { apply: true, mode: 'append' }, subject: { apply: true, mode: 'append' }, cast: { apply: true, mode: 'add' } }, ctx)
    expect(app.next.background!.text).toBe('A field.\nA mountain pass.')
    expect(app.next.subject!.text).toBe('A fox.\nTwo travellers.')
    expect(app.next.cast!.members.map((m) => m.name)).toEqual(['Alice', 'Bob'])
    expect(app.next.cast!.members[1].id).not.toBe('z') // added members get fresh ids
    const keep = applySetup(base, { keep: { chips: ['Pose'], refs: ['refs/b.png'] } }, { keep: { apply: true, mode: 'add' } }, ctx)
    expect(keep.next.keep).toEqual({ chips: ['Face', 'Pose'], refs: ['refs/a.png', 'refs/b.png'] })
    const keepRep = applySetup(base, { keep: { chips: ['Pose'], refs: [] } }, { keep: { apply: true, mode: 'replace' } }, ctx)
    expect(keepRep.next.keep).toEqual({ chips: ['Pose'], refs: [] })
  })
  it('never mutates the current snapshot', () => {
    const before = structuredClone(base)
    applySetup(base, setup, all(), ctx)
    expect(base).toEqual(before)
  })
  it('a locked style is not replaced without a deliberate unlock (P5)', () => {
    const locked = applySetup(base, setup, all(), { styleLocked: true, allowStyle: false })
    expect(locked.next.style).toEqual(base.style)
    expect(locked.skipped).toEqual([{ part: 'style', reason: expect.stringContaining('locked') }])
    expect(locked.applied).toContain('subject') // the rest still applies
    const unlocked = applySetup(base, setup, all(), { styleLocked: true, allowStyle: true })
    expect(unlocked.next.style!.text).toBe('Gritty painterly.')
  })
  it('missing items are named and everything else still applies (P10)', () => {
    const r = applySetup(base, setup, all(), { ...ctx, assetExists: (id) => id === 'B', fileExists: (f) => f !== 's/x.png', assetName: () => 'Mountain plate' })
    expect(r.missing).toEqual(expect.arrayContaining(['style reference x.png', 'background plate “Mountain plate”', 'outfit for Bob'.replace('outfit', 'outfit'), 'equipment for Bob']))
    expect(r.next.background!.text).toBe('A mountain pass.') // text still applied
    expect(r.next.background!.assetId).toBeUndefined() // plate dropped
    expect(r.next.cast!.members[0].outfitId).toBeUndefined()
    expect(r.next.size!.width).toBe(1920)
    const gone = applySetup(base, setup, { cast: { apply: true, mode: 'replace' } }, { ...ctx, assetExists: () => false })
    expect(gone.missing).toContain('character Bob')
    expect(gone.next.cast!.members).toHaveLength(0)
  })
  it('preview lists what would change', () => {
    const r = applySetup(base, setup, { subject: { apply: true, mode: 'replace' }, size: { apply: true, mode: 'replace' } }, ctx)
    const ch = previewChanges(base, r)
    expect(ch.map((c) => c.part)).toEqual(['subject', 'size'])
    expect(ch[0]).toMatchObject({ before: 'A fox.', after: 'Two travellers.', changed: true })
    expect(previewChanges(base, applySetup(base, { size: base.size }, { size: { apply: true, mode: 'replace' } }, ctx))[0].changed).toBe(false)
  })
})

describe('mergeSetups', () => {
  it('later setups win per part and say where each part came from', () => {
    const m = mergeSetups([
      { name: 'Gritty', parts: { style: { text: 'Gritty.', refs: [] } } },
      { name: 'Camp', parts: { style: { text: 'Camp style.', refs: [] }, background: { text: 'Pass.' }, size: setup.size } },
      { name: 'Wary', parts: { subject: { text: 'Two travellers.' } } }
    ])
    expect(m.data.style!.text).toBe('Camp style.')
    expect(m.from).toEqual({ style: 'Camp', background: 'Camp', size: 'Camp', subject: 'Wary' })
    expect(m.data.subject!.text).toBe('Two travellers.')
  })
  it('order matters', () => {
    const a = { name: 'A', parts: { subject: { text: 'a' } } }, b = { name: 'B', parts: { subject: { text: 'b' } } }
    expect(mergeSetups([a, b]).data.subject!.text).toBe('b')
    expect(mergeSetups([b, a]).data.subject!.text).toBe('a')
  })
})
