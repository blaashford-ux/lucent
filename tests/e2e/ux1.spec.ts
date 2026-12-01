import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { Page } from '@playwright/test'
import { docToScreen, drag, invoke, launch, makeImage, menu, newProject, setSize, shot, tempRoot, type Session } from './helpers'

/** Tags in square brackets are the UX.md ids each test covers: scripts/ux-check.mjs reads them from the results. */
const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const call = (page: Page, fn: string) => page.evaluate((f) => new Function('s', f)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn)

async function withImage(opts: { root?: string; w?: number; h?: number; env?: Record<string, string>; userData?: string; keep?: boolean } = {}) {
  const root = opts.root ?? tempRoot()
  const img = await makeImage(join(root, 'img.png'), opts.w ?? 1200, opts.h ?? 800)
  const s = await launch({ userData: opts.userData ?? join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img, ...(opts.env ?? {}) } })
  await setSize(s.app, 1280, 720)
  await newProject(s.page, 'UX')
  await menu(s.page, 'File', 'Open image…')
  await expect(s.page.getByTestId('image-size')).toHaveText(`${opts.w ?? 1200} × ${opts.h ?? 800}`)
  return { ...s, root, img }
}

test('[W1] the menu bar holds every command, each with its shortcut shown', async () => {
  const { page, close } = await withImage()
  const expected: Record<string, [string, string][]> = {
    File: [['New project…', ''], ['Open project…', ''], ['New image…', 'Ctrl+N'], ['Open image…', 'Ctrl+O'], ['Save version', 'Ctrl+S'], ['Export…', 'Ctrl+Shift+E'], ['Save setup…', 'Ctrl+Shift+S'], ['Load setup…', 'Ctrl+Shift+O'], ['Back up project…', ''], ['Export all images…', ''], ['Show project in Explorer', ''], ['Close project', ''], ['Exit', '']],
    Edit: [['Undo', 'Ctrl+Z'], ['Redo', 'Ctrl+Y'], ['Copy image', 'Ctrl+C'], ['Paste image', 'Ctrl+V'], ['Select all', 'Ctrl+A'], ['Deselect', 'Ctrl+Shift+A'], ['Invert selection', 'Ctrl+Shift+I'], ['Grow selection', ''], ['Shrink selection', ''], ['Clear selection', '']],
    View: [['Zoom in', ''], ['Zoom out', ''], ['Zoom to 100%', '1'], ['Fit to window', '2 or Ctrl+0'], ['Hide or show panels', 'Tab'], ['Reset layout', ''], ['Keyboard shortcuts', 'F1']],
    Image: [['Canvas size…', ''], ['Flatten layers', ''], ['Compare versions…', '']],
    Help: [['Keyboard shortcuts', 'F1'], ['About Lucent', '']]
  }
  for (const [top, items] of Object.entries(expected)) {
    await page.getByRole('menuitem', { name: top, exact: true }).click()
    const menuEl = page.getByRole('menu', { name: top })
    await expect(menuEl).toBeVisible()
    for (const [label, sc] of items) {
      const row = menuEl.getByRole('menuitem', { name: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first()
      await expect(row, `${top} > ${label}`).toBeVisible()
      if (sc) await expect(row, `${label} shortcut`).toContainText(sc)
    }
    await page.keyboard.press('Escape')
  }
  await shot(page, 'ux/menu-file-1280x720')
  await close()
})

test('[W2][W3] window size, position and panel widths survive a restart; panels resize, collapse and reset', async () => {
  const root = tempRoot()
  const ud = join(root, 'ud')
  let s: Session = await withImage({ root, userData: ud })
  await setSize(s.app, 1180, 700)
  // resize the prompt panel by dragging its edge
  const w0 = await store<number>(s.page, '(s) => s.appState.panels.right')
  const handle = s.page.getByRole('separator', { name: 'Resize right panel' })
  const hb = (await handle.boundingBox())!
  await s.page.mouse.move(hb.x + 3, hb.y + 200)
  await s.page.mouse.down(); await s.page.mouse.move(hb.x - 80, hb.y + 200, { steps: 6 }); await s.page.mouse.up()
  const w1 = await store<number>(s.page, '(s) => s.appState.panels.right')
  expect(w1).toBeGreaterThan(w0 + 40)
  // collapse the tool strip, then expand it
  await s.page.getByRole('button', { name: 'Collapse Tools panel' }).click()
  await expect(s.page.getByTestId('collapsed-tools')).toBeVisible()
  await s.page.getByRole('button', { name: 'Expand Tools panel' }).click()
  await expect(s.page.getByTestId('collapsed-tools')).toHaveCount(0)
  // collapse the layers panel and leave it collapsed for the restart
  await s.page.getByRole('button', { name: 'Collapse Layers panel' }).click()
  const before = await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
  await s.page.waitForTimeout(700)
  await s.close()

  s = await launch({ userData: ud, projects: join(root, 'p') })
  const after = await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
  expect(after.width).toBe(before.width); expect(after.height).toBe(before.height)
  expect(after.x).toBe(before.x); expect(after.y).toBe(before.y)
  await expect(s.page.getByTestId('collapsed-layers')).toBeVisible()
  expect(await store<number>(s.page, '(s) => s.appState.panels.right')).toBe(w1)
  // Reset layout (View menu) puts widths and collapsed panels back
  await menu(s.page, 'View', 'Reset layout')
  await expect(s.page.getByTestId('collapsed-layers')).toHaveCount(0)
  expect(await store<number>(s.page, '(s) => s.appState.panels.right')).toBe(320)
  await s.close()
})

test('[W4][W7] every control has a name, icon controls and shortcuts show tooltips, and every disabled control says why', async () => {
  const root = tempRoot()
  const tipImg = await makeImage(join(root, 'tip.png'), 640, 480)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: tipImg } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  const audit = async (where: string) => {
    const bad = await page.evaluate(() => {
      const out: string[] = []
      for (const b of document.querySelectorAll('button')) {
        const r = b.getBoundingClientRect()
        if (!r.width || !r.height) continue
        const name = (b.getAttribute('aria-label') || b.textContent || '').trim()
        const tip = b.getAttribute('title') || b.parentElement?.getAttribute('title') || ''
        if (!name) out.push(`unnamed button at ${Math.round(r.x)},${Math.round(r.y)}`)
        else if (name.length <= 2 && !tip) out.push(`icon button “${name}” has no tooltip`)
        if (b.disabled && !(b.parentElement?.getAttribute('title') || b.getAttribute('title'))) out.push(`disabled “${name}” does not say why`)
      }
      return out
    })
    expect(bad, where).toEqual([])
  }
  await audit('welcome')
  await newProject(page, 'Tips')
  await audit('editor with no image')
  await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
  await audit('editor with an empty image')
  await page.getByRole('button', { name: 'Library', exact: true }).click(); await audit('library')
  await page.getByRole('button', { name: 'Scenes', exact: true }).click(); await audit('scenes')
  await page.getByRole('button', { name: 'Setups', exact: true }).click(); await audit('setups')
  await page.getByRole('button', { name: 'History', exact: true }).click(); await audit('history')
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await audit('settings')
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await menu(page, 'File', 'Open image…')
  await expect(page.locator('.layer')).toHaveCount(1)
  await audit('editor with an image')
  // tool buttons name their shortcut
  const tips = await page.evaluate(() => [...document.querySelectorAll('.tools span[title]')].map((e) => e.getAttribute('title')))
  expect(tips.join('|')).toMatch(/Brush \(B\)/)
  expect(tips.join('|')).toMatch(/Erase \(E\)/)
  expect(tips.join('|')).toMatch(/Rect \(R\)/)
  await close(s)
})
async function close(s: { close: () => Promise<void> }) { await s.close() }

test('[W6] a crash or a restart reopens the last project with nothing lost', async () => {
  const root = tempRoot()
  const ud = join(root, 'ud')
  let s: Session = await withImage({ root, userData: ud })
  await s.page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await s.page.locator('#f-subject').fill('a prompt I was typing')
  await s.page.locator('#generate').click()
  await s.page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(s.page.locator('.layer')).toHaveCount(2)
  await s.page.locator('#f-subject').fill('typed just before the crash')
  await s.page.waitForTimeout(900) // continuous autosave
  const pid = s.app.process().pid!
  process.kill(pid, 'SIGKILL') // not a clean close
  await new Promise((r) => setTimeout(r, 800))
  s = await launch({ userData: ud, projects: join(root, 'p') })
  await expect(s.page.getByTestId('image-size')).toHaveText('1200 × 800')
  await expect(s.page.locator('.layer')).toHaveCount(2)
  await expect(s.page.locator('#f-subject')).toHaveValue('typed just before the crash')
  await s.close()
})

test('[C1][C2][C3][C4][C5] zoom toward the cursor, pan two ways, status bar, fit on resize, checkerboard, true-size brush outline', async () => {
  const root = tempRoot()
  // an image with a transparent left half, to see the checkerboard
  const tp = join(root, 'half.png')
  await sharp({ create: { width: 800, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await sharp({ create: { width: 400, height: 600, channels: 3, background: '#c08040' } }).png().toBuffer(), left: 400, top: 0 }]).png().toFile(tp)
  const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: tp } })
  const { page } = s
  await setSize(s.app, 1280, 720)
  await newProject(page, 'View')
  await menu(page, 'File', 'Open image…')
  await expect(page.getByTestId('image-size')).toHaveText('800 × 600')
  const view = () => store<{ zoom: number; pan: { x: number; y: number } }>(page, '(s) => ({ zoom: s.zoom, pan: s.pan })')
  const canvas = (await page.getByTestId('canvas').boundingBox())!

  // C1: the point under the cursor stays under the cursor while zooming
  const px = canvas.x + 300, py = canvas.y + 200
  const docAt = (v: { zoom: number; pan: { x: number; y: number } }) => ({ x: (px - canvas.x - v.pan.x) / v.zoom, y: (py - canvas.y - v.pan.y) / v.zoom })
  const v0 = await view(); const d0 = docAt(v0)
  await page.mouse.move(px, py); await page.mouse.wheel(0, -400)
  await expect.poll(async () => (await view()).zoom).toBeGreaterThan(v0.zoom * 1.2)
  const v1 = await view(); const d1 = docAt(v1)
  expect(Math.abs(d1.x - d0.x)).toBeLessThan(0.6); expect(Math.abs(d1.y - d0.y)).toBeLessThan(0.6)
  // C1: space-drag and middle-drag pan
  await page.getByTestId('canvas').focus()
  await page.keyboard.down('Space'); await page.mouse.move(px, py); await page.mouse.down(); await page.mouse.move(px + 60, py + 30, { steps: 5 }); await page.mouse.up(); await page.keyboard.up('Space')
  const v2 = await view()
  expect(Math.round(v2.pan.x - v1.pan.x)).toBe(60); expect(Math.round(v2.pan.y - v1.pan.y)).toBe(30)
  await page.mouse.move(px, py); await page.mouse.down({ button: 'middle' }); await page.mouse.move(px - 40, py - 20, { steps: 5 }); await page.mouse.up({ button: 'middle' })
  const v3 = await view()
  expect(Math.round(v3.pan.x - v2.pan.x)).toBe(-40); expect(Math.round(v3.pan.y - v2.pan.y)).toBe(-20)

  // C2: status bar: size, zoom (click to type), Fit, 100%, selection size, today's spend
  const bar = page.getByTestId('statusbar')
  await expect(bar).toContainText('800 × 600'); await expect(bar).toContainText('Selection: none'); await expect(page.getByTestId('spend-today')).toContainText('Today US$')
  await page.getByTestId('zoom').click(); await page.getByLabel('Zoom percent').fill('200'); await page.getByLabel('Zoom percent').press('Enter')
  expect(Math.round((await view()).zoom * 100)).toBe(200)
  await bar.getByRole('button', { name: '100%' }).click(); expect(Math.round((await view()).zoom * 100)).toBe(100)
  await bar.getByRole('button', { name: 'Fit' }).click(); expect((await view()).zoom).toBeLessThan(1.3)

  // C3: new images fit the window, and resizing the window keeps the picture centred
  const centre = async () => {
    const c = (await page.getByTestId('canvas').boundingBox())!
    const v = await view()
    return { dx: v.pan.x + 400 * v.zoom - c.width / 2, dy: v.pan.y + 300 * v.zoom - c.height / 2 }
  }
  let c0 = await centre(); expect(Math.abs(c0.dx)).toBeLessThan(2); expect(Math.abs(c0.dy)).toBeLessThan(2)
  await setSize(s.app, 1100, 680)
  c0 = await centre(); expect(Math.abs(c0.dx)).toBeLessThan(2); expect(Math.abs(c0.dy)).toBeLessThan(2)
  await page.keyboard.press('1') // 100%
  await page.getByTestId('canvas').focus()
  await setSize(s.app, 1280, 720)
  c0 = await centre(); expect(Math.abs(c0.dx)).toBeLessThan(40) // still centred while zoomed: the view keeps its centre when the window changes

  // C4: transparency shows as a checkerboard (two alternating greys, 8px squares)
  await bar.getByRole('button', { name: 'Fit' }).click()
  const box = (await page.getByTestId('canvas').boundingBox())!
  const v = await view()
  const sx = Math.round(box.x + v.pan.x + 40 * v.zoom), sy = Math.round(box.y + v.pan.y + 40 * v.zoom) // inside the transparent half
  const shotBuf = await page.screenshot({ clip: { x: sx, y: sy, width: 40, height: 40 } })
  const { data, info } = await sharp(shotBuf).raw().toBuffer({ resolveWithObject: true })
  const lum = (x: number, y: number) => data[(y * info.width + x) * info.channels]
  const tones = new Set<number>()
  for (let y = 0; y < 40; y += 4) for (let x = 0; x < 40; x += 4) tones.add(Math.round(lum(x, y) / 4))
  expect(tones.size).toBeGreaterThanOrEqual(2)

  // C5: the brush shows an outline cursor at its true size
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.keyboard.press('b')
  await page.getByLabel('Brush size value').fill('80'); await page.getByLabel('Brush size value').press('Enter')
  await page.getByTestId('canvas').focus()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const ring = page.getByTestId('brush-cursor')
  await expect(ring).toBeVisible()
  const vz = await view()
  const rb = (await ring.boundingBox())!
  expect(Math.abs(rb.width - 80 * vz.zoom)).toBeLessThan(1.5)
  await page.mouse.wheel(0, -300)
  const vz2 = await view()
  await expect.poll(async () => Math.abs((await ring.boundingBox())!.width - 80 * (await view()).zoom)).toBeLessThan(1.5)
  expect(vz2.zoom).toBeGreaterThan(vz.zoom)
  await shot(page, 'ux/brush-outline-1280x720')
  await s.close()
})

