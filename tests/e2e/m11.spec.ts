import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { invoke, launch, makeImage, menu, newProject, setSize, tempRoot } from './helpers'

type Gen = { id: string; prompt: string; request: { sent: { moderation?: string } } }

test('Earlier versions open in the editor, and moderation is global with a per-image override', async () => {
  const root = tempRoot()
  const src = await makeImage(join(root, 'img.png'), 900, 700)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Versions')
  await menu(page, 'File', 'Open image…')
  const gens = () => invoke<Gen[]>(page, 'gen:list', {})
  const docCount = async () => (await invoke<unknown[]>(page, 'doc:list')).length
  const edit = async (text: string) => {
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await page.locator('#f-subject').fill(text)
    await page.locator('#generate').click()
    await page.getByRole('button', { name: 'Accept', exact: true }).click()
    return (await gens()).find((g) => g.prompt.includes(text))!
  }

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByLabel('Global moderation').selectOption('low')
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  expect((await edit('first change')).request.sent.moderation).toBe('low')
  await page.getByRole('button', { name: /Advanced/ }).click()
  await page.getByLabel('Moderation (this image)').selectOption('auto')
  await page.getByRole('button', { name: 'Done' }).click()
  expect((await edit('second change')).request.sent.moderation).toBe('auto')

  // v1 sits under v2, so opening it makes an image of it, once
  const before = await docCount()
  const openFirst = async () => {
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page.getByLabel('Scope').selectOption('project')
    await page.locator('[data-testid=history-row]', { hasText: 'first change' }).getByRole('button', { name: /Open version/ }).click()
    await expect(page.locator('.layer')).toHaveCount(2)
  }
  await openFirst()
  expect(await docCount()).toBe(before + 1)
  await openFirst()
  expect(await docCount()).toBe(before + 1)
  await s.app.close()
})

test('The Generating bar shows for scene backgrounds and library sheets too', async () => {
  const s = await launch({ env: { LUCENT_MOCK_DELAY: '2500' } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Bars')
  const bar = page.getByTestId('jobs-bar')

  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const asset = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'character', name: 'Ada' })
  expect(asset.id).toBeTruthy()
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByText('Ada').first().click()
  await page.getByRole('button', { name: 'Generate turnaround' }).click()
  await page.getByRole('button', { name: 'Generate sheet' }).click()
  await expect(bar).toContainText('Generating…')
  await expect(bar).toContainText('turnaround sheet for Ada')
  await expect(bar).toHaveCount(0, { timeout: 30000 })
  await page.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByLabel('Scope').selectOption('library')
  const row = page.getByTestId('history-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('turnaround sheet for Ada')
  await expect(row).toContainText('in library')
  await row.getByRole('button', { name: /Open version/ }).click()
  await expect(page.locator('.layer')).toHaveCount(1)
  await s.app.close()
})

test('An uploaded picture can be inpainted straight away, with no reference image', async () => {
  const root = tempRoot()
  const src = await makeImage(join(root, 'raw.png'), 900, 700)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Raw')
  await page.getByRole('button', { name: 'Upload image', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(1)
  await page.locator('#f-style').fill('exactly the same')
  await page.locator('#f-subject').fill('add a red hat')
  await expect(page.getByTestId('inpaint-hint')).toContainText('Select the area')
  await page.keyboard.press('Tab')
  await page.locator('body').press('Control+a')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 60000 })
  const g = (await invoke<{ mode: string; prompt: string; request: { refs: string[] } }[]>(page, 'gen:list', {}))[0]
  expect(g.mode).toBe('inpaint')
  expect(g.prompt).toContain('exactly the same')
  expect(g.request.refs).toEqual([])
  await s.app.close()
})
