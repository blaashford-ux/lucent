/**
 * The browser side of web access. When the page is not inside the app (no preload bridge), this provides the same
 * `window.lucent` over HTTP, and replaces PC dialogs with the browser's own file picker and downloads.
 */
import { decodeWire, encodeWire } from '@core/web'
import type { IpcMap, LucentApi } from '@core/ipc'

const client = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')

/** Plain http is not a "secure context", so browsers leave these out. */
function fillGaps() {
  if (!crypto.randomUUID) {
    crypto.randomUUID = () => {
      const b = crypto.getRandomValues(new Uint8Array(16))
      b[6] = (b[6] & 0x0f) | 0x40
      b[8] = (b[8] & 0x3f) | 0x80
      const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
    }
  }
  if (!navigator.clipboard) {
    const writeText = async (text: string) => {
      const t = document.createElement('textarea')
      t.value = text
      document.body.append(t)
      t.select()
      document.execCommand('copy')
      t.remove()
    }
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, read: () => Promise.reject(new Error('Not available over http.')) } })
  }
}

function signIn(): Promise<void> {
  return new Promise((done) => {
    const form = document.createElement('form')
    form.className = 'col'
    form.style.cssText = 'max-width:320px;margin:20vh auto;gap:10px;padding:0 16px'
    form.innerHTML = '<h2 style="margin:0">Lucent</h2><label class="col"><span class="lab">Password</span><input type="password" name="password" autocomplete="current-password" required></label><button class="primary" type="submit">Sign in</button><div class="err" role="alert"></div>'
    form.onsubmit = async (e) => {
      e.preventDefault()
      const r = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ password: new FormData(form).get('password') }) }).catch(() => null)
      if (r?.ok) { form.remove(); return done() }
      form.querySelector('.err')!.textContent = r ? await r.text() : 'Could not reach the PC.'
    }
    document.body.prepend(form)
    form.querySelector('input')!.focus()
  })
}

const listeners = new Map<string, Set<(p: any) => void>>()

function events(): Promise<void> {
  return new Promise((done) => {
    let opened = false
    const es = new EventSource(`/api/events?client=${client}`)
    // after a dropped connection, updates were missed, so start again from what the PC has now
    es.onopen = () => { if (opened) location.reload(); opened = true; done() }
    es.onmessage = (m) => {
      const { channel, payload } = decodeWire<{ channel: string; payload: unknown }>(m.data)
      for (const cb of listeners.get(channel) ?? []) cb(payload)
    }
  })
}

async function rpc(channel: string, arg: unknown): Promise<any> {
  const body = encodeWire(arg)
  const r = await fetch(`/api/rpc/${channel}`, { method: 'POST', body, headers: { 'X-Lucent-Client': client }, keepalive: body.length < 60000 })
  if (r.status === 401) { location.reload(); return new Promise(() => undefined) }
  const out = decodeWire<{ ok?: unknown; error?: unknown }>(await r.text())
  if (out.error) throw new Error(`LUCENT_ERR:${JSON.stringify(out.error)}`)
  return out.ok
}

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((done) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.hidden = true
    const finish = () => { done([...(input.files ?? [])]); input.remove() }
    input.onchange = finish
    input.oncancel = finish
    document.body.append(input)
    input.click()
  })
}

async function upload(file: File): Promise<string> {
  const r = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
  if (!r.ok) throw new Error('Could not upload that file.')
  return ((await r.json()) as { path: string }).path
}

function save(url: string, name = '') {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
}
const downloadPath = (path: string) => save(`/api/download?path=${encodeURIComponent(path)}`)

const IMAGES = 'image/png,image/jpeg,image/webp'
const choose = async (accept: string, multiple = false) => Promise.all((await pickFiles(accept, multiple)).map(upload))

/** Calls that need something from this device, or hand something to it. */
const local: Partial<Record<keyof IpcMap, (arg: any) => Promise<unknown>>> = {
  'doc:pickImage': async () => (await choose(IMAGES))[0] ?? null,
  'lib:pick': async (a: { multiple?: boolean }) => choose(IMAGES, a.multiple),
  'setup:importPreview': async () => {
    const [path] = await choose('.imgsetup')
    return path ? rpc('setup:importPreview', { path }) : null
  },
  'setup:export': async (a) => { const r = await rpc('setup:export', a); if (r) { downloadPath(r.path); return { path: 'your downloads' } } return r },
  'export:run': async (a) => { const r = await rpc('export:run', a); downloadPath(r.path); return { path: 'your downloads' } },
  'doc:copyImage': async (a: { file: string }) => { save(`/files/p/${a.file.split('/').map(encodeURIComponent).join('/')}`, 'image.png') }
}

const bridge: LucentApi = {
  invoke: (channel, arg) => (local[channel] ? local[channel]!(arg) : rpc(channel, arg)) as any,
  on: (channel, cb) => {
    const set = listeners.get(channel) ?? new Set()
    listeners.set(channel, set)
    set.add(cb as (p: any) => void)
    return () => set.delete(cb as (p: any) => void)
  }
}

/** Sign in and connect. Resolves once `window.lucent` is ready to use. */
export async function connectWeb() {
  fillGaps()
  const session = await fetch('/api/session')
  if (!session.ok) await signIn()
  await events()
  window.lucent = bridge
}
