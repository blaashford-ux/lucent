import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { generate, invoke, launch, menu, newProject, setSize, shot, tempRoot } from './helpers'
import { startStub } from './stub'

const SECRET = 'sk-good'

test('[E2] M1: key storage, exact sizes, style text, cost ledger (stub API)', async () => {
  const stub = await startStub()
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_PROVIDER: 'openai', LUCENT_OPENAI_BASE_URL: stub.url } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Keys')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByTestId('key-status')).toContainText('No key saved')

  // a bad key is checked for free, rejected and not stored
  await page.getByRole('textbox', { name: 'API key' }).fill('sk-bad')
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('key-message')).toContainText('rejected')
  await expect(page.getByTestId('key-status')).toContainText('No key saved')

  // the good key is stored, never shown again, never in the page
  await page.getByRole('textbox', { name: 'API key' }).fill(SECRET)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByTestId('key-message')).toContainText('saved and checked')
  await expect(page.getByTestId('key-status')).toContainText('A key is saved')
  expect(await page.locator('body').innerText()).not.toContain(SECRET)
  expect(await page.evaluate(() => JSON.stringify(Object.keys(window)).includes('apiKey'))).toBe(false)
  expect(readFileSync(join(s.userData, 'key.bin')).toString()).not.toContain(SECRET)
  expect(readFileSync(join(s.userData, 'state.json')).toString()).not.toContain(SECRET)
  await shot(page, 'm1/settings-1280x720')

  // exact target 1920x1080: requests 1920x1088, trims 8 rows
  await page.getByRole('button', { name: 'Editor' }).click()
  await page.keyboard.press('Control+n')
  const dlg = page.getByRole('dialog', { name: 'New image' })
  await dlg.getByLabel('Name').fill('HD')
  await dlg.getByLabel('Width in pixels').fill('1920')
  await dlg.getByLabel('Height in pixels').fill('1080')
  await dlg.getByLabel('Height in pixels').press('Enter')
  await expect(dlg.getByTestId('fit-hint')).toContainText('1920×1088')
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await page.locator('#f-style').fill('Gritty painterly, muted earth tones.')
  await generate(page, 'a mountain pass')
  await expect(page.getByTestId('result-bar')).toBeVisible()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.getByTestId('image-size')).toHaveText('1920 × 1080')

  const gen = stub.requests.find((r) => r.url === '/v1/images/generations')!
  expect(gen.auth).toBe(`Bearer ${SECRET}`)
  expect(JSON.parse(gen.body)).toMatchObject({ size: '1920x1088', model: 'gpt-image-2.6-sunburst' })
  expect(JSON.parse(gen.body).prompt).toContain('Style: Gritty painterly, muted earth tones.')
  expect(JSON.parse(gen.body).input_fidelity).toBeUndefined()

  // raw response saved before processing; final file is exactly 1920x1080
  const proj = join(s.projects, 'Keys')
  const raw = readdirSync(join(proj, 'raw')).filter((f) => f.endsWith('-1.png'))
  expect(raw).toHaveLength(1)
  expect((await sharp(join(proj, 'raw', raw[0])).metadata()).height).toBe(1088)
  const gens = await invoke<{ files: string[]; costUsd: number; prompt: string; request: { sent: { prompt: string } } }[]>(page, 'gen:list', {})
  const meta = await sharp(join(proj, gens[0].files[0])).metadata()
  expect([meta.width, meta.height]).toEqual([1920, 1080])
  expect(gens[0].costUsd).toBeCloseTo((100 * 5 + 2000 * 30) / 1e6, 6) // from the response usage
  expect(gens[0].request.sent.prompt).toContain('Gritty painterly, muted earth tones.')
  await expect(page.getByTestId('spend-today')).toContainText('US$0.06')

  // Style is now locked and read-only; the locked text is what later requests send
  await expect(page.locator('#f-style')).toHaveAttribute('readonly', '')
  await page.waitForTimeout(500)

  // ledger by day and project
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByTestId('ledger-total')).toContainText('US$0.06')
  await expect(page.locator('table').filter({ hasText: 'Keys' })).toBeVisible()

  // remove key with confirmation
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByTestId('key-status')).toContainText('No key saved')
  expect(existsSync(join(s.userData, 'key.bin'))).toBe(false)
  await s.close()
  await stub.close()
})

