import { app, safeStorage } from 'electron'
import { join } from 'node:path'
import { SecretStore, type Cipher } from './secretStore'
import { isTest, userDataDir } from './paths'

const real: Cipher = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (s) => safeStorage.encryptString(s),
  decrypt: (b) => safeStorage.decryptString(b)
}

/** Test builds only: Linux CI has no keyring. Never used in a packaged app. */
const testOnly: Cipher = {
  available: () => true,
  encrypt: (s) => Buffer.from(`TEST:${Buffer.from(s).reverse().toString('base64')}`),
  decrypt: (b) => Buffer.from(b.toString().replace(/^TEST:/, ''), 'base64').reverse().toString()
}

let store: SecretStore | null = null
export function keyStore(): SecretStore {
  if (!store) store = new SecretStore(join(userDataDir(), 'key.bin'), isTest && !app.isPackaged ? testOnly : real)
  return store
}
