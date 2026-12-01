import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { docToScreen, drag, invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

/**
 * The five journeys from the Definition of done, done the way a first-time user would, through the interface only
 * (the library is seeded by file path because the system file dialog cannot be driven). Run against the source build,
 * or against the packaged app with LUCENT_PACKAGED=1.
 */
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()
const sizeText = (page: Page) => page.getByTestId('image-size')

test('five journeys: generate, edit a selection, expand, a two-character scene, save a setup and start a new project from it', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), size: [1280, 720] })
  const { page } = s
  await setSize(s.app, 1280, 720)

  // ---- 1. generate
  await newProject(page, 'Journeys')
  await page.keyboard.press('Control+n')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Name').fill('Camp')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Width in pixels').fill('1536')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Width in pixels').press('Enter')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Height in pixels').fill('1024')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Height in pixels').press('Enter')
  await page.getByRole('dialog', { name: 'New image' }).getByRole('button', { name: 'Create', exact: true }).click()
  await page.locator('#f-style').fill('Gritty painterly, muted earth tones.')
  await page.locator('#f-subject').fill('Two travellers making camp in a mountain pass.')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(sizeText(page)).toHaveText('1536 × 1024')
  await shot(page, 'journeys/1-generate-1280x720')

  // ---- 2. edit a selection
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('r')
  await drag(page, { x: 500, y: 300 }, { x: 900, y: 650 })
  await page.locator('#f-subject').fill('Replace the pack with a rolled bedroll.')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(2)
  await shot(page, 'journeys/2-edit-1280x720')

  // ---- 3. expand
  await page.getByRole('button', { name: 'Outpaint', exact: true }).click()
  await page.getByLabel('Target width').fill('2048')
  await page.getByLabel('Target width').press('Enter')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 60000 })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(sizeText(page)).toHaveText('2048 × 1024')
  await shot(page, 'journeys/3-expand-1280x720')

  // ---- 4. a two-character scene
  const pic = await makeImage(join(root, 'v.png'), 300, 450)
  for (const [name, traits] of [['Character A', 'Auburn braid. Green eyes.'], ['Character B', 'Old man, grey beard.']] as const) {
    const a = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'character', name })
    await invoke(page, 'lib:image:fromFile', { assetId: a.id, role: 'face', source: 'path', rel: pic })
    await invoke(page, 'lib:image:fromFile', { assetId: a.id, role: 'front', source: 'path', rel: pic })
    await invoke(page, 'lib:asset:update', { id: a.id, patch: { traits } })
  }
  await nav(page, 'Scenes')
  for (const n of ['Character A', 'Character B']) { await page.getByRole('button', { name: 'Add character' }).click(); await page.getByRole('button', { name: `Add ${n}` }).click() }
  await expect(page.getByTestId('pass-count')).toHaveText('2 characters, 2 requests.')
  await page.locator('#generate-scene').click()
  await expect(page.locator('[data-testid=pass-status][data-state=done]')).toHaveCount(2, { timeout: 60000 })
  await shot(page, 'journeys/4-scene-1280x720')
  await nav(page, 'Editor')
  await expect(page.locator('.layer')).toHaveCount(5) // original, edit, expand, two characters

  // ---- 5. save a setup, then start a new project from it, without opening any history
  await page.locator('#f-subject').fill('Two wary travellers.')
  await page.keyboard.press('Control+Shift+s')
  await page.getByTestId('save-setup').getByLabel('Name').fill('Mountain camp')
  await page.getByRole('button', { name: 'Save setup', exact: true }).last().click()
  await expect.poll(async () => (await invoke<unknown[]>(page, 'setup:list')).length).toBe(1)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click()
  await page.locator('[role=menu] >> text="Close project"').click()
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByLabel('Project name').fill('Second')
  await page.getByLabel('Start with Mountain camp').check()
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForSelector('[data-testid="canvas"]')
  await expect(page.locator('#f-subject')).toHaveValue('Two wary travellers.')
  await expect(page.locator('#f-style')).toHaveValue('Gritty painterly, muted earth tones.')
  expect((await invoke<unknown[]>(page, 'gen:list', {})).length).toBe(0)
  await shot(page, 'journeys/5-new-project-1280x720')
  await menu(page, 'File', 'New image…')
  await s.close()
})
