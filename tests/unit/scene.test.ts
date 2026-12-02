import { describe, expect, it } from 'vitest'
import type { Asset, AssetImage, AssetType } from '@core/library'
import { areaMask, assemblePassPrompt, defaultArea, growArea, sceneFeather, memberRefs, memberSubject, numberLines, passRequestSize, planScenePasses } from '@core/scene'
import { bounds } from '@core/mask'
import type { CastMember } from '@core/setup'

let n = 0
const img = (assetId: string, role: string, label = ''): AssetImage => ({ id: `i${n++}`, assetId, role, file: `files/${assetId}/${role}.png`, label, primary: true, createdAt: 1 })
const asset = (id: string, type: AssetType, name: string, roles: string[], extra: Partial<Asset> = {}): Asset => ({
  id, type, name, traits: '', neverChange: '', extras: {}, version: 2, createdAt: 1, updatedAt: 1, images: roles.map((r) => img(id, r)), ...extra
})
const full = ['face', 'front', 'three_quarter', 'side', 'back']
const A = asset('A', 'character', 'Character A', full, { traits: 'Adult, mid-twenties. Auburn braid.', neverChange: 'Scar side, eye colour.' })
const B = asset('B', 'character', 'Character B', ['face', 'front'], { traits: 'Old man, grey beard' })
const coat = asset('coat', 'clothing', 'Travel leathers', ['front'])
const spear = asset('spear', 'equipment', 'Ash spear', ['main'], { extras: { placement: 'Held in the right hand', scale: 'Taller than the character' } })
const assets = [A, B, coat, spear]
const mA: CastMember = { id: 'ma', assetId: 'A', assetVersion: 2, name: 'Character A', outfitId: 'coat', equipmentIds: ['spear'], action: 'Stands watch on the ridge.' }
const mB: CastMember = { id: 'mb', assetId: 'B', assetVersion: 1, name: 'Character B', equipmentIds: [], action: 'Kneels by the fire.' }

describe('memberRefs', () => {
  it('names the role of each reference like the composer mockup', () => {
    const roles = memberRefs(mA, 0, assets).sort((a, b) => a.priority - b.priority).map((r) => r.role)
    expect(roles[0]).toBe('Character A, face. Keep identity exactly.')
    expect(roles[1]).toBe('Character A, full body. Keep proportions.')
    expect(roles).toContain('Character A outfit. Copy cut, colour and details.')
    expect(roles).toContain('Character A equipment. Held in the right hand. Taller than the character.')
  })
  it('records the asset and version of every reference', () => {
    const r = memberRefs(mA, 0, assets).find((x) => x.assetId === 'coat')!
    expect(r.assetVersion).toBe(2)
  })
  it('a character that is no longer in the library contributes nothing', () => {
    expect(memberRefs({ ...mA, assetId: 'gone' }, 0, assets)).toEqual([])
  })
})

describe('subject', () => {
  it('sends fixed traits word for word, then the action', () => {
    expect(memberSubject(mA, assets)).toBe('Character A: Adult, mid-twenties. Auburn braid. Stands watch on the ridge.')
  })
})

describe('planScenePasses', () => {
  const base = { assets, background: 'A mountain pass at dusk.', sceneSubject: 'Wary.', hasStyleRef: true }
  it('two characters default to one masked pass each, with only their own references', () => {
    const p = planScenePasses({ ...base, members: [mA, mB], mode: 'per-character' })
    expect(p).toHaveLength(2)
    expect(p[0].refs.every((r) => r.castId === 'ma')).toBe(true)
    expect(p[1].refs.every((r) => r.castId === 'mb')).toBe(true)
    expect(p[0].subject).toContain('Character A: Adult')
    expect(p[0].subject).not.toContain('Character B')
    expect(p[0].neverChange).toEqual(['Scar side', 'eye colour'])
  })
  it('combined mode is a single pass with both characters', () => {
    const p = planScenePasses({ ...base, members: [mA, mB], mode: 'combined' })
    expect(p).toHaveLength(1)
    expect(new Set(p[0].refs.map((r) => r.castId))).toEqual(new Set(['ma', 'mb']))
    expect(p[0].subject).toContain('Character A:')
    expect(p[0].subject).toContain('Character B:')
  })
  it('one character is always one pass', () => {
    expect(planScenePasses({ ...base, members: [mA], mode: 'per-character' })).toHaveLength(1)
  })
  it('stays within 16 images, dropping extra views before primary ones, and says what was dropped', () => {
    const many = asset('M', 'character', 'Many', [...full, ...Array.from({ length: 14 }, (_, i) => `view_${i}`)], { traits: 'x' })
    const m: CastMember = { id: 'mm', assetId: 'M', assetVersion: 1, name: 'Many', equipmentIds: [], action: '' }
    const [pass] = planScenePasses({ ...base, assets: [many], members: [m], mode: 'per-character' })
    expect(pass.refs.length + 2).toBeLessThanOrEqual(16) // base canvas and style reference count too
    expect(pass.refs.length).toBe(14)
    expect(pass.dropped.length).toBe(5)
    const keptRoles = pass.refs.map((r) => r.label)
    expect(keptRoles.some((l) => /face/i.test(l))).toBe(true)
    expect(keptRoles.some((l) => /front/i.test(l))).toBe(true)
    expect(pass.dropped.every((d) => !/face|front/i.test(d.label))).toBe(true) // primary views survive
  })
  it('the user\'s own references are dropped before character views', () => {
    const extras = Array.from({ length: 20 }, (_, i) => ({ key: `p:refs/r${i}.png`, role: 'reference', label: `r${i}`, priority: 0 }))
    const [pass] = planScenePasses({ ...base, members: [mA], mode: 'per-character', extraRefs: extras })
    expect(pass.refs.filter((r) => r.castId === 'ma').length).toBe(memberRefs(mA, 0, assets).length)
    expect(pass.dropped.every((d) => d.key.startsWith('p:'))).toBe(true)
  })
})

