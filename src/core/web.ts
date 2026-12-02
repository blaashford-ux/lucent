/** Shared by the web server and the browser client. */

export interface WebStatus {
  enabled: boolean
  port: number
  hasPassword: boolean
  /** Addresses the server is listening on, ready to open in a browser. */
  urls: string[]
  /** False when no Tailscale address was found, so only this computer can connect. */
  tailscale: boolean
  error?: string
}

export const DEFAULT_WEB_PORT = 8787
export const MIN_PASSWORD = 8

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** JSON that carries ArrayBuffers, which plain JSON would silently turn into {}. */
export function encodeWire(value: unknown): string {
  return JSON.stringify({ v: value }, (_k, v) => (v instanceof ArrayBuffer ? { $bin: toBase64(new Uint8Array(v)) } : v))
}

export function decodeWire<T = any>(text: string): T {
  return (JSON.parse(text, (_k, v) => {
    if (v && typeof v === 'object' && typeof v.$bin === 'string') {
      const s = atob(v.$bin)
      const out = new Uint8Array(s.length)
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
      return out.buffer
    }
    return v
  }) as { v: T }).v
}
