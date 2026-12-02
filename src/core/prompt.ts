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
  /** Scene pass: a figure is being placed into an existing picture. */
  placeFigures?: boolean
  /** Outpaint: with no subject or background the model continues the scene naturally. */
  continuation?: boolean
  /** Outpaint: what this pass should show in the new area ("more sky"), and which side of the picture it is on. */
  side?: { where: string; text: string }
}

/** Outpaint: the model tends to copy the subject it can see into the empty area. This line is sent with every pass. */
export const NO_REPEAT_LINE =
  'Do not repeat, copy, duplicate or tile any person, character, creature or object that is already visible, and do not add a second copy of the picture. Only finish a subject that is cut off by the edge of the visible image; otherwise fill the new area with the surrounding scenery.'

/** Scene passes: keep the figure whole and make it belong to the picture. Sent with every pass. */
export const PLACE_FIGURE_LINES = [
  'Fit each whole figure inside the masked area, head to feet, with a small margin. Do not crop the head, hands or feet; draw the figure smaller if needed.',
  'Blend the figure into the base canvas: match its perspective, scale, light direction, colour and focus, add contact shadows where it touches the ground, and leave no outline, halo or visible edge. Keep the surrounding scenery continuous.'
]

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
  if (p.continuation) {
    if (p.side) lines.push(`The masked area is ${p.side.where} the visible image.`)
    if (p.side?.text.trim()) lines.push(`In this area: ${p.side.text.trim()}`)
    lines.push(NO_REPEAT_LINE)
  }
  // Keep lines only make sense when editing an existing image.
  for (const k of p.isEdit ? (p.keeps ?? []) : []) {
    const line = KEEP_LINES[k.toLowerCase()]
    if (line) lines.push(line)
  }
  if (p.placeFigures) lines.push(...PLACE_FIGURE_LINES)
  if (p.neverChange?.length) lines.push(`Do not change: ${p.neverChange.join(', ')}.`)
  if (p.noText) lines.push('No text or watermarks.')
  return lines.join('\n')
}
