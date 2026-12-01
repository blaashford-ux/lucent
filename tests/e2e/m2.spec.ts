import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import sharp from 'sharp'
import { docToScreen, drag, invoke, launch, menu, newProject, noiseImage, rgba, setSize, shot, tempRoot } from './helpers'

type Gen = { id: string; files: string[]; rawFiles: string[]; prompt: string; status: string; request: { sent: { images: number; mask: boolean; markup: boolean; prompt: string }; placement: { x: number; y: number; w: number; h: number } } }
const gens = (page: import('@playwright/test').Page) => invoke<Gen[]>(page, 'gen:list', {})
const sel = (page: import('@playwright/test').Page) => page.getByTestId('selection-size')
/** Selection size read from the status bar. Dragging on a zoomed-out canvas is accurate to a couple of pixels. */
const selSize = async (page: import('@playwright/test').Page) => {
  const m = /Selection (\d+) × (\d+)/.exec(await sel(page).innerText())
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null
}
const near = (a: number, b: number, tol = 4) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol)

test('[S5][G6] M2: inpaint keeps every pixel outside the feathered selection byte-identical and applies style lock', async () => {
  const root = tempRoot()
  const src = await noiseImage(join(root, 'noise.png'), 1200, 800)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: src, LUCENT_TEST_DIALOG_FOLDER: join(root, 'out') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Inpaint')
  await menu(page, 'File', 'Open image…')
  await expect(page.getByTestId('image-size')).toHaveText('1200 × 800')

  // S5: no selection explains what to do instead of editing the whole image
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await expect(page.getByTestId('inpaint-hint')).toContainText('Select the area to change first')
  await expect(page.locator('#generate').locator('..')).toHaveAttribute('title', /Select the area to change first/)
  await shot(page, 'm2/inpaint-no-selection-1280x720')

  // rectangle select
  await page.keyboard.press('r')
  await drag(page, { x: 400, y: 300 }, { x: 700, y: 500 })
  await expect(sel(page)).toHaveText(/Selection \d+ × \d+/)
  const sz = (await selSize(page))!
  near(sz.w, 300); near(sz.h, 200)
  await page.locator('#f-subject').fill('a red scarf')
  await shot(page, 'm2/inpaint-selection-1280x720')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await shot(page, 'm2/inpaint-result-1280x720')

  // the request carried the mask, the style reference and the locked-style wording
  const g = (await gens(page))[0]
  expect(g.request.sent).toMatchObject({ images: 2, mask: true, markup: false })
  expect(g.prompt).toContain('Image 1: base canvas. Edit only the masked area.')
  expect(g.prompt).toContain('Image 2: style reference. Match rendering, not content.')
  expect(g.prompt).toContain('Subject: a red scarf')
  expect(g.prompt).toContain('Keep the face unchanged.')
  // crop = selection + 12px feather, then 35% padding each side
  const gw = sz.w + 24, gh = sz.h + 24
  expect(g.request.placement.w).toBe(gw + 2 * Math.ceil(gw * 0.35))
  expect(g.request.placement.h).toBe(gh + 2 * Math.ceil(gh * 0.35))

  // the mask sent to the model: transparent over the selection, opaque around it, same size as the request image
  {
    const proj = join(root, 'p', 'Inpaint')
    const maskFile = g.rawFiles.find((f) => f.endsWith('-mask.png'))!
    const inputFile = g.rawFiles.find((f) => f.endsWith('-input.png'))!
    const mk = await rgba(join(proj, maskFile)), inp = await rgba(join(proj, inputFile))
    expect([mk.w, mk.h]).toEqual([inp.w, inp.h])
    const a = (x: number, y: number) => mk.data[(y * mk.w + x) * 4 + 3]
    expect(a(Math.floor(mk.w / 2), Math.floor(mk.h / 2))).toBe(0) // centre of the selection
    expect(a(2, 2)).toBe(255) // context corner
    let clear = 0
    for (let i = 3; i < mk.data.length; i += 4) if (mk.data[i] === 0) clear++
    const share = clear / (mk.w * mk.h)
    expect(share).toBeGreaterThan(0.25) // selection is about 300x200 of a ~550x380 crop, roughly 29%
    expect(share).toBeLessThan(0.45)
  }
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(2)
  // selection survives the accept
  await expect(sel(page)).toHaveText(`Selection ${sz.w} × ${sz.h}`)

  // export and compare against the source, pixel by pixel
  const doc = await invoke<{ id: string }>(page, 'project:current').then(() => page.evaluate(() => (window as unknown as { __store: { getState: () => { doc: { id: string } } } }).__store.getState().doc.id))
  const out = await invoke<{ path: string }>(page, 'export:run', { documentId: doc, folder: join(root, 'out'), name: 'flat', format: 'png', quality: 100, width: 1200, height: 800, dpi: 72, background: '#ffffff', keepTransparency: true })
  const before = await rgba(src)
  const after = await rgba(out.path)
  let outsideDiff = 0, insideDiff = 0
  const margin = 40 // feather 12px reaches well inside this
  for (let y = 0; y < 800; y++) for (let x = 0; x < 1200; x++) {
    const i = (y * 1200 + x) * 4
    const differs = before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1] || before.data[i + 2] !== after.data[i + 2] || before.data[i + 3] !== after.data[i + 3]
    const inside = x >= 400 - margin - 4 && x < 700 + margin + 4 && y >= 300 - margin - 4 && y < 500 + margin + 4
    if (!inside && differs) outsideDiff++
    if (x >= 425 && x < 675 && y >= 325 && y < 475 && differs) insideDiff++
  }
  expect(outsideDiff).toBe(0) // byte-identical outside the feathered selection
  expect(insideDiff).toBeGreaterThan(250 * 150 * 0.9) // the edit really changed the inside
  await s.close()
})