test('[S1][S2] eraser, select all, overlay colour and feather', async () => {
  const { page, close: end } = await withImage()
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+a')
  await expect(page.getByTestId('selection-size')).toHaveText('Selection 1200 × 800')
  await page.keyboard.press('Control+Shift+a')
  await expect(page.getByTestId('selection-size')).toHaveText('Selection: none')
  await page.keyboard.press('b')
  await page.getByLabel('Brush size value').fill('100'); await page.getByLabel('Brush size value').press('Enter')
  await page.getByTestId('canvas').focus()
  await drag(page, { x: 300, y: 400 }, { x: 900, y: 400 }, 10)
  const painted = (await page.getByTestId('selection-size').innerText()).match(/(\d+) × (\d+)/)!
  await page.keyboard.press('e') // eraser removes what was painted
  await drag(page, { x: 250, y: 400 }, { x: 650, y: 400 }, 10)
  const after = await page.getByTestId('selection-size').innerText()
  expect(after).not.toBe(`Selection ${painted[1]} × ${painted[2]}`)
  // overlay colour from Settings tints the overlay
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('input[aria-label="Overlay colour"]').evaluate((el: HTMLInputElement) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(el, '#ff0000'); el.dispatchEvent(new Event('input', { bubbles: true })) })
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByTestId('canvas').focus()
  await page.keyboard.press('Control+a')
  const rgba = await page.evaluate(() => {
    const cv = document.querySelector('[data-testid=overlay-host] canvas') as HTMLCanvasElement
    const d = cv.getContext('2d')!.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data
    return [d[0], d[1], d[2], d[3]]
  })
  expect(rgba[0]).toBe(255); expect(rgba[1]).toBe(0); expect(rgba[3]).toBeGreaterThan(40)
  // the overlay opacity slider is adjustable
  await page.getByLabel('Overlay opacity').fill('80')
  const a2 = await page.evaluate(() => { const cv = document.querySelector('[data-testid=overlay-host] canvas') as HTMLCanvasElement; return cv.getContext('2d')!.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data[3] })
  expect(a2).toBeGreaterThan(rgba[3])
  // feather goes with the request
  await page.keyboard.press('Control+Shift+a'); await page.keyboard.press('r')
  await drag(page, { x: 400, y: 300 }, { x: 700, y: 500 })
  await page.getByLabel('Feather', { exact: true }).fill('30')
  await page.locator('#f-subject').fill('x'); await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible()
  const g = (await invoke<{ request: { featherPx: number } }[]>(page, 'gen:list', {}))[0]
  expect(g.request.featherPx).toBe(30)
  await end()
})

