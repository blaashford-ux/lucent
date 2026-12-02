import { readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_WEB_PORT, MIN_PASSWORD, type WebStatus } from '../../core/web'
import { writeFileAtomic } from '../fsutil'
import { createWebApp, hashPassword, type PasswordHash, type WebDeps } from './server'

interface Saved { enabled: boolean; port: number; password?: PasswordHash }

/** Tailscale gives each machine an IPv4 address in 100.64.0.0/10. */
export function tailscaleAddresses(nets = networkInterfaces()): string[] {
  return Object.values(nets).flatMap((a) => a ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address)
    .filter((ip) => { const [x, y] = ip.split('.').map(Number); return x === 100 && y >= 64 && y <= 127 })
}

/** Web access settings and the running server. It listens on this computer and Tailscale only, never every network. */
export function createWebAccess(userData: string, deps: Omit<WebDeps, 'password' | 'tmp'>) {
  const settingsFile = join(userData, 'web.json')
  let saved: Saved = { enabled: false, port: DEFAULT_WEB_PORT }
  try { saved = { ...saved, ...JSON.parse(readFileSync(settingsFile, 'utf8')) } } catch { /* first run */ }
  let app: ReturnType<typeof createWebApp> | null = null
  let urls: string[] = []
  let tailscale = false
  let error: string | undefined

  const status = (): WebStatus => ({ enabled: saved.enabled, port: saved.port, hasPassword: !!saved.password, urls, tailscale, error })

  async function stop() {
    const was = app
    app = null
    urls = []
    tailscale = false
    await was?.close()
  }

  async function start() {
    await stop()
    error = undefined
    if (!saved.enabled || !saved.password) return
    const next = createWebApp({ ...deps, password: saved.password, tmp: join(userData, 'web-tmp') })
    try {
      const ts = tailscaleAddresses()
      const hosts = ['127.0.0.1', ...ts]
      const port = await next.listen(hosts, saved.port)
      app = next
      tailscale = ts.length > 0
      urls = hosts.map((h) => `http://${h}:${port}`).reverse()
    } catch (e) {
      await next.close()
      error = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${saved.port} is already in use. Choose another.` : `Could not start: ${(e as Error).message}`
    }
  }

  return {
    status,
    start,
    async configure(p: { enabled: boolean; port: number; password?: string }): Promise<WebStatus> {
      if (!Number.isInteger(p.port) || p.port < 1024 || p.port > 65535) return { ...status(), error: 'Use a port from 1024 to 65535.' }
      if (p.password && p.password.length < MIN_PASSWORD) return { ...status(), error: `Use a password of at least ${MIN_PASSWORD} characters.` }
      const password = p.password ? await hashPassword(p.password) : saved.password
      if (p.enabled && !password) return { ...status(), error: 'Set a password first.' }
      saved = { enabled: p.enabled, port: p.port, password }
      await writeFileAtomic(settingsFile, JSON.stringify(saved, null, 2))
      await start()
      return status()
    },
    emit: (channel: string, payload: unknown, only?: string) => app?.emit(channel, payload, only)
  }
}
