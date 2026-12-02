import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import sharp from 'sharp'
import { docToScreen, drag, invoke, launch, menu, newProject, rgba, setSize, shot, tempRoot } from './helpers'
import type { Page } from '@playwright/test'

type Gen = { id: string; files: string[]; prompt: string; mode: string; request: { plan?: { tiles: number; sides: string[] }; expandResult?: { w: number; h: number; ox: number; oy: number }; sent: { passes?: number; images?: number } } }
const gens = (page: Page) => invoke<Gen[]>(page, 'gen:list', {})
const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>

/**
 * Test pictures that are exactly linear gradients, so a competent model (the mock fits and extends the plane)
 * can continue them perfectly. Any error in the result is then Lucent's tiling or compositing, not the model.
 */
const surface = (kind: 'horizontal' | 'vertical' | 'diagonal', x: number, y: number, w: number, h: number): [number, number, number] => {
  const u = (x - w / 2) / w, v = (y - h / 2) / h // about -0.5..0.5 inside the picture
  if (kind === 'horizontal') return [128 + 60 * u, 130 + 40 * v, 130 - 50 * u]
  if (kind === 'vertical') return [140 - 60 * v, 120 + 40 * u, 110 + 60 * v]
  return [128 + 40 * (u + v), 130 - 35 * (u + v), 120 + 45 * (u - v)]
}
async function testImage(file: string, kind: 'horizontal' | 'vertical' | 'diagonal', w: number, h: number) {
  const buf = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = surface(kind, x, y, w, h); buf[(y * w + x) * 3] = c[0]; buf[(y * w + x) * 3 + 1] = c[1]; buf[(y * w + x) * 3 + 2] = c[2] }
  await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file)
  return file
}

/** Largest step between neighbouring pixels (luma). A seam shows up as a step far above the image's own gradient. */
function maxStep(img: { data: Buffer; w: number; h: number }) {
  const l = (i: number) => 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
  let m = 0
  let at = ''
  for (let y = 0; y < img.h - 1; y++) for (let x = 0; x < img.w - 1; x++) {
    const i = (y * img.w + x) * 4
    const d = Math.max(Math.abs(l(i) - l(i + 4)), Math.abs(l(i) - l(i + img.w * 4)))
    if (d > m) { m = d; at = `${x},${y}` }
  }
  ;(maxStep as unknown as { at: string }).at = at
  return m
}

async function setTarget(page: Page, w: number, h: number) {
  await page.getByLabel('Target width').fill(String(w))
  await page.getByLabel('Target width').press('Enter')
  await page.getByLabel('Target height').fill(String(h))
  await page.getByLabel('Target height').press('Enter')
}

async function setTile(page: Page, n: number) {
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  await page.getByLabel('Outpaint tile size').fill(String(n))
  await page.getByLabel('Outpaint tile size').press('Enter')
  await page.getByRole('button', { name: 'Done' }).click()
}