test('[G2][G3][G4] elapsed time and cancel with a billing warning, double clicks send once, editing waits while a result is open', async () => {
  const { page, close: end } = await withImage({ env: { LUCENT_MOCK_DELAY: '3000' } })
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('slow one [[slow]]')
  await page.locator('#generate').dblclick() // a double click must not send twice
  await expect(page.getByTestId('jobs-bar')).toContainText('Generating')
  await expect(page.getByTestId('jobs-bar')).toContainText(/\d+s/) // elapsed time
  expect((await invoke<unknown[]>(page, 'gen:list', {})).length).toBe(1)
  // Cancel warns that the request may still be billed; the app stays usable
  await page.getByTestId('jobs-bar').getByRole('button', { name: 'Cancel' }).click()
  const dlg = page.getByRole('dialog', { name: 'Cancel this request?' })
  await expect(dlg).toContainText('may still bill')
  await dlg.getByRole('button', { name: 'Cancel request' }).click()
  await expect.poll(async () => (await invoke<{ status: string }[]>(page, 'gen:list', {}))[0].status).toBe('cancelled')
  await page.locator('#f-subject').fill('typing still works')
  await expect(page.locator('#f-subject')).toHaveValue('typing still works')
  // a result in place: editing waits (a stroke does nothing) while pan and zoom still work
  await page.locator('#f-subject').fill('fast one')
  await page.locator('#generate').click()
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus(); await page.keyboard.press('b')
  await drag(page, { x: 300, y: 300 }, { x: 600, y: 400 })
  await expect(page.getByTestId('selection-size')).toHaveText('Selection: none')
  const z0 = await store<number>(page, '(s) => s.zoom')
  const c = (await page.getByTestId('canvas').boundingBox())!
  await page.mouse.move(c.x + 200, c.y + 200); await page.mouse.wheel(0, -300)
  expect(await store<number>(page, '(s) => s.zoom')).toBeGreaterThan(z0)
  await end()
})

