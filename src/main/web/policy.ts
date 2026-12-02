import { basename, isAbsolute, resolve, sep } from 'node:path'
import type { IpcMap } from '../../core/ipc'

/**
 * What a screen reached over the network may do. It is signed in with the password, but it still may not touch
 * anything outside the app: no API key changes, no PC dialogs, no arbitrary file paths, no deleting projects.
 */
const PC_ONLY = new Set<keyof IpcMap>([
  'key:set', 'key:remove', 'app:quit', 'app:setConfig', 'cap:run', 'dialog:folder', 'lib:pick', 'doc:pickImage', 'project:pick',
  'project:reveal', 'project:backup', 'project:exportAll', 'project:delete', 'doc:copyImage', 'update:check', 'update:download',
  'update:install', 'web:configure'
])
const PC_STATE = ['window', 'lastProject', 'lastDocument', 'projectsDir', 'exportDir', 'recent']
const PATH_KEYS = new Set(['rel', 'file', 'key', 'refs', 'styleRefs', 'styleRef', 'selectionFile', 'markupFile'])

export interface PolicyContext {
  /** Folder holding files this screen uploaded, and files made for it to download. */
  tmp: string
  recentFolders: () => Promise<string[]>
  newOutDir: () => Promise<string>
}

const refuse = (message: string) => Object.assign(new Error(message), { code: 'invalid_request' })

export const inside = (root: string, path: unknown): path is string =>
  typeof path === 'string' && resolve(path).startsWith(resolve(root) + sep)

/** Refuse relative references that climb out of the project or library. */
function checkRefs(value: unknown, key = ''): void {
  if (typeof value === 'string') {
    if (!PATH_KEYS.has(key)) return
    const p = value.replace(/^[pl]:/, '')
    if (/(^|[\\/])\.\.([\\/]|$)/.test(p) || isAbsolute(p)) throw refuse('That file is outside the project.')
  } else if (Array.isArray(value)) value.forEach((v) => checkRefs(v, key))
  else if (value && typeof value === 'object' && !(value instanceof ArrayBuffer)) for (const [k, v] of Object.entries(value)) checkRefs(v, k)
}

/** The argument to run for a remote call, or a refusal. */
export async function remoteArg(channel: keyof IpcMap, arg: any, ctx: PolicyContext): Promise<any> {
  if (PC_ONLY.has(channel)) throw refuse('Do this on the PC running Lucent. It is not available from another device.')
  const uploaded = (p: unknown) => { if (!inside(ctx.tmp, p)) throw refuse('Choose the file again from this device.') }
  if (channel === 'app:setState') return Object.fromEntries(Object.entries(arg ?? {}).filter(([k]) => !PC_STATE.includes(k)))
  if (channel === 'project:open' || channel === 'project:rename' || channel === 'project:duplicate' || channel === 'project:peek') {
    if (!(await ctx.recentFolders()).includes(arg?.folder)) throw refuse('Only recent projects can be opened from another device.')
    return arg
  }
  if (channel === 'setup:export') return { ids: arg.ids, path: resolve(await ctx.newOutDir(), 'setups.imgsetup') }
  if (channel === 'setup:importPreview' || channel === 'setup:importApply') { uploaded(arg?.path); return arg }
  if (channel === 'lib:importImages') { arg.paths.forEach(uploaded); return arg }
  if (channel === 'lib:image:fromFile' && arg.source === 'path') { uploaded(arg.rel); return arg }
  if ((channel === 'ref:add' || channel === 'doc:importImage') && arg?.path !== undefined) uploaded(arg.path)
  if (channel === 'export:run') return { ...arg, folder: await ctx.newOutDir(), name: basename(String(arg.name)) }
  checkRefs(arg)
  return arg
}
