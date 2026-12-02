import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { OpenAIProvider } from '@providers/openai'
import { describeRequest, toApiFields } from '@providers/openai/body'
import type { ProviderRequest } from '@providers/types'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
let server: Server
let base = ''
let last: { url: string; headers: IncomingMessage['headers']; body: Buffer } | null = null
let mode = 'ok'

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      last = { url: req.url!, headers: req.headers, body: Buffer.concat(chunks) }
      const j = (code: number, o: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.url === '/v1/models') return j(req.headers.authorization === 'Bearer good' ? 200 : 401, {})
      if (mode === 'moderation') return j(400, { error: { code: 'moderation_blocked', message: 'blocked' } })
      if (mode === '401') return j(401, { error: { message: 'bad key sk-secret' } })
      if (mode === '429') return j(429, { error: { message: 'slow down' } })
      if (mode === '500') return j(500, { error: { message: 'oops' } })
      if (mode === '400') return j(400, { error: { message: 'bad size' } })
      if (mode === 'hang') return
      if (mode === 'stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ type: 'image_generation.partial_image', partial_image_index: 0, b64_json: PNG.toString('base64') })}\n\n`)
        res.write(`data: ${JSON.stringify({ type: 'image_generation.completed', b64_json: PNG.toString('base64'), usage: { input_tokens: 10, output_tokens: 200 } })}\n\n`)
        return res.end()
      }
      if (mode === 'split') return j(200, { data: [{ b64_json: PNG.toString('base64') }], usage: { input_tokens: 100, output_tokens: 50, input_tokens_details: { text_tokens: 40, image_tokens: 60 } } })
      j(200, { data: [{ b64_json: PNG.toString('base64') }, { b64_json: PNG.toString('base64') }], usage: { input_tokens: 12, output_tokens: 345 } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => { server.close() })

const req = (o: Partial<ProviderRequest> = {}): ProviderRequest => ({
  kind: 'generate', model: 'gpt-image-2.6-sunburst', prompt: 'a fox', size: { w: 1920, h: 1088 }, quality: 'high', complexity: 'high',
  background: 'opaque', outputFormat: 'png', compression: 80, n: 2, moderation: 'auto', partialImages: 0, ...o
})
const ctx = () => ({ signal: new AbortController().signal })
const prov = (key: string | null = 'good', timeoutMs = 2000) => new OpenAIProvider({ getKey: () => key, baseUrl: base, timeoutMs })

describe('OpenAIProvider', () => {
  it('sends every parameter as JSON with the bearer key and reads usage', async () => {
    mode = 'ok'
    const r = await prov().generate(req(), ctx())
    expect(last!.url).toBe('/v1/images/generations')
    expect(last!.headers.authorization).toBe('Bearer good')
    const body = JSON.parse(last!.body.toString())
    expect(body).toMatchObject({ model: 'gpt-image-2.6-sunburst', size: '1920x1088', quality: 'high', complexity: 'high', background: 'opaque', output_format: 'png', n: 2, moderation: 'auto' })
    expect(body.output_compression).toBeUndefined() // png: no compression field
    expect(body.input_fidelity).toBeUndefined()
    expect(r.images).toHaveLength(2)
    expect(r.usage).toEqual({ inputTokens: 12, outputTokens: 345, partialImages: 0 })
    expect(JSON.stringify(r.raw)).not.toContain(PNG.toString('base64')) // bytes are not duplicated into the JSON
  })
  it('reads text and image input tokens separately when the response gives them', async () => {
    mode = 'split'
    const r = await prov().generate(req(), ctx())
    expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 50, partialImages: 0, textInputTokens: 40, imageInputTokens: 60 })
  })
  it('adds compression for jpeg/webp only', () => {
    expect(toApiFields(req({ outputFormat: 'jpeg', compression: 70 })).output_compression).toBe(70)
    expect(toApiFields(req({ outputFormat: 'webp' })).output_compression).toBe(80)
  })
  it('sends edits as JSON with images, mask and no input_fidelity', async () => {
    mode = 'ok'
    await prov().edit(req({ kind: 'edit', images: [PNG, PNG, PNG], mask: PNG }), ctx())
    expect(last!.url).toBe('/v1/images/edits')
    expect(last!.headers['content-type']).toMatch(/application\/json/)
    const j = JSON.parse(last!.body.toString())
    expect(j.images).toHaveLength(3)
    expect(j.images[0].image_url).toMatch(/^data:image\/png;base64,/)
    expect(j.mask.image_url).toMatch(/^data:image\/png;base64,/)
    expect(j.markup).toBeUndefined()
    expect(j.input_fidelity).toBeUndefined()
  })
  it('sends markup, and refuses mask + markup together, more than 16 images, or none', async () => {
    mode = 'ok'
    await prov().edit(req({ kind: 'edit', images: [PNG], markup: PNG }), ctx())
    expect(JSON.parse(last!.body.toString()).markup.image_url).toMatch(/^data:image\/png;base64,/)
    expect(() => prov().edit(req({ kind: 'edit', images: [PNG], mask: PNG, markup: PNG }), ctx())).toThrow(/cannot be combined/)
    expect(() => prov().edit(req({ kind: 'edit', images: Array(17).fill(PNG) }), ctx())).toThrow(/at most 16/)
    expect(() => prov().edit(req({ kind: 'edit', images: [] }), ctx())).toThrow(/at least one/)
  })
  it('streams partial images and the final image', async () => {
    mode = 'stream'
    const partials: number[] = []
    const r = await prov().generate(req({ partialImages: 2, n: 1 }), { signal: new AbortController().signal, onPartial: (_b, i) => partials.push(i) })
    expect(JSON.parse(last!.body.toString())).toMatchObject({ stream: true, partial_images: 2 })
    expect(partials).toEqual([0])
    expect(r.images).toHaveLength(1)
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 200, partialImages: 1 })
  })
  it.each([
    ['moderation', 'moderation_blocked', false], ['401', 'bad_key', false], ['429', 'rate_limit', false], ['500', 'server', false], ['400', 'invalid_request', false]
  ])('maps %s to %s', async (m, code) => {
    mode = m
    await expect(prov().generate(req(), ctx())).rejects.toMatchObject({ code })
  })
  it('never puts the key in error text', async () => {
    mode = '401'
    const e = await prov('sk-secret-key').generate(req(), ctx()).catch((x) => x)
    expect(JSON.stringify({ m: e.message, d: e.opts })).not.toContain('sk-secret-key')
  })
  it('maps a hung request to timeout (may be billed)', async () => {
    mode = 'hang'
    const e = await prov('good', 150).generate(req(), ctx()).catch((x) => x)
    expect(e.code).toBe('timeout')
    expect(e.opts.mayHaveBeenBilled).toBe(true)
  })
  it('maps an unreachable host to offline', async () => {
    const p = new OpenAIProvider({ getKey: () => 'good', baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 })
    await expect(p.generate(req(), ctx())).rejects.toMatchObject({ code: 'offline' })
  })
  it('cancels', async () => {
    mode = 'hang'
    const ac = new AbortController()
    const run = prov('good', 5000).generate(req(), { signal: ac.signal })
    setTimeout(() => ac.abort(), 50)
    await expect(run).rejects.toMatchObject({ code: 'cancelled' })
  })
  it('reports no key', async () => {
    await expect(prov(null).generate(req(), ctx())).rejects.toMatchObject({ code: 'no_key' })
  })
  it('checks a key without a paid call', async () => {
    expect((await prov('good').checkKey!()).ok).toBe(true)
    expect((await prov('nope').checkKey!()).ok).toBe(false)
    expect(last!.url).toBe('/v1/models')
  })
  it('describes the exact request without bytes or key', () => {
    const d = describeRequest(req({ kind: 'edit', images: [PNG, PNG], mask: PNG }))
    expect(d.endpoint).toBe('POST /v1/images/edits')
    expect(JSON.stringify(d)).not.toMatch(/Bearer|sk-/)
  })
})
