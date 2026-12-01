import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { drag, invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

type Asset = { id: string; name: string; version: number; images: { role: string; file: string }[]; traits: string }
type Setup = { id: string; name: string; favourite: boolean; parts: Record<string, any> }
const assets = (page: Page) => invoke<Asset[]>(page, 'lib:assets', {})
const setups = (page: Page) => invoke<Setup[]>(page, 'setup:list')
const gens = (page: Page) => invoke<{ id: string; request: { sent: { images: number } } }[]>(page, 'gen:list', {})
const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()

test('[A1][A2] M5: a character with five views is saved, cropped, extended by a sheet, shared across projects and reused', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'view.png'), 400, 600)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATHS: img } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'First')
  await nav(page, 'Library')
  await expect(page.getByText('No characters yet')).toBeVisible() // empty state says what to do
  await shot(page, 'm5/library-empty-1280x720')

  await page.getByRole('button', { name: 'New character' }).first().click()
  const detail = page.getByTestId('asset-detail')
  await detail.getByLabel('Asset name').fill('Character A')
  await detail.getByLabel('Asset name').press('Enter')
  await detail.getByLabel('Fixed traits (sent word for word)').fill('Adult, mid-twenties. Auburn braid. Green eyes.')
  await detail.getByLabel('Never change').fill('Scar side, eye colour.')
  await detail.getByLabel('Never change').blur()
  await expect(detail.getByTestId('asset-version')).toContainText('no views yet')

  // five labelled slots, filled one by one
  for (const label of ['Face', 'Front', '3/4', 'Side', 'Back']) await detail.getByLabel(`Choose image for ${label}`).click()
  await expect(detail.getByTestId('asset-version')).toContainText('5 of 5 views')
  const a = (await assets(page))[0]
  expect(a.name).toBe('Character A')
  expect(a.images.map((i) => i.role).sort()).toEqual(['back', 'face', 'front', 'side', 'three_quarter'])
  expect(a.traits).toBe('Adult, mid-twenties. Auburn braid. Green eyes.')
  const v5 = a.version
  await shot(page, 'm5/library-character-1280x720')

  // thumbnails open full size
  await detail.getByRole('button', { name: 'View Front full size' }).click()
  await expect(page.getByTestId('full-image')).toBeVisible()
  await page.keyboard.press('Escape')

  // crop a view (A1): drag a rectangle on the picture
  await detail.getByLabel('Crop Face').click()
  const crop = page.getByTestId('crop-picker').locator('img')
  const box = (await crop.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.1)
  await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, { steps: 6 }); await page.mouse.up()
  await expect(page.getByTestId('crop-rect')).toBeVisible()
  await page.getByRole('button', { name: 'Use this crop' }).click()
  await expect.poll(async () => (await assets(page))[0].images.find((i) => i.role === 'face')!.file).not.toBe(a.images.find((i) => i.role === 'face')!.file) // a NEW file; the old one stays
  expect(existsSync(join(s.userData, 'library', a.images.find((i) => i.role === 'face')!.file))).toBe(true)
  expect((await assets(page))[0].version).toBeGreaterThan(v5)

  // turnaround sheet: generate, then approve a crop into the Side slot
  await detail.getByRole('button', { name: 'Generate turnaround' }).click()
  await page.getByRole('button', { name: 'Generate sheet' }).click()
  await expect(page.getByTestId('crop-picker')).toBeVisible({ timeout: 20000 })
  const sideBefore = (await assets(page))[0].images.find((i) => i.role === 'side')!.file
  await page.getByRole('button', { name: 'Approve Side' }).click()
  await expect.poll(async () => (await assets(page))[0].images.find((i) => i.role === 'side')!.file).not.toBe(sideBefore)
  await shot(page, 'm5/sheet-1280x720')
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()

  // search, duplicate, sort
  await detail.getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.getByTestId('asset-card')).toHaveCount(2)
  await page.getByLabel('Search library').fill('copy')
  await expect(page.getByTestId('asset-card')).toHaveCount(1)
  await page.getByLabel('Search library').fill('')

  // shared by every project: a second project sees the same library
  await page.getByRole('menuitem', { name: 'File', exact: true }).click()
  await page.locator('[role=menu] >> text="Close project"').click()
  await newProject(page, 'Second')
  await nav(page, 'Library')
  await expect(page.getByTestId('asset-card')).toHaveCount(2)
  await page.getByTestId('asset-card').first().click()
  await page.getByRole('button', { name: 'Use in scene' }).click()
  await expect(page.getByTestId('cast-summary')).toContainText('Character')
  await s.close()
})

