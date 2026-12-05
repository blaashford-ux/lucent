import { isLibraryMode } from '@core/types'
import { useApp, type JobView } from '../store'
import { Btn, useNow } from './ui'

/** The one "Generating…" indicator, for every kind of generation, on every view and above dialogs. */
export function JobsBar() {
  const jobs = useApp((s) => s.jobs)
  const doc = useApp((s) => s.doc)
  const cancel = useApp((s) => s.cancelJob)
  const now = useNow()
  const active = Object.values(jobs).filter((j) => j.status === 'queued' || j.status === 'running')
  if (!active.length) return null
  const secs = (since: number) => Math.max(0, Math.round((now - since) / 1000))
  return (
    <div className="box busybar col" role="status" data-testid="jobs-bar" style={{ gap: 4 }}>
      {active.map((j: JobView) => (
        <div className="row" key={j.id}>
          {j.partial && <img alt="Partial preview" src={j.partial} style={{ height: 28, borderRadius: 3 }} />}
          <span>{j.status === 'running' ? `Generating… ${secs(j.receivedAt - j.elapsedMs)}s` : `Queued (${j.queuePosition})`}{isLibraryMode(j.mode) ? ` (${j.fields.subject})` : j.documentId !== doc?.id ? ' in another image' : ''}</span>
          <Btn small onClick={() => void cancel(j.id)} title={j.status === 'running' ? 'Cancel (the request may still be billed)' : 'Remove from queue'}>{j.status === 'running' ? 'Cancel' : 'Remove'}</Btn>
        </div>
      ))}
    </div>
  )
}
