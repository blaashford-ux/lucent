import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { drag, invoke, launch, makeImage, menu, newProject, setSize, tempRoot } from './helpers'

/**
 * Every screen, at 1280 x 720 and 1920 x 1080, in empty, busy and error states: a screenshot of each, and a layout check
 * that nothing is clipped, runs off the window or overlaps another control. Screenshots land in docs/screenshots/final/.
 */
const store = <T,>(page: Page, fn: string) => page.evaluate((f) => new Function('s', `return (${f})(s)`)((window as unknown as { __store: { getState: () => unknown } }).__store.getState()), fn) as Promise<T>
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click()

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const problems: string[] = []
    const vw = window.innerWidth, vh = window.innerHeight
    const modal = document.querySelector('.modal') as HTMLElement | null
    const root: ParentNode = modal ?? document
    if (document.documentElement.scrollWidth > vw + 1) problems.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${vw})`)
    if (document.body.scrollHeight > vh + 1) problems.push(`page scrolls vertically (${document.body.scrollHeight} > ${vh})`)
    const scrollable = (el: Element | null) => {
      for (let p = el?.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p)
        if (/(auto|scroll)/.test(o.overflowY + o.overflowX)) return true
      }
      return false
    }
    // the part of an element that can actually be seen: clipped by every scrolling or hidden-overflow ancestor
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect()
      let L = r.left, T = r.top, R = r.right, B = r.bottom
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p)
        if (o.overflowX !== 'visible' || o.overflowY !== 'visible') {
          const pr = p.getBoundingClientRect()
          L = Math.max(L, pr.left); T = Math.max(T, pr.top); R = Math.min(R, pr.right); B = Math.min(B, pr.bottom)
        }
      }
      return { left: L, top: T, right: R, bottom: B, ok: R > L && B > T }
    }
    const label = (el: Element) => ((el as HTMLElement).getAttribute('aria-label') || (el as HTMLElement).innerText || el.tagName).trim().slice(0, 40)
    const interactive = [...root.querySelectorAll('button, input, select, textarea')].filter((el) => {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) return false
      if (el.closest('.toast, .menu, svg, [data-testid=scene-canvas], [data-testid=canvas], .compare, [data-testid=overlay-host], [role=separator], .resultbar, .busybar')) return false
      return getComputedStyle(el).visibility !== 'hidden'
    }) as HTMLElement[]
    for (const el of interactive) {
      const r = el.getBoundingClientRect()
      if (!scrollable(el) && (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1)) problems.push(`“${label(el)}” runs off the window`)
      if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 2) problems.push(`button “${label(el)}” text is clipped`)
      if (el.tagName === 'SELECT' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth < 60) problems.push(`select “${label(el)}” is too narrow`)
    }
    // overlaps between controls that share a place on screen
    for (let i = 0; i < interactive.length; i++) {
      for (let j = i + 1; j < interactive.length; j++) {
        const a = interactive[i], b = interactive[j]
        if (a.contains(b) || b.contains(a)) continue
        if (a.closest('.panel, .tools, .nav, .body, .modal') !== b.closest('.panel, .tools, .nav, .body, .modal')) continue
        const ra = visible(a), rb = visible(b)
        if (!ra.ok || !rb.ok) continue
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
        if (w > 3 && h > 3) problems.push(`“${label(a)}” overlaps “${label(b)}”`)
      }
    }
    return problems
  })
}

for (const [W, H] of [[1280, 720], [1920, 1080]] as const) {
  test(`every screen at ${W} x ${H} in empty, busy and error states shows no clipping or overlap`, async () => {
    const root = tempRoot()
    const img = await makeImage(join(root, 'img.png'), 1200, 800)
    const pic = await makeImage(join(root, 'view.png'), 300, 450)
    const s = await launch({ userData: join(root, 'ud'), projects: join(root, 'p'), env: { LUCENT_TEST_DIALOG_PATH: img, LUCENT_TEST_DIALOG_PATHS: pic, LUCENT_MOCK_DELAY: '1500' } })
    const { page } = s
    await setSize(s.app, W, H)
    const size = `${W}x${H}`
    const seen: string[] = []
    const check = async (name: string) => {
      await page.waitForTimeout(250)
      await page.screenshot({ path: `docs/screenshots/final/${name}-${size}.png` })
      const p = await layoutProblems(page)
      if (p.length) seen.push(`${name}: ${[...new Set(p)].join('; ')}`)
    }

    await check('welcome-empty')
    await newProject(page, 'Screens')
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); await check('settings'); await nav(page, 'Editor')
    await check('editor-no-image')
    await page.keyboard.press('Control+n'); await check('dialog-new-image')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await check('editor-empty-canvas')
    await page.getByRole('button', { name: 'Advanced settings' }).click(); await check('dialog-advanced'); await page.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'Saved subject prompts' }).click(); await check('menu-saved-prompts'); await page.keyboard.press('Escape')
    await nav(page, 'Library'); await check('library-empty')
    await nav(page, 'Scenes'); await check('scenes-empty')
    await nav(page, 'Setups'); await check('setups-empty')
    await nav(page, 'History'); await check('history-empty')
    await nav(page, 'Editor')

    // with an image: every mode panel
    await menu(page, 'File', 'Open image…')
    await expect(page.locator('.layer')).toHaveCount(1)
    await check('editor-image-select-tool')
    await page.getByRole('button', { name: 'Inpaint', exact: true }).click()
    await check('editor-inpaint-no-selection')
    await page.getByTestId('canvas').focus(); await page.keyboard.press('r'); await drag(page, { x: 400, y: 300 }, { x: 700, y: 500 })
    await check('editor-inpaint-selection')
    await page.getByRole('button', { name: 'Markup', exact: true }).click(); await check('editor-markup')
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); await check('editor-edit-mode')
    await page.getByRole('button', { name: 'Outpaint', exact: true }).click()
    await page.getByLabel('Target width').fill('1800'); await page.getByLabel('Target width').press('Enter'); await check('editor-outpaint')
    await page.getByRole('button', { name: 'New', exact: true }).click()

    // busy, result, error
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await page.locator('#f-subject').fill('make it dusk'); await page.locator('#generate').click()
    await expect(page.getByTestId('jobs-bar')).toBeVisible(); await check('editor-busy')
    await expect(page.getByTestId('result-bar')).toBeVisible({ timeout: 15000 }); await check('editor-result')
    await page.getByRole('button', { name: 'Compare', exact: true }).click(); await check('compare'); await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Accept', exact: true }).click()
    await page.locator('#f-subject').fill('bad [[moderation]]'); await page.locator('#generate').click()
    await expect(page.getByTestId('error-toast')).toBeVisible({ timeout: 15000 }); await check('editor-error')
    await page.getByTestId('error-toast').getByRole('button', { name: 'Dismiss' }).click()
    await page.keyboard.press('Control+Shift+e'); await check('dialog-export'); await page.keyboard.press('Escape')
    await menu(page, 'Image', 'Canvas size…'); await check('dialog-canvas-size'); await page.keyboard.press('Escape')
    await page.keyboard.press('F1'); await check('dialog-shortcuts'); await page.keyboard.press('Escape')

    // library, scenes, setups, history with content
    const mk = async (type: string, name: string, roles: string[], patch: object = {}) => {
      const a = await invoke<{ id: string }>(page, 'lib:asset:create', { type, name })
      for (const role of roles) await invoke(page, 'lib:image:fromFile', { assetId: a.id, role, source: 'path', rel: pic })
      if (Object.keys(patch).length) await invoke(page, 'lib:asset:update', { id: a.id, patch })
      return a
    }
    await mk('character', 'Character A', ['face', 'front', 'three_quarter', 'side', 'back'], { traits: 'Adult, mid-twenties. Auburn braid. Green eyes.', neverChange: 'Scar side.' })
    await mk('character', 'Character B', ['face', 'front'], { traits: 'Old man, grey beard.' })
    await mk('clothing', 'Travel leathers', ['front']); await mk('equipment', 'Ash spear', ['main']); await mk('background', 'Mountain pass', ['plate'])
    await nav(page, 'Library'); await page.getByTestId('asset-card').first().click(); await check('library-character')
    await page.getByRole('button', { name: 'Backgrounds', exact: true }).click(); await check('library-backgrounds')
    await page.getByRole('button', { name: 'Characters', exact: true }).click()
    await invoke(page, 'setup:save', { name: 'Mountain camp', parts: { style: { text: 'Gritty painterly, muted earth tones.', refs: [] }, subject: { text: 'Two travellers.' }, background: { text: 'A pass at dusk.' }, size: { width: 1920, height: 1080, dpi: 300, format: 'png', transparency: false } }, favourite: true })
    await invoke(page, 'setup:save', { name: 'Wary travellers', parts: { subject: { text: 'Two wary travellers.' } } })
    await nav(page, 'Setups'); await check('setups')
    await page.keyboard.press('Control+Shift+o'); await check('dialog-load-setup'); await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'New project' }).count()
    await nav(page, 'Scenes'); await page.keyboard.press('Escape')
    await nav(page, 'Editor'); await page.keyboard.press('Control+n'); await page.getByRole('button', { name: 'Create', exact: true }).click()
    await nav(page, 'Scenes')
    await page.getByRole('button', { name: /Use “Mountain pass” as the canvas/ }).click()
    await expect(page.getByTestId('scene-canvas')).toBeVisible()
    await check('scenes-no-characters')
    for (const n of ['Character A', 'Character B']) { await page.getByRole('button', { name: 'Add character' }).click(); await page.getByRole('button', { name: `Add ${n}` }).click() }
    await check('scenes-composed')
    await page.getByRole('button', { name: 'View full request' }).click(); await check('dialog-full-request'); await page.keyboard.press('Escape')
    await nav(page, 'History'); await check('history')
    await page.getByRole('menuitem', { name: 'File', exact: true }).click(); await check('menu-file'); await page.keyboard.press('Escape')
    await page.keyboard.press('Control+Shift+s'); await check('dialog-save-setup'); await page.keyboard.press('Escape')
    await page.getByRole('menuitem', { name: 'File', exact: true }).click(); await page.locator('[role=menu] >> text="Close project"').click()
    await check('welcome-recent')
    await page.getByRole('button', { name: 'New project' }).first().click(); await check('dialog-new-project'); await page.keyboard.press('Escape')
    expect(await store<boolean>(page, '(s) => !s.project'), 'the project closed').toBe(true)
    await s.close()
    expect(seen, `layout problems at ${size}:\n${seen.join('\n')}`).toEqual([])
  })
}
