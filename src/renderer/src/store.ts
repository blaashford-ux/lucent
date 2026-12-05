import { create } from 'zustand'
import type {
  AppState, DocSummary, DocumentData, EditMode, ErrorInfo, GenParams, Moderation, GenerationRecord, Layer, PresetName, ProjectInfo, PromptFields,
  RecentProject
} from '@core/types'
import { isLibraryMode } from '@core/types'
import type { AppConfig } from '@core/config'
import { DEFAULT_CONFIG, paramsForPreset } from '@core/config'
import { estimateBreakdown, estimateCost, sumBreakdowns, type CostBreakdown } from '@core/cost'
import { planInpaintFromBounds } from '@core/composite'
import { fitLegalSize } from '@core/size'
import { describePlan, placeOriginal, planOutpaint, windowFor, type Expand } from '@core/outpaint'
import type { CastMember, PartName, SetupData } from '@core/setup'
import type { ProjectImage, ProjectOpenResult, RunRequest } from '@core/ipc'
import type { UpdateState } from '@core/updates'
import { selection } from './engine/selection'
import { areaMask, defaultArea, growArea, passRequestSize, planScenePasses, sceneFeather, unionAreas, type Area } from '@core/scene'
import { markup } from './engine/markup'
import { useTools } from './tools'
import { api, errorInfo } from './api'
import { captureSetup as capture, formFromSnapshot } from './setups'

/** Assumed size of one reference image, in megapixels, when predicting input cost. */
const REF_MP = 0.8
/** Reference images a scene pass sends: the canvas, a few views per character, and a style image at most. */
const groupRefs = (characters: number) => 1 + characters * 3

export type View = 'editor' | 'images' | 'library' | 'scenes' | 'setups' | 'history' | 'costs' | 'settings'

export interface FormState {
  mode: EditMode
  fields: PromptFields
  keeps: string[]
  preset: PresetName
  params: GenParams
  /** This image's own moderation setting; unset follows the global one. */
  moderation?: Moderation
  width: number
  height: number
  ratioLock: boolean
  /** Send the saved style reference image with edits (on by default). */
  styleLock: boolean
  colorMatch: boolean
  /** Context padding around a selection, percent. */
  padding: number
  /** Outpaint target and anchor. */
  expand: Expand
  /** Outpaint: largest block of new pixels per pass. */
  tile: number
  /** Outpaint: what each new edge should show. */
  sidePrompts: Partial<Record<'top' | 'bottom' | 'left' | 'right', string>>
  /** Reference images ("p:refs/x.png") kept with the prompt, and style references. */
  refs: string[]
  styleRefs: string[]
  cast: { members: CastMember[]; mode: 'per-character' | 'combined' }
  /** Background plate from the library. */
  bgAssetId?: string
}

export interface JobView extends GenerationRecord {
  elapsedMs: number
  receivedAt: number
  queuePosition: number
  partial?: string
}

export interface HistoryEntry {
  label: string
  undo: () => void
  redo: () => void
}

export interface Toast {
  id: number
  kind: 'info' | 'error'
  text: string
  error?: ErrorInfo
  retry?: () => void
  /** One extra button, for example "Go back" after a branch. */
  action?: { label: string; run: () => void }
}

export interface Prompt {
  title: string
  body: string
  confirmLabel?: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export const DEFAULT_FORM: FormState = {
  mode: 'new',
  fields: { style: '', subject: '', background: '' },
  keeps: ['Face', 'Pose', 'Lighting'],
  preset: 'edit',
  params: paramsForPreset('edit'),
  width: 1024,
  height: 1024,
  ratioLock: false,
  styleLock: true,
  colorMatch: true,
  padding: 35,
  expand: { w: 0, h: 0, ax: 'center', ay: 'middle' },
  tile: 1344,
  sidePrompts: {},
  refs: [],
  styleRefs: [],
  cast: { members: [], mode: 'per-character' }
}

interface Store {
  ready: boolean
  info: { version: string; provider: string; userData: string; testMode: boolean } | null
  appState: AppState | null
  config: AppConfig
  recent: RecentProject[]
  project: ProjectInfo | null
  docs: DocSummary[]
  doc: DocumentData | null
  selectedLayer: string | null
  view: View
  panelsHidden: boolean
  // viewport
  zoom: number
  pan: { x: number; y: number }
  fit: boolean
  stage: { w: number; h: number }
  // form
  form: FormState
  // jobs and results
  jobs: Record<string, JobView>
  result: { genId: string; index: number } | null
  before: boolean
  // history
  undoStack: HistoryEntry[]
  redoStack: HistoryEntry[]
  dirtySinceVersion: boolean
  dirtyUnsaved: boolean
  /** Another screen has taken over; this one saves nothing until it takes control back. */
  locked: boolean
  spendToday: number
  /** Everything this project has cost, including steps later deleted from History. */
  projectSpent: number
  toasts: Toast[]
  prompt: Prompt | null
  dialog: null | 'newImage' | 'newProject' | 'shortcuts' | 'about' | 'canvasSize' | 'advanced' | 'export' | 'saveSetup' | 'loadSetup'
  recentPrompts: string[]

