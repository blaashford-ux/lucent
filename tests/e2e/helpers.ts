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
  // LUCENT_PACKAGED=1 runs the packaged (installed-style) app from release/ (win-unpacked or linux-unpacked) instead of the source build.
  const app = process.env.LUCENT_PACKAGED
    ? await electron.launch({ executablePath: resolve(process.platform === 'win32' ? 'release/win-unpacked/Lucent.exe' : 'release/linux-unpacked/lucent'), args: ['--no-sandbox', '--disable-gpu'], env })
    : await electron.launch({ args: ['--no-sandbox', '--disable-gpu', resolve('out/main/index.js')], env })
  const page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message, (e.stack ?? '').split('\n').slice(0, 4).join(' | ')))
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

/** Screen position of a document coordinate, using the app's own zoom and pan. */
export async function docToScreen(page: Page, x: number, y: number) {
  const box = (await page.getByTestId('canvas').boundingBox())!
  const v = await page.evaluate(() => {
    const s = (window as unknown as { __store: { getState: () => { zoom: number; pan: { x: number; y: number } } } }).__store.getState()
    return { zoom: s.zoom, px: s.pan.x, py: s.pan.y }
  })
  return { x: box.x + v.px + x * v.zoom, y: box.y + v.py + y * v.zoom }
}

export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8, mods: string[] = []) {
  for (const m of mods) await page.keyboard.down(m)
  const a = await docToScreen(page, from.x, from.y)
  const b = await docToScreen(page, to.x, to.y)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps })
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
}

export async function noiseImage(file: string, w: number, h: number) {
  const buf = Buffer.alloc(w * h * 3)
  let s = 12345
  for (let i = 0; i < buf.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; buf[i] = s >>> 24 }
  writeFileSync(file, await sharp(buf, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer())
  return file
}

export async function rgba(file: string) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, w: info.width, h: info.height }
}

export async function openImage(s: Session, path: string) {
  await menu(s.page, 'File', 'Open image…')
  void path
}
