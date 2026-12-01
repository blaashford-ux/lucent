import { net, protocol } from 'electron'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { currentProject } from './project'

export const SCHEME = 'lucent-file'

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

/** lucent-file://p/<relative path in the open project>. Never serves anything outside the project folder. */
export function registerHandler() {
  protocol.handle(SCHEME, async (req) => {
    const proj = currentProject()
    if (!proj) return new Response('No project', { status: 404 })
    const url = new URL(req.url)
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    const abs = resolve(proj.folder, rel)
    if (abs !== proj.folder && !abs.startsWith(proj.folder + sep)) return new Response('Forbidden', { status: 403 })
    try {
      const res = await net.fetch(pathToFileURL(abs).toString())
      const headers = new Headers(res.headers)
      headers.set('Access-Control-Allow-Origin', '*')
      headers.set('Cache-Control', 'no-store')
      return new Response(res.body, { status: res.status, headers })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