  init: () => Promise<void>
  setView: (v: View) => void
  patchAppState: (p: Partial<AppState>) => void
  applyOpen: (r: ProjectOpenResult) => Promise<void>
  createProject: (name: string) => Promise<void>
  openProject: (folder: string) => Promise<void>
  closeProject: () => Promise<void>
  openDoc: (id: string) => Promise<void>
  createDoc: (name: string, w: number, h: number) => Promise<void>
  importImage: (a: { name: string; data?: ArrayBuffer; path?: string }) => Promise<void>
  mutateDoc: (label: string, fn: (d: DocumentData) => void) => void
  undo: () => void
  redo: () => void
  setForm: (p: Partial<FormState>) => void
  setFields: (p: Partial<PromptFields>) => void
  setPreset: (p: PresetName) => void
  setParams: (p: Partial<GenParams>) => void
  run: () => Promise<void>
  runNow: () => Promise<string | null>
  retry: () => Promise<void>
  cancelJob: (id: string) => Promise<void>
  retryJob: (id: string) => Promise<void>
  accept: () => Promise<void>
  discard: () => void
  stepResult: (d: 1 | -1) => void
  setBefore: (b: boolean) => void
  setZoom: (z: number, anchor?: { x: number; y: number }) => void
  setPan: (p: { x: number; y: number }) => void
  fitView: () => void
  setStage: (w: number, h: number) => void
  toast: (t: Omit<Toast, 'id'>) => void
  dismissToast: (id: number) => void
  ask: (title: string, body: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>
  openDialog: (d: Store['dialog']) => void
  pushHistory: (e: HistoryEntry) => void
  confirmLeaveResult: () => Promise<boolean>
  branchFrom: (genId: string, index?: number) => Promise<void>
  restoreSettings: (genId: string) => Promise<void>
  mergeDown: () => Promise<void>
  flatten: () => Promise<void>
  deleteGen: (genId: string) => Promise<void>
  toggleFavourite: (genId: string) => Promise<void>
  reopenResult: (genId: string) => void
  /** Show an earlier version in the Editor, as an image of its own, so it can be exported or worked on. */
  openVersion: (genId: string, index?: number) => Promise<void>
  openPicture: (img: ProjectImage) => Promise<void>
  compare: { open: boolean; a: string; b: string; mode: 'slider' | 'side' }
  setCompare: (p: Partial<Store['compare']>) => void
  focusGen: string | null
  projectDefaults: SetupData | null
  setupsVersion: number
  loadedSetup: { id: string; name: string } | null
  /** When set, Save setup offers only this one part (the Saved menus). */
  saveOnly: PartName | null
  setupNewProject: string[]
  captureSetup: () => SetupData
  applySnapshot: (label: string, next: SetupData, unlockStyle?: boolean) => Promise<void>
  setProjectDefaults: (d: SetupData | null) => Promise<void>
  sceneSelected: string | null
  scene: { running: boolean; status: Record<string, { state: 'idle' | 'running' | 'done' | 'failed'; genId?: string; error?: string }> }
  runScene: (only?: string) => Promise<void>
  stopScene: () => Promise<void>
  startFromPlate: (assetId: string) => Promise<void>
  fixCharacter: (castId: string) => Promise<void>
  /** Copy a picture from the project into a new image and compose on it. */
  canvasFromProject: (img: ProjectImage) => Promise<void>
  importCanvas: (path: string) => Promise<void>
  generateCanvas: (name: string, w: number, h: number, background: string) => Promise<void>
  addProjectReference: (img: ProjectImage) => Promise<void>
  update: UpdateState
  updateHidden: boolean
  checkForUpdates: () => Promise<void>
  sceneEstimate: () => number
  inpaintBlocker: () => string
  commitDocChange: (label: string, before: DocumentData, after: DocumentData) => void
  saveVersion: () => Promise<void>
  flush: () => Promise<void>
  refreshSpend: () => Promise<void>
  estimate: () => number
  estimateDetail: () => CostBreakdown
}

let toastId = 1
const pendingSigs = new Set<string>()
const sigOf = new Map<string, string>() // generation id -> signature, so a finished job frees its signature
let saveTimer: ReturnType<typeof setTimeout> | null = null
let formTimer: ReturnType<typeof setTimeout> | null = null
let formDoc: string | null = null
export const uid = () => crypto.randomUUID()

export const useApp = create<Store>((set, get) => ({
  ready: false,
  info: null,
  appState: null,
  config: DEFAULT_CONFIG,
  recent: [],
  project: null,
  docs: [],
  doc: null,
  selectedLayer: null,
  view: 'editor',
  panelsHidden: false,
  zoom: 1,
  pan: { x: 0, y: 0 },
  fit: true,
  stage: { w: 800, h: 600 },
  form: DEFAULT_FORM,
  jobs: {},
  result: null,
  before: false,
  undoStack: [],
  redoStack: [],
  dirtySinceVersion: false,
  dirtyUnsaved: false,
  locked: false,
  spendToday: 0,
  projectSpent: 0,
  toasts: [],
  prompt: null,
  dialog: null,
  recentPrompts: [],

  init: async () => {
    const [info, appState, config, recent, cur] = await Promise.all([
      api.invoke('app:info', undefined), api.invoke('app:getState', undefined), api.invoke('app:getConfig', undefined),
      api.invoke('project:recent', undefined), api.invoke('project:current', undefined)
    ])
    set({ info, appState, config, recent, recentPrompts: appState.recentPrompts })
    api.on('job:update', (j) => {
      const prev = get().jobs[j.id]
      set((s) => ({ jobs: { ...s.jobs, [j.id]: { ...j, receivedAt: Date.now(), partial: j.status === 'running' ? prev?.partial : undefined } } }))
      if (j.status === 'done') {
        void get().refreshSpend()
        void api.invoke('app:getConfig', undefined).then((config) => set({ config })) // the estimate may have learned from this response
        const s = get()
        const isScene = !!(j.request as { scene?: unknown }).scene
        if (!isScene && !s.result && j.documentId === s.doc?.id && j.files.length) set({ result: { genId: j.id, index: 0 }, before: false })
      }
      if (j.status === 'failed' || j.status === 'cancelled') void get().refreshSpend()
      if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') { const sg = sigOf.get(j.id); if (sg) { pendingSigs.delete(sg); sigOf.delete(j.id) } }
    })
    api.on('control:lost', () => {
      // save first, while this screen still may
      void get().flush().finally(() => { set({ locked: true }); void api.invoke('web:released', undefined) })
    })
    api.on('update:state', (update) => set({ update, updateHidden: false }))
    void api.invoke('update:status', undefined).then((update) => set({ update }))
    api.on('job:partial', (p) => set((s) => (s.jobs[p.id] ? { jobs: { ...s.jobs, [p.id]: { ...s.jobs[p.id], partial: p.dataUrl } } } : s)))
    api.on('job:error', ({ id, error }) => {
      if (error.code === 'cancelled') return
      const job = get().jobs[id]
      if (job && isLibraryMode(job.mode)) return // the Library dialog that asked shows its own error
      get().toast({ kind: 'error', text: error.message, error, retry: error.retryable ? () => void get().retryJob(id) : undefined })
    })
    if (cur) await get().applyOpen(cur)
    set({ ready: true })
  },

  setView: (view) => set({ view }),
  patchAppState: (p) => {
    set((s) => ({ appState: s.appState ? { ...s.appState, ...p } : s.appState }))
    void api.invoke('app:setState', p)
  },

  applyOpen: async (r) => {
    await get().flush()
    let defaults: SetupData | null = null
    try { const raw = await api.invoke('kv:get', { key: 'defaults' }); if (raw) defaults = JSON.parse(raw) } catch { /* none */ }
    set({ project: r.project, docs: r.documents, doc: null, result: null, jobs: {}, undoStack: [], redoStack: [], view: 'editor', projectDefaults: defaults })
    const id = r.lastDocumentId && r.documents.some((d) => d.id === r.lastDocumentId) ? r.lastDocumentId : r.documents[0]?.id
    if (id) await get().openDoc(id)
    else set({ form: defaults ? formFromSnapshot(DEFAULT_FORM, defaults) : DEFAULT_FORM })
    const gens = await api.invoke('gen:list', { limit: 50 })
    set((s) => {
      const jobs = { ...s.jobs }
      for (const g of gens) jobs[g.id] = { ...g, elapsedMs: 0, receivedAt: Date.now(), queuePosition: 0 }
      return { jobs }
    })
    set({ recent: await api.invoke('project:recent', undefined) })
    void get().refreshSpend()
  },
  createProject: async (name) => get().applyOpen(await api.invoke('project:create', { name })),
  openProject: async (folder) => {
    try {
      await get().applyOpen(await api.invoke('project:open', { folder }))
    } catch (e) {
      get().toast({ kind: 'error', text: 'Could not open that project.', error: errorInfo(e) })
    }
  },
  closeProject: async () => {
    await get().flush()
    await api.invoke('project:close', undefined)
    set({ project: null, doc: null, docs: [], result: null, jobs: {}, recent: await api.invoke('project:recent', undefined) })
  },

  openDoc: async (id) => {
    if (!(await get().confirmLeaveResult())) return
    await get().flush()
    const doc = await api.invoke('doc:open', { id })
    let form: FormState = { ...DEFAULT_FORM, width: doc.width, height: doc.height }
    const defaults = get().projectDefaults
    let saved: string | null = null
    try {
      saved = await api.invoke('kv:get', { key: `form:${id}` })
      if (saved) form = { ...form, ...JSON.parse(saved) }
      else if (defaults) form = formFromSnapshot(form, defaults) // a new image starts from the project's settings
    } catch { /* fall back to defaults */ }
    // A picture opened for the first time (upload, branch, version) is there to be edited. New would ignore it.
    if (!saved && doc.layers.length) form = { ...form, mode: 'inpaint' }
    formDoc = id
    set({ doc, form, result: null, undoStack: [], redoStack: [], selectedLayer: doc.layers.at(-1)?.id ?? null, fit: true, dirtySinceVersion: false })
    const gens = await api.invoke('gen:list', { documentId: id, limit: 50 })
    const open = gens.find((g) => g.status === 'done' && !g.accepted && !g.discarded && g.files.length)
    if (open) set({ result: { genId: open.id, index: 0 } })
  },
  createDoc: async (name, w, h) => {
    if (!(await get().confirmLeaveResult())) return
    const prev = get().form
    const prevDoc = get().doc
    const doc = await api.invoke('doc:create', { name, width: w, height: h })
    set({ docs: await api.invoke('doc:list', undefined) })
    await get().openDoc(doc.id)
    // text typed before the first image existed must survive creating it
    get().setForm({ width: w, height: h, ...(prevDoc ? inheritForm(prev, prevDoc) : { fields: prev.fields, cast: prev.cast, refs: prev.refs, styleRefs: prev.styleRefs, keeps: prev.keeps, preset: prev.preset, params: prev.params, styleLock: prev.styleLock, bgAssetId: prev.bgAssetId }) })
  },
  importImage: async (a) => {
    if (!(await get().confirmLeaveResult())) return
    try {
      const doc = await api.invoke('doc:importImage', a)
      set({ docs: await api.invoke('doc:list', undefined) })
      await get().openDoc(doc.id)
    } catch (e) {
      get().toast({ kind: 'error', text: `Could not open that image. ${(e as Error).message}` })
    }
  },

  mutateDoc: (label, fn) => {
    const before = get().doc
    if (!before) return
    const after = structuredClone(before)
    fn(after)
    const entry: HistoryEntry = {
      label,
      undo: () => { set({ doc: structuredClone(before), dirtyUnsaved: true }); scheduleSave(get) },
      redo: () => { set({ doc: structuredClone(after), dirtyUnsaved: true }); scheduleSave(get) }
    }
    set((s) => ({ doc: after, undoStack: [...s.undoStack, entry].slice(-200), redoStack: [], dirtySinceVersion: true, dirtyUnsaved: true }))
    scheduleSave(get)
  },
  undo: () => {
    const e = get().undoStack.at(-1)
    if (!e) return
    e.undo()
    set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: [...s.redoStack, e] }))
  },
  redo: () => {
    const e = get().redoStack.at(-1)
    if (!e) return
    e.redo()
    set((s) => ({ redoStack: s.redoStack.slice(0, -1), undoStack: [...s.undoStack, e] }))
  },

