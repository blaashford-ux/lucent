import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createReadStream, promises as fs } from 'node:fs'
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { basename, extname, join, resolve } from 'node:path'
import { INVOKE_CHANNELS, type IpcMap } from '../../core/ipc'
import { decodeWire, encodeWire } from '../../core/web'
import { toErrorInfo } from '../../core/errors'
import { safeName } from '../fsutil'
import { ALWAYS_ALLOWED, busyElsewhere, type Control } from './control'
import { inside, remoteArg } from './policy'

export interface PasswordHash { salt: string; hash: string }

const derive = (password: string, salt: string) =>
  new Promise<Buffer>((done, fail) => scrypt(password, salt, 32, (e, k) => (e ? fail(e) : done(k))))

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16).toString('hex')
  return { salt, hash: (await derive(password, salt)).toString('hex') }
}

export interface WebDeps {
  /** Built renderer files. */
  staticDir: string
  /** Scratch space for uploads and downloads. */
  tmp: string
  password: PasswordHash
  control: Control
  invoke: (channel: keyof IpcMap, arg: any) => Promise<any>
  /** Root folder behind /files/p (open project) and /files/lib (shared library). */
  fileRoot: (kind: 'p' | 'lib') => string | undefined
  recentFolders: () => Promise<string[]>
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json'
}
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
const MAX_BODY = 200 * 1024 * 1024
const MAX_FAILS = 5
const LOCK_MS = 60_000

function body(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) { fail(new Error('Too large.')); req.destroy() } else parts.push(c)
    })
    req.on('end', () => done(Buffer.concat(parts)))
    req.on('error', fail)
  })
}

const send = (res: ServerResponse, status: number, text: string, type = 'text/plain') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(text)
}