describe('numbering and prompt', () => {
  it('numbers the base canvas, the style reference, then each reference', () => {
    const [pass] = planScenePasses({ assets, members: [mA], mode: 'per-character', background: '', sceneSubject: '', hasStyleRef: true })
    const nl = numberLines(pass.refs, true)
    expect(nl.lines[0]).toBe('Image 1: base canvas. Edit only the masked area.')
    expect(nl.lines[1]).toBe('Image 2: style reference. Match rendering, not content.')
    expect(nl.lines[2]).toMatch(/^Image 3: Character A, face/)
    expect(nl.numbers[0]).toBe(3)
    expect(numberLines(pass.refs, false).lines[1]).toMatch(/^Image 2: Character A, face/)
  })
  it('assembles the prompt with the locked style word for word', () => {
    const [pass] = planScenePasses({ assets, members: [mA], mode: 'per-character', background: '', sceneSubject: '', hasStyleRef: true })
    const style = '  Gritty   painterly, "muted"  tones.'
    const prompt = assemblePassPrompt(pass, style, true)
    expect(prompt).toContain(`Style: ${style}`)
    expect(prompt).toContain('Subject: Character A: Adult, mid-twenties. Auburn braid. Stands watch on the ridge.')
    expect(prompt).toContain('Do not change: Scar side, eye colour.')
    expect(prompt).toContain('No text or watermarks.')
    expect(prompt.indexOf('Image 1:')).toBeLessThan(prompt.indexOf('Style:'))
  })
})

describe('areas', () => {
  it('default areas do not start on top of each other', () => {
    const a = defaultArea(0, 2), b = defaultArea(1, 2)
    expect(a.x + a.w).toBeLessThanOrEqual(b.x + 1e-9)
  })
  it('an area makes a rounded-rectangle mask inside its box', () => {
    const m = areaMask({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 400, 200)
    const b = bounds(m)!
    expect(b.x).toBeGreaterThanOrEqual(99); expect(b.x).toBeLessThanOrEqual(101)
    expect(b.w).toBeGreaterThanOrEqual(198); expect(b.w).toBeLessThanOrEqual(202)
    expect(m.data[100 * 400 + 200]).toBe(255) // centre
    expect(m.data[55 * 400 + 105]).toBe(255) // near a corner is kept, so heads and feet are not clipped
    expect(m.data[50 * 400 + 100]).toBe(0) // the very corner is rounded off
  })
  it('gives a figure room beyond the painted area without leaving the canvas', () => {
    const g = growArea({ x: 0.4, y: 0.04, w: 0.2, h: 0.94 })
    expect(g.x).toBeCloseTo(0.384); expect(g.w).toBeCloseTo(0.232)
    expect(g.y).toBeGreaterThanOrEqual(0); expect(g.y + g.h).toBeLessThanOrEqual(1)
  })
  it('the default area is tall enough for a standing figure', () => expect(defaultArea(0, 1).h).toBeGreaterThan(0.9))
  it('widens the edge fade on large areas but never narrows the chosen feather', () => {
    expect(sceneFeather([{ x: 0, y: 0, w: 0.5, h: 1 }], 2000, 1000, 12)).toBe(40)
    expect(sceneFeather([{ x: 0, y: 0, w: 0.1, h: 0.1 }], 1000, 1000, 12)).toBe(12)
  })
  it('every pass asks for the whole figure, blended into the picture', () => {
    const [p] = planScenePasses({ members: [], mode: 'combined', assets: [], background: '', sceneSubject: 'x', hasStyleRef: false })
    expect(assemblePassPrompt(p, '', false)).toMatch(/head to feet[\s\S]*contact shadows/)
  })
  it('estimates the crop each pass would send', () => {
    const s = passRequestSize([{ x: 0.4, y: 0.2, w: 0.2, h: 0.6 }], 2000, 1000)
    expect(s.w).toBeGreaterThan(400)
    expect(s.h).toBeLessThanOrEqual(1000)
  })
})
