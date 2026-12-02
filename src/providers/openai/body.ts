import type { ProviderRequest } from '../types'

/** JSON-able request fields. Shared by the sender and the "exact request" preview. Never contains a key or image bytes. */
export function toApiFields(r: ProviderRequest): Record<string, unknown> {
  const f: Record<string, unknown> = {
    model: r.model,
    prompt: r.prompt,
    size: `${r.size.w}x${r.size.h}`,
    quality: r.quality,
    complexity: r.complexity,
    background: r.background,
    output_format: r.outputFormat,
    n: r.n,
    moderation: r.moderation
  }
  if (r.outputFormat !== 'png') f.output_compression = r.compression
  if (r.partialImages > 0) {
    f.stream = true
    f.partial_images = r.partialImages
  }
  // input_fidelity is deliberately left out: it is not accepted on 2.6 edits.
  return f
}

export function describeRequest(r: ProviderRequest): Record<string, unknown> {
  const out: Record<string, unknown> = { endpoint: r.kind === 'edit' ? 'POST /v1/images/edits' : 'POST /v1/images/generations', ...toApiFields(r) }
  if (r.kind === 'edit') {
    out.images = `${r.images?.length ?? 0} image(s) as data URLs; the first is the base image`
    if (r.mask) out.mask = '{ image_url }: alpha PNG, same size as image 1'
    if (r.markup) out.markup = '{ image_url }: transparent PNG, same size as image 1'
  }
  return out
}
