import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SecretStore } from '../../src/main/secretStore'

const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(s).reverse(), decrypt: (b: Buffer) => Buffer.from(b).reverse().toString() }

describe('saved API key', () => {
  it('is there after a restart, before anything else has asked for it', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'lucent-key-')), 'key.bin')
    await new SecretStore(file, cipher).set('sk-test')
    expect(new SecretStore(file, cipher).peek()).toBe('sk-test')
  })
  it('is empty when none was saved', () => {
    expect(new SecretStore(join(tmpdir(), 'lucent-no-such-key.bin'), cipher).peek()).toBeNull()
  })
})
