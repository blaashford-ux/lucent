import type { UpdateState } from '../core/updates'

/** The part of electron-updater's autoUpdater that Lucent uses, so tests can stand in for it. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: string, cb: (arg: any) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(): void
}

/** `updater` is null where updating is impossible (source build, tests). */
export function createUpdates(updater: Updater | null, emit: (s: UpdateState) => void, busy: () => boolean) {
  let state: UpdateState = updater ? { state: 'idle' } : { state: 'unsupported', message: 'Updates work only in the installed app.' }
  let version = ''
  const set = (s: UpdateState) => { state = s; emit(s) }
  const fail = (e: unknown) => set({ state: 'error', message: `Could not update. ${String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200)}` })
  if (updater) {
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.on('update-available', (i) => { version = i.version; set({ state: 'available', version }) })
    updater.on('update-not-available', () => set({ state: 'current' }))
    updater.on('download-progress', (p) => set({ state: 'downloading', version, percent: Math.round(p.percent) }))
    updater.on('update-downloaded', () => set({ state: 'ready', version }))
    updater.on('error', fail)
  }
  return {
    status: () => state,
    async check() {
      if (!updater || state.state === 'checking' || state.state === 'downloading' || state.state === 'ready') return state
      set({ state: 'checking' })
      await updater.checkForUpdates().catch(fail)
      return state
    },
    async download() {
      if (!updater || state.state !== 'available') return state
      set({ state: 'downloading', version, percent: 0 })
      await updater.downloadUpdate().catch(fail)
      return state
    },
    install() {
      if (!updater || state.state !== 'ready') return state
      if (busy()) throw Object.assign(new Error('A request is still running. Install after it finishes.'), { code: 'invalid_request' })
      updater.quitAndInstall()
      return state
    }
  }
}