for (const [kind, w, h] of [['horizontal', 640, 480], ['vertical', 700, 500], ['diagonal', 600, 600]] as const) {
  test(`M4: ${kind} image expands to an exact typed size with no visible seam`, async () => {
    const root = tempRoot()
    const src = await testImage(join(root, `${kind}.png`), kind, w, h)
    const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: src, LUCENT_TEST_DIALOG_FOLDER: join(root, 'out') } })
    const { page } = s
    await setSize(s.app, 1280, 720)
    await newProject(page, 'Out')
    await menu(page, 'File', 'Open image…')
    await page.getByRole('button', { name: 'Outpaint', exact: true }).click()
    await expect(page.getByTestId('outpaint-fields')).toBeVisible()
    await expect(page.locator('#generate')).toContainText('Expand')
    await setTile(page, 512) // several passes per side
    // with no subject: natural continuation
    const tw = 1500, th = 800
    await setTarget(page, tw, th)
    await expect(page.getByTestId('passes')).toContainText('passes')
    await shot(page, `m4/${kind}-preview-1280x720`)
    await page.locator('#generate').click()
    await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 60000 })
    const g = (await gens(page))[0]
    expect(g.mode).toBe('outpaint')
    expect(g.request.plan!.tiles).toBeGreaterThanOrEqual(4)
    expect(g.request.sent.images).toBe(1) // the canvas only: a whole-picture style reference makes the model copy the subjects
    expect(g.prompt).toContain('Continue the image naturally beyond its edges')
    expect(g.prompt).not.toContain('Subject:')
    await shot(page, `m4/${kind}-result-1280x720`)
    await page.getByRole('button', { name: 'Accept', exact: true }).click()

    // exact typed size
    await expect(page.getByTestId('image-size')).toHaveText(`${tw} × ${th}`)
    const docId = await store<string>(page, '(s) => s.doc.id')
    const out = await invoke<{ path: string }>(page, 'export:run', { documentId: docId, folder: join(root, 'out'), name: 'flat', format: 'png', quality: 100, width: tw, height: th, dpi: 72, background: '#fff', keepTransparency: true })
    const meta = await sharp(out.path).metadata()
    expect([meta.width, meta.height]).toEqual([tw, th])
    const after = await rgba(out.path)

    // no seam: no step anywhere beyond the source image's own largest step (plus a little for rounding)
    const before = await rgba(src)
    // compare with the ground truth over the whole canvas: the picture continued perfectly, so any error is ours
    {
      const er0 = g.request.expandResult!
      let worst = 0, sum = 0
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const truth = surface(kind, x - er0.ox, y - er0.oy, w, h)
        for (let c = 0; c < 3; c++) { const d = Math.abs(after.data[(y * tw + x) * 4 + c] - Math.max(0, Math.min(255, truth[c]))); worst = Math.max(worst, d); sum += d }
      }
      console.log(`M4 ${kind}: worst error vs ground truth ${worst.toFixed(1)}, mean ${(sum / (tw * th * 3)).toFixed(2)}`)
      expect(worst).toBeLessThanOrEqual(8)
    }
    const base = maxStep(before)
    const joined = maxStep(after)
    console.log(`M4 ${kind}: source max step ${base.toFixed(1)}, expanded max step ${joined.toFixed(1)} at ${(maxStep as unknown as { at: string }).at}, ${g.request.plan!.tiles} passes, original at ${JSON.stringify(g.request.expandResult)}`)
    expect(joined).toBeLessThanOrEqual(Math.max(base + 3, 10)) // a compositing seam would be a step of 20 or more
    // the original is untouched away from the seam band: compare its interior
    const er = g.request.expandResult!
    const origPx = before.data
    let diff = 0
    for (let y = 100; y < h - 100; y++) for (let x = 100; x < w - 100; x++) {
      const a = ((y + er.oy) * tw + (x + er.ox)) * 4, b = (y * w + x) * 4
      if (after.data[a] !== origPx[b] || after.data[a + 1] !== origPx[b + 1] || after.data[a + 2] !== origPx[b + 2]) diff++
    }
    expect(diff).toBe(0)
    // no transparent holes anywhere: every pixel was filled
    let holes = 0
    for (let i = 3; i < after.data.length; i += 4) if (after.data[i] < 255) holes++
    expect(holes).toBe(0)

    // undo restores the old canvas size (L2), redo brings the expansion back
    await page.keyboard.press('Control+z')
    await expect(page.getByTestId('image-size')).toHaveText(`${w} × ${h}`)
    await page.keyboard.press('Control+y')
    await expect(page.getByTestId('image-size')).toHaveText(`${tw} × ${th}`)
    await s.close()
  })
}

