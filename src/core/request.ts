import type { GenParams, PromptFields } from './types'
import { assemblePrompt } from './prompt'
import { fitLegalSize, type SizeFit } from './size'

export interface BuildArgs {
  fields: PromptFields
  keeps: string[]
  /** Style text actually used: the locked document style when locked, else the field. Inserted word for word. */
  style: string
  isEdit: boolean
  params: GenParams
  width: number
  height: number
  referenceLines?: string[]
  neverChange?: string[]
  continuation?: boolean
  side?: { where: string; text: string }
  noText?: boolean
  placeFigures?: boolean
}

export interface BuiltRequest {
  prompt: string
  fit: SizeFit
  params: GenParams
}

/** Single place where UI state becomes an API request. Used by the job pipeline and the "exact request" preview. */
export function buildRequest(a: BuildArgs): BuiltRequest {
  const fit = fitLegalSize(a.width, a.height)
  const prompt = assemblePrompt({
    style: a.style,
    subject: a.fields.subject,
    background: a.fields.background,
    keeps: a.keeps,
    isEdit: a.isEdit,
    referenceLines: a.referenceLines,
    neverChange: a.neverChange,
    continuation: a.continuation,
    side: a.side,
    noText: a.noText,
    placeFigures: a.placeFigures
  })
  return { prompt, fit, params: a.params }
}
