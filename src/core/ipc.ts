import type { ProjectCosts } from './costs'
import type {
  AppState,
  DocSummary,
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
import type { Asset, AssetType } from './library'
import type { SetupData, SetupRecord } from './setup'
import type { UpdateState } from './updates'
import type { WebStatus } from './web'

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
  scene?: SceneMeta
  /** Reference images (project-relative, "p:refs/x.png") sent after the base and style images. */
  refs?: string[]
  styleRefs?: string[]
  /** Outpaint: target canvas size and where the original sits. */
  expand?: Expand
  /** Outpaint: largest block of new pixels per pass. */
  tileFill?: number
  /** Outpaint: what each new edge should show. */
  sidePrompts?: Partial<Record<'top' | 'bottom' | 'left' | 'right', string>>
  featherPx?: number
  /** Context padding around the selection, as a fraction. Default 0.35. */
  padding?: number
  colorMatch?: boolean
  styleLock?: boolean
}

export interface SceneMeta {
  sceneId: string
  castIds: string[]
  names: string[]
  passIndex: number
  passCount: number
  /** References in order after the base canvas and style reference. Library files ("l:") are copied into the project when queued. */
  refs: { key: string; role: string; label: string; castId?: string; assetId?: string; assetVersion?: number }[]
  neverChange: string[]
  dropped: string[]
}

/** Where a picture in the project comes from: an image (flattened as it looks now) or a project file. */
export type ImageSource = { documentId: string } | { rel: string }

export interface ProjectImage {
  id: string
  kind: 'image' | 'result' | 'reference'
  label: string
  source: ImageSource
  width: number
  height: number
  /** Small data: URL for lists. */
  thumb: string
}

export interface ProjectOpenResult {
  project: ProjectInfo
  documents: DocSummary[]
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

export interface ImportPreviewItem {
  name: string
  summary: string
  /** Id of an existing setup with the same name, if any. */
  clashWith?: string
}

export type ImportDecision = 'both' | 'replace' | 'skip'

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
  'cost:project': [void, ProjectCosts]
  'cap:run': [{ models: string[]; items: string[] }, CapabilityResult[]]

  'lib:assets': [{ type?: AssetType }, Asset[]]
  'lib:asset:get': [{ id: string }, Asset | null]
  'lib:asset:create': [{ type: AssetType; name: string }, Asset]
  'lib:asset:update': [{ id: string; patch: Partial<Pick<Asset, 'name' | 'traits' | 'neverChange' | 'extras'>> }, Asset]
  'lib:asset:duplicate': [{ id: string }, Asset]
  'lib:asset:usage': [{ id: string }, string[]]
  'lib:asset:delete': [{ id: string }, void]
  'lib:image:set': [{ assetId: string; role: string; label?: string; data: ArrayBuffer }, Asset]
  'lib:image:fromFile': [{ assetId: string; role: string; label?: string; source: 'project' | 'library' | 'path'; rel: string; crop?: { x: number; y: number; w: number; h: number } }, Asset]
  'lib:image:remove': [{ imageId: string }, Asset]
  'asset:sheet': [{ assetId: string; kind: 'turnaround' | 'expressions' }, { file: string; costUsd: number; width: number; height: number; layout: { cols: number; rows: number; roles: string[]; labels: string[] } }]
  'asset:extract': [{ assetId: string; role: string; kind: 'clothing' | 'equipment'; hint: string; documentId: string; selection?: { w: number; h: number; data: ArrayBuffer } }, { asset: Asset; costUsd: number }]
  'doc:fromAsset': [{ assetId: string; role?: string }, DocumentData]
  'lib:pick': [{ multiple?: boolean }, string[]]
  'lib:importImages': [{ type: AssetType; paths: string[] }, Asset[]]
  'setup:list': [void, SetupRecord[]]
  'setup:save': [{ id?: string; name: string; parts: SetupData; favourite?: boolean }, SetupRecord]
  'setup:update': [{ id: string; patch: { name?: string; favourite?: boolean; parts?: SetupData } }, SetupRecord]
  'setup:duplicate': [{ id: string }, SetupRecord]
  'setup:delete': [{ id: string }, void]
  'setup:materialize': [{ parts: SetupData }, SetupData]
  'setup:export': [{ ids: string[]; path?: string }, { path: string } | null]
  'setup:importPreview': [{ path: string } | void, { path: string; items: ImportPreviewItem[] } | null]
  'setup:importApply': [{ path: string; decisions: Record<string, ImportDecision> }, { imported: number; skipped: number }]
  'project:peek': [{ folder: string }, { name: string; form: string | null; style: string; dpi: number }]
  'ref:check': [{ refs: string[] }, boolean[]]
  'ref:add': [{ name: string; data?: ArrayBuffer; path?: string }, { rel: string }]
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
  'project:backup': [{ folder: string }, { path: string }]
  'project:exportAll': [{ folder: string }, { count: number; folder: string }]
  'project:saveVersion': [{ name?: string }, { file: string }]

