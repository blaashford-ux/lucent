import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot } from './helpers'

const PORT = 8791
const PASSWORD = 'test-password-1'

test('web access: a browser signs in, takes over, imports, exports and hands back', async () => {
  const root = tempRoot()
  const img = await makeImage(join(root, 'photo.png'), 640, 480)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p') })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'Remote')

  // off until switched on
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByTestId('web-status')).toHaveText('Off.')
  await page.getByLabel('Web password').fill(PASSWORD)
  await page.getByLabel('Web port').fill(String(PORT))
  await page.getByRole('button', { name: 'Turn on' }).click()
  await expect(page.getByTestId('web-status')).toContainText(`http://127.0.0.1:${PORT}`)
  // no screenshot here: this screen shows the machine's real Tailscale address

  // a window with no preload bridge is what any browser sees
  const downloads = join(root, 'downloaded.png')
  const opened = s.app.waitForEvent('window')
  await s.app.evaluate(({ BrowserWindow, session }, a) => {
    const part = session.fromPartition('remote')
    part.on('will-download', (_e, item) => item.setSavePath(a.downloads))
    const w = new BrowserWindow({ width: 1280, height: 720, webPreferences: { session: part, sandbox: true, contextIsolation: true } })
    void w.loadURL(`http://127.0.0.1:${a.port}`)
  }, { port: PORT, downloads })
  const web = await opened
  const errors: string[] = []
  web.on('pageerror', (e) => errors.push(e.message))
  await web.getByLabel('Password').fill('wrong-password')
  await web.getByRole('button', { name: 'Sign in' }).click()
  await expect(web.getByRole('alert')).toHaveText('Wrong password.')
  await web.getByLabel('Password').fill(PASSWORD)
  await web.getByRole('button', { name: 'Sign in' }).click()

  // the browser now works on the open project, and the window says so
  await expect(web.getByTestId('title')).toContainText('Remote')
  await expect(page.getByTestId('in-use')).toBeVisible()
  await expect(invoke(page, 'doc:list', undefined)).rejects.toThrow(/another screen/)

  const chooser = web.waitForEvent('filechooser')
  await menu(web, 'File', 'Open image…')
  await (await chooser).setFiles(img)
  await expect(web.getByTestId('title')).toContainText('photo')
  await expect(web.getByTestId('canvas')).toBeVisible()
  await web.getByRole('button', { name: 'Images', exact: true }).click()
  await expect(web.locator('[data-testid=project-image]')).toHaveCount(1)
  await web.getByRole('button', { name: 'Editor', exact: true }).click()
  await shot(web, 'm10/browser-editor-1280x720')

  // PC-only things are refused
  await expect(web.evaluate(() => window.lucent.invoke('key:set', { key: 'sk-test' }))).rejects.toThrow(/on the PC/)

  await web.getByRole('button', { name: 'Export', exact: true }).first().click()
  await expect(web.getByText('The file downloads to this device.')).toBeVisible()
  await web.getByRole('dialog').getByRole('button', { name: 'Export', exact: true }).click()
  await expect.poll(() => existsSync(downloads)).toBe(true)

  // take it back on the PC: it shows the browser's work
  await page.getByRole('button', { name: 'Use here' }).click()
  await expect(page.getByTestId('title')).toContainText('photo')
  await expect(web.getByTestId('in-use')).toBeVisible()

  // switching off closes the door
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.getByTestId('web-status')).toHaveText('Off.')
  await expect(fetch(`http://127.0.0.1:${PORT}`)).rejects.toThrow()
  expect(errors).toEqual([])
  await s.close()
})
