import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { docToScreen, drag, invoke, launch, menu, newProject, rgba, setSize, shot, tempRoot } from './helpers'
import type { Page } from '@playwright/test'

type Gen = { id: string; files: string[]; prompt: string; parentId: string | null; accepted: boolean; mode: string; request: { alignments?: { dx: number; dy: number }[]; placement?: { x: number; y: number }; baseLayers?: unknown[] } }
const gens = (page: Page) => invoke<Gen[]>(page, 'gen:list', {})
const state = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>

async function texturedImage(file: string, w = 1024, h = 640) {
  const buf = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3
    buf[o] = 128 + 100 * Math.sin(x / 9) * Math.cos(y / 13)
    buf[o + 1] = 128 + 90 * Math.sin((x + y) / 17)
    buf[o + 2] = 128 + 80 * Math.cos(x / 5 - y / 7)
  }
  await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file)
  return file
}

test('[C6][L1][L2][G4] M3: prompt to edit, auto-align, variants, compare, restore brush, merge', async () => {
  const root = tempRoot()
  const src = await texturedImage(join(root, 'tex.png'))
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Edit')
  await menu(page, 'File', 'Open image…')
  await expect(page.getByTestId('image-size')).toHaveText('1024 × 640')

  // Edit mode: no mask, keep chips become preservation lines, whole image sent
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await expect(page.getByTestId('edit-hint')).toBeVisible()
  await expect(page.locator('#generate').locator('..')).toHaveAttribute('title', /Describe the change/)
  await page.locator('#f-subject').fill('make it dusk [[shift]]')
  await page.getByRole('button', { name: 'Text', exact: true }).click() // add a Text keep chip
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  const g1 = (await gens(page))[0]
  expect(g1.prompt).toContain('Keep the face unchanged.')
  expect(g1.prompt).toContain('Keep any text unchanged.')
  expect(g1.prompt).toContain('Image 1: base canvas. Apply the described change')
  // the model nudged the picture; Lucent measured it and aligned the result
  expect(g1.request.alignments![0]).toEqual({ dx: 7, dy: -5 })
  expect(g1.request.placement).toMatchObject({ x: 0, y: 5 })
  const m = await sharp(join(s.projects, 'Edit', g1.files[0])).metadata()
  expect([m.width, m.height]).toEqual([1024 - 7, 640 - 5])
  await shot(page, 'm3/edit-result-1280x720')
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(2)

  // variants: three results, step through them with the arrow keys
  await page.getByRole('button', { name: 'More variants' }).click()
  await page.getByRole('button', { name: 'More variants' }).click()
  await expect(page.getByTestId('variants')).toHaveText('3')
  await page.locator('#f-subject').fill('add a lantern')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-count')).toHaveText('1 of 3')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('result-count')).toHaveText('2 of 3')
  await page.getByRole('button', { name: 'Previous result' }).click()
  await expect(page.getByTestId('result-count')).toHaveText('1 of 3')
  // compare: slider between the current image and variant 2, then side by side
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.getByTestId('compare')).toBeVisible()
  await expect(page.getByLabel('Right version')).toContainText('variant 3')
  await page.getByLabel('Left version').selectOption({ label: 'Current image' })
  await page.getByLabel('Right version').selectOption({ index: 3 })
  await expect(page.getByTestId('compare-divider')).toBeVisible()
  await shot(page, 'm3/compare-slider-1280x720')
  await page.getByRole('button', { name: 'Side by side' }).click()
  await expect(page.locator('[data-testid=compare] canvas')).toHaveCount(2)
  await shot(page, 'm3/compare-side-1280x720')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(3)

  // restore brush: refuses on the original, works on an edit layer, saves a NEW file, undoable
  const layers0 = await state<{ id: string; file: string }[]>(page, '(s) => s.doc.layers.map((l) => ({ id: l.id, file: l.file }))')
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+Shift+a')
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toHaveClass(/on/)
  // top layer is selected; brush a stripe
  await page.getByLabel('Brush size value').fill('80')
  await page.getByLabel('Brush size value').press('Enter')
  await drag(page, { x: 200, y: 200 }, { x: 400, y: 200 }, 8)
  await expect.poll(() => state<string>(page, '(s) => s.doc.layers.at(-1).file')).not.toBe(layers0.at(-1)!.file)
  const layers1 = await state<{ file: string; x: number; y: number; width: number; height: number }[]>(page, '(s) => s.doc.layers.map((l) => ({ file: l.file, x: l.x, y: l.y, width: l.width, height: l.height }))')
  const top = layers1.at(-1)!
  expect(existsSync(join(s.projects, 'Edit', layers0.at(-1)!.file))).toBe(true) // the previous file is kept
  const px = await rgba(join(s.projects, 'Edit', top.file))
  const at = (x: number, y: number) => px.data[((y - top.y) * px.w + (x - top.x)) * 4 + 3]
  expect(at(300, 200)).toBe(0) // original shows through under the brush
  expect(at(300, 400)).toBe(255) // untouched elsewhere
  await page.keyboard.press('Control+z')
  await expect.poll(() => state<string>(page, '(s) => s.doc.layers.at(-1).file')).toBe(layers0.at(-1)!.file)
  // bottom layer is the original: the brush explains why it will not paint there
  await page.locator('.layer').last().click()
  await drag(page, { x: 100, y: 100 }, { x: 150, y: 100 }, 3)
  await expect(page.getByTestId('toast').last()).toContainText('bottom layer is the original')

  // merge down, flatten, both undoable
  await page.locator('.layer').first().click()
  await page.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.layer')).toHaveCount(3)
  await menu(page, 'Image', 'Flatten layers')
  await expect(page.locator('.layer')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.layer')).toHaveCount(3)
  await s.close()
})

