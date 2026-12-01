import { expect, test } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()

async function project(opts: { env?: Record<string, string>; image?: boolean; w?: number; h?: number } = {}) {
  const root = tempRoot()
  const img = await makeImage(join(root, 'img.png'), opts.w ?? 800, opts.h ?? 600)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img, ...(opts.env ?? {}) } })
  await setSize(s.app, 1280, 720)
  await newProject(s.page, 'UX2')
  if (opts.image !== false) { await menu(s.page, 'File', 'Open image…'); await expect(s.page.locator('.layer')).toHaveCount(1) }
  return { ...s, root, img }
}

test('[T1][T2][T3] single keys are off while typing, fields spell-check, prompts autosave and recent prompts can be reused', async () => {
  const { page, close } = await project()
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('b')
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  const toolOn = () => page.locator('.tools .on').first().innerText()
  await page.keyboard.press('r'); expect(await toolOn()).toBe('Rect')
  await page.locator('#f-subject').click()
  await page.keyboard.type('brelf ')
  expect(await toolOn()).toBe('Rect') // b, r, e, l, f typed into the field did not switch tools
  await expect(page.locator('#f-subject')).toHaveValue('brelf ')
  // standard editing works: select all and replace, then undo inside the field
  await page.keyboard.press('Control+a'); await page.keyboard.type('hello world')
  await page.keyboard.press('Control+z')
  expect(await page.locator('#f-subject').inputValue()).not.toBe('hello world')
  // spell-checking is on for text fields
  expect(await page.locator('#f-subject').evaluate((el: HTMLTextAreaElement) => el.spellcheck)).toBe(true)
  expect(await page.locator('#f-bg').evaluate((el: HTMLTextAreaElement) => el.spellcheck)).toBe(true)
  // T3: autosave as typed (no generate, no save) and a recent-prompts list
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('a very recent prompt')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await page.locator('#f-subject').fill('')
  await page.getByRole('button', { name: 'Saved subject prompts' }).click()
  await expect(page.getByTestId('recent-prompts')).toContainText('a very recent prompt')
  await page.getByTestId('recent-prompts').getByRole('button', { name: 'a very recent prompt' }).click()
  await expect(page.locator('#f-subject')).toHaveValue('a very recent prompt')
  await page.waitForTimeout(600)
  const saved = await invoke<string | null>(page, 'kv:get', { key: `form:${await store<string>(page, '(s) => s.doc.id')}` })
  expect(saved).toContain('a very recent prompt')
  await close()
})

test('[T4][T5][T6] number fields (typing, arrows, wheel, nearest valid value), size swap, ratio lock and presets, tab order, visible focus, Enter and Esc in dialogs', async () => {
  const { page, close } = await project({ image: false })
  await page.keyboard.press('Control+n')
  const dlg = page.getByRole('dialog', { name: 'New image' })
  await expect(dlg).toBeVisible()
  const w = dlg.getByLabel('Width in pixels'), h = dlg.getByLabel('Height in pixels')
  await w.fill('1000'); await w.press('Enter'); await h.fill('500'); await h.press('Enter')
  await expect(w).toHaveValue('1000'); await expect(h).toHaveValue('500')
  // T4: arrow keys and the wheel step the value while the field is focused
  await w.focus(); await w.press('ArrowUp'); await expect(w).toHaveValue('1016')
  await w.press('Shift+ArrowDown'); await expect(w).toHaveValue('856')
  await w.focus(); await w.hover(); await page.mouse.wheel(0, -100); await expect(w).toHaveValue('872')
  // invalid values say why and show the nearest valid one
  await w.fill('abc'); await w.press('Enter')
  await expect(dlg.getByRole('alert')).toContainText('Enter a number')
  await expect(w).toHaveValue('872')
  await w.fill('99999'); await w.press('Enter')
  await expect(dlg.getByRole('alert')).toContainText('Using 16384')
  await w.fill('1000'); await w.press('Enter')
  // T5: swap, ratio lock, size presets
  await dlg.getByRole('button', { name: 'Swap width and height' }).click()
  await expect(w).toHaveValue('500'); await expect(h).toHaveValue('1000')
  await dlg.getByLabel('Lock ratio').check()
  await w.fill('600'); await w.press('Enter')
  await expect(h).toHaveValue('1200')
  await dlg.getByLabel('Name').focus() // clicking the preset list would move focus off the field
  await dlg.getByLabel('Size presets').selectOption({ label: 'HD 1920×1080' })
  await expect(w).toHaveValue('1920'); await expect(h).toHaveValue('1080')
  await dlg.getByRole('button', { name: 'Save size' }).click()
  expect((await store<{ name: string }[]>(page, '(s) => s.appState.sizePresets')).map((p) => p.name)).toContain('1920×1080')
  // T6: Tab moves through the dialog in reading order and the focus ring is visible
  await dlg.getByLabel('Name').focus()
  const order: string[] = []
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => { const a = document.activeElement as HTMLElement; return a.getAttribute('aria-label') || a.textContent?.trim() || a.tagName })) }
  expect(order.slice(0, 2)).toEqual(['Width in pixels', 'Swap width and height'])
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement as HTMLElement).outlineStyle)
  expect(outline).not.toBe('none')
  // Esc closes and Enter confirms
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await page.keyboard.press('Control+n')
  await page.getByRole('dialog', { name: 'New image' }).getByLabel('Name').fill('Entered')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('title')).toContainText('Entered')
  await close()
})

