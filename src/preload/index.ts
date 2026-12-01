import { contextBridge, ipcRenderer } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '../core/ipc'
import type { LucentApi } from '../core/ipc'

// Only allow-listed channels cross the bridge. No Node, no raw ipcRenderer in the page.
const api: LucentApi = {
  invoke: (channel, arg) => {
    if (!INVOKE_CHANNELS.includes(channel)) return Promise.reject(new Error(`Blocked channel ${String(channel)}`))
    return ipcRenderer.invoke(channel, arg)
  },
  on: (channel, cb) => {
    if (!EVENT_CHANNELS.includes(channel)) throw new Error(`Blocked channel ${String(channel)}`)
    const fn = (_: unknown, payload: any) => cb(payload)
    ipcRenderer.on(channel, fn)
    return () => ipcRenderer.removeListener(channel, fn)
  }
}
contextBridge.exposeInMainWorld('lucent', api)
