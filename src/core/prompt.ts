import type { PromptFields } from './types'

export const KEEP_LINES: Record<string, string> = {
  face: 'Keep the face unchanged.',
  pose: 'Keep the pose unchanged.',
  lighting: 'Keep the lighting unchanged.',
  background: 'Keep the background unchanged.',
  text: 'Keep any text unchanged.'
}

export interface PromptInput extends PromptFields {
  keeps?: string[]
  neverChange?: string[]
  /** Reference role lines, already numbered ("Image 2: style reference..."). */
  referenceLines?: string[]
  /** Subject/background fallback wording when fields are empty. */
  isEdit?: boolean
  noText?: boolean
  /** Outpaint: with no subject or background the model continues the scene naturally. */
  continuation?: boolean
}

/**
 * Joins the three UI fields into one prompt string. The style text is inserted
 * word for word: no trimming of inner content, no rewriting, no truncation.
 */
export function assemblePrompt(p: PromptInput): string {
  const lines: string[] = []
  if (p.referenceLines?.length) lines.push(...p.referenceLines)
  if (p.style) lines.push(`Style: ${p.style}`)
  if (p.subject.trim()) lines.push(`Subject: ${p.subject.trim()}`)
  else if (p.isEdit && !p.continuation) lines.push('Subject: Keep the current subject.')
  if (p.background.trim()) lines.push(`Background: ${p.background.trim()}`)
  else if (p.isEdit && !p.continuation) lines.push('Background: Same as current.')
  if (p.continuation && !p.subject.trim() && !p.background.trim()) lines.push('Continue the image naturally beyond its edges, keeping the same scene, lighting and style.')
  // Keep lines only make sense when editing an existing image.
  for (const k of p.isEdit ? (p.keeps ?? []) : []) {
    const line = KEEP_LINES[k.toLowerCase()]
    if (line) lines.push(line)
  }
  if (p.neverChange?.length) lines.push(`Do not change: ${p.neverChange.join(', ')}.`)
  if (p.noText) lines.push('No text or watermarks.')
  return lines.join('\n')
}
