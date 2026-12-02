import { useEffect, useState } from 'react'
import type { ProjectCosts } from '@core/costs'
import { api } from '../api'
import { Btn, Empty } from '../components/ui'
import { usd } from '../components/format'
import { useApp } from '../store'

const when = (ts: number) => new Date(ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })

function Tile({ label, value, hint, id }: { label: string; value: string; hint?: string; id?: string }) {
  return (
    <div className="box col" style={{ padding: '8px 14px', gap: 2, minWidth: 140 }} title={hint} data-testid={id}>
      <span className="lab">{label}</span>
      <strong style={{ fontSize: 20 }}>{value}</strong>
    </div>
  )
}

/** What every step of this project cost, with the running total. Real cost from each response, not a prediction. */
export function Costs() {
  const jobs = useApp((s) => s.jobs)
  const project = useApp((s) => s.project)
  const today = useApp((s) => s.spendToday)
  const [data, setData] = useState<ProjectCosts | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [byImage, setByImage] = useState(false)
  const doneCount = Object.values(jobs).filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled').length
  useEffect(() => { void api.invoke('cost:project', undefined).then(setData) }, [doneCount, project?.folder])
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  if (!data) return <div className="center" style={{ padding: 16 }}>Loading…</div>
  const items = data.items
  const images = [...new Set(items.map((i) => i.imageName || '(library)'))]
  return (
    <div className="center" style={{ padding: 16, gap: 12, overflow: 'hidden' }} data-testid="view-costs">
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <h2 style={{ margin: 0, marginRight: 8 }}>Costs</h2>
        <Tile id="cost-total" label="Project total" value={usd(data.spent)} hint="Everything this project has cost so far, including steps you later deleted from History." />
        <Tile label="Today (all projects)" value={usd(today)} />
        <Tile label="Steps" value={String(items.length)} />
        <Tile id="cost-unused" label="Not used" value={usd(data.unused)} hint="Results you discarded, and requests that failed or were cancelled after being billed." />
        {data.deletedSpend > 0 && <Tile label="Deleted steps" value={usd(data.deletedSpend)} hint="Spend recorded for History items you deleted. It still counts towards the project total." />}
        <span style={{ marginLeft: 'auto' }} />
        <label className="row"><input type="checkbox" checked={byImage} onChange={(e) => setByImage(e.target.checked)} /> Group by image</label>
      </div>
      <div className="row muted" style={{ flexWrap: 'wrap', gap: 14 }} data-testid="cost-by-mode">
        {Object.entries(data.byMode).sort((a, b) => b[1] - a[1]).map(([m, v]) => <span key={m}>{m} {usd(v)}</span>)}
        {Object.keys(data.byModel).length > 1 && Object.entries(data.byModel).map(([m, v]) => <span key={m}>model {m} {usd(v)}</span>)}
      </div>
      <div className="col" style={{ overflow: 'auto', flex: 1, gap: 6 }} data-testid="cost-list">
        {items.length === 0 && <Empty title="Nothing has cost anything yet">Each generation, edit and expand is listed here with its real cost once it finishes.</Empty>}
        {(byImage ? images : [null]).map((img) => {
          const rows = byImage ? items.filter((i) => (i.imageName || '(library)') === img) : items
          const sub = rows.reduce((a, r) => a + r.costUsd, 0)
          return (
            <div key={img ?? 'all'} className="col" style={{ gap: 6 }}>
              {byImage && <div className="row"><strong>{img}</strong><span className="muted">{usd(sub)}</span></div>}
              {rows.map((it) => (
                <div key={it.id} className="box col" style={{ padding: 8, gap: 4 }} data-testid="cost-row" data-gen={it.id}>
                  <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <span className="muted" style={{ minWidth: 110 }}>{when(it.createdAt)}</span>
                    <strong style={{ minWidth: 70 }}>{it.mode}</strong>
                    <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 120 }} title={it.label}>{it.label || '(no text)'}</span>
                    {!byImage && it.imageName && <span className="muted">{it.imageName}</span>}
                    <span className="muted">{it.model}{it.quality ? ` · ${it.quality}` : ''}{it.size ? ` · ${it.size}` : ''}</span>
                    <span className="muted">{it.discarded ? 'discarded' : it.status !== 'done' ? it.status : it.accepted ? 'accepted' : 'ready'}</span>
                    <strong style={{ minWidth: 70, textAlign: 'right' }} data-testid="cost-step">{usd(it.costUsd)}</strong>
                    <span className="muted" style={{ minWidth: 110, textAlign: 'right' }} title="Project total up to and including this step" data-testid="cost-running">total {usd(it.running)}</span>
                    <Btn small onClick={() => toggle(it.id)}>{open.has(it.id) ? 'Hide' : 'Breakdown'}</Btn>
                  </div>
                  {open.has(it.id) && (
                    <div className="muted col" style={{ fontSize: 12, gap: 2, paddingLeft: 120 }} data-testid="cost-detail">
                      <span>Image output {usd(it.parts.output)} ({it.outputTokens.toLocaleString()} tokens) · text input {usd(it.parts.textInput)}{it.parts.imageInput ? ` · image input ${usd(it.parts.imageInput)}` : ''} · {it.inputTokens.toLocaleString()} input tokens</span>
                      {it.passes.map((p, i) => <span key={i}>• {p.label}: {usd(p.costUsd)}</span>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