  setForm: (p) => {
    set((s) => ({ form: { ...s.form, ...p } }))
    scheduleFormSave(get)
  },
  setFields: (p) => get().setForm({ fields: { ...get().form.fields, ...p } }),
  setPreset: (preset) => {
    const f = get().form
    get().setForm({ preset, params: { ...f.params, ...paramsForPreset(preset), n: f.params.n, background: f.params.background, outputFormat: f.params.outputFormat, compression: f.params.compression } })
    get().patchAppState({ preset })
  },
  setParams: (p) => get().setForm({ params: { ...get().form.params, ...p } }),

  estimate: () => get().estimateDetail().total,
  /**
   * The cost predicted before Generate is pressed, split into output, text input and image input. It follows the size the API will
   * really be asked for: the crop around a selection for inpaint, the whole image for an edit, each tile for an outpaint.
   */
  estimateDetail: () => {
    const { form, config, doc } = get()
    const p = form.params
    const promptChars = form.fields.style.length + form.fields.subject.length + form.fields.background.length
    const refMP = (form.refs.length + form.styleRefs.length) * REF_MP
    const mpOf = (r: { w: number; h: number }) => (r.w * r.h) / 1_000_000
    const one = (size: { w: number; h: number }, inputMP: number, n: number, partial: number) =>
      estimateBreakdown(config, { model: p.model, quality: p.quality, width: size.w, height: size.h, n, partialImages: partial, inputImageMP: inputMP, promptChars })
    if (form.mode === 'outpaint' && doc && form.expand.w >= doc.width && form.expand.h >= doc.height) {
      const plan = planOutpaint(doc.width, doc.height, form.expand, { maxFill: form.tile })
      const parts = plan.tiles.map((t) => {
        const f = windowFor(t.fill, form.expand.w, form.expand.h).fit.request
        return one(f, mpOf(f) + refMP, 1, 0)
      })
      const sum = sumBreakdowns(parts)
      return p.n > 1 ? { ...sum, total: sum.total * p.n, output: sum.output * p.n, textInput: sum.textInput * p.n, imageInput: sum.imageInput * p.n, outputTokens: sum.outputTokens * p.n } : sum
    }
    if (form.mode === 'new') return one(fitLegalSize(form.width, form.height).request, refMP, p.n, p.partialImages)
    if (!doc) return one(fitLegalSize(form.width, form.height).request, refMP, p.n, p.partialImages)
    let size = fitLegalSize(doc.width, doc.height).request
    const sel = selection.bounds()
    if ((form.mode === 'inpaint' || form.mode === 'markup') && sel) size = planInpaintFromBounds(sel, doc.width, doc.height, { padding: form.padding / 100, featherPx: useTools.getState().feather }).fit.request
    return one(size, mpOf(size) * (form.mode === 'markup' ? 2 : 1) + refMP, p.n, p.partialImages)
  },