test('M2: style text is inserted word for word and a new image keeps its locked style', async () => {
  const s = await launch()
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Style')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  const style = '  Gritty   painterly,\tmuted "earth" tones; warm rim light.'
  await page.locator('#f-style').fill(style)
  await page.locator('#f-subject').fill('a rider')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('#f-style')).toHaveAttribute('readonly', '')

  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.keyboard.press('r')
  await drag(page, { x: 300, y: 300 }, { x: 600, y: 600 })
  await page.locator('#f-style').evaluate((el) => el.blur())
  await page.locator('#f-subject').fill('a lantern')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  const g = (await gens(page))[0]
  expect(g.prompt).toContain(`Style: ${style}`) // word for word, whitespace included
  expect(g.request.sent.images).toBe(2)
  await s.close()
})

test('[S1][S2][S3][S4][S5] M2: selection tools, modifiers, brush size, undo, and survival across errors and mode changes', async () => {
  const root = tempRoot()
  // left half light, right half dark, so flood select has an edge to stop at
  const half = join(root, 'half.png')
  const buf = Buffer.alloc(800 * 600 * 3)
  for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) buf.fill(x < 400 ? 220 : 30, (y * 800 + x) * 3, (y * 800 + x) * 3 + 3)
  await sharp(buf, { raw: { width: 800, height: 600, channels: 3 } }).png().toFile(half)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: half } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Tools')
  await menu(page, 'File', 'Open image…')
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()

  // fill select stops at the edge
  await page.keyboard.press('f')
  const c = await docToScreen(page, 100, 100)
  await page.mouse.click(c.x, c.y)
  await expect(sel(page)).toHaveText('Selection 400 × 600')
  await page.keyboard.press('Control+z') // selections have their own undo steps (S4)
  await expect(sel(page)).toHaveText('Selection: none')
  await page.keyboard.press('Control+y')
  await expect(sel(page)).toHaveText('Selection 400 × 600')

  // invert, clear
  await page.keyboard.press('Control+Shift+i')
  await expect(sel(page)).toHaveText('Selection 400 × 600')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(sel(page)).toHaveText('Selection: none')

  // brush: size by typed value, [ and ], then paint; alt subtracts
  await page.getByLabel('Brush size value').fill('60')
  await page.getByLabel('Brush size value').press('Enter')
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('b')
  await page.keyboard.press(']')
  const size = Number(await page.getByLabel('Brush size', { exact: true }).inputValue())
  expect(size).toBeGreaterThan(60)
  await drag(page, { x: 200, y: 300 }, { x: 600, y: 300 }, 12)
  const w1 = await sel(page).innerText()
  expect(w1).toMatch(/Selection (\d+) × (\d+)/)
  // alt-drag erases the middle
  await drag(page, { x: 380, y: 300 }, { x: 420, y: 300 }, 4, ['Alt'])
  await shot(page, 'm2/brush-1280x720')
  // shift-drag resizes the brush instead of painting
  const before = Number(await page.getByLabel('Brush size', { exact: true }).inputValue())
  await drag(page, { x: 100, y: 100 }, { x: 200, y: 100 }, 5, ['Shift'])
  const after = Number(await page.getByLabel('Brush size', { exact: true }).inputValue())
  expect(after).toBeGreaterThan(before)
  await expect(sel(page)).toHaveText(w1.replace(/ × .*/, '') + ' × ' + w1.split(' × ')[1]) // unchanged by the shift-drag

  // grow and shrink
  const g0 = (await sel(page).innerText()).match(/(\d+) × (\d+)/)!
  await page.getByRole('button', { name: 'Grow', exact: true }).click()
  const g1 = (await sel(page).innerText()).match(/(\d+) × (\d+)/)!
  expect(Number(g1[1])).toBeGreaterThan(Number(g0[1]))
  await page.getByRole('button', { name: 'Shrink', exact: true }).click()
  expect((await sel(page).innerText()).match(/(\d+) × (\d+)/)![1]).toBe(g0[1])

  // survives an error and a mode change (S4)
  await page.locator('#f-subject').fill('x [[server]]')
  await page.locator('#generate').click()
  await expect(page.getByTestId('error-toast')).toBeVisible({ timeout: 15000 })
  await expect(sel(page)).toHaveText(`Selection ${g0[1]} × ${g0[2]}`)
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await expect(sel(page)).toHaveText(`Selection ${g0[1]} × ${g0[2]}`)
  await page.getByRole('button', { name: 'Dismiss' }).first().click()

  // lasso and polygon
  await page.keyboard.press('Control+Shift+a')
  await expect(sel(page)).toHaveText('Selection: none')
  await page.keyboard.press('l')
  const l1 = await docToScreen(page, 100, 100), l2 = await docToScreen(page, 300, 120), l3 = await docToScreen(page, 200, 300)
  await page.mouse.move(l1.x, l1.y); await page.mouse.down(); await page.mouse.move(l2.x, l2.y, { steps: 5 }); await page.mouse.move(l3.x, l3.y, { steps: 5 }); await page.mouse.up()
  await expect(sel(page)).toHaveText(/Selection \d+ × \d+/)
  await page.keyboard.press('Control+Shift+a')
  await page.getByRole('button', { name: 'Polygon', exact: true }).click()
  for (const [x, y] of [[500, 100], [700, 150], [650, 350], [520, 300]]) { const p = await docToScreen(page, x, y); await page.mouse.click(p.x, p.y) }
  await page.keyboard.press('Enter')
  await expect.poll(async () => { const z = await selSize(page); return z ? Math.abs(z.w - 200) <= 6 && Math.abs(z.h - 250) <= 6 : false }).toBe(true)

  // shift adds a second rectangle to the polygon selection
  await page.keyboard.press('r')
  await drag(page, { x: 50, y: 400 }, { x: 150, y: 500 }, 5, ['Shift'])
  await expect.poll(async () => { const z = await selSize(page); return z ? Math.abs(z.w - 650) <= 6 && Math.abs(z.h - 400) <= 6 : false }).toBe(true)
  await s.close()
})

