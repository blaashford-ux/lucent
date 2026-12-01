import type { ErrorCode, ErrorInfo } from './types'

interface Describe {
  message: string
  advice: string
  retryable: boolean
  /** true: the request may already be billed. */
  billed: boolean
}

export const ERROR_TABLE: Record<ErrorCode, Describe> = {
  offline: {
    message: 'Could not reach OpenAI. You may be offline.',
    advice: 'Nothing was sent or billed. Check your connection, then Retry.',
    retryable: true,
    billed: false
  },
  bad_key: {
    message: 'OpenAI rejected the API key.',
    advice: 'Nothing was billed. Open Settings, replace the key, then Retry.',
    retryable: false,
    billed: false
  },
  no_key: {
    message: 'No API key is set.',
    advice: 'Nothing was sent. Add your key in Settings, then Retry.',
    retryable: false,
    billed: false
  },
  rate_limit: {
    message: 'OpenAI says you are sending requests too quickly.',
    advice: 'Not billed. Lucent retries with a short wait; if it keeps happening, wait a minute and Retry.',
    retryable: true,
    billed: false
  },
  moderation_blocked: {
    message: 'OpenAI blocked this request with its content filter.',
    advice:
      'Not billed. Lucent never retries this on its own. Change the prompt or the selection and try again; the moderation setting only relaxes the filter a little.',
    retryable: false,
    billed: false
  },
  timeout: {
    message: 'The request took too long and timed out.',
    advice:
      'It may still have been billed. Check your OpenAI usage before you Retry; Lucent will not retry without asking.',
    retryable: true,
    billed: true
  },
  server: {
    message: 'OpenAI had a server error.',
    advice: 'Usually not billed. Retry in a moment.',
    retryable: true,
    billed: false
  },
  disk_full: {
    message: 'The disk is full, so the result could not be saved.',
    advice:
      'The raw response was kept if there was room, and the request may have been billed. Free up space, then open History to recover it.',
    retryable: false,
    billed: true
  },
  missing_file: {
    message: 'A file this job needs is missing.',
    advice: 'Nothing was billed. Restore the file or remove it from the project, then Retry.',
    retryable: false,
    billed: false
  },
  invalid_request: {
    message: 'OpenAI rejected the request settings.',
    advice: 'Not billed. Check size, quality and options in Advanced settings, then Retry.',
    retryable: false,
    billed: false
  },
  cancelled: {
    message: 'Cancelled.',
    advice: 'The request may still be billed if it had already started.',
    retryable: true,
    billed: true
  },
  unknown: {
    message: 'Something went wrong.',
    advice: 'It may have been billed. Copy the details and check History before retrying.',
    retryable: true,
    billed: true
  }
}

export interface ErrLike {
  code?: string
  message?: string
  stack?: string
  opts?: { mayHaveBeenBilled?: boolean; retryable?: boolean; details?: string }
}

export function toErrorInfo(err: unknown): ErrorInfo {
  const e = (err ?? {}) as ErrLike
  let code: ErrorCode = 'unknown'
  if (e.code && e.code in ERROR_TABLE) code = e.code as ErrorCode
  else if (e.code === 'ENOSPC') code = 'disk_full'
  else if (e.code === 'ENOENT') code = 'missing_file'
  const d = ERROR_TABLE[code]
  return {
    code,
    message: d.message,
    mayHaveBeenBilled: e.opts?.mayHaveBeenBilled ?? d.billed,
    retryable: e.opts?.retryable ?? d.retryable,
    advice: d.advice,
    details: [e.message, e.opts?.details, e.code && !(e.code in ERROR_TABLE) ? `code ${e.code}` : '']
      .filter(Boolean)
      .join('\n')
  }
}