  run: async () => {
    const { doc, form, config } = get()
    if (!doc) return
    // Double clicks never send twice (G3): an identical request that is still queued or running is not sent again.
    const sig = JSON.stringify([doc.id, form.mode, form.fields, form.params, form.keeps, form.width, form.height, form.expand, form.refs, form.padding])
    if (pendingSigs.has(sig)) return
    pendingSigs.add(sig)
    try {
      const id = await get().runNow()
      const done = id ? get().jobs[id] : null
      if (id && !(done && ['done', 'failed', 'cancelled'].includes(done.status))) sigOf.set(id, sig) // still active: free it when it finishes
      else pendingSigs.delete(sig)
    } catch (e) {
      pendingSigs.delete(sig)
      throw e
    }
  },
  runNow: async (): Promise<string | null> => {
    const { doc, form, config } = get()
    if (!doc) return null
    if (get().result) {
      get().toast({ kind: 'info', text: 'Accept, retry or discard the current result first.' })
      return null
    }
    const est = get().estimate()
    const ledger = await api.invoke('ledger:summary', undefined)
    const reasons: string[] = []
    if (est > config.confirmAbove) reasons.push(`The estimated cost is US$${est.toFixed(2)}, above your US$${config.confirmAbove.toFixed(2)} confirmation limit.`)
    if (est > config.spendLimitJob) reasons.push(`That is over your per-job limit of US$${config.spendLimitJob.toFixed(2)}.`)
    if (ledger.today + est > config.spendLimitDay) reasons.push(`Today you have spent US$${ledger.today.toFixed(2)}; this would pass your daily limit of US$${config.spendLimitDay.toFixed(2)}.`)
    if (reasons.length) {
      const ok = await get().ask('Send this request?', reasons.join('\n'), { confirmLabel: 'Generate' })
      if (!ok) return null
    }
    const text = form.fields.subject.trim()
    if (text) {
      const recent = [text, ...get().recentPrompts.filter((p) => p !== text)].slice(0, 30)
      set({ recentPrompts: recent })
      get().patchAppState({ recentPrompts: recent })
    }
    const extra: Partial<RunRequest> = {}
    if (form.mode === 'inpaint' || form.mode === 'markup') {
      const why = get().inpaintBlocker()
      if (why) { get().toast({ kind: 'info', text: why }); return null }
      extra.selection = selection.isEmpty() ? undefined : selection.toTransfer()
      if (form.mode === 'markup') extra.markup = await markup.toPng()
      extra.featherPx = useTools.getState().feather
      extra.padding = form.padding / 100
      extra.colorMatch = form.colorMatch
      extra.styleLock = form.styleLock
    }
    if (form.mode === 'outpaint') {
      const why = get().inpaintBlocker()
      if (why) { get().toast({ kind: 'info', text: why }); return null }
      extra.expand = form.expand; extra.tileFill = form.tile; extra.sidePrompts = form.sidePrompts; extra.colorMatch = form.colorMatch; extra.styleLock = form.styleLock
    }
    if (form.mode === 'edit') { extra.padding = form.padding / 100; extra.colorMatch = form.colorMatch; extra.styleLock = form.styleLock }
    extra.refs = form.refs
    extra.styleRefs = form.styleRefs
    const started = await api.invoke('gen:run', {
      clientId: uid(), documentId: doc.id, mode: form.mode, parentId: doc.layers.at(-1)?.generationId ?? null, fields: form.fields, params: runParams(),
      width: form.mode === 'new' ? form.width : form.mode === 'outpaint' ? form.expand.w : doc.width, height: form.mode === 'new' ? form.height : form.mode === 'outpaint' ? form.expand.h : doc.height, keeps: form.keeps, ...extra
    })
    return started.id
  },
  /** Why an inpaint cannot run yet, in words that say what to do (S5). Empty string when it can. */
  inpaintBlocker: () => {
    const { form, doc } = get()
    if (!doc?.layers.length) return 'Open or generate an image first.'
    if (form.mode === 'inpaint' && selection.isEmpty()) return 'Select the area to change first: B brush, R rectangle, L lasso, F fill. Inpaint only edits inside the selection, never the whole image.'
    if (form.mode === 'outpaint') {
      const e = form.expand
      if (e.w < doc.width || e.h < doc.height) return 'The target must be at least as large as the image. To make the canvas smaller use Image > Canvas size.'
      if (e.w === doc.width && e.h === doc.height) return 'Enter a target larger than the image, and choose where the original sits.'
      return ''
    }
    if (form.mode === 'markup' && markup.isEmpty() && selection.isEmpty()) return 'Draw circles or arrows on the image first, or select an area. Markup edits follow what you draw.'
    return ''
  },
  retry: async () => {
    const r = get().result
    if (!r) return
    const g = get().jobs[r.genId]
    set({ result: null })
    if (!g) return
    await api.invoke('gen:discard', { id: g.id })
    set((s) => ({ jobs: { ...s.jobs, [g.id]: { ...s.jobs[g.id], discarded: true } } }))
    await get().run()
  },
  retryJob: async (id) => {
    const g = get().jobs[id] ?? (await api.invoke('gen:get', { id }))
    if (!g || isLibraryMode(g.mode)) return
    if (g.error?.code === 'timeout') {
      const ok = await get().ask('Retry after a timeout?', 'The first request may already have been billed. Retrying sends a new request that is billed again.', { confirmLabel: 'Retry anyway' })
      if (!ok) return
    }
    const r = g.request as { width: number; height: number; params: GenParams; keeps: string[] }
    await api.invoke('gen:run', { clientId: uid(), documentId: g.documentId ?? '', mode: g.mode as EditMode, fields: g.fields, params: r.params, width: r.width, height: r.height, keeps: r.keeps, parentId: g.parentId })
  },
  cancelJob: async (id) => {
    const j = get().jobs[id]
    if (j?.status === 'running') {
      const ok = await get().ask('Cancel this request?', 'It has already been sent. OpenAI may still bill for it even if you cancel.', { confirmLabel: 'Cancel request', danger: true })
      if (!ok) return
    }
    await api.invoke('gen:cancel', { id })
  },
  accept: async () => {
    const { result, doc } = get()
    if (!result || !doc) return
    let r
    try {
      r = await api.invoke('gen:accept', { id: result.genId, index: result.index, documentId: doc.id })
    } catch (e) {
      const info = errorInfo(e)
      get().toast({ kind: 'error', text: info.message, error: info })
      return
    }
    const before = structuredClone(doc)
    const after = r.doc
    const entry: HistoryEntry = {
      label: 'Accept result',
      undo: () => { set({ doc: structuredClone(before), dirtyUnsaved: true }); scheduleSave(get) },
      redo: () => { set({ doc: structuredClone(after), dirtyUnsaved: true }); scheduleSave(get) }
    }
    set((s) => ({
      doc: after, result: null, selectedLayer: after.layers.at(-1)?.id ?? null, fit: true,
      undoStack: [...s.undoStack, entry].slice(-200), redoStack: [], dirtySinceVersion: true,
      jobs: { ...s.jobs, [result.genId]: { ...s.jobs[result.genId], accepted: true } }
    }))
    set({ docs: await api.invoke('doc:list', undefined) })
  },
  discard: () => {
    const r = get().result
    if (!r) return
    void api.invoke('gen:discard', { id: r.genId })
    set((s) => ({ result: null, jobs: { ...s.jobs, [r.genId]: { ...s.jobs[r.genId], discarded: true } } }))
  },
  stepResult: (d) => {
    const r = get().result
    if (!r) return
    const n = get().jobs[r.genId]?.files.length ?? 1
    set({ result: { ...r, index: (r.index + d + n) % n } })
  },
  setBefore: (before) => set({ before }),

