import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const gens = (page: Page) => invoke<{ id: string; status: string; request: { sent: { outputFormat: string }; sources?: (string | null)[] } }[]>(page, 'gen:list', {})

async function pickFormat(page: Page, fmt: string) {
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  await page.getByLabel('Output format').selectOption(fmt)
  await page.getByRole('button', { name: 'Done' }).click()
}

test('M7: SVG and GIF generation keep the original file, export it as it is, and edits fall back to PNG', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_FOLDER: join(root, 'out') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Formats')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()

  // SVG
  await pickFormat(page, 'svg')
  await page.locator('#f-subject').fill('a logo')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(1)
  let layer = await store<{ source: string; file: string; width: number; height: number }>(page, '(s) => s.doc.layers[0]')
  expect(layer.source).toMatch(/\.svg$/)
  expect(readFileSync(join(s.projects, 'Formats', layer.source), 'utf8')).toContain('<svg')
  expect([layer.width, layer.height]).toEqual([1024, 1024]) // the layer is a raster of the SVG at the requested size
  const raw = readdirSync(join(s.projects, 'Formats', 'raw')).filter((f) => f.endsWith('.svg'))
  expect(raw).toHaveLength(1) // the raw response was saved as an SVG too

  // export the original SVG
  await page.keyboard.press('Control+Shift+e')
  await page.getByRole('button', { name: 'Browse…' }).click()
  await expect(page.getByTestId('export-original')).toContainText('SVG')
  await page.getByRole('button', { name: 'Export original' }).click()
  await expect.poll(() => readdirSync(join(root, 'out')).filter((f) => f.endsWith('.svg')).length).toBe(1)
  await page.keyboard.press('Escape')

  // GIF
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await pickFormat(page, 'gif')
  await page.locator('#f-subject').fill('a spinner')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(1)
  layer = await store(page, '(s) => s.doc.layers[0]')
  expect(layer.source).toMatch(/\.gif$/)
  expect(readFileSync(join(s.projects, 'Formats', layer.source)).subarray(0, 4).toString()).toBe('GIF8')

  // SVG and GIF are for new images: in an edit mode they are offered as unavailable, and a stale choice goes out as PNG
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  await expect(page.getByLabel('Output format').locator('option[value=svg]')).toBeDisabled()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.locator('#f-subject').fill('brighter')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  const last = (await gens(page))[0]
  expect(last.request.sent.outputFormat).toBe('png')
  await s.close()
})

test('M7: backup, export all images, and a project that opens again from its backup', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'a.png'), 640, 480)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img, LUCENT_TEST_DIALOG_FOLDER: join(root, 'bk') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Keep')
  await menu(page, 'File', 'Open image…')
  await expect(page.locator('.layer')).toHaveCount(1)
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('x')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await menu(page, 'File', 'Back up project…')
  await expect(page.getByTestId('toast').last()).toContainText('Backed up to')
  const bk = readdirSync(join(root, 'bk')).find((d) => d.startsWith('Keep backup'))!
  expect(existsSync(join(root, 'bk', bk, 'project.db'))).toBe(true)
  expect(readdirSync(join(root, 'bk', bk, 'images')).length).toBeGreaterThanOrEqual(2)
  await menu(page, 'File', 'Export all images…')
  await expect.poll(() => readdirSync(join(root, 'bk')).filter((f) => f.endsWith('.png')).length).toBe(1)

  // the backup is a complete project: it opens, with the same image and layers
  await page.getByRole('menuitem', { name: 'File', exact: true }).click()
  await page.locator('[role=menu] >> text="Close project"').click()
  await s.close()
  const s2 = await launch({ userData: join(root, 'ud2'), projects: join(root, 'p2'), env: { LUCENT_TEST_DIALOG_FOLDER: join(root, 'bk', bk) } })
  await setSize(s2.app, 1280, 720)
  await s2.page.getByRole('button', { name: 'Open project…' }).click()
  await expect(s2.page.getByTestId('image-size')).toHaveText('640 × 480')
  await expect(s2.page.locator('.layer')).toHaveCount(2)
  await s2.close()
})

test('[E5] M7: a missing image file is named instead of silently showing nothing', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'm.png'), 400, 300)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Gone')
  await menu(page, 'File', 'Open image…')
  await expect(page.locator('.layer')).toHaveCount(1)
  const file = await store<string>(page, '(s) => s.doc.layers[0].file')
  await page.waitForTimeout(600) // autosave
  rmSync(join(s.projects, 'Gone', file))
  await page.reload() // a fresh start: the app reopens the project, and the file is gone
  await expect(page.getByTestId('missing-banner')).toContainText('m.png')
  await shot(page, 'm7/missing-file-1280x720')
  await s.close()
})

test('[G2][W5][W6] M7: partial previews show while a request runs (G2), and closing the window asks first (W6)', async () => {
  const s = await launch({ env: { LUCENT_MOCK_DELAY: '2500' } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Busy')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  await page.getByLabel('Partial images').fill('2')
  await page.getByLabel('Partial images').press('Enter')
  await page.getByRole('button', { name: 'Done' }).click()
  await page.locator('#f-subject').fill('a fox')
  await page.locator('#generate').click()
  await expect(page.getByTestId('jobs-bar')).toContainText('Generating')
  await expect(page.getByTestId('jobs-bar').getByAltText('Partial preview')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('title')).toContainText('working') // busy marker in the title (W5)
  await shot(page, 'm7/busy-1280x720')
  // closing while a request runs asks first; answering "Keep working" leaves the window open
  const stayed = await s.app.evaluate(async ({ BrowserWindow, dialog }) => {
    const win = BrowserWindow.getAllWindows()[0]
    let asked = 0
    ;(dialog as unknown as { showMessageBoxSync: () => number }).showMessageBoxSync = () => { asked++; return 0 }
    win.close()
    await new Promise((r) => setTimeout(r, 300))
    return { asked, open: !win.isDestroyed() }
  })
  expect(stayed).toEqual({ asked: 1, open: true })
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 15000 })
  await s.close()
})