test('[S1] M2: markup mode sends markup instead of a mask', async () => {
  const root = tempRoot()
  const src = await noiseImage(join(root, 'n.png'), 900, 600)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Markup')
  await menu(page, 'File', 'Open image…')
  await page.getByRole('button', { name: 'Markup', exact: true }).click()
  await expect(page.getByTestId('inpaint-hint')).toContainText('Draw circles or arrows')
  await page.getByRole('button', { name: 'Circle', exact: true }).click()
  await drag(page, { x: 300, y: 200 }, { x: 500, y: 350 }, 6)
  await page.getByRole('button', { name: 'Arrow', exact: true }).click()
  await drag(page, { x: 600, y: 100 }, { x: 520, y: 220 }, 6)
  await page.locator('#f-subject').fill('swap the object for a clay jug')
  await shot(page, 'm2/markup-1280x720')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 20000 })
  const g = (await gens(page))[0]
  expect(g.request.sent).toMatchObject({ markup: true, mask: false })
  expect(g.prompt).toContain('Follow the markup annotations')
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(2)
  // undo removes the accepted layer, not the generation record
  await page.keyboard.press('Control+z')
  await expect(page.locator('.layer')).toHaveCount(1)
  expect((await gens(page)).length).toBe(1)
  await s.close()
})