  setZoom: (z, anchor) => {
    const { zoom, pan, stage } = get()
    const nz = Math.min(32, Math.max(0.02, z))
    const a = anchor ?? { x: stage.w / 2, y: stage.h / 2 }
    const wx = (a.x - pan.x) / zoom
    const wy = (a.y - pan.y) / zoom
    set({ zoom: nz, pan: { x: a.x - wx * nz, y: a.y - wy * nz }, fit: false })
  },
  setPan: (pan) => set({ pan, fit: false }),
  fitView: () => {
    const { doc, stage, result, jobs } = get()
    let w = doc?.width ?? 1024
    let h = doc?.height ?? 1024
    const ov = outpaintView(get())
    if (ov) { w = ov.w; h = ov.h }
    if (doc && doc.layers.length === 0 && result) {
      const g = jobs[result.genId]
      const t = (g?.request as { fit?: { target: { w: number; h: number } } } | undefined)?.fit?.target
      if (t) { w = t.w; h = t.h }
    }
    const z = Math.min(32, Math.max(0.02, Math.min((stage.w - 40) / w, (stage.h - 40) / h)))
    set({ zoom: z, pan: { x: (stage.w - w * z) / 2, y: (stage.h - h * z) / 2 }, fit: true })
  },
  setStage: (w, h) => {
    const s = get()
    const dx = (w - s.stage.w) / 2
    const dy = (h - s.stage.h) / 2
    set({ stage: { w, h } })
    if (s.fit) get().fitView()
    else set((st) => ({ pan: { x: st.pan.x + dx, y: st.pan.y + dy } })) // keep the view centred on resize (C3)
  },

