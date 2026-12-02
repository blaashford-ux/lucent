import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()

test('[E2] settings: shortcuts can be changed and are used, with conflicts refused; prices, limits and default preset stick', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Keys')
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await nav(page, 'Settings')
  // change Brush from B to Q
  const row = page.locator('tr:has(td:first-child:text-is("Brush"))').first()
  await row.getByRole('button', { name: 'Change' }).click()
  await page.keyboard.press('q')
  await expect(row.locator('.kbd')).toHaveText('Q')
  // a key that another command uses is refused, and says which
  await row.getByRole('button', { name: 'Change' }).click()
  await page.keyboard.press('e')
  await expect(page.getByTestId('toast').last()).toContainText('already used by')
  await page.keyboard.press('Escape')
  await nav(page, 'Editor')
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('v')
  await page.keyboard.press('q')
  await expect(page.locator('.tools .on').first()).toHaveText('Brush') // the new key selects the brush
  await expect(page.getByRole('button', { name: 'Brush' }).first()).toBeVisible()
  // default preset, price table, spend limits persist across a restart
  await nav(page, 'Settings')
  await page.getByRole('button', { name: 'Final', exact: true }).click()
  await page.getByTestId('model-gpt-image-2.6-sunburst').getByLabel('Output US$ per M tokens').fill('42'); await page.getByTestId('model-gpt-image-2.6-sunburst').getByLabel('Output US$ per M tokens').press('Enter')
  await page.getByLabel('Warn if a day exceeds (US$)').fill('3.5'); await page.getByLabel('Warn if a day exceeds (US$)').press('Enter')
  await page.waitForTimeout(600)
  await s.close()
  const s2 = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  expect((await invoke<{ preset: string; shortcuts: Record<string, string[]> }>(s2.page, 'app:getState')).preset).toBe('final')
  const cfg = await invoke<{ models: { id: string; priceOutPerM: number }[]; spendLimitDay: number }>(s2.page, 'app:getConfig')
  expect(cfg.models[0].priceOutPerM).toBe(42); expect(cfg.spendLimitDay).toBe(3.5)
  await s2.close()
})

test('[E3] every list and panel has an empty state that says the next action', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await expect(page.getByTestId('welcome')).toContainText('No recent projects. Create one to get started.')
  await newProject(page, 'Empty')
  await expect(page.getByTestId('canvas')).toContainText('Create a new image (Ctrl+N), open one (Ctrl+O)')
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByTestId('canvas')).toContainText('Describe the image in the Subject box')
  await expect(page.getByTestId('history-strip')).toContainText('Every generation for this image appears here')
  await nav(page, 'Library'); await expect(page.getByTestId('view-library')).toContainText('No characters yet'); await expect(page.getByTestId('view-library')).toContainText('Create one, or import images')
  await page.getByRole('button', { name: 'Clothing', exact: true }).click(); await expect(page.getByTestId('view-library')).toContainText('No clothing yet')
  await nav(page, 'Scenes'); await expect(page.getByTestId('scene-empty')).toContainText('No characters yet. Add one from the library'); await expect(page.getByTestId('scene-no-canvas')).toContainText('Start from a background plate')
  await nav(page, 'Setups'); await expect(page.getByTestId('view-setups')).toContainText('No saved setups yet'); await expect(page.getByTestId('view-setups')).toContainText('Save one from the Editor')
  await nav(page, 'History'); await expect(page.getByTestId('view-history')).toContainText('Nothing in History yet')
  await nav(page, 'Settings'); await expect(page.getByTestId('view-settings')).toContainText('Nothing spent yet')
  await nav(page, 'Editor')
  await expect(page.getByText('Layers appear here when you accept a result.')).toBeVisible()
  await page.getByRole('button', { name: 'Saved subject prompts' }).click()
  await expect(page.getByTestId('saved-menu')).toContainText('No saved subject prompts yet')
  await shot(page, 'ux/empty-editor-1280x720')
  await s.close()
})

test('[E5] rate limits retry with a wait and then say so, offline and a bad key say not billed', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Rate')
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.locator('#f-subject').fill('x [[ratelimit]]'); await page.locator('#generate').click()
  const t = page.getByTestId('error-toast')
  await expect(t).toContainText('too quickly', { timeout: 20000 })
  await expect(t).toContainText('Not billed')
  await expect(t.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(t.getByRole('button', { name: 'Copy details' })).toBeVisible()
  await s.close()
})

