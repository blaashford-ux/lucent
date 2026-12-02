/** What the app knows about updates from GitHub releases. Nothing is downloaded or installed without a click. */
export type UpdateState =
  | { state: 'idle' }
  /** Source builds and test runs have nothing to update. */
  | { state: 'unsupported'; message: string }
  | { state: 'checking' }
  | { state: 'current' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
