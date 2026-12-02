import { app, BrowserWindow, dialog, Menu, screen, session, shell } from 'electron'
import { join } from 'node:path'
import { registerHandler, registerScheme } from './protocol'
import { flushState, getState, setState } from './state'
import { jobs, registerIpc, updates, web } from './ipc'
import { currentProject, openProject } from './project'

if (process.env.LUCENT_USER_DATA) app.setPath('userData', process.env.LUCENT_USER_DATA)
registerScheme()

let win: BrowserWindow | null = null
let forceClose = false

const PROD_CSP =
  "default-src 'self'; img-src 'self' lucent-file: data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' lucent-file:; font-src 'self' data:; object-src 'none'; base-uri 'none'"

function onScreen(b: { x?: number; y?: number; width: number; height: number }) {
  if (b.x === undefined || b.y === undefined) return false
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea
    return b.x! < a.x + a.width - 40 && b.x! + b.width > a.x + 40 && b.y! < a.y + a.height - 40 && b.y! + 40 > a.y
  })
}

function createWindow() {
  const st = getState().window
  const usePos = onScreen(st)
  win = new BrowserWindow({
    width: Math.max(1000, st.width),
    height: Math.max(640, st.height),
    ...(usePos ? { x: st.x, y: st.y } : {}),
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#15171c',
    autoHideMenuBar: true,
    title: 'Lucent',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true
    }
  })
  win.setMenuBarVisibility(false) // Lucent draws its own menu bar inside the window
  if (st.maximized) win.maximize()
  win.once('ready-to-show', () => win?.show())

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return
    const maximized = win.isMaximized()
    const b = maximized ? getState().window : win.getBounds()
    setState({
      window: {
        x: b.x, y: b.y, width: b.width, height: b.height, maximized,
        displayId: screen.getDisplayMatching(win.getBounds()).id
      }
    })
  }
  let t: NodeJS.Timeout
  const debounced = () => {
    clearTimeout(t)
    t = setTimeout(saveBounds, 300)
  }
  win.on('resize', debounced)
  win.on('move', debounced)
  win.on('maximize', saveBounds)
  win.on('unmaximize', saveBounds)

  // W5: the title follows the page title (project / image, with unsaved or busy marker).
  win.webContents.on('page-title-updated', (e, title) => {
    e.preventDefault()
    win?.setTitle(title)
  })

  // W6: closing while a request runs asks first.
  win.on('close', (e) => {
    if (forceClose) return
    if (jobs?.runningCount() > 0) {
      e.preventDefault()
      const choice = dialog.showMessageBoxSync(win!, {
        type: 'warning',
        buttons: ['Keep working', 'Close anyway'],
        defaultId: 0,
        cancelId: 0,
        title: 'A request is still running',
        message: 'A request is still running.',
        detail: 'If you close now it is cancelled, but OpenAI may still bill for it. Results are kept in History if they arrive.'
      })
      if (choice === 1) {
        forceClose = true
        jobs.cancelAll()
        win?.close()
      }
    }
  })

  // T2: right-click menu with spelling suggestions and standard editing, in every text field.
  win.webContents.on('context-menu', (_e, params) => {
    const items: Electron.MenuItemConstructorOptions[] = []
    if (params.isEditable) {
      for (const w of params.dictionarySuggestions.slice(0, 5)) items.push({ label: w, click: () => win?.webContents.replaceMisspelling(w) })
      if (params.misspelledWord) items.push({ label: 'Add to dictionary', click: () => win?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) }, { type: 'separator' })
      items.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' })
    } else if (params.selectionText) items.push({ role: 'copy' })
    if (items.length) Menu.buildFromTemplate(items).popup()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) e.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(async () => {
  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [PROD_CSP] } })
    })
  }
  registerHandler()
  registerIpc(() => win)
  // A crash or restart reopens the last project (W6). Done before the window asks for it.
  const last = getState().lastProject
  if (last) {
    try {
      await openProject(last)
    } catch {
      setState({ lastProject: undefined })
    }
  }
  createWindow()
  void web.start() // does nothing unless web access was switched on in Settings
  // Look for a newer release shortly after start. It only tells the user; nothing downloads by itself.
  setTimeout(() => void updates.check(), 3000)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  forceClose = true
})
app.on('window-all-closed', async () => {
  await flushState()
  currentProject()?.close()
  app.quit()
})
