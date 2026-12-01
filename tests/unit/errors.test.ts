import { describe, expect, it } from 'vitest'
import { ERROR_TABLE, toErrorInfo } from '@core/errors'
import { ProviderError } from '@providers/types'

describe('toErrorInfo', () => {
  it('maps disk full and missing file from Node error codes', () => {
    expect(toErrorInfo(Object.assign(new Error('write'), { code: 'ENOSPC' }))).toMatchObject({ code: 'disk_full', mayHaveBeenBilled: true })
    expect(toErrorInfo(Object.assign(new Error('open'), { code: 'ENOENT' }))).toMatchObject({ code: 'missing_file', mayHaveBeenBilled: false })
  })
  it('keeps provider codes, billing hints and details', () => {
    const e = toErrorInfo(new ProviderError('timeout', 'slow', { mayHaveBeenBilled: true, details: 'HTTP 504' }))
    expect(e).toMatchObject({ code: 'timeout', mayHaveBeenBilled: true })
    expect(e.details).toContain('HTTP 504')
  })
  it('every error says what happened, whether it may be billed and what to do', () => {
    for (const [code, d] of Object.entries(ERROR_TABLE)) {
      expect(d.message.length, code).toBeGreaterThan(5)
      expect(d.advice.length, code).toBeGreaterThan(10)
    }
  })
  it('moderation is never retryable and a timeout may be billed', () => {
    expect(ERROR_TABLE.moderation_blocked.retryable).toBe(false)
    expect(ERROR_TABLE.timeout.billed).toBe(true)
  })
  it('falls back safely for unknown errors', () => {
    expect(toErrorInfo('weird')).toMatchObject({ code: 'unknown' })
  })
})
