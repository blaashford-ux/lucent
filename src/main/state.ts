import { readFileSync } from 'node:fs'
import { DEFAULT_CONFIG } from '../core/config'
import type { AppConfig } from '../core/config'
import type { AppState } from '../core/types'
import { configPath, statePath } from './paths'
import { writeFileAtomic } from './fsutil'

export const DEFAULT_STATE: AppState = {
  window: { width: 1440, height: 900, maximized: false },
  panels: { layers: 180, right: 320, tools: 108, history: 96 },
  collapsed: {},
  recent: [],
  recentPrompts: [],
  sizePresets: [
    { name: 'Square 1024', w: 1024, h: 1024 },
    { name: 'Portrait 1024×1536', w: 1024, h: 1536 },
    { name: 'Landscape 1536×1024', w: 1536, h: 1024 },
    { name: 'HD 1920×1080', w: 1920, h: 1080 }
  ],
  preset: 'edit',
  overlayColor: '#7fb4ff',
  moderation: 'auto',
  shortcuts: {},
  firstRunDone: false
}

let state: AppState | null = null
let config: AppConfig | null = null

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

export function getState(): AppState {
  if (!state) state = { ...DEFAULT_STATE, ...(readJson<Partial<AppState>>(statePath()) ?? {}) }
  return state
}

let pending: Promise<void> = Promise.resolve()
export function setState(patch: Partial<AppState>): AppState {
  state = { ...getState(), ...patch }
  const snap = JSON.stringify(state, null, 2)
  pending = pending.then(() => writeFileAtomic(statePath(), snap)).catch(() => undefined)
  return state
}
export const flushState = () => pending

export function getConfig(): AppConfig {
  if (!config) config = { ...DEFAULT_CONFIG, ...(readJson<Partial<AppConfig>>(configPath()) ?? {}) }
  return config
}
export function setConfig(patch: Partial<AppConfig>): AppConfig {
  config = { ...getConfig(), ...patch }
  const snap = JSON.stringify(config, null, 2)
  pending = pending.then(() => writeFileAtomic(configPath(), snap)).catch(() => undefined)
  return config
}