test('[P1][P2][P3][P4][P5][P8] M5: save a setup with no generation, saved prompts, apply with ticks and modes, undo, style lock, update, edit, delete', async () => {
  const root = tempRoot()
  const refImg = await makeImage(join(root, 'ref.png'), 300, 300)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATHS: refImg } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Setups')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()

  // set up the screen, add a reference image, save a setup: nothing is generated (P1)
  await page.locator('#f-style').fill('Gritty painterly, muted earth tones.')
  await page.locator('#f-subject').fill('Two travellers.')
  await page.locator('#f-bg').fill('A mountain pass at dusk.')
  await page.getByRole('button', { name: 'Add reference' }).click()
  await expect(page.getByTestId('ref-thumb')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+s')
  const dlg = page.getByTestId('save-setup')
  await expect(dlg.getByLabel('Save Style')).toBeChecked() // non-empty parts start ticked
  await expect(dlg.getByLabel('Save Subject')).toBeChecked()
  await expect(dlg.getByLabel('Save Cast')).not.toBeChecked() // empty parts do not
  await shot(page, 'm5/save-setup-1280x720')
  await dlg.getByLabel('Name').fill('Mountain camp')
  await page.getByRole('button', { name: 'Save setup', exact: true }).last().click()
  await expect.poll(async () => (await setups(page)).length).toBe(1)
  expect((await gens(page)).length).toBe(0)
  const saved = (await setups(page))[0]
  expect(saved.parts.style.text).toBe('Gritty painterly, muted earth tones.')
  expect(saved.parts.style).toBeDefined()
  expect(saved.parts.keep.refs[0]).toMatch(/^l:setups\//) // the image was copied into the shared library

  // saved prompts menu on the Subject field (P2): save the typed text, clear, search and insert
  await page.locator('#f-subject').fill('Two wary travellers, back to back.')
  await page.getByRole('button', { name: 'Saved subject prompts' }).click()
  const menuEl = page.getByTestId('saved-menu')
  await menuEl.getByLabel('Name for this saved prompt').fill('Wary travellers')
  await menuEl.getByRole('button', { name: 'Save', exact: true }).click()
  await page.locator('#f-subject').fill('')
  await page.getByRole('button', { name: 'Saved subject prompts' }).click()
  await page.getByLabel('Search saved prompts').fill('wary')
  await expect(page.getByTestId('saved-item')).toHaveCount(1)
  await page.getByTestId('saved-item').getByRole('button', { name: 'Replace' }).click()
  await expect(page.locator('#f-subject')).toHaveValue('Two wary travellers, back to back.')
  await page.locator('#f-subject').fill('First line.')
  await page.getByRole('button', { name: 'Saved subject prompts' }).click()
  await page.getByTestId('saved-item').getByRole('button', { name: 'Append' }).click()
  await expect(page.locator('#f-subject')).toHaveValue('First line.\nTwo wary travellers, back to back.')
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+z') // one undo step
  await expect(page.locator('#f-subject')).toHaveValue('First line.')

  // Setups view: list, filters, search, favourite (P3)
  await nav(page, 'Setups')
  await expect(page.getByTestId('setup-item')).toHaveCount(2)
  await page.getByRole('button', { name: 'Prompts', exact: true }).click()
  await expect(page.getByTestId('setup-item')).toHaveCount(1)
  await expect(page.getByTestId('setup-item')).toContainText('Wary travellers')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByLabel('Filter by contents').selectOption('keep')
  await expect(page.getByTestId('setup-item')).toHaveCount(1)
  await page.getByLabel('Filter by contents').selectOption('')
  await page.getByLabel('Search setups').fill('camp')
  await expect(page.getByTestId('setup-item')).toHaveCount(1)
  await page.getByLabel('Search setups').fill('')
  await page.getByRole('button', { name: '☆ Favourite' }).click()
  await page.getByRole('button', { name: 'Favourites', exact: true }).click()
  await expect(page.getByTestId('setup-item')).toHaveCount(1)
  await page.getByRole('button', { name: 'All', exact: true }).click()

  // change the screen, then apply only some parts, with append mode, previewed first (P4)
  await nav(page, 'Editor')
  await page.locator('#f-subject').fill('Something else.')
  await page.locator('#f-bg').fill('Old background.')
  await nav(page, 'Setups')
  await page.getByTestId('setup-item').filter({ hasText: 'Mountain camp' }).click()
  const apply = page.getByTestId('apply-panel')
  await expect(apply.getByLabel('Apply Cast', { exact: true })).toBeDisabled() // not in this setup
  await shot(page, 'm5/setups-1280x720')
  await apply.getByLabel('Apply Style', { exact: true }).uncheck()
  await apply.getByLabel('Apply Subject', { exact: true }).uncheck()
  await apply.getByLabel('Apply Keep and references', { exact: true }).uncheck()
  await apply.getByLabel('Apply Generation', { exact: true }).uncheck()
  await apply.getByLabel('Apply Size and output', { exact: true }).uncheck()
  await apply.getByLabel('How to apply Background').selectOption('append')
  await expect(page.getByTestId('apply-preview')).toContainText('Old background.')
  await expect(page.getByTestId('apply-preview')).toContainText('A mountain pass at dusk.')
  await page.getByRole('button', { name: 'Apply 1 part' }).click()
  await nav(page, 'Editor')
  await expect(page.locator('#f-bg')).toHaveValue('Old background.\nA mountain pass at dusk.')
  await expect(page.locator('#f-subject')).toHaveValue('Something else.') // unticked parts untouched
  expect((await gens(page)).length).toBe(0) // applying never generates
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+z')
  await expect(page.locator('#f-bg')).toHaveValue('Old background.')

  // apply everything with Replace, in ONE undo step
  await nav(page, 'Setups')
  await page.getByTestId('setup-item').filter({ hasText: 'Mountain camp' }).click()
  await page.getByRole('button', { name: /Apply \d parts/ }).click()
  await nav(page, 'Editor')
  await expect(page.locator('#f-subject')).toHaveValue('Two travellers.')
  await expect(page.locator('#f-bg')).toHaveValue('A mountain pass at dusk.')
  await expect(page.locator('#f-style')).toHaveValue('Gritty painterly, muted earth tones.')
  await expect(page.getByTestId('ref-thumb')).toHaveCount(1)
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+z')
  await expect(page.locator('#f-subject')).toHaveValue('Something else.')
  await expect(page.locator('#f-bg')).toHaveValue('Old background.')
  await expect(page.locator('#f-style')).toHaveValue('Gritty painterly, muted earth tones.') // it was the same text, so this part did not change

  // generate, accept: the style locks; a locked style is not replaced without a deliberate unlock (P5)
  await page.locator('#f-subject').fill('two travellers')
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  const req = (await gens(page))[0]
  expect(req.request.sent.images).toBe(1) // the reference image went along (new image uses the edit endpoint with refs)
  await nav(page, 'Setups')
  await page.getByTestId('setup-item').filter({ hasText: 'Mountain camp' }).click()
  await expect(page.getByTestId('style-lock-warning')).toBeVisible()
  await expect(page.getByTestId('apply-panel').getByLabel('Apply Style', { exact: true })).not.toBeChecked()
  await shot(page, 'm5/setups-style-locked-1280x720')
  await page.getByTestId('apply-panel').getByLabel('Apply Style', { exact: true }).check()
  await page.getByRole('button', { name: /Apply \d parts/ }).click()
  await page.getByRole('dialog', { name: 'Unlock the style?' }).getByRole('button', { name: 'Unlock and apply' }).click()
  expect(await store<number>(page, '(s) => s.doc.styleVersion')).toBe(1) // unlocked; the new version is made when the next result is accepted
  expect(await store<boolean>(page, '(s) => s.doc.styleLocked')).toBe(false)

  // update from the current screen after confirmation (P8), then edit, duplicate, delete with confirmation
  await nav(page, 'Editor')
  await page.locator('#f-subject').fill('Updated subject.')
  await nav(page, 'Setups')
  await page.getByTestId('setup-item').filter({ hasText: 'Mountain camp' }).click()
  await page.getByRole('button', { name: 'Update from current screen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Update setup' }).click()
  await expect.poll(async () => (await setups(page)).find((x) => x.name === 'Mountain camp')!.parts.subject.text).toBe('Updated subject.')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Camp renamed')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByTestId('setup-title')).toHaveText('Camp renamed')
  await page.getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.getByTestId('setup-item')).toHaveCount(3)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByTestId('setup-item')).toHaveCount(2)
  await s.close()
})

