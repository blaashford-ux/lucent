import { ProviderError } from '../types'
import type { ImageProvider, ProviderContext, ProviderRequest, ProviderResult } from '../types'
import type { Usage } from '../../core/types'
import { toApiFields } from './body'

export interface OpenAIOptions {
  /** Returns the key at call time. Lives in the main process only. */
  getKey: () => string | null
  baseUrl?: string
  /** Per-request timeout. Complex requests can take up to 2 minutes. */
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

interface ApiUsage {
  input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  input_tokens_details?: { text_tokens?: number; image_tokens?: number }
}

const sniff = (b: Buffer) =>
  b.length > 4 && b[0] === 0x89 ? 'png' : b[0] === 0xff ? 'jpeg' : b.toString('ascii', 0, 4) === 'RIFF' ? 'webp' : 'png'

export class OpenAIProvider implements ImageProvider {
  readonly id = 'openai'
  private base: string
  private timeout: number
  private f: typeof fetch
  constructor(private o: OpenAIOptions) {
    this.base = (o.baseUrl ?? 'https://api.openai.com').replace(/\/$/, '')
    this.timeout = o.timeoutMs ?? 150_000
    this.f = o.fetchImpl ?? fetch
  }

  private headers(extra: Record<string, string> = {}) {
    const key = this.o.getKey()
    if (!key) throw new ProviderError('no_key', 'No API key is set.')
    return { Authorization: `Bearer ${key}`, ...extra }
  }

  async checkKey() {
    try {
      const res = await this.f(`${this.base}/v1/models`, { headers: this.headers(), signal: AbortSignal.timeout(15000) })
      if (res.ok) return { ok: true, message: 'The key works.' }
      if (res.status === 401) return { ok: false, message: 'OpenAI rejected this key.' }
      return { ok: false, message: `OpenAI answered with status ${res.status}. The key may still be fine.` }
    } catch (e) {
      if (e instanceof ProviderError) return { ok: false, message: e.message }
      return { ok: false, message: 'Could not reach OpenAI to check the key.' }
    }
  }

  generate(req: ProviderRequest, ctx: ProviderContext) {
    return this.send('/v1/images/generations', req, ctx, 'generate')
  }
  edit(req: ProviderRequest, ctx: ProviderContext) {
    if (!req.images?.length) throw new ProviderError('invalid_request', 'An edit needs at least one image.')
    if (req.images.length > 16) throw new ProviderError('invalid_request', 'An edit takes at most 16 images.')
    if (req.mask && req.markup) throw new ProviderError('invalid_request', 'Mask and markup cannot be combined.')
    return this.send('/v1/images/edits', req, ctx, 'edit')
  }

  private async send(path: string, req: ProviderRequest, ctx: ProviderContext, kind: 'generate' | 'edit'): Promise<ProviderResult> {
    const t0 = Date.now()
    const fields = toApiFields(req)
    // Both endpoints take a JSON body. Edits send images, mask and markup as base64 data URLs ({ image_url }), as the API reference documents.
    const dataUrl = (b: Buffer) => `data:image/${sniff(b)};base64,${b.toString('base64')}`
    const payload: Record<string, unknown> = { ...fields }
    if (kind === 'edit') {
      payload.images = req.images!.map((img) => ({ image_url: dataUrl(img) }))
      if (req.mask) payload.mask = { image_url: dataUrl(req.mask) }
      if (req.markup) payload.markup = { image_url: dataUrl(req.markup) }
    }
    const body: BodyInit = JSON.stringify(payload)
    const headers = this.headers({ 'Content-Type': 'application/json' })
    const timeoutSignal = AbortSignal.timeout(this.timeout)
    const signal = AbortSignal.any([ctx.signal, timeoutSignal])
    let res: Response
    try {
      res = await this.f(`${this.base}${path}`, { method: 'POST', headers, body, signal })
    } catch (e) {
      throw this.mapThrown(e, ctx, timeoutSignal)
    }
    if (!res.ok) throw await this.mapHttp(res)
    try {
      if (fields.stream) return await this.readStream(res, req, ctx, t0)
      const json = (await res.json()) as { data?: { b64_json?: string; revised_prompt?: string }[]; usage?: ApiUsage }
      const images = (json.data ?? []).filter((d) => d.b64_json).map((d) => Buffer.from(d.b64_json!, 'base64'))
      if (!images.length) throw new ProviderError('server', 'The response held no image.', { details: JSON.stringify(json).slice(0, 500), mayHaveBeenBilled: true })
      return { images, raw: redact(json), usage: toUsage(json.usage, 0), elapsedMs: Date.now() - t0 }
    } catch (e) {
      if (e instanceof ProviderError) throw e
      throw this.mapThrown(e, ctx, timeoutSignal)
    }
  }

