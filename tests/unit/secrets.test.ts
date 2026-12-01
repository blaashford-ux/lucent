import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SecretStore, type Cipher } from '../../src/main/secretStore'
import { summarise } from '../../src/main/ledger'

const cipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from(s.split('').reverse().join('')),
  decrypt: (b) => b.toString().split('').reverse().join('')
})

describe('SecretStore', () => {
  it('stores encrypted, never plaintext, and reads back', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'lucent-')), 'key.bin')
    const s = new SecretStore(f, cipher())
    await s.set('sk-abc123')
    expect(readFileSync(f).toString()).not.toContain('sk-abc123')
    expect(await new SecretStore(f, cipher()).get()).toBe('sk-abc123')
    await s.remove()
    expect(await new SecretStore(f, cipher()).get()).toBeNull()
  })
  it('refuses to save when encryption is unavailable', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'lucent-')), 'key.bin')
    await expect(new SecretStore(f, cipher(false)).set('sk-x')).rejects.toThrow(/not available/)
  })
})

describe('ledger summary', () => {
  it('totals by day and project', () => {
    const t = new Date('2026-12-01T10:00:00').getTime()
    const s = summarise([
      { ts: t, project: 'A', kind: 'generation', ref: '1', costUsd: 0.5 },
      { ts: t, project: 'B', kind: 'generation', ref: '2', costUsd: 0.25 },
      { ts: t + 86_400_000, project: 'A', kind: 'capability-check', ref: '3', costUsd: 1 }
    ])
    expect(s.total).toBeCloseTo(1.75)
    expect(s.byProject).toEqual({ A: 1.5, B: 0.25 })
    expect(Object.keys(s.byDay)).toHaveLength(2)
  })
})
