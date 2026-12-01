import type { LucentApi } from '@core/ipc'

declare global {
  interface Window {
    lucent: LucentApi
  }
}

export const api: LucentApi = new Proxy({} as LucentApi, {
  get: (_t, k) => (window.lucent as unknown as Record<string, unknown>)[k as string]
})

export const fileUrl = (rel: string) => `lucent-file://p/${rel.split('/').map(encodeURIComponent).join('/')}`
