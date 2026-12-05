/** Shared data types. Plain JSON-able shapes, used by main, preload and renderer. */

export type Quality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Complexity = 'low' | 'medium' | 'high'
export type BackgroundMode = 'auto' | 'opaque' | 'transparent'
export type OutputFormat = 'png' | 'jpeg' | 'webp'
export type Moderation = 'auto' | 'low'
export type PresetName = 'draft' | 'edit' | 'final'
export type EditMode = 'new' | 'inpaint' | 'outpaint' | 'edit' | 'markup'

/** Everything that is recorded in History: the editing modes, and library work. */
export type GenMode = EditMode | 'sheet' | 'extract'
export const isLibraryMode = (m: GenMode): m is 'sheet' | 'extract' => m === 'sheet' || m === 'extract'

export interface GenParams {
  model: string
  quality: Quality
  complexity: Complexity
  background: BackgroundMode
  outputFormat: OutputFormat
  compression: number
  n: number
  moderation: Moderation
  partialImages: number
}

export interface PromptFields {
  style: string
  subject: string
  background: string
}

export interface Layer {
  id: string
  name: string
  /** Path relative to the project folder. */
  file: string
  visible: boolean
  opacity: number
  x: number
  y: number
  width: number
  height: number
  generationId?: string
  /** Scene composer: the cast member this layer was generated for. */
  castId?: string
}

export interface DocumentData {
  id: string
  name: string
  width: number
  height: number
  layers: Layer[]
  /** Locked style text; empty until the first render sets it. */
  style: string
  styleLocked: boolean
  /** Style reference render (relative path) used for style lock. */
  styleRef?: string
  /** Bumped each time the style is deliberately unlocked and changed. Earlier versions stay in styleHistory. */
  styleVersion: number
  styleHistory: { text: string; at: number }[]
  dpi: number
  updatedAt: number
  /** Set when this image was made with Branch from a history version, so History can show one tree across branches. */
  branchedFrom?: { documentId: string; generationId: string }
}

export interface ProjectInfo {
  id: string
  name: string
  folder: string
  createdAt: number
  defaultStyle: string
}

export interface RecentProject {
  name: string
  folder: string
  openedAt: number
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface GenerationRecord {
  id: string
  documentId: string | null
  parentId: string | null
  mode: GenMode
  status: JobStatus
  prompt: string
  fields: PromptFields
  request: Record<string, unknown>
  files: string[]
  rawFiles: string[]
  usage: Usage | null
  costUsd: number
  error: ErrorInfo | null
  accepted: boolean
  discarded: boolean
  favourite: boolean
  createdAt: number
  finishedAt: number | null
}

export interface Usage {
  inputTokens: number
  outputTokens: number
  partialImages: number
  /** The response splits input tokens by kind when it can; text and image tokens are priced differently. */
  textInputTokens?: number
  imageInputTokens?: number
}

export interface ErrorInfo {
  code: ErrorCode
  message: string
  mayHaveBeenBilled: boolean
  retryable: boolean
  advice: string
  details: string
}

export type ErrorCode =
  | 'offline'
  | 'bad_key'
  | 'no_key'
  | 'rate_limit'
  | 'moderation_blocked'
  | 'timeout'
  | 'server'
  | 'disk_full'
  | 'missing_file'
  | 'invalid_request'
  | 'cancelled'
  | 'unknown'

export interface AppState {
  window: { x?: number; y?: number; width: number; height: number; maximized: boolean; displayId?: number }
  panels: Record<string, number>
  collapsed: Record<string, boolean>
  lastProject?: string
  lastDocument?: string
  projectsDir?: string
  exportDir?: string
  exportFormat?: OutputFormat
  recent: RecentProject[]
  recentPrompts: string[]
  sizePresets: { name: string; w: number; h: number }[]
  preset: PresetName
  overlayColor: string
  /** Used by every generation unless the image overrides it. */
  moderation: Moderation
  /** Command id to key list, overriding the defaults. */
  shortcuts: Record<string, string[]>
  firstRunDone: boolean
}

/** One image of a project, as listed for the image switcher. */
export interface DocSummary {
  id: string
  name: string
  updatedAt: number
  /** The image this one was branched from, when it was made with Branch. */
  parentDocumentId: string | null
}
