import { app } from 'electron'
import { join } from 'node:path'

export const isTest = process.env.LUCENT_TEST === '1'

export function userDataDir(): string {
  return process.env.LUCENT_USER_DATA || app.getPath('userData')
}
export const statePath = () => join(userDataDir(), 'state.json')
export const configPath = () => join(userDataDir(), 'config.json')
export const defaultProjectsDir = () =>
  process.env.LUCENT_PROJECTS_DIR || join(app.getPath('documents'), 'Lucent')
