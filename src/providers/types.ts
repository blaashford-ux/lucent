import type { BackgroundMode, Complexity, ErrorCode, Moderation, OutputFormat, Quality, Usage } from '../core/types'

export interface ProviderRequest {
  kind: 'generate' | 'edit'
  model: string
  prompt: string
  size: { w: number; h: number }
  quality: Quality
  complexity: Complexity
  background: BackgroundMode
  outputFormat: OutputFormat
  compression: number
  n: number
  moderation: Moderation
  partialImages: number
  /** Edit only. Image 1 is the base; the rest are references. */
  images?: Buffer[]
  /** Alpha mask for image 1 (transparent where the edit goes). Excludes markup. */
  mask?: Buffer
  /** Transparent PNG of annotations. Excludes mask. */
  markup?: Buffer
}

export interface ProviderResult {
  images: Buffer[]
  /** JSON-able copy of the response, saved before any processing. */
  raw: unknown
  usage: Usage
  elapsedMs: number
}

export interface ProviderContext {
  signal: AbortSignal
  onPartial?: (png: Buffer, index: number) => void
}

export class ProviderError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public opts: { mayHaveBeenBilled?: boolean; retryable?: boolean; details?: string; status?: number } = {}
  ) {
    super(message)
    this.name = 'ProviderError'
  }
}

export interface ImageProvider {
  readonly id: string
  generate(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderResult>
  edit(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderResult>
  /** Free key check where the API allows one. */
  checkKey?(): Promise<{ ok: boolean; message: string }>
}
