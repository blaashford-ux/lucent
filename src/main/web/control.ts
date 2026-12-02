/**
 * One screen works at a time, so two open copies of the app never overwrite each other's saves.
 * Taking over asks the current screen to save first, and waits for it for a short while.
 */
export function createControl(notifyLost: (id: string) => void, waitMs = 2000) {
  let holder = 'desktop'
  let released: (() => void) | null = null
  let queue: Promise<void> = Promise.resolve()
  return {
    holder: () => holder,
    take(id: string): Promise<void> {
      queue = queue.then(async () => {
        if (holder === id) return
        const prev = holder
        await new Promise<void>((done) => {
          const t = setTimeout(done, waitMs)
          released = () => { clearTimeout(t); done() }
          notifyLost(prev)
        })
        released = null
        holder = id
      })
      return queue
    },
    release(id: string) {
      if (id === holder) released?.()
    }
  }
}
export type Control = ReturnType<typeof createControl>

/** Calls a screen without control may still make: the ones needed to say so and to take it back. */
export const ALWAYS_ALLOWED = new Set(['web:status', 'web:configure', 'web:takeControl', 'web:released'])
export const busyElsewhere = () => Object.assign(new Error('Lucent is being used on another screen. Take control here to continue.'), { code: 'invalid_request' })
