import type { DocumentData } from '@core/types'
import type { AppState, PresetName } from '@core/types'
import type { SetupData } from '@core/setup'
import type { FormState } from './store'

/** Snapshot of what is on the prompt screen right now, in the shape a setup stores. */
export function captureSetup(form: FormState, doc: DocumentData | null, app: AppState | null): SetupData {
  return {
    style: { text: doc?.styleLocked ? doc.style : form.fields.style, refs: form.styleRefs },
    subject: { text: form.fields.subject },
    background: { text: form.fields.background, ...(form.bgAssetId ? { assetId: form.bgAssetId } : {}) },
    keep: { chips: form.keeps, refs: form.refs },
    cast: { members: form.cast.members, mode: form.cast.mode },
    generation: { preset: form.preset, params: form.params },
    size: {
      width: form.width, height: form.height, dpi: doc?.dpi ?? 300, format: (app?.exportFormat as 'png' | 'jpeg' | 'webp') ?? 'png',
      transparency: form.params.background === 'transparent', ...(form.expand.w ? { expand: form.expand } : {})
    }
  }
}

/** Put a snapshot onto a form. Only the parts present in the snapshot change. */
export function formFromSnapshot(form: FormState, snap: SetupData): FormState {
  const f: FormState = { ...form, fields: { ...form.fields } }
  if (snap.style) { f.fields.style = snap.style.text; f.styleRefs = [...snap.style.refs] }
  if (snap.subject) f.fields.subject = snap.subject.text
  if (snap.background) { f.fields.background = snap.background.text; f.bgAssetId = snap.background.assetId }
  if (snap.keep) { f.keeps = [...snap.keep.chips]; f.refs = [...snap.keep.refs] }
  if (snap.cast) f.cast = { members: snap.cast.members.map((m) => ({ ...m })), mode: snap.cast.mode }
  if (snap.generation) { f.preset = snap.generation.preset as PresetName; f.params = { ...snap.generation.params } }
  if (snap.size) {
    f.width = snap.size.width; f.height = snap.size.height
    f.params = { ...f.params, background: snap.size.transparency ? 'transparent' : f.params.background === 'transparent' ? 'auto' : f.params.background }
    if (snap.size.expand) f.expand = { ...snap.size.expand }
  }
  return f
}

/** Parse a form saved by another project (its kv entry) into a snapshot of its settings. */
export function snapshotFromSavedForm(json: string | null, base: FormState, style: string, dpi: number): SetupData | null {
  if (!json) return null
  try {
    const saved = { ...base, ...(JSON.parse(json) as Partial<FormState>) } as FormState
    const snap = captureSetup({ ...saved, fields: { ...saved.fields, style: saved.fields.style || style } }, null, null)
    if (snap.size) snap.size.dpi = dpi
    return snap
  } catch {
    return null
  }
}