  private async readStream(res: Response, req: ProviderRequest, ctx: ProviderContext, t0: number): Promise<ProviderResult> {
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let buf = ''
    const finals: Buffer[] = []
    const events: unknown[] = []
    let usage: ApiUsage | undefined
    let partials = 0
    const handle = (block: string) => {
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
      if (!data || data === '[DONE]') return
      const ev = JSON.parse(data) as { type?: string; b64_json?: string; partial_image_index?: number; usage?: ApiUsage; error?: { code?: string; message?: string } }
      if (ev.error) throw errorFromBody(ev.error)
      if (ev.type?.endsWith('partial_image') && ev.b64_json) {
        partials++
        ctx.onPartial?.(Buffer.from(ev.b64_json, 'base64'), ev.partial_image_index ?? 0)
        events.push({ type: ev.type, partial_image_index: ev.partial_image_index })
      } else if (ev.type?.endsWith('completed') && ev.b64_json) {
        finals.push(Buffer.from(ev.b64_json, 'base64'))
        usage = ev.usage ?? usage
        events.push({ type: ev.type, usage: ev.usage })
      }
    }
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n\n')) >= 0) {
        handle(buf.slice(0, i))
        buf = buf.slice(i + 2)
      }
    }
    if (buf.trim()) handle(buf)
    if (!finals.length) throw new ProviderError('server', 'The stream ended without a final image.', { mayHaveBeenBilled: true })
    void req
    return { images: finals, raw: { stream: true, events }, usage: toUsage(usage, partials), elapsedMs: Date.now() - t0 }
  }

  private mapThrown(e: unknown, ctx: ProviderContext, timeoutSignal: AbortSignal): ProviderError {
    if (e instanceof ProviderError) return e
    if (ctx.signal.aborted) return new ProviderError('cancelled', 'Cancelled.', { mayHaveBeenBilled: true })
    if (timeoutSignal.aborted) return new ProviderError('timeout', 'The request timed out.', { mayHaveBeenBilled: true, retryable: true })
    const err = e as Error & { cause?: { code?: string } }
    return new ProviderError('offline', 'Could not reach OpenAI.', { retryable: true, details: `${err.name}: ${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}` })
  }

  private async mapHttp(res: Response): Promise<ProviderError> {
    let body: { error?: { code?: string; message?: string; type?: string } } = {}
    let text = ''
    try {
      text = await res.text()
      body = JSON.parse(text)
    } catch { /* not JSON */ }
    const details = `HTTP ${res.status}\n${(body.error?.message ?? text).slice(0, 800)}`
    if (body.error?.code === 'moderation_blocked' || body.error?.type === 'moderation_blocked')
      return new ProviderError('moderation_blocked', 'Blocked by moderation.', { retryable: false, details, status: res.status })
    if (res.status === 401) return new ProviderError('bad_key', 'Invalid API key.', { details, status: 401 })
    if (res.status === 429) return new ProviderError('rate_limit', 'Rate limited.', { retryable: true, details, status: 429 })
    if (res.status === 408 || res.status === 504) return new ProviderError('timeout', 'The request timed out.', { mayHaveBeenBilled: true, details, status: res.status })
    if (res.status >= 500) return new ProviderError('server', 'Server error.', { retryable: true, details, status: res.status })
    return new ProviderError('invalid_request', body.error?.message ?? 'Invalid request.', { details, status: res.status })
  }
}

function errorFromBody(e: { code?: string; message?: string }) {
  if (e.code === 'moderation_blocked') return new ProviderError('moderation_blocked', 'Blocked by moderation.', { details: e.message })
  return new ProviderError('server', e.message ?? 'Stream error.', { mayHaveBeenBilled: true, details: e.message })
}

function toUsage(u: ApiUsage | undefined, partials: number): Usage {
  const d = u?.input_tokens_details
  const split = d && typeof d.text_tokens === 'number' && typeof d.image_tokens === 'number' ? { textInputTokens: d.text_tokens, imageInputTokens: d.image_tokens } : {}
  return { inputTokens: u?.input_tokens ?? 0, outputTokens: u?.output_tokens ?? 0, partialImages: partials, ...split }
}

/** Remove image bytes from the saved JSON copy; the bytes are saved as their own files. */
function redact(json: unknown): unknown {
  const j = JSON.parse(JSON.stringify(json)) as { data?: Record<string, unknown>[] }
  j.data?.forEach((d) => { if (typeof d.b64_json === 'string') d.b64_json = `<${(d.b64_json as string).length} base64 chars saved as a file>` })
  return j
}