test('[P9][P10] M5: missing items are named while the rest applies; export and import with name clashes', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_SAVE: join(root, 'export.imgsetup'), LUCENT_TEST_DIALOG_SETUP_FILE: join(root, 'export.imgsetup') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'IO')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()

  // a setup whose cast points at a character that no longer exists
  const ch = await invoke<Asset>(page, 'lib:asset:create', { type: 'character', name: 'Bob' })
  await invoke(page, 'setup:save', { name: 'Needs Bob', parts: { subject: { text: 'Bob waits.' }, size: { width: 1920, height: 1080, dpi: 300, format: 'png', transparency: false }, cast: { mode: 'per-character', members: [{ id: 'm', assetId: ch.id, assetVersion: 1, name: 'Bob', equipmentIds: [], action: '' }] } } })
  await invoke(page, 'lib:asset:delete', { id: ch.id })
  await invoke(page, 'setup:save', { name: 'Plain', parts: { subject: { text: 'Plain text.' } } })
  await nav(page, 'Setups')
  await page.getByTestId('setup-item').filter({ hasText: 'Needs Bob' }).click()
  await expect(page.getByTestId('apply-missing')).toContainText('character Bob')
  await page.getByRole('button', { name: /Apply \d parts/ }).click()
  await expect(page.getByTestId('toast').last()).toContainText('Missing and skipped: character Bob')
  await nav(page, 'Editor')
  await expect(page.locator('#f-subject')).toHaveValue('Bob waits.') // the rest applied
  expect(await store<number>(page, '(s) => s.form.width')).toBe(1920)
  expect(await store<number>(page, '(s) => s.form.cast.members.length')).toBe(0)

  // export all, delete one, then import with clashes
  await nav(page, 'Setups')
  await page.getByRole('button', { name: 'Export all' }).click()
  await expect.poll(() => existsSync(join(root, 'export.imgsetup'))).toBe(true)
  await invoke(page, 'key:set', { key: 'sk-secret-key-123' })
  await page.getByRole('button', { name: 'Export all' }).click()
  const bytes = readFileSync(join(root, 'export.imgsetup'))
  expect(bytes.toString('latin1')).not.toContain('sk-secret-key-123')
  expect(bytes.length).toBeGreaterThan(50)
  const toDelete = (await setups(page)).find((x) => x.name === 'Plain')!
  await invoke(page, 'setup:delete', { id: toDelete.id })
  await page.getByRole('button', { name: 'Import file' }).click()
  const imp = page.getByTestId('import-dialog')
  await expect(imp).toContainText('Needs Bob')
  await expect(imp.getByText('You already have a setup with this name.')).toHaveCount(1) // only "Needs Bob" clashes
  await imp.getByLabel('What to do with Needs Bob').selectOption('both')
  await shot(page, 'm5/import-1280x720')
  await page.getByRole('button', { name: 'Import', exact: true }).last().click()
  await expect.poll(async () => (await setups(page)).map((x) => x.name).sort()).toEqual(['Needs Bob', 'Needs Bob 2', 'Plain'])
  // skip and replace
  await page.getByRole('button', { name: 'Import file' }).click()
  await page.getByLabel('What to do with Needs Bob').selectOption('skip')
  await page.getByLabel('What to do with Plain').selectOption('replace')
  await page.getByRole('button', { name: 'Import', exact: true }).last().click()
  await expect.poll(async () => (await setups(page)).length).toBe(3) // nothing added: one skipped, one replaced
  await s.close()
})

