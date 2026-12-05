import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

test('[C3][F2][W5] M0: open an image, run a mock job, reopen the project intact', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'source.png'), 1200, 800)
  let s = await launch({ userData: join(root, 'ud'), projects: join(root, 'proj'), env: { LUCENT_TEST_DIALOG_PATH: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)

  // welcome / empty state (E3)
  await expect(page.getByTestId('welcome')).toBeVisible()
  await expect(page.getByText('No recent projects')).toBeVisible()
  await shot(page, 'm0/welcome-1280x720')

  await newProject(page, 'Alpha')
  await expect(page.getByText('No image open')).toBeVisible()
  await shot(page, 'm0/editor-empty-1280x720')

  // open an image through File > Open image
  await menu(page, 'File', 'Open image…')
  await expect(page.getByTestId('image-size')).toHaveText('1200 × 800')
  await expect(page.getByTestId('title')).toContainText('Alpha / source')
  const zoomText = await page.getByTestId('zoom').textContent()
  expect(Number.parseInt(zoomText!)).toBeLessThan(100) // fitted to the window (C3)

  // run a mock job. An opened image starts in Inpaint, so choose New for this one
  await page.getByRole('button', { name: 'New', exact: true }).first().click()
  await page.locator('#f-subject').fill('a red fox')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await expect(page.getByTestId('result-count')).toHaveText('1 of 1')
  await shot(page, 'm0/editor-result-1280x720')
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.getByTestId('result-bar')).toBeHidden()
  await expect(page.locator('.layer')).toHaveCount(2)

  // wheel zoom toward cursor changes zoom
  const before = Number.parseInt((await page.getByTestId('zoom').textContent())!)
  const box = (await page.getByTestId('canvas').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -300)
  await expect.poll(async () => Number.parseInt((await page.getByTestId('zoom').textContent())!)).toBeGreaterThan(before)

  await page.waitForTimeout(600) // autosave debounce
  await s.close()

  // reopen: last project and image come back with both layers
  s = await launch({ userData: join(root, 'ud'), projects: join(root, 'proj') })
  await setSize(s.app, 1920, 1080)
  await expect(s.page.getByTestId('image-size')).toHaveText('1200 × 800')
  await expect(s.page.locator('.layer')).toHaveCount(2)
  await expect(s.page.locator('#f-subject')).toHaveValue('a red fox')
  await shot(s.page, 'm0/editor-reopened-1920x1080')
  await s.close()
})