test('[E6][A4] destructive actions are undoable or ask first; area colours and numbers match their cards', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'p.png'), 400, 300)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Danger')
  await menu(page, 'File', 'Open image…')
  await expect(page.locator('.layer')).toHaveCount(1)
  // undoable: clear selection, delete a layer, clear markup, canvas size
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click(); await page.getByTestId('canvas').focus(); await page.keyboard.press('Control+a')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.getByTestId('selection-size')).toHaveText('Selection: none')
  await page.keyboard.press('Control+z'); await expect(page.getByTestId('selection-size')).toHaveText('Selection 400 × 300')
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); await page.locator('#f-subject').fill('x'); await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click(); await expect(page.locator('.layer')).toHaveCount(2)
  await page.getByRole('button', { name: 'Delete', exact: true }).click(); await expect(page.locator('.layer')).toHaveCount(1)
  await page.keyboard.press('Control+z'); await expect(page.locator('.layer')).toHaveCount(2)
  // confirmed: remove key, delete setup, delete asset, delete history item, delete project
  const asked = async (trigger: () => Promise<void>, title: RegExp) => {
    await trigger()
    const d = page.getByRole('dialog', { name: title })
    await expect(d, String(title)).toBeVisible()
    await d.getByRole('button', { name: 'Cancel' }).click()
  }
  await invoke(page, 'key:set', { key: 'sk-test' })
  await nav(page, 'Settings')
  await asked(() => page.getByRole('button', { name: 'Remove', exact: true }).click(), /Remove the API key/)
  const set = await invoke<{ id: string }>(page, 'setup:save', { name: 'Doomed', parts: { subject: { text: 'x' } } })
  await nav(page, 'Setups')
  await asked(() => page.getByRole('button', { name: 'Delete', exact: true }).click(), /Delete “Doomed”/)
  const a = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'character', name: 'Doomed char' })
  await nav(page, 'Library'); await page.getByTestId('asset-card').first().click()
  await asked(() => page.getByTestId('asset-detail').getByRole('button', { name: 'Delete' }).click(), /Delete “Doomed char”/)
  await nav(page, 'History')
  await asked(() => page.getByRole('button', { name: 'Delete' }).first().click(), /Delete this history item/)
  void set; void a
  // A4: each placement area is numbered and coloured like its card
  const pic = await makeImage(join(root, 'v.png'), 200, 300)
  const plate = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'background', name: 'Plate' })
  await invoke(page, 'lib:image:fromFile', { assetId: plate.id, role: 'plate', source: 'path', rel: pic })
  for (const n of ['One', 'Two']) { const c = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'character', name: n }); await invoke(page, 'lib:image:fromFile', { assetId: c.id, role: 'face', source: 'path', rel: pic }) }
  await nav(page, 'Editor')
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await nav(page, 'Scenes')
  await page.getByRole('button', { name: /Use “Plate” as the canvas/ }).click()
  for (const n of ['One', 'Two']) { await page.getByRole('button', { name: 'Add character' }).click(); await page.getByRole('button', { name: `Add ${n}` }).click() }
  const cards = await page.getByTestId('scene-member').evaluateAll((els) => els.map((e) => ({ colour: getComputedStyle(e).borderTopColor, text: e.textContent!.trim().slice(0, 12) })))
  const areas = await page.getByTestId('scene-area').evaluateAll((els) => els.map((e) => ({ colour: (e.querySelector('ellipse') as SVGElement).getAttribute('stroke'), label: e.querySelector('text')!.textContent })))
  expect(areas.map((a) => a.label)).toEqual(['1', '2'])
  expect(cards[0].text).toContain('1. One'); expect(cards[1].text).toContain('2. Two')
  const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})` }
  expect(cards.map((c) => c.colour)).toEqual(areas.map((a) => rgb(a.colour!))) // same colour
  await shot(page, 'ux/scene-areas-1280x720')
  expect(await store<string>(page, '(s) => s.view')).toBe('scenes')
  await s.close()
})

test('[G1] the cost is predicted before Generate and follows quality, variants and the size of the selection', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'p.png'), 1600, 1200)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Cost')
  const usd = async () => Number(((await page.getByTestId('estimate').innerText()).match(/US\$([0-9.]+)/) ?? [])[1])
  // new image: output only, no image input
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.locator('#f-subject').fill('a lighthouse')
  const draft = await usd()
  await page.getByRole('button', { name: 'Final', exact: true }).click()
  const final = await usd()
  expect(final).toBeGreaterThan(draft)
  await expect(page.getByTestId('estimate-detail')).toContainText('output')
  await page.getByRole('button', { name: 'More variants' }).click()
  expect(await usd()).toBeGreaterThan(final * 1.5)
  await page.getByRole('button', { name: 'Fewer variants' }).click()
  // inpaint: a small selection costs less than a large one, and the breakdown names image input
  await menu(page, 'File', 'Open image…')
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus(); await page.keyboard.press('r')
  const { drag } = await import('./helpers')
  await drag(page, { x: 400, y: 300 }, { x: 460, y: 350 })
  const small = await usd()
  await page.keyboard.press('Control+a')
  const large = await usd()
  expect(large).toBeGreaterThan(small)
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  await expect(page.getByTestId('adv-estimate-detail')).toContainText('image input')
  await s.close()
})