  toast: (t) => {
    const id = toastId++
    set((s) => ({ toasts: [...s.toasts, { ...t, id }] }))
    if (t.kind === 'info') setTimeout(() => get().dismissToast(id), t.action ? 20000 : 5000)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  ask: (title, body, opts) =>
    new Promise<boolean>((resolve) => set({ prompt: { title, body, ...opts, resolve: (ok) => { set({ prompt: null }); resolve(ok) } } })),
  openDialog: (dialog) => set({ dialog }),
  /** Switching images while a result is open would hide it: ask first. It stays in History either way (F5). */
  confirmLeaveResult: async () => {
    if (!get().result) return true
    const ok = await get().ask('Leave the open result?', 'You have a result that is not accepted yet. It stays in History, and you can reopen it from the strip under the canvas.', { confirmLabel: 'Leave it' })
    if (ok) set({ result: null })
    return ok
  },
  captureSetup: () => capture(get().form, get().doc, get().appState),
  startFromPlate: async (assetId) => {
    const prev = get().form
    const prevDoc = get().doc
    const doc = await api.invoke('doc:fromAsset', { assetId })
    set({ docs: await api.invoke('doc:list', undefined) })
    await get().openDoc(doc.id)
    get().setForm({ ...inheritForm(prev, prevDoc), bgAssetId: assetId })
  },
  update: { state: 'idle' },
  updateHidden: false,
  checkForUpdates: async () => {
    const u = await api.invoke('update:check', undefined)
    set({ update: u, updateHidden: false })
    if (u.state === 'current') get().toast({ kind: 'info', text: 'Lucent is up to date.' })
    else if (u.state === 'unsupported' || u.state === 'error') get().toast({ kind: 'info', text: u.message })
  },
  canvasFromProject: async (img) => {
    await onNewCanvas(get, () => api.invoke('doc:fromProjectImage', { source: img.source, name: `${img.label.replace(/:.*$/, '')} scene` }))
  },
  importCanvas: async (path) => {
    await onNewCanvas(get, () => api.invoke('doc:importImage', { name: 'image', path }))
  },
  generateCanvas: async (name, w, h, background) => {
    const { form, config, scene } = get()
    if (scene.running) return
    const size = fitLegalSize(w, h).request
    const est = estimateCost(config, { model: form.params.model, quality: form.params.quality, width: size.w, height: size.h, n: 1, partialImages: 0, inputImageMP: 0, promptChars: form.fields.style.length + background.length })
    if (!(await confirmSpend(get, est, 'Generate this background?'))) return
    try {
      get().setForm({ fields: { ...form.fields, background } })
      if (!(await onNewCanvas(get, () => api.invoke('doc:create', { name, width: w, height: h })))) return
      set({ scene: { running: true, status: {} } })
      const doc = get().doc!
      const { id } = await api.invoke('gen:run', {
        clientId: uid(), documentId: doc.id, mode: 'new', parentId: null, keeps: [], width: w, height: h, styleRefs: get().form.styleRefs,
        fields: { style: get().form.fields.style, subject: 'An empty setting with no people or characters, with clear room in the foreground for figures to be added later.', background },
        params: { ...runParams(), n: 1, partialImages: 0 }
      })
      const job = await jobDone(id)
      if (job.status !== 'done') return
      const r = await api.invoke('gen:accept', { id, index: 0, documentId: doc.id })
      get().commitDocChange('Generate background', structuredClone(get().doc!), r.doc)
      set((s) => ({ result: null, docs: s.docs, jobs: { ...s.jobs, [id]: { ...s.jobs[id], accepted: true } } }))
      set({ docs: await api.invoke('doc:list', undefined) })
    } catch (e) {
      get().toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) })
    } finally {
      set((s) => ({ scene: { ...s.scene, running: false } }))
    }
  },
  addProjectReference: async (img) => {
    const { doc, form } = get()
    if (!doc) return
    if (form.refs.length + form.styleRefs.length >= 16) { get().toast({ kind: 'info', text: 'The limit is 16 reference images per request.' }); return }
    try {
      const r = await api.invoke('ref:fromProject', { source: img.source, name: img.label })
      get().setForm({ refs: [...get().form.refs, `p:${r.rel}`] })
      get().toast({ kind: 'info', text: `Added “${img.label}” to the references of “${doc.name}”.` })
    } catch (e) {
      get().toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) })
    }
  },
  sceneEstimate: () => {
    const { form, config, doc } = get()
    if (!doc || form.cast.members.length === 0) return 0
    const n = form.cast.members.length
    const groups = form.cast.mode === 'combined' || n < 2 ? [form.cast.members] : form.cast.members.map((m) => [m])
    let sum = 0
    for (const g of groups) {
      const areas = g.map((m) => growArea(m.area ?? defaultArea(form.cast.members.indexOf(m), n)))
      const sz = passRequestSize(areas, doc.width, doc.height, form.padding / 100, useTools.getState().feather)
      const f = fitLegalSize(sz.w, sz.h).request
      sum += estimateCost(config, { model: form.params.model, quality: form.params.quality, width: f.w, height: f.h, n: 1, partialImages: 0, inputImageMP: (f.w * f.h) / 1_000_000 + REF_MP * Math.min(16, groupRefs(g.length)), promptChars: 600 })
    }
    return sum
  },
  stopScene: async () => {
    const running = Object.values(get().scene.status).find((s) => s.state === 'running')
    set((s) => ({ scene: { ...s.scene, running: false } }))
    if (running?.genId) await api.invoke('gen:cancel', { id: running.genId })
  },
  /** Fix a failed trait with a targeted inpaint: select the character's area and attach their approved references. */
  fixCharacter: async (castId) => {
    const { form, doc } = get()
    const m = form.cast.members.find((x) => x.id === castId)
    if (!m || !doc) return
    const assets = await api.invoke('lib:assets', {})
    const refs = planScenePasses({ members: [m], mode: 'per-character', assets, background: '', sceneSubject: '', hasStyleRef: false })[0].refs.slice(0, 4)
    const own = await api.invoke('setup:materialize', { parts: { keep: { chips: [], refs: refs.map((r) => r.key) } } })
    const area = m.area ?? defaultArea(form.cast.members.indexOf(m), form.cast.members.length)
    const mask = areaMask(area, doc.width, doc.height)
    // The canvas view may not be mounted yet, so make sure the selection belongs to this image first.
    if (selection.docId !== doc.id) selection.attach(doc.id, doc.width, doc.height)
    selection.apply('Select character area', (mk) => { mk.data.set(mask.data); return { x: 0, y: 0, w: mk.w, h: mk.h } })
    get().setForm({ mode: 'inpaint', refs: own.keep?.refs ?? [], fields: { ...form.fields, subject: `Fix ${m.name}: ` } })
    useTools.getState().setTool('rect')
    set({ view: 'editor' })
  },
  runScene: async (only) => {
    const st = get()
    const { doc, form, config } = st
    if (!doc?.layers.length || form.cast.members.length === 0 || st.scene.running) return
    const assets = await api.invoke('lib:assets', {})
    const hasStyleRef = form.styleLock
    const extraRefs = [
      ...form.styleRefs.map((r) => ({ key: r, role: 'style reference. Match rendering, not content.', label: 'Style reference', priority: 0 })),
      ...form.refs.map((r) => ({ key: r, role: 'reference. Keep these details.', label: 'Reference', priority: 0 }))
    ]
    const members = form.cast.members.map((m, i) => ({ ...m, area: m.area ?? defaultArea(i, form.cast.members.length) }))
    const plan = planScenePasses({ members, mode: form.cast.mode, assets, background: form.fields.background, sceneSubject: form.fields.subject, hasStyleRef, extraRefs })
    const todo = only ? plan.filter((p) => p.castIds.includes(only)) : plan
    const est = get().sceneEstimate() * (todo.length / Math.max(1, plan.length))
    const ledger = await api.invoke('ledger:summary', undefined)
    const reasons: string[] = []
    if (est > config.confirmAbove) reasons.push(`The estimated cost is US$${est.toFixed(2)} for ${todo.length} request${todo.length === 1 ? '' : 's'}, above your US$${config.confirmAbove.toFixed(2)} confirmation limit.`)
    if (ledger.today + est > config.spendLimitDay) reasons.push(`Today you have spent US$${ledger.today.toFixed(2)}; this would pass your daily limit of US$${config.spendLimitDay.toFixed(2)}.`)
    if (reasons.length && !(await get().ask('Send this scene?', reasons.join('\n'), { confirmLabel: 'Generate' }))) return
    const sceneId = uid()
    set({ scene: { running: true, status: only ? get().scene.status : {} } })
    const key = (p: { castIds: string[] }) => (p.castIds.length === 1 ? p.castIds[0] : 'all')
    for (const pass of todo) {
      if (!get().scene.running) break
      const k = key(pass)
      const cur = get().doc!
      {
        // generating a character again: hide its earlier layer first, as one undo step, so attempts do not stack up
        const old = cur.layers.filter((l) => l.castId && pass.castIds.includes(l.castId) && l.visible)
        if (old.length) get().mutateDoc(`Hide previous ${members.find((m) => m.id === pass.castIds[0])?.name}`, (d) => { for (const l of d.layers) if (l.castId && pass.castIds.includes(l.castId)) l.visible = false })
      }
      // a margin beyond the painted area, so a figure that runs slightly over is kept rather than cut off
      const areas = pass.castIds.map((id) => growArea(members.find((m) => m.id === id)!.area as Area))
      const mask = areas.length === 1 ? areaMask(areas[0], cur.width, cur.height) : unionAreas(areas, cur.width, cur.height)
      // an image still hidden under this character's old layer must not be sent: save the hide first
      await get().flush()
      set((s) => ({ scene: { ...s.scene, status: { ...s.scene.status, [k]: { state: 'running' } } } }))
      const { id } = await api.invoke('gen:run', {
        clientId: uid(), documentId: cur.id, mode: 'inpaint', parentId: cur.layers.at(-1)?.generationId ?? null,
        fields: { style: cur.styleLocked ? '' : form.fields.style, subject: pass.subject, background: pass.background }, params: { ...runParams(), n: 1, partialImages: 0 },
        width: cur.width, height: cur.height, keeps: [], selection: { w: mask.w, h: mask.h, data: mask.data.buffer.slice(0) as ArrayBuffer },
        featherPx: sceneFeather(areas, cur.width, cur.height, useTools.getState().feather), padding: form.padding / 100, colorMatch: form.colorMatch, styleLock: form.styleLock,
        scene: {
          sceneId, castIds: pass.castIds, names: pass.castIds.map((c) => members.find((m) => m.id === c)!.name), passIndex: pass.index, passCount: plan.length,
          refs: pass.refs.map((r) => ({ key: r.key, role: r.role, label: r.label, castId: r.castId, assetId: r.assetId, assetVersion: r.assetVersion })),
          neverChange: pass.neverChange, dropped: pass.dropped.map((d) => d.label)
        }
      })
      const job = await jobDone(id)
      if (job.status !== 'done') {
        set((s) => ({ scene: { running: false, status: { ...s.scene.status, [k]: { state: 'failed', genId: id, error: job.error?.message ?? 'Failed' } } } }))
        return
      }
      const before = structuredClone(get().doc!)
      const r = await api.invoke('gen:accept', { id, index: 0, documentId: before.id })
      get().commitDocChange(`Scene: ${members.find((m) => m.id === pass.castIds[0])?.name}`, before, r.doc)
      set((s) => ({ jobs: { ...s.jobs, [id]: { ...s.jobs[id], accepted: true } }, scene: { ...s.scene, status: { ...s.scene.status, [k]: { state: 'done', genId: id } } } }))
    }
    set((s) => ({ scene: { ...s.scene, running: false } }))
    get().toast({ kind: 'info', text: only ? 'Character regenerated.' : 'Scene finished. Each character was added as a layer; open the Editor to see them.' })
  },
  setProjectDefaults: async (d) => {
    set({ projectDefaults: d, ...(get().doc ? {} : { form: d ? formFromSnapshot(DEFAULT_FORM, d) : DEFAULT_FORM }) })
    if (get().project) await api.invoke('kv:set', { key: 'defaults', value: d ? JSON.stringify(d) : '' })
  },
  /** Apply a snapshot to the screen as ONE undo step. Never generates. */
  applySnapshot: async (label, next, unlockStyle) => {
    const { doc, form } = get()
    const before = { form: structuredClone(form), doc: doc ? structuredClone(doc) : null }
    let nextDoc = doc ? structuredClone(doc) : null
    if (unlockStyle && nextDoc?.styleLocked) { nextDoc.styleLocked = false; nextDoc.styleHistory.push({ text: nextDoc.style, at: Date.now() }) }
    const nextForm = formFromSnapshot(form, next)
    if (next.size && nextDoc) nextDoc.dpi = next.size.dpi
    if (next.size) get().patchAppState({ exportFormat: next.size.format })
    const after = { form: nextForm, doc: nextDoc }
    const entry: HistoryEntry = {
      label,
      undo: () => { set({ form: before.form, doc: before.doc }); scheduleSave(get); scheduleFormSave(get) },
      redo: () => { set({ form: after.form, doc: after.doc }); scheduleSave(get); scheduleFormSave(get) }
    }
    set((s) => ({ form: after.form, doc: after.doc ?? s.doc, undoStack: [...s.undoStack, entry].slice(-300), redoStack: [], dirtySinceVersion: true, dirtyUnsaved: !!after.doc }))
    scheduleSave(get)
    scheduleFormSave(get)
  },
  compare: { open: false, a: 'original', b: 'current', mode: 'slider' },
  setCompare: (p) => set((s) => ({ compare: { ...s.compare, ...p } })),
  focusGen: null,
  projectDefaults: null,
  sceneSelected: null,
  scene: { running: false, status: {} },
  setupsVersion: 0,
  loadedSetup: null,
  saveOnly: null,
  setupNewProject: [],
  reopenResult: (genId) => {
    const g = get().jobs[genId]
    if (g && g.status === 'done' && g.files.length && !g.accepted && g.documentId === get().doc?.id && !get().result) set({ result: { genId, index: 0 }, view: 'editor' })
  },
  openVersion: async (genId, index = 0) => {
    if (!(await get().confirmLeaveResult())) return
    try {
      await get().flush()
      const doc = await api.invoke('doc:branch', { genId, index, reuse: true })
      set({ docs: await api.invoke('doc:list', undefined) })
      if (doc.id !== get().doc?.id) await get().openDoc(doc.id)
      set({ view: 'editor' })
    } catch (e) {
      const info = errorInfo(e)
      get().toast({ kind: 'error', text: info.message, error: info })
    }
  },
  openPicture: async (img) => {
    const source = img.source
    if ('documentId' in source) {
      await get().openDoc(source.documentId)
      set({ view: 'editor' })
      return
    }
    const gen = (await api.invoke('gen:list', { limit: 2000 })).find((g) => g.files.includes(source.rel))
    if (gen) return get().openVersion(gen.id, gen.files.indexOf(source.rel))
    // a reference file belongs to no image, so it opens as a copy
    if (!(await get().confirmLeaveResult())) return
    const doc = await api.invoke('doc:fromProjectImage', { source, name: img.label })
    set({ docs: await api.invoke('doc:list', undefined) })
    await get().openDoc(doc.id)
    set({ view: 'editor' })
  },
  branchFrom: async (genId, index = 0) => {
    try {
      const before = get().doc
      const doc = await api.invoke('doc:branch', { genId, index })
      set({ docs: await api.invoke('doc:list', undefined) })
      await get().openDoc(doc.id)
      set({ view: 'editor' })
      get().toast({
        kind: 'info', text: `Branched into “${doc.name}”. ${before ? `“${before.name}” is unchanged; switch back from the image list in the top bar.` : ''}`,
        action: before ? { label: `Back to “${before.name}”`, run: () => void get().openDoc(before.id) } : undefined
      })
    } catch (e) {
      const info = errorInfo(e)
      get().toast({ kind: 'error', text: info.message, error: info })
    }
  },
  /** Put a history item's exact prompt, selection and settings back on screen (G7). Never generates. */
  restoreSettings: async (genId) => {
    const g = get().jobs[genId] ?? (await api.invoke('gen:get', { id: genId }))
    if (!g || isLibraryMode(g.mode)) return
    const r = g.request as { sidePrompts?: FormState['sidePrompts']; expand?: Expand; params?: GenParams; keeps?: string[]; padding?: number; styleLock?: boolean; colorMatch?: boolean; width?: number; height?: number; featherPx?: number; selectionFile?: string }
    const mode: EditMode = g.mode
    get().setForm({
      mode, fields: { ...g.fields }, ...(r.params ? { params: r.params } : {}), ...(mode === 'outpaint' && r.expand ? { expand: r.expand, sidePrompts: r.sidePrompts ?? {} } : {}), ...(r.keeps ? { keeps: r.keeps } : {}),
      ...(r.padding !== undefined ? { padding: Math.round(r.padding * 100) } : {}), ...(r.styleLock !== undefined ? { styleLock: r.styleLock } : {}),
      ...(r.colorMatch !== undefined ? { colorMatch: r.colorMatch } : {}), ...(mode === 'new' && r.width ? { width: r.width, height: r.height ?? get().form.height } : {})
    })
    if (r.featherPx !== undefined) useTools.getState().setFeather(r.featherPx)
    if (r.selectionFile && get().doc) {
      try { await selection.loadFromFile(r.selectionFile) } catch { get().toast({ kind: 'info', text: 'The saved selection file could not be read, so the selection was not restored.' }) }
    }
    set({ view: 'editor' })
    get().toast({ kind: 'info', text: 'Prompt and settings restored. Nothing was generated.' })
  },
  mergeDown: async () => {
    const { doc, selectedLayer } = get()
    if (!doc || !selectedLayer) return
    await get().flush()
    const before = structuredClone(doc)
    const after = await api.invoke('doc:mergeDown', { documentId: doc.id, layerId: selectedLayer })
    get().commitDocChange('Merge down', before, after)
  },
  flatten: async () => {
    const { doc } = get()
    if (!doc) return
    await get().flush()
    const before = structuredClone(doc)
    const after = await api.invoke('doc:flatten', { documentId: doc.id })
    get().commitDocChange('Flatten', before, after)
  },
  commitDocChange: (label, before, after) => {
    const entry: HistoryEntry = {
      label,
      undo: () => { set({ doc: structuredClone(before), dirtyUnsaved: true }); scheduleSave(get) },
      redo: () => { set({ doc: structuredClone(after), dirtyUnsaved: true }); scheduleSave(get) }
    }
    set((s) => ({ doc: after, selectedLayer: after.layers.at(-1)?.id ?? null, undoStack: [...s.undoStack, entry].slice(-300), redoStack: [], dirtySinceVersion: true }))
  },
  deleteGen: async (genId) => {
    try {
      await api.invoke('gen:delete', { id: genId })
      set((s) => { const jobs = { ...s.jobs }; delete jobs[genId]; return { jobs } })
    } catch (e) {
      const info = errorInfo(e)
      get().toast({ kind: 'error', text: info.message, error: info })
    }
  },
  toggleFavourite: async (genId) => {
    const g = get().jobs[genId]
    if (!g) return
    await api.invoke('gen:favourite', { id: genId, value: !g.favourite })
    set((s) => ({ jobs: { ...s.jobs, [genId]: { ...s.jobs[genId], favourite: !g.favourite } } }))
  },
  pushHistory: (e) => set((s) => ({ undoStack: [...s.undoStack, e].slice(-300), redoStack: [], dirtySinceVersion: true })),

  saveVersion: async () => {
    await get().flush()
    try {
      await api.invoke('project:saveVersion', { name: get().doc?.name })
      set({ dirtySinceVersion: false })
      get().toast({ kind: 'info', text: 'Version saved.' })
    } catch (e) {
      get().toast({ kind: 'error', text: (e as Error).message })
    }
  },
  flush: async () => {
    if (get().locked) return
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    if (formTimer) { clearTimeout(formTimer); formTimer = null }
    const { doc, form } = get()
    if (doc && get().dirtyUnsaved) { await api.invoke('doc:save', doc); set({ dirtyUnsaved: false }) }
    if (formDoc && get().project) await api.invoke('kv:set', { key: `form:${formDoc}`, value: JSON.stringify(form) }).catch(() => undefined)
  },
  refreshSpend: async () => {
    set({ spendToday: await api.invoke('spend:today', undefined) })
    try { set({ projectSpent: (await api.invoke('cost:project', undefined)).spent }) } catch { /* no project open */ }
  }
}))