test('[C7] M2: painting stays smooth on a 3840 x 3840 image (C7)', async () => {
  const root = tempRoot()
  const big = join(root, 'big.png')
  await sharp({ create: { width: 3840, height: 3840, channels: 3, background: '#445566' } }).png().toFile(big)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: big } })
  const { page } = s
  await setSize(s.app, 1920, 1080)
  await newProject(page, 'Big')
  await menu(page, 'File', 'Open image…')
  await expect(page.getByTestId('image-size')).toHaveText('3840 × 3840')
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.keyboard.press('b')
  await page.getByLabel('Brush size value').fill('120')
  await page.getByLabel('Brush size value').press('Enter')
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('b')
  // measure frame gaps while painting a long stroke
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __run: boolean }
    w.__frames = []; w.__run = true
    let last = performance.now()
    const tick = (t: number) => { w.__frames.push(t - last); last = t; if (w.__run) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  const t0 = Date.now()
  const a = await docToScreen(page, 300, 300), b = await docToScreen(page, 3500, 3500)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  for (let i = 1; i <= 120; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 120, a.y + ((b.y - a.y) * i) / 120 + Math.sin(i / 4) * 40)
  await page.mouse.up()
  const elapsed = Date.now() - t0
  const frames = await page.evaluate(() => { const w = window as unknown as { __frames: number[]; __run: boolean }; w.__run = false; return w.__frames })
  const sorted = [...frames].sort((x, y) => x - y)
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0
  console.log(`C7: 120 stroke events in ${elapsed} ms (${(elapsed / 120).toFixed(1)} ms/event), frame gap p90 ${p90.toFixed(0)} ms over ${frames.length} frames`)
  expect(elapsed / 120).toBeLessThan(60) // each pointer move handled well under a frame budget on a software renderer
  expect(p90).toBeLessThan(250)
  await expect(sel(page)).toHaveText(/Selection \d+ × \d+/)
  // pan stays smooth too
  await page.keyboard.down('Space')
  const t1 = Date.now()
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  for (let i = 1; i <= 40; i++) await page.mouse.move(a.x + i * 5, a.y + i * 3)
  await page.mouse.up(); await page.keyboard.up('Space')
  console.log(`C7: 40 pan events in ${Date.now() - t1} ms`)
  await s.close()
})
