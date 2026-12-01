import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { invoke, launch, makeImage, newProject, setSize, shot, tempRoot } from './helpers'

type Asset = { id: string; version: number }
type Gen = { id: string; status: string; prompt: string; accepted: boolean; error: { code: string } | null; request: { sent: { images: number; mask: boolean }; scene: { refs: { key: string; assetId?: string; assetVersion?: number; label: string }[]; dropped: string[]; names: string[]; castIds: string[]; passIndex: number; passCount: number }; warnings: string[] } }
const gens = (page: Page) => invoke<Gen[]>(page, 'gen:list', {}).then((l) => [...l].reverse()) // oldest first
const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()

const TRAITS_A = 'Adult, mid-twenties. Auburn braid over left shoulder. Green eyes.'
const STYLE = '  Gritty painterly,   muted earth tones; warm rim light.'

async function seedLibrary(page: Page, root: string, extraViews = 0) {
  const colours = ['#a33', '#3a3', '#33a', '#aa3', '#3aa', '#a3a']
  const pic = async (n: number, w = 300, h = 450) => makeImage(join(root, `img${n}.png`), w, h)
  const mk = async (type: string, name: string, roles: string[], extra: Record<string, unknown> = {}) => {
    const a = await invoke<Asset>(page, 'lib:asset:create', { type, name })
    for (const [i, role] of roles.entries()) await invoke(page, 'lib:image:fromFile', { assetId: a.id, role, source: 'path', rel: await pic(i + 1) })
    if (Object.keys(extra).length) await invoke(page, 'lib:asset:update', { id: a.id, patch: extra })
    return (await invoke<Asset[]>(page, 'lib:assets', {})).find((x) => x.id === a.id)!
  }
  void colours
  const A = await mk('character', 'Character A', ['face', 'front', 'three_quarter', 'side', 'back'], { traits: TRAITS_A, neverChange: 'Scar side, eye colour.' })
  const B = await mk('character', 'Character B', ['face', 'front'], { traits: 'Old man, grey beard. Wool cloak.', neverChange: 'Beard length.' })
  const coat = await mk('clothing', 'Travel leathers', ['front'])
  const spear = await mk('equipment', 'Ash spear', ['main'], { extras: { placement: 'Held in the right hand' } })
  await invoke(page, 'lib:asset:update', { id: A.id, patch: { extras: { outfitId: coat.id, equipmentIds: [spear.id] } } })
  const plate = await mk('background', 'Mountain pass', ['plate'])
  let many: Asset | null = null
  if (extraViews) {
    many = await mk('character', 'Many views', ['face', 'front', 'three_quarter', 'side', 'back'], { traits: 'Has many views.' })
    for (let i = 0; i < extraViews; i++) await invoke(page, 'lib:image:fromFile', { assetId: many.id, role: `view_${i}`, label: `Extra ${i}`, source: 'path', rel: await pic(50 + i) })
  }
  return { A, B, coat, spear, plate, many }
}