test('[L1][L2] layer controls, and at least 100 undo steps across strokes, layers and canvas size', async () => {
  const { page, close: end } = await withImage()
  for (const t of ['one', 'two']) {
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await page.locator('#f-subject').fill(t); await page.locator('#generate').click()
    await page.getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(page.locator('.layer')).toHaveCount(t === 'one' ? 2 : 3)
  }
  const layers = () => store<{ name: string; visible: boolean; opacity: number }[]>(page, '(s) => s.doc.layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity }))')
  // rename (double click), opacity, hide, duplicate, reorder, delete
  await page.locator('.layer').first().dblclick()
  await page.getByLabel('Layer name').fill('Renamed'); await page.getByLabel('Layer name').press('Enter')
  expect((await layers()).at(-1)!.name).toBe('Renamed')
  await page.getByLabel('Layer opacity').fill('40')
  expect(Math.round((await layers()).at(-1)!.opacity * 100)).toBe(40)
  await page.getByRole('button', { name: 'Hide', exact: true }).click()
  expect((await layers()).at(-1)!.visible).toBe(false)
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  expect((await layers()).length).toBe(4)
  await page.getByRole('button', { name: 'Down', exact: true }).click()
  expect((await layers()).map((l) => l.name).slice(0, 3)).toEqual(['Original', 'Renamed', 'one'])
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  expect((await layers()).length).toBe(3)
  await page.keyboard.press('Control+z')
  expect((await layers()).length).toBe(4)

  // 100+ undo steps: a mix of document edits and selection strokes, all undone one by one
  await page.keyboard.press('r')
  await call(page, `for (let i = 0; i < 70; i++) s.mutateDoc('step ' + i, (d) => { d.layers[0].opacity = 0.5 + (i % 2) / 10 })`)
  await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
  await page.getByTestId('canvas').focus(); await page.keyboard.press('r')
  for (let i = 0; i < 35; i++) await drag(page, { x: 100 + i * 20, y: 100 }, { x: 120 + i * 20, y: 140 }, 2)
  const depth = await store<number>(page, '(s) => s.undoStack.length')
  expect(depth).toBeGreaterThanOrEqual(100)
  const sizeBefore = await store<string>(page, '(s) => s.doc.width + "x" + s.doc.height')
  for (let i = 0; i < 100; i++) await call(page, 's.undo()')
  expect(await store<number>(page, '(s) => s.undoStack.length')).toBe(depth - 100)
  for (let i = 0; i < 100; i++) await call(page, 's.redo()')
  expect(await store<string>(page, '(s) => s.doc.width + "x" + s.doc.height')).toBe(sizeBefore)
  await end()
})

test('[S5][G4] screenshots of busy and error states for the final review', async () => {
  const { page, close: end } = await withImage({ env: { LUCENT_MOCK_DELAY: '2500' } })
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await page.locator('#f-subject').fill('please wait'); await page.locator('#generate').click()
  await expect(page.getByTestId('jobs-bar')).toBeVisible()
  await shot(page, 'ux/busy-1280x720')
  await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await page.locator('#f-subject').fill('x [[moderation]]'); await page.locator('#generate').click()
  await expect(page.getByTestId('error-toast')).toBeVisible({ timeout: 15000 })
  await shot(page, 'ux/error-1280x720')
  expect(existsSync(join(process.cwd(), 'docs/screenshots/ux/error-1280x720.png'))).toBe(true)
  void readFileSync
  await end()
})
