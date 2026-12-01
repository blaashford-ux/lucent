import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'

export interface Cipher {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

/** Holds one secret, encrypted at rest. No electron import, so it can be unit tested. Never logs the value. */
export class SecretStore {
  private cache: string | null | undefined
  constructor(
    private file: string,
    private cipher: Cipher
  ) {}

  async get(): Promise<string | null> {
    if (this.cache !== undefined) return this.cache
    try {
      const data = await fs.readFile(this.file)
      this.cache = this.cipher.decrypt(data)
    } catch {
      this.cache = null
    }
    return this.cache
  }

  /** Synchronous read of the cached value, for the provider's getKey. Call get() first at startup. */
  peek(): string | null {
    return this.cache ?? null
  }

  async set(value: string): Promise<void> {
    if (!this.cipher.available()) throw new Error('Secure storage is not available on this computer, so the key was not saved.')
    await fs.mkdir(dirname(this.file), { recursive: true })
    await fs.writeFile(this.file, this.cipher.encrypt(value), { mode: 0o600 })
    this.cache = value
  }

  async remove(): Promise<void> {
    await fs.rm(this.file, { force: true })
    this.cache = null
  }
}
