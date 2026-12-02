import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeWire, encodeWire } from '../../src/core/web'
import { createControl } from '../../src/main/web/control'
import { remoteArg } from '../../src/main/web/policy'
import { createWebApp, hashPassword } from '../../src/main/web/server'
import { tailscaleAddresses } from '../../src/main/web/access'

const root = mkdtempSync(join(tmpdir(), 'lucent-web-'))
const ctx = { tmp: join(root, 'tmp'), recentFolders: async () => ['C:\\p\\Mine'], newOutDir: async () => join(root, 'tmp', 'out', 'x') }

describe('web access', () => {
  it('carries bytes through JSON', () => {
    const out = decodeWire<{ data: ArrayBuffer; n: number }>(encodeWire({ data: new Uint8Array([0, 127, 255]).buffer, n: 2 }))
    expect([...new Uint8Array(out.data)]).toEqual([0, 127, 255])
    expect(out.n).toBe(2)
    expect(decodeWire(encodeWire(undefined))).toBeUndefined()
  })

  it('keeps a remote screen inside the app', async () => {
    for (const ch of ['key:set', 'key:remove', 'app:setConfig', 'project:delete', 'dialog:folder', 'update:install', 'web:configure'] as const)
      await expect(remoteArg(ch, {}, ctx)).rejects.toThrow(/on the PC/)
    await expect(remoteArg('ref:add', { name: 'a', path: 'C:\\Users\\me\\secret.png' }, ctx)).rejects.toThrow(/Choose the file/)
    await expect(remoteArg('lib:image:fromFile', { source: 'path', rel: join(ctx.tmp, '..', 'x.png') }, ctx)).rejects.toThrow()
    await expect(remoteArg('file:read', { rel: '../outside.png' }, ctx)).rejects.toThrow(/outside/)
    await expect(remoteArg('gen:run', { refs: ['p:refs/../../x.png'] }, ctx)).rejects.toThrow(/outside/)
    await expect(remoteArg('project:open', { folder: 'C:\\Windows' }, ctx)).rejects.toThrow(/recent/)
    expect(await remoteArg('project:open', { folder: 'C:\\p\\Mine' }, ctx)).toEqual({ folder: 'C:\\p\\Mine' })
    expect(await remoteArg('app:setState', { preset: 'final', projectsDir: 'C:\\', recent: [] }, ctx)).toEqual({ preset: 'final' })
    expect(await remoteArg('export:run', { folder: 'C:\\Windows', name: '..\\..\\a' }, ctx)).toEqual({ folder: join(root, 'tmp', 'out', 'x'), name: 'a' })
    // prose with dots in it is not a path
    await expect(remoteArg('kv:set', { key: 'form:1', value: 'wait.. ../ then' }, ctx)).resolves.toBeTruthy()
  })

  it('lets one screen work at a time, after the other has saved', async () => {
    const lost = vi.fn()
    const c = createControl(lost, 50)
    const taking = c.take('phone')
    await vi.waitFor(() => expect(lost).toHaveBeenCalledWith('desktop'))
    expect(c.holder()).toBe('desktop') // still saving
    c.release('desktop')
    await taking
    expect(c.holder()).toBe('phone')
    await c.take('desktop') // a closed tab never answers
    expect(c.holder()).toBe('desktop')
  })

  it('finds only Tailscale addresses', () => {
    const a = (address: string) => ({ address, family: 'IPv4', internal: false }) as any
    expect(tailscaleAddresses({ x: [a('192.168.1.5'), a('100.101.102.103'), a('100.200.0.1'), a('10.0.0.1')] })).toEqual(['100.101.102.103'])
  })

  let app: ReturnType<typeof createWebApp> | null = null
  afterEach(async () => { await app?.close(); app = null })

  async function start() {
    const staticDir = join(root, 'static'), project = join(root, 'project')
    mkdirSync(staticDir, { recursive: true })
    mkdirSync(project, { recursive: true })
    writeFileSync(join(staticDir, 'index.html'), '<p>app</p>')
    writeFileSync(join(project, 'a.png'), 'png-bytes')
    writeFileSync(join(root, 'secret.txt'), 'secret')
    const invoke = vi.fn(async () => 'done')
    const control = createControl(() => undefined, 10)
    app = createWebApp({ staticDir, tmp: join(root, 'tmp'), password: await hashPassword('correct horse'), control, invoke, fileRoot: () => project, recentFolders: async () => [] })
    const base = `http://127.0.0.1:${await app.listen(['127.0.0.1'], 0)}`
    const login = async (password: string) => fetch(`${base}/api/login`, { method: 'POST', body: JSON.stringify({ password }) })
    return { base, login, invoke }
  }

  it('serves nothing but the sign-in page without the password', async () => {
    const { base, login, invoke } = await start()
    expect(await (await fetch(base)).text()).toBe('<p>app</p>')
    for (const url of ['/api/session', '/files/p/a.png', '/api/events']) expect((await fetch(base + url)).status).toBe(401)
    expect((await fetch(`${base}/api/rpc/app:info`, { method: 'POST', body: '{}' })).status).toBe(401)
    expect((await login('wrong')).status).toBe(401)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('serves calls and project files once signed in, and nothing outside them', async () => {
    const { base, login, invoke } = await start()
    const res = await login('correct horse')
    const cookie = res.headers.get('set-cookie')!
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict/)
    const headers = { cookie: cookie.split(';')[0], 'x-lucent-client': 'abc' }
    const call = async (ch: string, arg: unknown) => decodeWire(await (await fetch(`${base}/api/rpc/${ch}`, { method: 'POST', headers, body: encodeWire(arg) })).text())
    const decode = async (ch: string, arg: unknown) => {
      const text = await (await fetch(`${base}/api/rpc/${ch}`, { method: 'POST', headers, body: encodeWire(arg) })).text()
      return JSON.parse(text).v
    }
    expect((await decode('doc:list', null)).error.details).toMatch(/another screen/)
    await call('web:takeControl', null)
    expect((await decode('doc:list', null)).ok).toBe('done')
    expect((await decode('key:set', { key: 'sk-x' })).error.details).toMatch(/on the PC/)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(await (await fetch(`${base}/files/p/a.png`, { headers })).text()).toBe('png-bytes')
    expect((await fetch(`${base}/files/p/..%2Fsecret.txt`, { headers })).status).toBe(403)
    expect((await fetch(`${base}/%2e%2e%2fsecret.txt`)).status).not.toBe(200)
    expect((await fetch(`${base}/api/download?path=${encodeURIComponent(join(root, 'secret.txt'))}`, { headers })).status).toBe(403)
    const cross = await fetch(`${base}/api/rpc/doc:list`, { method: 'POST', headers: { ...headers, origin: 'http://evil.example' }, body: '{}' })
    expect(cross.status).toBe(403)
  })

  it('stops password guessing', async () => {
    const { login } = await start()
    for (let i = 0; i < 5; i++) expect((await login('nope')).status).toBe(401)
    expect((await login('correct horse')).status).toBe(429)
  })
})