test('[C6][L3][L4][G5][G7] M3: history tree, branch from an earlier version, restore settings, favourites, delete rules', async () => {
  const root = tempRoot()
  const src = await texturedImage(join(root, 'tex.png'), 1024, 640)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Tree')
  await menu(page, 'File', 'Open image…')

  // v1: edit, accepted
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('first change')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  // v2: inpaint on top of v1, accepted
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('r')
  await drag(page, { x: 200, y: 200 }, { x: 450, y: 400 })
  await page.locator('#f-subject').fill('second change')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  // v3: a discarded attempt (kept in history)
  await page.locator('#f-subject').fill('third attempt')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  // hold backslash shows the image before the last change (C6)
  await page.getByTestId('canvas').focus()
  await page.keyboard.down('\\')
  await expect.poll(() => state<boolean>(page, '(s) => s.before')).toBe(true)
  await page.keyboard.up('\\')
  await expect.poll(() => state<boolean>(page, '(s) => s.before')).toBe(false)

  const all = await gens(page)
  const byPrompt = (t: string) => all.find((g) => g.prompt.includes(t))!
  const v1 = byPrompt('first change'), v2 = byPrompt('second change')
  expect(v2.parentId).toBe(v1.id) // v2 continued from v1

  await page.getByRole('button', { name: 'History', exact: true }).click()
  const rows = page.getByTestId('history-row')
  await expect(rows).toHaveCount(3)
  await shot(page, 'm3/history-1280x720')
  const indent = (i: number) => rows.nth(i).evaluate((el) => (el as HTMLElement).style.marginLeft)
  expect(await indent(0)).toBe('0px')
  expect(await indent(1)).toBe('22px')

  // search and filters
  await page.getByLabel('Search prompts').fill('second')
  await expect(rows).toHaveCount(1)
  await page.getByLabel('Search prompts').fill('')
  await page.getByLabel('Filter by status').selectOption('discarded')
  await expect(rows).toHaveCount(1)
  await page.getByLabel('Filter by status').selectOption('all')
  await page.getByLabel('Filter by mode').selectOption('inpaint')
  await expect(rows).toHaveCount(2)
  await page.getByLabel('Filter by mode').selectOption('all')

  // favourite
  await rows.nth(0).getByRole('button', { name: 'Favourite' }).click()
  await page.getByLabel('Favourites').check()
  await expect(rows).toHaveCount(1)
  await page.getByLabel('Favourites').uncheck()

  // restore exact prompt and settings of v2, including its selection (G7)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.locator('#f-subject').fill('something else entirely')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.getByTestId('selection-size')).toHaveText('Selection: none')
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await rows.nth(1).getByRole('button', { name: 'Restore settings' }).click()
  await expect(page.locator('#f-subject')).toHaveValue('second change')
  await expect(page.getByTestId('selection-size')).toHaveText(/Selection (24\d|25\d) × (19\d|20\d)/)
  expect((await gens(page)).length).toBe(3) // restoring never generates

  // branch from v1: a new image with the layers as they were, original untouched
  const docsBefore = (await invoke<unknown[]>(page, 'doc:list')).length
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await rows.nth(0).getByRole('button', { name: 'Branch from here' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Branch', exact: true }).click()
  await expect(page.getByTestId('title')).toContainText('(branch)')
  await expect(page.locator('.layer')).toHaveCount(2) // original + v1 result
  expect((await invoke<unknown[]>(page, 'doc:list')).length).toBe(docsBefore + 1)
  // generating from the branch continues from v1, so the tree forks
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('branch change')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  const g4 = (await gens(page)).find((g) => g.prompt.includes('branch change'))!
  expect(g4.parentId).toBe(v1.id)

  // delete rules: an accepted result used by a layer cannot be deleted; a discarded one can
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByLabel('Scope').selectOption('project')
  await expect(rows).toHaveCount(4)
  const discardedRow = page.locator('[data-testid=history-row]', { hasText: 'third attempt' })
  await discardedRow.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(rows).toHaveCount(3)
  const usedRow = page.locator('[data-testid=history-row]', { hasText: 'first change' })
  await usedRow.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByTestId('error-toast')).toContainText('layer')
  await expect(rows).toHaveCount(3)
  await s.close()
})
