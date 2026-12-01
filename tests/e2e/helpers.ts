import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import sharp from 'sharp'

export interface Session {
  app: ElectronApplication
  page: Page
  userData: string
  projects: string
  close: () => Promise<void>
}

export function tempRoot(): string {
  const base = resolve('tests/.tmp')
  mkdirSync(base, { recursive: true })
  return mkdtempSync(join(base, 't-'))
}

export async function makeImage(file: string, w = 1200, h = 800): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g"><stop offset="0" stop-color="#3a6ea5"/><stop offset="1" stop-color="#c0803a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 4}" fill="#e8d9a8"/></svg>`
  writeFileSync(file, await sharp(Buffer.from(svg)).png().toBuffer())
  return file
}

export async function launch(opts: { userData?: string; projects?: string; env?: Record<string, string>; size?: [number, number]; firstRun?: boolean; state?: Record<string, unknown> } = {}): Promise<Session> {
  const root = opts.userData ? '' : tempRoot()
  const userData = opts.userData ?? join(root, 'userdata')
  const projects = opts.projects ?? join(root, 'projects')
  const statePath = join(userData, 'state.json')
  mkdirSync(userData, { recursive: true })
  if (!existsSync(statePath) && !opts.firstRun) writeFileSync(statePath, JSON.stringify({ firstRunDone: true, ...opts.state }))
  const env = { ...process.env } as Record<string, string>
  delete env.NODE_OPTIONS
  delete env.ELECTRON_RENDERER_URL
  Object.assign(env, {
    LUCENT_TEST: '1', LUCENT_PROVIDER: 'mock', LUCENT_USER_DATA: userData, LUCENT_PROJECTS_DIR: projects, LUCENT_MOCK_DELAY: '60',
    ...opts.env
  })
  const app = await electron.launch({ args: ['--no-sandbox', '--disable-gpu', resolve('out/main/index.js')], env })
  const page = await app.firstWindow()
  await page.waitForSelector('#app')
  if (opts.size) await setSize(app, ...opts.size)
  return { app, page, userData, projects, close: () => app.close().catch(() => undefined) }
}

export async function setSize(app: ElectronApplication, w: number, h: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(w, h)
    win.center()
  }, [w, h])
  await new Promise((r) => setTimeout(r, 400))
}

export async function newProject(page: Page, name: string) {
  await page.getByRole('button', { name: 'New project' }).first().click()
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForSelector('[data-testid="canvas"]')
}

export async function menu(page: Page, top: string, item: string) {
  await page.getByRole('menuitem', { name: top, exact: true }).click()
  await page.locator(`[role=menu] >> text="${item}"`).first().click()
}

export const shot = (page: Page, name: string) => page.screenshot({ path: `docs/screenshots/${name}.png` })

/** Run an IPC call from the page, as the app itself would. */
export const invoke = <T = unknown>(page: Page, channel: string, arg?: unknown) =>
  page.evaluate(([c, a]) => (window as unknown as { lucent: { invoke: (c: string, a: unknown) => Promise<unknown> } }).lucent.invoke(c as string, a), [channel, arg]) as Promise<T>

export async function generate(page: Page, subject: string) {
  await page.locator('#f-subject').fill(subject)
  await page.locator('#generate').click()
}