test('[P6][P7] M5: a new project starts from saved setups in order, or another project, without opening any history', async () => {
  const root = tempRoot()
  const refImg = await makeImage(join(root, 'ref.png'), 200, 200)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATHS: refImg } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  const mk = async (name: string, parts: object) => invoke(page, 'setup:save', { name, parts })
  await newProject(page, 'Source')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await mk('Gritty painterly', { style: { text: 'Gritty painterly.', refs: [] } })
  await mk('Mountain camp', { style: { text: 'Camp style.', refs: [] }, background: { text: 'A mountain pass at dusk.' }, size: { width: 1920, height: 1080, dpi: 300, format: 'png', transparency: false } })
  await mk('Wary travellers', { subject: { text: 'Two travellers making camp, wary.' }, keep: { chips: ['Pose'], refs: [] } })
  await mk('Cover size', { size: { width: 1600, height: 2560, dpi: 300, format: 'png', transparency: false } })
  await page.getByRole('menuitem', { name: 'File', exact: true }).click()
  await page.locator('[role=menu] >> text="Close project"').click()

  // New project dialog (mockup 07): tick three setups, order decides who wins
  await page.getByRole('button', { name: 'New project' }).first().click()
  const np = page.getByTestId('new-project')
  await np.getByLabel('Project name').fill('Mountain pass')
  await np.getByLabel('Start with Gritty painterly').check()
  await np.getByLabel('Start with Mountain camp').check()
  await np.getByLabel('Start with Wary travellers').check()
  await expect(np.getByTestId('np-preview').locator('[data-part=style]')).toContainText('Camp style.') // later ones win
  await expect(np.getByTestId('np-preview').locator('[data-part=style]')).toContainText('from Mountain camp')
  await expect(np.getByTestId('np-preview').locator('[data-part=subject]')).toContainText('from Wary travellers')
  await np.getByLabel('Move Mountain camp up').click() // Camp, Gritty, Wary
  await expect.poll(async () => np.getByTestId('np-setup').first().innerText()).toContain('Mountain camp')
  await expect(np.getByTestId('np-preview').locator('[data-part=style]')).toContainText('Gritty painterly.') // Gritty is now after Camp, so it wins
  await shot(page, 'm5/new-project-1280x720')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForSelector('[data-testid="canvas"]')
  // the new project's prompt screen starts with the combined settings; no history was opened
  await expect(page.locator('#f-style')).toHaveValue('Gritty painterly.')
  await expect(page.locator('#f-subject')).toHaveValue('Two travellers making camp, wary.')
  await expect(page.locator('#f-bg')).toHaveValue('A mountain pass at dusk.')
  expect(await store<number>(page, '(s) => s.form.width')).toBe(1920)
  expect((await invoke<unknown[]>(page, 'gen:list', {})).length).toBe(0)
  // a new image in it starts from those settings too
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.locator('#f-subject')).toHaveValue('Two travellers making camp, wary.')

  // deleting a setup never changes the existing project (P7)
  await nav(page, 'Setups')
  for (const n of ['Mountain camp', 'Wary travellers', 'Gritty painterly', 'Cover size']) {
    await page.getByTestId('setup-item').filter({ hasText: n }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  }
  await expect(page.getByTestId('setup-item')).toHaveCount(0)
  await nav(page, 'Editor')
  await expect(page.locator('#f-subject')).toHaveValue('Two travellers making camp, wary.')
  expect(await store<string>(page, '(s) => s.projectDefaults.subject.text')).toBe('Two travellers making camp, wary.')

  // copy another project's current settings (P6)
  await page.getByRole('menuitem', { name: 'File', exact: true }).click()
  await page.locator('[role=menu] >> text="Close project"').click()
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByLabel('Project name').fill('Copy')
  await page.getByLabel('Or copy current settings from').selectOption({ label: 'Mountain pass' })
  await expect(page.getByTestId('np-preview').locator('[data-part=background]')).toContainText('A mountain pass at dusk.')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForSelector('[data-testid="canvas"]')
  await expect(page.locator('#f-bg')).toHaveValue('A mountain pass at dusk.')
  await s.close()
  void drag; void menu; void writeFileSync
})