test('[A5] M6: composer lists numbered references and the assembled prompt, runs one masked pass per character, keeps earlier passes on failure', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Scene')
  const lib = await seedLibrary(page, root)
  await nav(page, 'Scenes')
  await expect(page.getByTestId('scene-empty')).toBeVisible() // empty state says what to do
  await expect(page.getByTestId('scene-no-canvas')).toContainText('no canvas yet')
  await expect(page.locator('#generate-scene').locator('..')).toHaveAttribute('title', /Add at least one character/)
  await shot(page, 'm6/scenes-empty-1280x720')

  // canvas from the background plate
  await page.getByRole('button', { name: 'Use “Mountain pass” as the canvas' }).click()
  await expect(page.getByTestId('scene-canvas')).toBeVisible()

  // add two characters, say what they are doing
  for (const n of ['Character A', 'Character B']) { await page.getByRole('button', { name: 'Add character' }).click(); await page.getByRole('button', { name: `Add ${n}` }).click() }
  await expect(page.getByTestId('scene-member')).toHaveCount(2)
  await expect(page.getByTestId('scene-area')).toHaveCount(2)
  await page.getByTestId('scene-member').first().getByRole('button').first().click()
  await page.getByLabel('Action').fill('Stands watch on the ridge.')
  await page.getByTestId('scene-member').nth(1).getByRole('button').first().click()
  await page.getByLabel('Action').fill('Kneels by the fire.')
  await page.locator('#sc-style').fill(STYLE)
  await page.locator('#sc-subject').fill('Two travellers making camp, wary.')
  await page.locator('#sc-bg').fill('A mountain pass at dusk.')
  await expect(page.getByTestId('pass-count')).toHaveText('2 characters, 2 requests.')
  await expect(page.getByTestId('pass-title')).toContainText('Pass 1 of 2')

  // references are numbered with roles; the prompt is shown before sending
  const lines = page.getByTestId('ref-line')
  await expect(lines.first()).toHaveText('3. Character A, Face')
  await expect(page.getByTestId('assembled-prompt')).toContainText('Image 3: Character A, face. Keep identity exactly.')
  await expect(page.getByTestId('assembled-prompt')).toContainText('Image 4: Character A, full body. Keep proportions.')
  await expect(page.getByTestId('assembled-prompt')).toContainText('Character A outfit. Copy cut, colour and details.')
  await expect(page.getByTestId('assembled-prompt')).toContainText('Character A equipment. Held in the right hand.')
  await expect(page.getByTestId('assembled-prompt')).toContainText(`Style: ${STYLE}`)
  await expect(page.getByTestId('assembled-prompt')).toContainText(`Subject: Character A: ${TRAITS_A} Stands watch on the ridge.`)
  await expect(page.getByTestId('assembled-prompt')).toContainText('Do not change: Scar side, eye colour.')
  await expect(page.getByTestId('assembled-prompt')).not.toContainText('Character B')
  await page.getByRole('button', { name: 'Next pass' }).click()
  await expect(page.getByTestId('assembled-prompt')).toContainText('Character B: Old man, grey beard. Wool cloak. Kneels by the fire.')
  await expect(page.getByTestId('assembled-prompt')).not.toContainText('Character A:')
  await page.getByRole('button', { name: 'Previous pass' }).click()
  await page.getByRole('button', { name: 'View full request' }).click()
  await expect(page.getByTestId('full-request')).toContainText('"endpoint": "POST /v1/images/edits"')
  await page.keyboard.press('Escape')
  await shot(page, 'm6/scenes-composed-1280x720')

  // combined mode is a single pass with both characters
  await page.getByRole('button', { name: 'Combined', exact: true }).click()
  await expect(page.getByTestId('pass-count')).toHaveText('2 characters, 1 request.')
  await expect(page.getByTestId('assembled-prompt')).toContainText('Character B:')
  await page.getByRole('button', { name: 'One per character' }).click()

  // run: B's pass is blocked by moderation, A's earlier pass is kept (A5)
  await page.getByTestId('scene-member').nth(1).getByLabel('Action').fill('Kneels by the fire. [[moderation]]')
  await page.locator('#generate-scene').click()
  await expect(page.locator('[data-testid=pass-status][data-state=done]')).toHaveCount(1, { timeout: 30000 })
  await expect(page.locator('[data-testid=pass-status][data-state=failed]')).toHaveCount(1, { timeout: 30000 })
  await expect(page.getByTestId('error-toast')).toContainText('content filter')
  await page.getByTestId('error-toast').getByRole('button', { name: 'Dismiss' }).click()
  expect(await store<number>(page, '(s) => s.doc.layers.length')).toBe(2) // plate + A
  let all = await gens(page)
  expect(all).toHaveLength(2)
  expect(all[0].status).toBe('done'); expect(all[1].status).toBe('failed'); expect(all[1].error!.code).toBe('moderation_blocked')

  // fix B's action and retry only that pass
  await page.getByTestId('scene-member').nth(1).getByLabel('Action').fill('Kneels by the fire.')
  await page.getByTestId('scene-member').nth(1).getByRole('button', { name: 'Regenerate' }).click()
  await expect(page.locator('[data-testid=pass-status][data-state=done]')).toHaveCount(2, { timeout: 30000 })
  expect(await store<number>(page, '(s) => s.doc.layers.length')).toBe(3) // plate, A, B: A was not regenerated
  all = await gens(page)
  const [a1, , b2] = all
  expect(a1.request.scene.names).toEqual(['Character A'])
  expect(b2.request.scene.names).toEqual(['Character B'])
  // per-character passes: each masked, each with only its own references, base canvas + style reference first
  expect(a1.request.sent.mask).toBe(true)
  expect(a1.prompt).toContain('Image 1: base canvas. Edit only the masked area.')
  expect(a1.prompt).toContain('Image 2: style reference. Match rendering, not content.')
  expect(a1.request.scene.refs.every((r) => !/Character B/.test(r.label))).toBe(true)
  expect(b2.request.scene.refs.every((r) => !/Character A/.test(r.label))).toBe(true)
  // the style locked at the first render is inserted word for word in every pass after it
  expect(a1.prompt).toContain(`Style: ${STYLE}`)
  expect(b2.prompt).toContain(`Style: ${STYLE}`)
  // asset versions are recorded, and the project keeps its own copy of every reference
  const nowA = (await invoke<(Asset & { id: string })[]>(page, 'lib:assets', {})).find((x) => x.id === lib.A.id)!
  expect(a1.request.scene.refs.find((r) => r.assetId === lib.A.id)!.assetVersion).toBe(nowA.version)
  for (const r of a1.request.scene.refs) { expect(r.key).toMatch(/^p:refs\//); expect(existsSync(join(s.projects, 'Scene', r.key.slice(2)))).toBe(true) }
  // layers go back to front, named after their characters, tagged with the cast member
  expect(await store<string[]>(page, '(s) => s.doc.layers.map((l) => l.name)')).toEqual(['Mountain pass', 'Character A', 'Character B'])
  expect(await store<boolean[]>(page, '(s) => s.doc.layers.map((l) => !!l.castId)')).toEqual([false, true, true])

  // regenerate one character at a time: its old layer is hidden, the others stay
  await page.getByTestId('scene-member').first().getByRole('button').first().click()
  await page.getByTestId('scene-member').first().getByRole('button', { name: 'Regenerate' }).click()
  await expect.poll(async () => (await gens(page)).length).toBe(3)
  await expect.poll(async () => store<number>(page, '(s) => s.doc.layers.length')).toBe(4)
  expect(await store<boolean[]>(page, '(s) => s.doc.layers.map((l) => l.visible)')).toEqual([true, false, true, true])
  await page.keyboard.press('Control+z')
  await page.getByTestId('canvas').count()

  // the compare view can flip between a result and its references
  await nav(page, 'Editor')
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.getByLabel('Left version')).toContainText('reference: Character A, Face')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await s.close()
})

