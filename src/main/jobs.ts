import { randomUUID } from 'node:crypto'
import { toErrorInfo } from '../core/errors'
import { estimateCost } from '../core/cost'
import type { RunRequest } from '../core/ipc'
import type { GenerationRecord } from '../core/types'
import { runGeneration } from './pipeline'
import { requireProject, currentProject } from './project'
import { writeMask } from './inpaint'
import { getConfig } from './state'
import { ProviderError } from '../providers/types'
import { sleep } from '../providers/mock'

type Emit = (channel: 'job:update' | 'job:partial' | 'job:error', payload: any) => void

interface Job {
  id: string
  clientId: string
  controller: AbortController
  startedAt: number | null
  folder: string
}

const CONCURRENCY = 1
const RETRY_DELAYS = process.env.LUCENT_TEST === '1' ? [20, 40, 80] : [2000, 5000, 12000]

export class JobQueue {
  private queue: Job[] = []
  private running = new Set<Job>()
  constructor(private emit: Emit, private resolveRef: (ref: string) => Promise<string> = async (r) => r) {}

  runningCount() {
    return this.running.size + this.queue.length
  }

  private publish(job: Job, g: GenerationRecord) {
    this.emit('job:update', {
      ...g,
      elapsedMs: job.startedAt ? Date.now() - job.startedAt : 0,
      queuePosition: this.queue.indexOf(job) + 1
    })
  }

  async enqueue(req: RunRequest): Promise<{ id: string }> {
    const proj = requireProject()
    const existing = proj.genByClientId(req.clientId)
    if (existing) return { id: existing.id } // double clicks never send twice (G3)
    const cfg = getConfig()
    const id = randomUUID()
    // Only png, jpeg and webp are offered. A leftover choice from an older version goes out as PNG.
    if (!['png', 'jpeg', 'webp'].includes(req.params.outputFormat)) req = { ...req, params: { ...req.params, outputFormat: 'png' } }
    // Scene references from the library are copied into the project, so the project keeps its own copy (P7)
    const scene = req.scene ? { ...req.scene, refs: await Promise.all(req.scene.refs.map(async (r) => ({ ...r, key: await this.resolveRef(r.key) }))) } : undefined
    // Selection and markup are saved with the record, so any edit can be reproduced later (G7).
    let selectionFile: string | undefined
    let markupFile: string | undefined
    if (req.selection) selectionFile = await writeMask(proj, `${id}-selection.png`, { w: req.selection.w, h: req.selection.h, data: new Uint8Array(req.selection.data) })
    if (req.markup) markupFile = await proj.saveFile('masks', `${id}-markup.png`, Buffer.from(req.markup))
    const g: GenerationRecord = {
      id, documentId: req.documentId, parentId: req.parentId ?? null, mode: req.mode, status: 'queued', prompt: '',
      fields: req.fields,
      request: {
        width: req.width, height: req.height, params: req.params, keeps: req.keeps,
        selectionFile, markupFile, scene, refs: req.refs ?? [], styleRefs: req.styleRefs ?? [], expand: req.expand, tileFill: req.tileFill, sidePrompts: req.sidePrompts, baseLayers: proj.getDoc(req.documentId).layers, baseSize: { w: proj.getDoc(req.documentId).width, h: proj.getDoc(req.documentId).height }, featherPx: req.featherPx ?? 12, padding: req.padding ?? 0.35, colorMatch: req.colorMatch ?? true, styleLock: req.styleLock ?? true,
        estimate: estimateCost(cfg, {
          model: req.params.model, quality: req.params.quality, width: req.width, height: req.height, n: req.params.n,
          partialImages: req.params.partialImages, inputImageMP: req.mode === 'new' ? 0 : (req.width * req.height) / 1_000_000,
          promptChars: req.fields.style.length + req.fields.subject.length + req.fields.background.length
        })
      },
      files: [], rawFiles: [], usage: null, costUsd: 0, error: null, accepted: false, discarded: false, favourite: false,
      createdAt: Date.now(), finishedAt: null
    }
    proj.insertGen(g, req.clientId)
    const job: Job = { id, clientId: req.clientId, controller: new AbortController(), startedAt: null, folder: proj.folder }
    this.queue.push(job)
    this.publish(job, g)
    this.pump()
    return { id }
  }

  private pump() {
    while (this.running.size < CONCURRENCY && this.queue.length) {
      const job = this.queue.shift()!
      this.running.add(job)
      void this.execute(job).finally(() => {
        this.running.delete(job)
        this.pump()
      })
    }
  }

  private async execute(job: Job) {
    const proj = currentProject()
    if (!proj || proj.folder !== job.folder) return
    let g = proj.getGen(job.id)!
    g.status = 'running'
    job.startedAt = Date.now()
    proj.updateGen(g)
    this.publish(job, g)
    const tick = setInterval(() => this.publish(job, g), 500)
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          g = await runGeneration(g, {
            project: proj,
            signal: job.controller.signal,
            onPartial: (png, index) =>
              this.emit('job:partial', { id: job.id, index, dataUrl: `data:image/png;base64,${png.toString('base64')}` }),
            save: (rec) => {
              proj.updateGen(rec)
            }
          })
          break
        } catch (e) {
          const code = (e as ProviderError).code
          // Only rate limits and server errors auto-retry. Never moderation, never timeouts.
          if ((code === 'rate_limit' || code === 'server') && attempt < RETRY_DELAYS.length) {
            await sleep(RETRY_DELAYS[attempt], job.controller.signal)
            continue
          }
          throw e
        }
      }
      g.status = 'done'
      g.finishedAt = Date.now()
    } catch (e) {
      const info = toErrorInfo(e)
      g.error = info
      g.status = info.code === 'cancelled' ? 'cancelled' : 'failed'
      g.finishedAt = Date.now()
      this.emit('job:error', { id: job.id, error: info })
    } finally {
      clearInterval(tick)
    }
    proj.updateGen(g)
    this.publish(job, g)
  }

  cancel(id: string) {
    const proj = currentProject()
    const qi = this.queue.findIndex((j) => j.id === id)
    if (qi >= 0) {
      const [job] = this.queue.splice(qi, 1)
      const g = proj?.getGen(id)
      if (proj && g) {
        g.status = 'cancelled'
        g.finishedAt = Date.now()
        g.error = toErrorInfo(new ProviderError('cancelled', 'Cancelled before it started.', { mayHaveBeenBilled: false }))
        g.error.mayHaveBeenBilled = false
        proj.updateGen(g)
        this.publish(job, g)
      }
      return
    }
    for (const j of this.running) if (j.id === id) j.controller.abort()
  }

  cancelAll() {
    for (const j of [...this.queue]) this.cancel(j.id)
    for (const j of this.running) j.controller.abort()
  }
}