export function createWebApp(deps: WebDeps) {
  const sessions = new Set<string>()
  const streams = new Map<ServerResponse, string>()
  const fails = new Map<string, { n: number; until: number }>()
  const servers: Server[] = []

  const signedIn = (req: IncomingMessage) => {
    const m = /(?:^|;\s*)lucent=([a-f0-9]+)/.exec(req.headers.cookie ?? '')
    return !!m && sessions.has(m[1])
  }

  async function file(res: ServerResponse, root: string, rel: string, extra: Record<string, string> = {}) {
    const abs = resolve(root, rel)
    if (!inside(root, abs)) return send(res, 403, 'Forbidden')
    const st = await fs.stat(abs).catch(() => null)
    if (!st?.isFile()) return send(res, 404, 'Not found')
    res.writeHead(200, { 'Content-Type': TYPES[extname(abs).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra })
    createReadStream(abs).pipe(res)
  }

  async function login(req: IncomingMessage, res: ServerResponse) {
    const who = req.socket.remoteAddress ?? '?'
    const f = fails.get(who)
    const recent = f && Date.now() < f.until ? f.n : 0
    if (recent >= MAX_FAILS) return send(res, 429, 'Too many tries. Wait a minute.')
    // counted before the slow check, so many requests at once cannot each get a free guess
    fails.set(who, { n: recent + 1, until: Date.now() + LOCK_MS })
    const given = (JSON.parse((await body(req, 4096)).toString()) as { password?: string }).password ?? ''
    if (!timingSafeEqual(await derive(String(given), deps.password.salt), Buffer.from(deps.password.hash, 'hex'))) return send(res, 401, 'Wrong password.')
    fails.delete(who)
    const token = randomBytes(32).toString('hex')
    sessions.add(token)
    res.setHeader('Set-Cookie', `lucent=${token}; HttpOnly; SameSite=Strict; Path=/`)
    send(res, 200, 'ok')
  }

  async function rpc(req: IncomingMessage, res: ServerResponse, channel: keyof IpcMap) {
    const client = String(req.headers['x-lucent-client'] ?? '')
    let out: string
    try {
      if (!client || client === 'desktop' || !INVOKE_CHANNELS.includes(channel)) throw new Error('Unknown request.')
      let arg = decodeWire((await body(req, MAX_BODY)).toString())
      let result: unknown
      if (channel === 'web:takeControl') await deps.control.take(client)
      else if (channel === 'web:released') deps.control.release(client)
      else {
        if (!ALWAYS_ALLOWED.has(channel) && deps.control.holder() !== client) throw busyElsewhere()
        if (channel === 'file:exists') result = false // a download never replaces a file on the PC
        else {
          arg = await remoteArg(channel, arg ?? undefined, {
            tmp: deps.tmp,
            recentFolders: deps.recentFolders,
            newOutDir: async () => { const d = join(deps.tmp, 'out', randomUUID()); await fs.mkdir(d, { recursive: true }); return d }
          })
          result = await deps.invoke(channel, arg)
        }
      }
      out = encodeWire({ ok: result })
    } catch (err) {
      out = encodeWire({ error: toErrorInfo(err) })
    }
    send(res, 200, out, 'application/json')
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://local')
    const path = decodeURIComponent(url.pathname)
    res.setHeader('Content-Security-Policy', CSP)
    // Another website must not be able to make this browser act here.
    const origin = req.headers.origin
    if (req.method === 'POST' && origin && new URL(origin).host !== req.headers.host) return send(res, 403, 'Forbidden')
    if (req.method === 'POST' && path === '/api/login') return login(req, res)
    if (path.startsWith('/api/') || path.startsWith('/files/')) {
      if (!signedIn(req)) return send(res, 401, 'Sign in first.')
      if (path === '/api/session') return send(res, 200, 'ok')
      if (path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
        res.write(': hello\n\n')
        streams.set(res, url.searchParams.get('client') ?? '')
        req.on('close', () => streams.delete(res))
        return
      }
      if (req.method === 'POST' && path.startsWith('/api/rpc/')) return rpc(req, res, path.slice('/api/rpc/'.length) as keyof IpcMap)
      if (req.method === 'POST' && path === '/api/upload') {
        const dir = join(deps.tmp, 'in', randomUUID())
        await fs.mkdir(dir, { recursive: true })
        const name = basename(url.searchParams.get('name') ?? 'file')
        const ext = extname(name)
        const dest = join(dir, `${safeName(name.slice(0, name.length - ext.length)) || 'file'}${ext.replace(/[^.\w]/g, '')}`)
        await fs.writeFile(dest, await body(req, MAX_BODY))
        return send(res, 200, JSON.stringify({ path: dest }), 'application/json')
      }
      if (path === '/api/download') {
        const target = url.searchParams.get('path') ?? ''
        if (!inside(deps.tmp, target)) return send(res, 403, 'Forbidden')
        return file(res, deps.tmp, target, { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(target))}` })
      }
      const m = /^\/files\/(p|lib)\/(.+)$/.exec(path)
      const root = m && deps.fileRoot(m[1] as 'p' | 'lib')
      return m && root ? file(res, root, m[2]) : send(res, 404, 'Not found')
    }
    return file(res, deps.staticDir, path === '/' ? 'index.html' : path.slice(1))
  }

  return {
    async listen(hosts: string[], port: number): Promise<number> {
      await fs.rm(deps.tmp, { recursive: true, force: true })
      await fs.mkdir(deps.tmp, { recursive: true })
      let actual = port
      for (const host of hosts) {
        const s = createServer((req, res) => {
          handle(req, res).catch((e) => { console.error('[web]', (e as Error).message); if (!res.headersSent) send(res, 400, 'Bad request') })
        })
        await new Promise<void>((done, fail) => { s.once('error', fail); s.listen(actual, host, () => done()) })
        actual = (s.address() as { port: number }).port
        servers.push(s)
      }
      return actual
    },
    /** Send an event to every signed-in browser, or to one client. */
    emit(channel: string, payload: unknown, only?: string) {
      for (const [res, client] of streams) if (!only || client === only) res.write(`data: ${encodeWire({ channel, payload })}\n\n`)
    },
    async close() {
      sessions.clear()
      for (const res of streams.keys()) res.end()
      streams.clear()
      await Promise.all(servers.splice(0).map((s) => new Promise((done) => { s.close(done); s.closeAllConnections() })))
    }
  }
}
