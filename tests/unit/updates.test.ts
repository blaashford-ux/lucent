import { describe, expect, it, vi } from 'vitest'
import { createUpdates, type Updater } from '../../src/main/updates'
import type { UpdateState } from '../../src/core/updates'

function fake() {
  const on: Record<string, (a?: any) => void> = {}
  const u = {
    autoDownload: true, autoInstallOnAppQuit: true,
    on: (e: string, cb: (a: any) => void) => { on[e] = cb },
    checkForUpdates: vi.fn(async () => on['update-available']({ version: '9.0.0' })),
    downloadUpdate: vi.fn(async () => on['update-downloaded']()),
    quitAndInstall: vi.fn()
  } satisfies Updater
  return { u, on }
}

describe('updates', () => {
  it('never downloads or installs by itself', async () => {
    const { u } = fake()
    const s = createUpdates(u, () => {}, () => false)
    expect([u.autoDownload, u.autoInstallOnAppQuit]).toEqual([false, false])
    expect(await s.check()).toEqual({ state: 'available', version: '9.0.0' })
    expect(u.downloadUpdate).not.toHaveBeenCalled()
    s.install()
    expect(u.quitAndInstall).not.toHaveBeenCalled() // not downloaded yet
    expect(await s.download()).toEqual({ state: 'ready', version: '9.0.0' })
    s.install()
    expect(u.quitAndInstall).toHaveBeenCalledOnce()
  })
  it('will not install while a request is running', async () => {
    const { u } = fake()
    const s = createUpdates(u, () => {}, () => true)
    await s.check(); await s.download()
    expect(() => s.install()).toThrow(/still running/)
    expect(u.quitAndInstall).not.toHaveBeenCalled()
  })
  it('reports a failed check, and does nothing in a source build', async () => {
    const { u } = fake()
    u.checkForUpdates.mockRejectedValueOnce(new Error('offline\nstack'))
    const seen: UpdateState[] = []
    const s = createUpdates(u, (x) => seen.push(x), () => false)
    expect(await s.check()).toEqual({ state: 'error', message: 'Could not update. offline' })
    expect(seen.map((x) => x.state)).toEqual(['checking', 'error'])
    expect((await createUpdates(null, () => {}, () => false).check()).state).toBe('unsupported')
  })
})