test('M6: two characters hold identity and the locked style across five scenes, and over-long reference lists drop extra views first', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Five')
  const lib = await seedLibrary(page, root, 14)
  await nav(page, 'Scenes')

  const scenes = ['a camp at dusk', 'crossing a stream', 'a snowy pass', 'inside a tent', 'a market square']
  for (const [i, subject] of scenes.entries()) {
    if (i > 0) { await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click() }
    await nav(page, 'Scenes')
    await page.getByRole('button', { name: 'Use “Mountain pass” as the canvas' }).click()
    await expect(page.getByTestId('scene-canvas')).toBeVisible() // the plate is the canvas now
    await page.waitForTimeout(400) // let the new image finish loading its settings before typing into them
    if (i === 0) {
      for (const n of ['Character A', 'Character B']) { await page.getByRole('button', { name: 'Add character' }).click(); await page.getByRole('button', { name: `Add ${n}` }).click() }
      await page.getByTestId('scene-member').first().getByRole('button').first().click()
      await page.getByLabel('Action').fill('Watches.')
    }
    await page.locator('#sc-style').fill(STYLE)
    await page.locator('#sc-subject').fill(`Two travellers, ${subject}.`)
    await page.locator('#generate-scene').click()
    await expect.poll(async () => (await gens(page)).filter((g) => g.status === 'done').length, { timeout: 60000 }).toBe((i + 1) * 2)
    await expect(page.locator('#generate-scene')).toBeEnabled({ timeout: 30000 })
    expect(await store<boolean>(page, '(s) => s.scene.running')).toBe(false)
    expect(await store<string>(page, '(s) => s.doc.style')).toBe(STYLE) // locked exactly as typed, never doubled
  }
  const all = await gens(page)
  expect(all).toHaveLength(10)
  // the style is word for word in all ten requests
  for (const g of all) expect(g.prompt).toContain(`Style: ${STYLE}`)
  // every scene starts from the SAME approved references (not the last output): same assets and versions each time
  const sig = (g: Gen) => JSON.stringify(g.request.scene.refs.map((r) => [r.assetId, r.assetVersion, r.label]))
  const forA = all.filter((g) => g.request.scene.names[0] === 'Character A'), forB = all.filter((g) => g.request.scene.names[0] === 'Character B')
  expect(forA).toHaveLength(5); expect(forB).toHaveLength(5)
  expect(new Set(forA.map(sig)).size).toBe(1)
  expect(new Set(forB.map(sig)).size).toBe(1)
  for (const g of all) expect(g.prompt).toMatch(/Subject: Character [AB]: /)
  expect(all.every((g) => g.request.scene.refs.every((r) => r.key.startsWith('p:refs/')))).toBe(true)
  await shot(page, 'm6/scenes-done-1280x720')

  // a character with 19 views: at most 16 images go out, extra views are dropped first, and the list says what was left out
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await nav(page, 'Scenes')
  await page.getByRole('button', { name: 'Use “Mountain pass” as the canvas' }).click()
  await page.getByTestId('scene-member').first().getByRole('button').first().click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await page.getByTestId('scene-member').first().getByRole('button').first().click()
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByTestId('scene-member')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add character' }).click()
  await page.getByRole('button', { name: 'Add Many views' }).click()
  await expect(page.getByTestId('dropped')).toContainText('Left out:')
  await expect(page.getByTestId('pass-title')).toContainText('references 16 of 16')
  const droppedText = await page.getByTestId('dropped').innerText()
  expect(droppedText).not.toMatch(/, (face|front)\b/i) // primary views survive
  await page.locator('#generate-scene').click()
  await expect.poll(async () => (await gens(page)).length).toBe(11)
  await expect.poll(async () => (await gens(page)).at(-1)!.status).toBe('done')
  const last = (await gens(page)).at(-1)!
  expect(last.request.sent.images).toBeLessThanOrEqual(16)
  expect(last.request.scene.dropped.length).toBeGreaterThan(0)
  expect(last.request.warnings.join(' ')).toContain('Over the 16-image limit')
  void lib

  // fix a failed trait with a targeted inpaint: the character's area is selected and their references are attached
  await page.getByTestId('scene-member').first().getByRole('button').first().click()
  await page.getByTestId('scene-member').first().getByRole('button', { name: 'Fix with inpaint' }).click()
  await expect(page.locator('#f-subject')).toHaveValue('Fix Many views: ')
  await expect(page.getByTestId('selection-size')).toHaveText(/Selection \d+ × \d+/)
  await expect(page.getByTestId('ref-thumb').first()).toBeVisible()
  expect(await store<string>(page, '(s) => s.form.mode')).toBe('inpaint')
  await s.close()
})
