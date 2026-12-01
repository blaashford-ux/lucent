import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import sharp from 'sharp'

export interface StubRequest { url: string; auth: string | undefined; body: string }

/** A local stand-in for api.openai.com. Returns an image of exactly the size asked for. */
export async function startStub(opts: { goodKey?: string } = {}) {
  const good = opts.goodKey ?? 'sk-good'
  const requests: StubRequest[] = []
  let mode = 'ok'
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', async () => {
      const body = Buffer.concat(chunks).toString('latin1')
      requests.push({ url: req.url!, auth: req.headers.authorization, body })
      const j = (code: number, o: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.url === '/v1/models') return j(req.headers.authorization === `Bearer ${good}` ? 200 : 401, { data: [] })
      if (req.headers.authorization !== `Bearer ${good}`) return j(401, { error: { message: 'Incorrect API key' } })
      if (mode === 'moderation') return j(400, { error: { code: 'moderation_blocked', message: 'blocked' } })
      const m = /"size":"(\d+)x(\d+)"/.exec(body)
      const [w, h] = m ? [Number(m[1]), Number(m[2])] : [1024, 1024]
      const png = await sharp({ create: { width: w, height: h, channels: 3, background: '#3a7' } }).png().toBuffer()
      j(200, { data: [{ b64_json: png.toString('base64') }], usage: { input_tokens: 100, output_tokens: 2000 } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url, requests, goodKey: good,
    setMode: (m: string) => { mode = m },
    close: () => new Promise<void>((r) => server.close(() => r()))
  }
}