function jobDone(id: string): Promise<JobView> {
  return new Promise((resolve) => {
    let unsub = () => {}
    const check = (s: Store) => { const j = s.jobs[id]; if (j && (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled')) { unsub(); resolve(j) } }
    unsub = useApp.subscribe(check)
    check(useApp.getState())
  })
}

async function confirmSpend(get: () => Store, est: number, title: string): Promise<boolean> {
  const { config } = get()
  const ledger = await api.invoke('ledger:summary', undefined)
  const reasons: string[] = []
  if (est > config.confirmAbove) reasons.push(`The estimated cost is US$${est.toFixed(2)}, above your US$${config.confirmAbove.toFixed(2)} confirmation limit.`)
  if (est > config.spendLimitJob) reasons.push(`That is over your per-job limit of US$${config.spendLimitJob.toFixed(2)}.`)
  if (ledger.today + est > config.spendLimitDay) reasons.push(`Today you have spent US$${ledger.today.toFixed(2)}; this would pass your daily limit of US$${config.spendLimitDay.toFixed(2)}.`)
  return !reasons.length || get().ask(title, reasons.join('\n'), { confirmLabel: 'Generate' })
}

/** Open a newly made image as the scene canvas, keeping the cast and the scene's text. False if the user stayed put. */
async function onNewCanvas(get: () => Store, make: () => Promise<DocumentData>): Promise<boolean> {
  if (!(await get().confirmLeaveResult())) return false
  const prev = get().form
  const prevDoc = get().doc
  try {
    const doc = await make()
    useApp.setState({ docs: await api.invoke('doc:list', undefined) })
    await get().openDoc(doc.id)
    get().setForm({ ...(prevDoc ? inheritForm(prev, prevDoc) : { cast: prev.cast, refs: prev.refs, styleRefs: prev.styleRefs }), fields: { style: prevDoc?.styleLocked ? prevDoc.style : prev.fields.style, subject: prev.fields.subject, background: prev.fields.background } })
    useApp.setState({ view: 'scenes', scene: { running: false, status: {} } })
    return true
  } catch (e) {
    get().toast({ kind: 'error', text: `Could not use that picture. ${errorInfo(e).details || errorInfo(e).message}` })
    return false
  }
}

function scheduleSave(get: () => Store) {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    saveTimer = null
    const { doc } = get()
    if (doc) {
      await api.invoke('doc:save', doc)
      useApp.setState({ dirtyUnsaved: false })
    }
  }, 250)
}

function scheduleFormSave(get: () => Store) {
  if (formTimer) clearTimeout(formTimer)
  formTimer = setTimeout(() => {
    formTimer = null
    if (formDoc && get().project) void api.invoke('kv:set', { key: `form:${formDoc}`, value: JSON.stringify(get().form) }).catch(() => undefined)
  }, 400)
}

export function layersTopFirst(layers: Layer[]) {
  return [...layers].reverse()
}


/** Canvas size and offset of the existing layers while previewing or showing an outpaint. */
/** The settings a generation is sent with: the form's, with the moderation that applies to this image. */
export function runParams(): GenParams {
  const { form, appState } = useApp.getState()
  return { ...form.params, moderation: form.moderation ?? appState?.moderation ?? 'auto' }
}

export function outpaintView(s: { doc: DocumentData | null; form: FormState; result: { genId: string; index: number } | null; jobs: Record<string, JobView> }): { w: number; h: number; ox: number; oy: number } | null {
  const { doc, form, result, jobs } = s
  if (!doc?.layers.length) return null
  const g = result ? jobs[result.genId] : undefined
  const er = (g?.request as { expandResult?: { w: number; h: number; ox: number; oy: number } } | undefined)?.expandResult
  if (g?.mode === 'outpaint' && er) return er
  if (form.mode !== 'outpaint' || result) return null
  const e = form.expand
  if (e.w < doc.width || e.h < doc.height || (e.w === doc.width && e.h === doc.height)) return null
  const o = placeOriginal(doc.width, doc.height, e)
  return { w: e.w, h: e.h, ox: o.x, oy: o.y }
}

export function outpaintSummary(doc: DocumentData | null, form: FormState) {
  if (!doc) return null
  const plan = planOutpaint(doc.width, doc.height, form.expand, { maxFill: form.tile })
  return { plan, text: describePlan(plan) }
}


/** A new image carries over the working set: cast, references, settings and style text. The prompt text starts fresh. */
function inheritForm(prev: FormState, prevDoc: DocumentData | null): Partial<FormState> {
  if (!prevDoc) return {}
  const style = prevDoc.styleLocked ? prevDoc.style : prev.fields.style
  return {
    cast: prev.cast, refs: prev.refs, styleRefs: prev.styleRefs, keeps: prev.keeps, preset: prev.preset, params: prev.params, padding: prev.padding,
    colorMatch: prev.colorMatch, styleLock: prev.styleLock, bgAssetId: prev.bgAssetId, tile: prev.tile, sidePrompts: {}, fields: { style, subject: '', background: '' }
  }
}
