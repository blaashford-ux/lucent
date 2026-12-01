import type { LucentApi } from '@core/ipc'

declare global {
  interface Window {
    lucent: LucentApi
  }
}

import type { ErrorInfo } from '@core/types'

/** Error thrown by a failed call; `info` explains what happened, whether it may have been billed, and what to do. */
export class AppError extends Error {
  constructor(public info: ErrorInfo) {
    super(info.details || info.message)
  }
}

export function errorInfo(e: unknown): ErrorInfo {
  if (e instanceof AppError) return e.info
  const m = /LUCENT_ERR:(\{.*\})/s.exec((e as Error)?.message ?? '')
  if (m) {
    try { return JSON.parse(m[1]) as ErrorInfo } catch { /* fall through */ }
  }
  return { code: 'unknown', message: 'Something went wrong.', mayHaveBeenBilled: false, retryable: false, advice: 'Copy the details if you need to report it.', details: (e as Error)?.message ?? String(e) }
}

export const api: LucentApi = {
  invoke: async (channel, arg) => {
    try {
      return await window.lucent.invoke(channel, arg)
    } catch (e) {
      throw new AppError(errorInfo(e))
    }
  },
  on: (channel, cb) => window.lucent.on(channel, cb)
}

export const fileUrl = (rel: string) => `lucent-file://p/${rel.split('/').map(encodeURIComponent).join('/')}`
export const libUrl = (rel: string) => `lucent-file://lib/${rel.split('/').map(encodeURIComponent).join('/')}`
/** URL of a reference: "p:refs/x.png" lives in the project, "l:setups/..." in the shared library. */
export const refUrl = (ref: string) => (ref.startsWith('l:') ? libUrl(ref.slice(2)) : fileUrl(ref.replace(/^p:/, '')))