  'doc:list': [void, DocSummary[]]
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
  /** With `reuse`, an image that already shows this version is returned instead of a new one. */
  'doc:branch': [{ genId: string; index: number; name?: string; reuse?: boolean }, DocumentData]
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

  'project:images': [void, ProjectImage[]]
  'ref:fromProject': [{ source: ImageSource; name: string }, { rel: string }]
  'doc:fromProjectImage': [{ source: ImageSource; name: string }, DocumentData]

  'update:status': [void, UpdateState]
  'update:check': [void, UpdateState]
  'update:download': [void, UpdateState]
  'update:install': [void, UpdateState]

  'web:status': [void, WebStatus]
  'web:configure': [{ enabled: boolean; port: number; password?: string }, WebStatus]
  /** This screen starts working; the one that was in use saves and stands aside. */
  'web:takeControl': [void, void]
  'web:released': [void, void]
}

export interface EventMap {
  'job:update': GenerationRecord & { elapsedMs: number; queuePosition: number }
  'job:partial': { id: string; dataUrl: string; index: number }
  'job:error': { id: string; error: ErrorInfo }
  'menu:command': { id: string }
  'app:before-close': void
  'update:state': UpdateState
  'control:lost': void
}

export const INVOKE_CHANNELS: (keyof IpcMap)[] = [
  'app:getState', 'app:setState', 'app:getConfig', 'app:setConfig', 'app:quit', 'app:info',
  'key:status', 'key:set', 'key:remove', 'key:check', 'dialog:folder', 'file:exists', 'export:run', 'ledger:summary', 'cost:project', 'cap:run',
  'lib:assets', 'lib:asset:get', 'lib:asset:create', 'lib:asset:update', 'lib:asset:duplicate', 'lib:asset:usage', 'lib:asset:delete', 'lib:image:set', 'lib:image:fromFile', 'lib:image:remove', 'doc:fromAsset', 'lib:pick', 'lib:importImages', 'asset:sheet', 'asset:extract',
  'setup:list', 'setup:save', 'setup:update', 'setup:duplicate', 'setup:delete', 'setup:materialize', 'setup:export', 'setup:importPreview', 'setup:importApply', 'project:peek', 'ref:add', 'ref:check',
  'project:recent', 'project:create', 'project:open', 'project:current', 'project:close', 'project:rename',
  'project:duplicate', 'project:delete', 'project:reveal', 'project:pick', 'project:backup', 'project:exportAll', 'project:saveVersion',
  'doc:list', 'doc:create', 'doc:open', 'doc:save', 'doc:importImage', 'doc:pickImage', 'doc:copyImage',
  'gen:run', 'gen:cancel', 'gen:remove', 'gen:accept', 'gen:discard', 'gen:list', 'gen:get', 'gen:favourite', 'gen:delete', 'doc:branch', 'doc:mergeDown', 'doc:flatten', 'doc:delete', 'doc:rename', 'file:read', 'layer:replacePixels',
  'spend:today', 'spend:total', 'kv:get', 'kv:set',
  'project:images', 'ref:fromProject', 'doc:fromProjectImage', 'update:status', 'update:check', 'update:download', 'update:install', 'web:status', 'web:configure', 'web:takeControl', 'web:released'
]
export const EVENT_CHANNELS: (keyof EventMap)[] = ['job:update', 'job:partial', 'job:error', 'menu:command', 'app:before-close', 'update:state', 'control:lost']

export interface LucentApi {
  invoke<K extends keyof IpcMap>(channel: K, arg: IpcMap[K][0]): Promise<IpcMap[K][1]>
  on<K extends keyof EventMap>(channel: K, cb: (payload: EventMap[K]) => void): () => void
}
