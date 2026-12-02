import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'
import type { Page } from '@playwright/test'

type Gen = { id: string; mode: string; prompt: string; parentId: string | null; costUsd: number; documentId: string; request: { tilePrompts?: string[]; sent: { images?: number } } }
const gens = (page: Page) => invoke<Gen[]>(page, 'gen:list', {})

async function setTarget(page: Page, w: number, h: number) {
  await page.getByLabel('Target width').fill(String(w))
  await page.getByLabel('Target width').press('Enter')
  await page.getByLabel('Target height').fill(String(h))
  await page.getByLabel('Target height').press('Enter')
}

test('Outpaint sends each edge its own text, never repeats the subject, and sends no whole-picture reference', async () => {
  const root = tempRoot()
  const src = await makeImage(join(root, 'img.png'), 800, 800)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Sides')
  await menu(page, 'File', 'Open image…')
  await page.getByRole('button', { name: 'Outpaint', exact: true }).click()
  await setTarget(page, 800, 1600)
  await page.getByRole('button', { name: 'Middle', exact: true }).click()
  await expect(page.getByTestId('side-prompts')).toBeVisible()
  await page.getByTestId('side-top').fill('more red sky')
  await page.getByTestId('side-bottom').fill('the ground and their legs')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 60000 })
  const g = (await gens(page))[0]
  expect(g.request.sent.images).toBe(1)
  const tiles = g.request.tilePrompts!
  expect(tiles.length).toBeGreaterThanOrEqual(2)
  const top = tiles.filter((t) => t.includes('is above the visible image'))
  const bottom = tiles.filter((t) => t.includes('is below the visible image'))
  expect(top.length).toBeGreaterThan(0)
  expect(bottom.length).toBeGreaterThan(0)
  for (const t of top) { expect(t).toContain('In this area: more red sky'); expect(t).not.toContain('legs') }
  for (const t of bottom) { expect(t).toContain('In this area: the ground and their legs'); expect(t).not.toContain('red sky') }
  for (const t of tiles) expect(t).toContain('Do not repeat, copy, duplicate or tile')
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await s.app.close()
})

test('Branching keeps every older version reachable, and every step and the project total are costed', async () => {
  const root = tempRoot()
  const src = await makeImage(join(root, 'img.png'), 900, 700)
  const s = await launch({ env: { LUCENT_TEST_DIALOG_PATH: src } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Branches')
  await menu(page, 'File', 'Open image…')

  // v1 on the original, then v2 on top of it
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  for (const text of ['first change', 'second change']) {
    await page.locator('#f-subject').fill(text)
    await page.locator('#generate').click()
    await page.getByRole('button', { name: 'Accept', exact: true }).click()
  }
  const all = await gens(page)
  const v1 = all.find((g) => g.prompt.includes('first change'))!
  const originalDoc = v1.documentId

  // branch from v1 by accident-proof route: History asks first, and nothing happens if declined
  await page.getByRole('button', { name: 'History', exact: true }).click()
  const rows = page.locator('[data-testid=history-row]')
  await expect(rows).toHaveCount(2)
  await rows.nth(0).getByRole('button', { name: 'Branch from here' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  expect((await invoke<unknown[]>(page, 'doc:list')).length).toBe(1)
  await rows.nth(0).getByRole('button', { name: 'Branch from here' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Branch', exact: true }).click()
  await expect(page.getByTestId('title')).toContainText('(branch)')
  // the toast offers the way back, and the image list shows both
  await expect(page.getByTestId('toast').getByRole('button', { name: /Back to/ })).toBeVisible()
  await expect(page.getByTestId('image-switcher')).toBeVisible()
  await expect(page.getByLabel('Switch image or branch').locator('option')).toHaveCount(2)

  // make a change on the branch (it continues from v1, so the tree forks)
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('branch change')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()

  // History for the branch still shows the older versions of the original image, in one tree
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await expect(rows).toHaveCount(3)
  await expect(page.getByTestId('in-current').first()).toBeVisible()
  await shot(page, 'm8/history-tree')

  // go back to the original image from the switcher: nothing was lost
  await page.getByLabel('Switch image or branch').selectOption(originalDoc)
  await expect(page.getByTestId('title')).not.toContainText('(branch)')
  await expect(rows).toHaveCount(3)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(3) // original + v1 + v2

  // costs: one row per step, running total adds up, and matches the status bar
  await page.getByRole('button', { name: 'Costs', exact: true }).click()
  await expect(page.getByTestId('cost-row')).toHaveCount(3)
  const steps = (await page.getByTestId('cost-step').allTextContents()).map((t) => Number(t.replace('US$', '')))
  const running = (await page.getByTestId('cost-running').allTextContents()).map((t) => Number(t.replace(/total US\$/, '')))
  expect(steps.every((n) => n >= 0)).toBe(true)
  const sum = (await gens(page)).reduce((a, g) => a + g.costUsd, 0)
  expect(running.at(-1)!).toBeCloseTo(Math.round(sum * 100) / 100, 1)
  const totalText = await page.getByTestId('cost-total').textContent()
  expect(Number(totalText!.replace(/.*US\$/, ''))).toBeCloseTo(sum, 1)
  await page.getByTestId('cost-row').first().getByRole('button', { name: 'Breakdown' }).click()
  await expect(page.getByTestId('cost-detail')).toContainText('Image output')
  await shot(page, 'm8/costs')
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await expect(page.getByTestId('spend-project')).toContainText('Project US$')
  await s.app.close()
})