test('[E4][E5] M1: no key, and errors say what happened (E4, E5)', async () => {
  const stub = await startStub()
  const s = await launch({ env: { LUCENT_PROVIDER: 'openai', LUCENT_OPENAI_BASE_URL: stub.url } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Errs')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()

  // no key
  await generate(page, 'a fox')
  const toast = page.getByTestId('error-toast')
  await expect(toast).toContainText('No API key is set')
  await expect(toast).toContainText('Not billed')
  await expect(toast.getByRole('button', { name: 'Copy details' })).toBeVisible()
  await shot(page, 'm1/error-no-key-1280x720')
  await toast.getByRole('button', { name: 'Dismiss' }).click()

  // set a good key through the API, then moderation: never auto-retried, no Retry offered
  await invoke(page, 'key:set', { key: stub.goodKey })
  stub.setMode('moderation')
  const before = stub.requests.filter((r) => r.url.startsWith('/v1/images')).length
  await generate(page, 'a fox')
  await expect(page.getByTestId('error-toast')).toContainText('content filter')
  await expect(page.getByTestId('error-toast').getByRole('button', { name: 'Retry' })).toHaveCount(0)
  await page.waitForTimeout(500)
  expect(stub.requests.filter((r) => r.url.startsWith('/v1/images')).length - before).toBe(1)
  await s.close()
  await stub.close()
})

test('[E4][E5] M1: mock-provider error messages, retry rules and offline', async () => {
  const s = await launch({ env: { LUCENT_PROVIDER: 'mock' } })
  const { page } = s
  await newProject(page, 'Mock')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  const cases: [string, string, string][] = [
    ['[[badkey]]', 'rejected the API key', 'Not billed'],
    ['[[offline]]', 'Could not reach OpenAI', 'Not billed'],
    ['[[server]]', 'server error', 'Retry'],
    ['[[timeout]]', 'timed out', 'may still have been billed']
  ]
  for (const [marker, text, extra] of cases) {
    await generate(page, `x ${marker}`)
    const t = page.getByTestId('error-toast').last()
    await expect(t).toContainText(text, { timeout: 15000 })
    await expect(t).toContainText(extra)
    await t.getByRole('button', { name: 'Dismiss' }).click()
  }
  // timeouts ask before retrying
  await generate(page, 'y [[timeout]]')
  await page.getByTestId('error-toast').getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('dialog', { name: 'Retry after a timeout?' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await s.close()
})

test('[E5][G1][F3] M1: missing file on accept, spend warning, advanced drawer, export, capability checks', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_FOLDER: join(root, 'out') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Misc')
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: 'Create', exact: true }).click()

  // advanced drawer shows the exact request, with no key or image data
  await page.locator('#f-subject').fill('a lighthouse')
  await page.getByRole('button', { name: 'Advanced settings' }).click()
  const exact = await page.getByTestId('exact-request').innerText()
  expect(exact).toContain('"size": "1024x1024"')
  expect(exact).toContain('POST /v1/images/generations')
  expect(exact).not.toMatch(/Bearer|sk-/)
  await shot(page, 'm1/advanced-1280x720')
  await page.getByRole('button', { name: 'Done' }).click()

  // spend warning: confirmation limit of 0 forces a dialog
  await invoke(page, 'app:setConfig', { confirmAbove: 0 })
  await page.reload()
  await page.waitForSelector('[data-testid="canvas"]')
  await page.locator('#f-subject').fill('a lighthouse')
  await page.locator('#generate').click()
  await expect(page.getByRole('dialog', { name: 'Send this request?' })).toBeVisible()
  await page.getByRole('button', { name: 'Generate', exact: true }).last().click()
  await expect(page.getByTestId('result-bar')).toBeVisible()

  // missing file: accept says so
  const gens = await invoke<{ files: string[] }[]>(page, 'gen:list', {})
  const file = join(s.projects, 'Misc', gens[0].files[0])
  expect(existsSync(file)).toBe(true)
  rmSync(file)
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.getByTestId('error-toast')).toContainText('file this job needs is missing')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()

  // regenerate, accept, export with options
  await page.locator('#generate').click()
  await page.getByRole('button', { name: 'Generate', exact: true }).last().click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.locator('.layer')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+E')
  await expect(page.getByTestId('export-dialog')).toBeVisible()
  await page.getByLabel('Name').first().fill('out-image')
  await page.getByRole('button', { name: 'Browse…' }).click()
  await page.getByLabel('Format').selectOption('jpeg')
  await page.getByLabel('Export width').fill('512')
  await page.getByLabel('DPI').fill('150')
  await shot(page, 'm1/export-1280x720')
  await page.getByRole('button', { name: 'Export', exact: true }).last().click()
  const out = join(root, 'out', 'out-image.jpg')
  await expect.poll(() => existsSync(out)).toBe(true)
  const m = await sharp(out).metadata()
  expect([m.width, m.height, m.density]).toEqual([512, 512, 150])

  // exporting again asks before overwriting
  await page.keyboard.press('Control+Shift+E')
  await page.getByLabel('Name').first().fill('out-image')
  await page.getByLabel('Format').selectOption('jpeg')
  await page.getByRole('button', { name: 'Export', exact: true }).last().click()
  const replace = page.getByRole('dialog', { name: 'Replace the existing file?' })
  await expect(replace).toBeVisible()
  await replace.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Cancel' }).click()

  // capability checks with the mock provider are honestly "not verified"
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByTestId('model-gpt-image-2.6-sunburst')).toContainText('transparency: not verified')
  await page.getByRole('button', { name: 'Run capability checks' }).click()
  await page.getByRole('button', { name: 'Run checks' }).click()
  await expect(page.getByTestId('cap-results')).toContainText('not verified')
  await shot(page, 'm1/settings-capabilities-1280x720')
  await s.close()
})

test('[E1] M1: first run asks for key and folder', async () => {
  const root = tempRoot()
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), firstRun: true, env: { LUCENT_TEST_DIALOG_FOLDER: join(root, 'chosen') } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await expect(page.getByTestId('first-run')).toBeVisible()
  await shot(page, 'm1/first-run-1280x720')
  await page.getByRole('button', { name: 'Browse…' }).click()
  await page.getByRole('textbox', { name: 'API key' }).fill('sk-whatever')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByTestId('first-run')).toBeHidden()
  const st = JSON.parse(readFileSync(join(s.userData, 'state.json'), 'utf8'))
  expect(st.firstRunDone).toBe(true)
  expect(st.projectsDir).toBe(join(root, 'chosen'))
  await s.close()
  void menu
})
