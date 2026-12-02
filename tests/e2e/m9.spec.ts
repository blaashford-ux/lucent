import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()
const doc = (page: Page) => page.evaluate(() => (window as unknown as { __store: { getState: () => { doc: { id: string; name: string; width: number; height: number; layers: unknown[] } } } }).__store.getState().doc)
type Gen = { mode: string; status: string; accepted: boolean; prompt: string; fields: { background: string } }

test('scene canvas: generate a background at a chosen size, import or reuse a picture, and pick references from the project', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'photo.png'), 900, 600)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Canvas')

  // generate a background at a chosen size, with no image open first
  await nav(page, 'Scenes')
  await page.getByRole('button', { name: 'Choose canvas…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Scene canvas' })
  await dlg.getByLabel('Name').fill('Lane')
  await dlg.getByLabel('What the background shows').fill('A lane outside a cottage garden.')
  await dlg.getByLabel('Width in pixels').fill('1536'); await dlg.getByLabel('Width in pixels').press('Enter')
  await dlg.getByLabel('Height in pixels').fill('1024'); await dlg.getByLabel('Height in pixels').press('Enter')
  await shot(page, 'm9/canvas-dialog-1280x720')
  await page.locator('#generate-background').click()
  await expect(page.getByTestId('canvas-info')).toHaveText('Lane · 1536×1024')
  await expect(page.getByTestId('scene-canvas')).toBeVisible({ timeout: 30000 })
  const gens = await invoke<Gen[]>(page, 'gen:list', {})
  expect(gens).toHaveLength(1)
  expect([gens[0].mode, gens[0].status, gens[0].accepted]).toEqual(['new', 'done', true])
  expect(gens[0].prompt).toContain('no people or characters')
  expect(gens[0].fields.background).toBe('A lane outside a cottage garden.')
  const lane = await doc(page)

  // change it: import a file. The generated background is left as it was
  await page.getByRole('button', { name: 'Change canvas…' }).click()
  await page.getByRole('button', { name: 'Import a file…' }).click()
  await expect(page.getByTestId('canvas-info')).toHaveText('photo · 900×600')
  await expect(page.locator('#sc-bg')).toHaveValue('A lane outside a cottage garden.') // scene text survives

  // or copy a picture already in the project
  await page.getByRole('button', { name: 'Change canvas…' }).click()
  await page.getByRole('button', { name: 'From this project…' }).click()
  await page.getByRole('button', { name: 'Use Lane', exact: true }).click()
  await expect(page.getByTestId('canvas-info')).toHaveText('Lane scene · 1536×1024')
  expect((await doc(page)).id).not.toBe(lane.id)

  // size can be changed from the composer
  await page.getByRole('button', { name: 'Canvas size…' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')

  // references from the project
  await page.getByRole('button', { name: 'Add from project…' }).click()
  await page.getByRole('button', { name: 'Add photo', exact: true }).click()
  await expect(page.getByTestId('scene-ref-thumb')).toHaveCount(1)
  await shot(page, 'm9/scenes-canvas-1280x720')

  // the Images view lists every picture
  await nav(page, 'Images')
  await expect(page.locator('[data-testid=project-image][data-kind=image]')).toHaveCount(3)
  await expect(page.locator('[data-testid=project-image][data-kind=result]')).toHaveCount(1)
  await expect(page.locator('[data-testid=project-image][data-kind=reference]')).toHaveCount(1)
  await shot(page, 'm9/images-1280x720')
  await page.getByRole('button', { name: 'Use Lane: result as reference' }).click()
  await nav(page, 'Editor')
  await expect(page.getByTestId('ref-thumb')).toHaveCount(2)
  await page.getByRole('button', { name: 'From project…' }).click()
  await expect(page.getByTestId('image-picker')).toBeVisible()
  await page.keyboard.press('Escape')

  // updating is only for the installed app, and says so
  if (!process.env.LUCENT_PACKAGED) {
    await menu(page, 'Help', 'Check for updates…')
    await expect(page.getByText('Updates work only in the installed app.')).toBeVisible()
  }
  await s.close()
})
