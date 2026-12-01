import type {
  AppState,
  DocumentData,
  EditMode,
  ErrorInfo,
  GenParams,
  GenerationRecord,
  ProjectInfo,
  PromptFields,
  RecentProject
} from './types'
import type { AppConfig } from './config'
import type { Expand } from './outpaint'

export interface RunRequest {
  /** Client-generated id; the same id is never queued twice (G3). */
  clientId: string
  documentId: string
  mode: EditMode
  fields: PromptFields
  params: GenParams
  width: number
  height: number
  keeps: string[]
  parentId?: string | null
  /** Inpaint: document-sized selection, one byte per pixel. */
  selection?: { w: number; h: number; data: ArrayBuffer }
  /** Markup: document-sized transparent PNG of annotations. */
  markup?: ArrayBuffer
  /** Outpaint: target canvas size and where the original sits. */
  expand?: Expand
  /** Outpaint: largest block of new pixels per pass. */
  tileFill?: number
  featherPx?: number
  /** Context padding around the selection, as a fraction. Default 0.35. */
  padding?: number
  colorMatch?: boolean
  styleLock?: boolean
}

export interface ProjectOpenResult {
  project: ProjectInfo
  documents: { id: string; name: string; updatedAt: number }[]
  lastDocumentId: string | null
}

export interface ExportRequest {
  documentId: string
  folder: string
  name: string
  format: 'png' | 'jpeg' | 'webp'
  quality: number
  width: number
  height: number
  dpi: number
  /** Fill colour for formats without transparency, or when transparency is turned off. */
  background: string
  keepTransparency: boolean
}

export interface LedgerSummary {
  total: number
  today: number
  byDay: Record<string, number>
  byProject: Record<string, number>
}

export interface CapabilityResult {
  model: string
  item: string
  status: 'verified' | 'failed' | 'not verified'
  note: string
  costUsd: number
}

export interface AcceptResult {
  doc: DocumentData
}

/** Request and response types for every invoke channel. */
export interface IpcMap {
  'app:getState': [void, AppState]
  'app:setState': [Partial<AppState>, AppState]
  'app:getConfig': [void, AppConfig]
  'app:setConfig': [Partial<AppConfig>, AppConfig]
  'app:quit': [void, void]
  'app:info': [void, { version: string; provider: string; userData: string; testMode: boolean }]

  'key:status': [void, { hasKey: boolean; encryptionAvailable: boolean }]
  'key:set': [{ key: string }, { ok: boolean; stored: boolean; message: string }]
  'key:remove': [void, void]
  'key:check': [void, { ok: boolean; message: string }]
  'dialog:folder': [{ title: string }, string | null]
  'file:exists': [{ path: string }, boolean]
  'export:run': [ExportRequest, { path: string }]
  'ledger:summary': [void, LedgerSummary]
  'cap:run': [{ models: string[]; items: string[] }, CapabilityResult[]]

  'project:recent': [void, RecentProject[]]
  'project:create': [{ name: string }, ProjectOpenResult]
  'project:open': [{ folder: string }, ProjectOpenResult]
  'project:current': [void, ProjectOpenResult | null]
  'project:close': [void, void]
  'project:rename': [{ folder: string; name: string }, RecentProject[]]
  'project:duplicate': [{ folder: string }, RecentProject[]]
  'project:delete': [{ folder: string }, RecentProject[]]
  'project:reveal': [{ folder: string }, void]
  'project:pick': [void, string | null]
  'project:saveVersion': [{ name?: string }, { file: string }]

  'doc:list': [void, { id: string; name: string; updatedAt: number }[]]
  'doc:create': [{ name: string; width: number; height: number }, DocumentData]
  'doc:open': [{ id: string }, DocumentData]
  'doc:save': [DocumentData, void]
  'doc:importImage': [{ name: string; data?: ArrayBuffer; path?: string }, DocumentData]
  'doc:pickImage': [void, string | null]
  'doc:copyImage': [{ file: string }, void]

  'gen:run': [RunRequest, { id: string }]
  'gen:cancel': [{ id: string }, void]
  'gen:remove': [{ id: string }, void]
  'gen:accept': [{ id: string; index: number; documentId: string }, AcceptResult]
  'gen:discard': [{ id: string }, void]
  'gen:list': [{ documentId?: string; limit?: number }, GenerationRecord[]]
  'gen:get': [{ id: string }, GenerationRecord | null]
  'gen:delete': [{ id: string }, void]
  'doc:branch': [{ genId: string; index: number; name?: string }, DocumentData]
  'doc:mergeDown': [{ documentId: string; layerId: string }, DocumentData]
  'doc:flatten': [{ documentId: string }, DocumentData]
  'doc:delete': [{ id: string }, void]
  'doc:rename': [{ id: string; name: string }, void]
  'file:read': [{ rel: string }, ArrayBuffer]
  'layer:replacePixels': [{ data: ArrayBuffer; name: string }, { file: string }]
  'gen:favourite': [{ id: string; value: boolean }, void]
  'kv:get': [{ key: string }, string | null]
  'kv:set': [{ key: string; value: string }, void]
  'spend:today': [void, number]
  'spend:total': [void, number]
}

export interface EventMap {
  'job:update': GenerationRecord & { elapsedMs: number; queuePosition: number }
  'job:partial': { id: string; dataUrl: string; index: number }
  'job:error': { id: string; error: ErrorInfo }
  'menu:command': { id: string }
  'app:before-close': void
}

export const INVOKE_CHANNELS: (keyof IpcMap)[] = [
  'app:getState', 'app:setState', 'app:getConfig', 'app:setConfig', 'app:quit', 'app:info',
  'key:status', 'key:set', 'key:remove', 'key:check', 'dialog:folder', 'file:exists', 'export:run', 'ledger:summary', 'cap:run',
  'project:recent', 'project:create', 'project:open', 'project:current', 'project:close', 'project:rename',
  'project:duplicate', 'project:delete', 'project:reveal', 'project:pick', 'project:saveVersion',
  'doc:list', 'doc:create', 'doc:open', 'doc:save', 'doc:importImage', 'doc:pickImage', 'doc:copyImage',
  'gen:run', 'gen:cancel', 'gen:remove', 'gen:accept', 'gen:discard', 'gen:list', 'gen:get', 'gen:favourite', 'gen:delete', 'doc:branch', 'doc:mergeDown', 'doc:flatten', 'doc:delete', 'doc:rename', 'file:read', 'layer:replacePixels',
  'spend:today', 'spend:total', 'kv:get', 'kv:set'
]
export const EVENT_CHANNELS: (keyof EventMap)[] = ['job:update', 'job:partial', 'job:error', 'menu:command', 'app:before-close']

export interface LucentApi {
  invoke<K extends keyof IpcMap>(channel: K, arg: IpcMap[K][0]): Promise<IpcMap[K][1]>
  on<K extends keyof EventMap>(channel: K, cb: (payload: EventMap[K]) => void): () => void
}