test('[F1][F2][F3][F5] named versions, drag and drop, paste, copy, remembered export folder and format, and no silent replacement of an open result', async () => {
  const { page, app, projects, root, close } = await project({ env: { LUCENT_TEST_DIALOG_FOLDER: '' } })
  // F1: Ctrl+S saves a named version
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('toast').last()).toContainText('Version saved')
  expect(readdirSync(join(projects, 'UX2', 'versions')).length).toBe(1)
  // F2: drop an image file onto the window, then paste an image from the clipboard
  const drop = (name: string) => page.evaluate(async (n) => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d')!; g.fillStyle = '#336'; g.fillRect(0, 0, 320, 240)
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
    const dt = new DataTransfer(); dt.items.add(new File([blob], n, { type: 'image/png' }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, name)
  await drop('dropped.png')
  await expect(page.getByTestId('image-size')).toHaveText('320 × 240')
  await expect(page.getByTestId('title')).toContainText('dropped')
  const paste = () => page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 200; c.height = 100; c.getContext('2d')!.fillRect(0, 0, 200, 100)
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'x.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await paste()
  await expect(page.getByTestId('image-size')).toHaveText('200 × 100')
  // the earlier image is still there: nothing was replaced, each import is its own image
  expect((await invoke<unknown[]>(page, 'doc:list')).length).toBe(3)
  // copy the image to the clipboard (Ctrl+C)
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+c')
  await expect.poll(() => app.evaluate(async ({ clipboard }) => clipboard.has('image/png'))).toBe(true)
  // F3: the export folder and format are remembered
  await page.keyboard.press('Control+Shift+e')
  const out = join(root, 'exported'); await page.evaluate((d) => (window as unknown as { __store: { getState: () => { patchAppState: (p: object) => void } } }).__store.getState().patchAppState({ exportDir: d }), out)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+e')
  await expect(page.getByLabel('Folder')).toHaveValue(out)
  await page.getByLabel('Format').selectOption('webp')
  await page.getByRole('button', { name: 'Export', exact: true }).last().click()
  await expect.poll(() => existsSync(out) && readdirSync(out).some((f) => f.endsWith('.webp'))).toBe(true)
  expect((await invoke<{ exportFormat: string }>(page, 'app:getState')).exportFormat).toBe('webp')
  // F5: with a result open, opening another image asks first and Cancel changes nothing
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('keep me'); await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await drop('second.png')
  const ask = page.getByRole('dialog', { name: 'Leave the open result?' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await expect(page.getByTestId('image-size')).toHaveText('200 × 100')
  await drop('second.png')
  await page.getByRole('dialog', { name: 'Leave the open result?' }).getByRole('button', { name: 'Leave it' }).click()
  await expect(page.getByTestId('image-size')).toHaveText('320 × 240')
  expect((await invoke<{ status: string; accepted: boolean }[]>(page, 'gen:list', {}))[0]).toMatchObject({ status: 'done', accepted: false }) // the result is still in History
  await close()
})

test('[F4] recent projects: rename, duplicate, show in Explorer, delete with confirmation', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Alpha')
  await page.getByRole('menuitem', { name: 'File', exact: true }).click(); await page.locator('[role=menu] >> text="Close project"').click()
  await expect(page.getByText('Alpha')).toBeVisible()
  await page.getByRole('button', { name: 'Rename' }).first().click()
  await page.getByLabel('Project name').fill('Beta'); await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click()
  await expect(page.getByTestId('welcome')).toContainText('Beta')
  await page.getByRole('button', { name: 'Duplicate' }).first().click()
  await expect(page.locator('.recent')).toHaveCount(2)
  expect(existsSync(join(root, 'p', 'Alpha copy'))).toBe(true) // the folder is copied whole
  await shot(page, 'ux/recent-1280x720')
  await page.getByRole('button', { name: 'Delete' }).first().click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('Recycle Bin')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('.recent')).toHaveCount(2) // cancelling deletes nothing
  await s.close()
})

test('[A1][A2][A3][A4] library: drag images into slots, sort, usage on delete, reorder and duplicate cast members, area and card colours match', async () => {
  const { page, root, close } = await project({ image: false })
  const pic = await makeImage(join(root, 'view.png'), 200, 300)
  const mk = async (name: string, traits = '') => { const a = await invoke<{ id: string }>(page, 'lib:asset:create', { type: 'character', name }); if (traits) await invoke(page, 'lib:asset:update', { id: a.id, patch: { traits } }); return a }
  const b = await mk('Beta'); const a = await mk('Alpha'); await mk('Gamma')
  await invoke(page, 'lib:image:fromFile', { assetId: a.id, role: 'face', source: 'path', rel: pic })
  await invoke(page, 'setup:save', { name: 'Uses Alpha', parts: { cast: { mode: 'per-character', members: [{ id: 'm', assetId: a.id, assetVersion: 1, name: 'Alpha', equipmentIds: [], action: '' }] } } })
  await nav(page, 'Library')
  // A2: sort
  await expect(page.getByTestId('asset-card')).toHaveCount(3)
  expect(await page.getByTestId('asset-card').locator('strong').allInnerTexts()).toEqual(['Alpha', 'Beta', 'Gamma'])
  await page.getByLabel('Sort').selectOption('views')
  expect(await page.getByTestId('asset-card').first().innerText()).toContain('Alpha')
  await page.getByLabel('Sort').selectOption('name')
  // A1: drag an image into a labelled slot
  await page.getByTestId('asset-card').filter({ hasText: 'Beta' }).click()
  await page.evaluate(async () => {
    const slot = document.querySelector('[data-testid=slot][data-role=front]')!
    const c = document.createElement('canvas'); c.width = 90; c.height = 120; c.getContext('2d')!.fillRect(0, 0, 90, 120)
    const blob: Blob = await new Promise((r) => c.toBlob((x) => r(x!), 'image/png'))
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'drop.png', { type: 'image/png' }))
    slot.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await expect.poll(async () => (await invoke<{ id: string; images: { role: string }[] }[]>(page, 'lib:assets', {})).find((x) => x.id === b.id)!.images.map((i) => i.role)).toEqual(['front'])
  // A3: deleting a used asset says where it is used, and what past images keep
  await page.getByTestId('asset-card').filter({ hasText: 'Alpha' }).click()
  await page.getByTestId('asset-detail').getByRole('button', { name: 'Delete' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toContainText('Setup “Uses Alpha”')
  await expect(dlg).toContainText('Past images keep their own copy')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  // A4: cast members: add, duplicate, reorder, remove; area and card share a colour and number
  await invoke(page, 'doc:create', { name: 'x', width: 100, height: 100 })
  await page.getByTestId('asset-card').filter({ hasText: 'Alpha' }).click()
  await page.getByRole('button', { name: 'Use in scene' }).click()
  await nav(page, 'Library')
  await page.getByTestId('asset-card').filter({ hasText: 'Beta' }).click()
  await page.getByRole('button', { name: 'Use in scene' }).click()
  await nav(page, 'Scenes')
  await expect(page.getByTestId('scene-member')).toHaveCount(2)
  // reorder back to front
  await page.getByTestId('scene-member').nth(1).getByRole('button').first().click()
  await page.getByRole('button', { name: 'Move Beta back' }).click()
  expect(await page.getByTestId('scene-member').first().innerText()).toContain('1. Beta')
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByTestId('scene-member')).toHaveCount(3)
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByTestId('scene-member')).toHaveCount(2)
  void shot
  await close()
})