test('M4: with a prompt, anchors, custom placement, blockers, and branch/compare after an expansion', async () => {
  const root = tempRoot()
  const src = await testImage(join(root, 'img.png'), 'horizontal', 640, 480)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Anchors')
  await menu(page, 'File', 'Open image…')
  await page.getByRole('button', { name: 'Outpaint', exact: true }).click()

  // blockers explain themselves
  await setTarget(page, 640, 480)
  await expect(page.getByTestId('inpaint-hint')).toContainText('larger than the image')
  await page.getByLabel('Target width').fill('300')
  await page.getByLabel('Target width').press('Enter')
  await expect(page.getByText('300 is outside 640 to 16384. Using 640.')).toBeVisible()

  // anchor right + bottom: the original sits in the bottom-right corner, so two passes (left, top)
  await setTarget(page, 1000, 700)
  await page.getByRole('button', { name: 'Right', exact: true }).click()
  await page.getByRole('button', { name: 'Bottom', exact: true }).click()
  await expect(page.getByTestId('passes')).toHaveText('Two passes: top, then left.')
  await page.locator('#f-subject').fill('add a distant mountain range')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 30000 })
  const g = (await gens(page))[0]
  expect(g.prompt).toContain('Subject: add a distant mountain range')
  expect(g.request.expandResult).toEqual({ w: 1000, h: 700, ox: 360, oy: 220 })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.getByTestId('image-size')).toHaveText('1000 × 700')
  // the original layer moved to where it sits on the new canvas
  expect(await store<[number, number]>(page, '(s) => [s.doc.layers[0].x, s.doc.layers[0].y]')).toEqual([360, 220])

  // compare shows the expanded version against the original at the right size
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.locator('[data-testid=compare] canvas').first()).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()

  // branch from the expansion gives a copy at the expanded size
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('button', { name: 'Branch from here' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Branch', exact: true }).click()
  await expect(page.getByTestId('title')).toContainText('(branch)')
  await expect(page.getByTestId('image-size')).toHaveText('1000 × 700')
  await expect(page.locator('.layer')).toHaveCount(2)

  // custom placement: drag the original inside the preview frame
  await page.getByRole('button', { name: 'Outpaint', exact: true }).click()
  await setTarget(page, 1600, 900)
  await page.getByRole('button', { name: 'Custom', exact: true }).click()
  await page.getByRole('button', { name: 'Move', exact: true }).click()
  await drag(page, { x: 800, y: 450 }, { x: 900, y: 500 }, 6)
  await expect(page.getByTestId('passes')).toContainText('pass')
  await shot(page, 'm4/custom-1280x720')
  await s.close()
})

test('[L2] M4: canvas size changes are one undo step and never lose pixels', async () => {
  const root = tempRoot()
  const src = await testImage(join(root, 'img.png'), 'horizontal', 640, 480)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await newProject(page, 'Canvas')
  await menu(page, 'File', 'Open image…')
  await menu(page, 'Image', 'Canvas size…')
  const dlg = page.getByRole('dialog', { name: 'Canvas size' })
  await dlg.getByLabel('Canvas width').fill('800')
  await dlg.getByLabel('Canvas width').press('Enter')
  await dlg.getByLabel('Canvas height').fill('300')
  await dlg.getByLabel('Canvas height').press('Enter')
  await expect(dlg).toContainText('hidden, not deleted')
  await dlg.getByRole('button', { name: 'Right', exact: true }).click()
  await dlg.getByRole('button', { name: 'Bottom', exact: true }).click()
  await dlg.getByRole('button', { name: 'Resize canvas' }).click()
  await expect(page.getByTestId('image-size')).toHaveText('800 × 300')
  expect(await store<[number, number]>(page, '(s) => [s.doc.layers[0].x, s.doc.layers[0].y]')).toEqual([160, -180])
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('image-size')).toHaveText('640 × 480')
  expect(await store<[number, number]>(page, '(s) => [s.doc.layers[0].x, s.doc.layers[0].y]')).toEqual([0, 0])
  await s.close()
})
