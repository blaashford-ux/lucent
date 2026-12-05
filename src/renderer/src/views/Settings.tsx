import { useEffect, useState } from 'react'
import type { AppConfig, ModelCaps } from '@core/config'
import type { CapabilityResult, LedgerSummary } from '@core/ipc'
import type { PresetName, Moderation } from '@core/types'
import { api, isWeb } from '../api'
import { WebAccessSection } from '../components/WebAccess'
import { commands, formatKey, keysFor, normaliseKey, shortcutLabel } from '../commands'
import { Btn } from '../components/ui'
import { usd } from '../components/format'
import { useApp } from '../store'

const CAP_ITEMS = ['transparency', 'markup', 'xhigh', 'max']

function Section(p: { title: string; children: React.ReactNode; id: string }) {
  return (
    <section className="box col" style={{ padding: 14, gap: 10 }} aria-labelledby={p.id}>
      <h3 id={p.id} style={{ margin: 0, fontSize: 14 }}>{p.title}</h3>
      {p.children}
    </section>
  )
}

/** A decimal USD field that validates on commit (T4). */
function MoneyField(p: { label: string; value: number; onCommit: (n: number) => void }) {
  const [t, setT] = useState(String(p.value))
  const [msg, setMsg] = useState('')
  useEffect(() => setT(String(p.value)), [p.value])
  const commit = () => {
    const n = Number(t)
    if (!Number.isFinite(n) || n < 0) { setMsg(`Enter an amount of 0 or more. Using ${p.value}.`); setT(String(p.value)); return }
    setMsg(''); p.onCommit(n)
  }
  return (
    <label className="col" style={{ gap: 2 }}>
      <span className="lab">{p.label}</span>
      <input aria-label={p.label} style={{ width: 110 }} value={t} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      {msg && <span className="err" role="alert">{msg}</span>}
    </label>
  )
}

function KeySection() {
  const [status, setStatus] = useState<{ hasKey: boolean; encryptionAvailable: boolean } | null>(null)
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState('')
  const [bad, setBad] = useState(false)
  const toast = useApp((s) => s.toast)
  const refresh = () => api.invoke('key:status', undefined).then(setStatus)
  useEffect(() => { void refresh() }, [])
  return (
    <Section id="s-key" title="OpenAI API key">
      <div data-testid="key-status">{status?.hasKey ? 'A key is saved (hidden). Paste a new one to replace it.' : 'No key saved yet.'}</div>
      {status && !status.encryptionAvailable && <div className="err">Secure storage is not available on this computer, so a key cannot be saved.</div>}
      <div className="row">
        <input type="password" aria-label="API key" placeholder="sk-…" autoComplete="off" spellCheck={false} style={{ flex: 1 }} value={key} onChange={(e) => setKey(e.target.value)} />
        <Btn className="primary" disabledReason={key.trim() ? undefined : 'Paste a key first.'} onClick={async () => {
          const r = await api.invoke('key:set', { key })
          setMsg(r.message); setBad(!r.ok); if (r.stored) setKey(''); void refresh()
        }}>{status?.hasKey ? 'Replace key' : 'Save key'}</Btn>
        <Btn disabledReason={status?.hasKey ? undefined : 'No key is saved.'} onClick={async () => { const r = await api.invoke('key:check', undefined); setMsg(r.message); setBad(!r.ok) }}>Check key</Btn>
        <Btn className="danger" disabledReason={status?.hasKey ? undefined : 'No key is saved.'} onClick={async () => {
          if (!(await useApp.getState().ask('Remove the API key?', 'Lucent will not be able to generate until you add a key again.', { confirmLabel: 'Remove key', danger: true }))) return
          await api.invoke('key:remove', undefined); setMsg('Key removed.'); setBad(false); void refresh(); toast({ kind: 'info', text: 'API key removed.' })
        }}>Remove</Btn>
      </div>
      {msg && <div className={bad ? 'err' : 'muted'} role="status" data-testid="key-message">{msg}</div>}
      <div className="muted">The key is encrypted by Windows and used only by Lucent’s background process. It is never shown again, logged or sent to the interface.</div>
    </Section>
  )
}

function LedgerSection() {
  const [sum, setSum] = useState<LedgerSummary | null>(null)
  const today = useApp((s) => s.spendToday)
  useEffect(() => { void api.invoke('ledger:summary', undefined).then(setSum) }, [today])
  const days = Object.entries(sum?.byDay ?? {}).sort().reverse()
  const projects = Object.entries(sum?.byProject ?? {}).sort((a, b) => b[1] - a[1])
  return (
    <Section id="s-ledger" title="Spend ledger">
      <div data-testid="ledger-total">Total {usd(sum?.total ?? 0)} · today {usd(sum?.today ?? 0)}. Actual cost comes from the usage OpenAI returns with each response.</div>
      {days.length === 0 && <div className="muted">Nothing spent yet. Costs appear here after your first generation.</div>}
      <div className="row" style={{ alignItems: 'flex-start', gap: 24, flexWrap: 'wrap' }}>
        {days.length > 0 && <table className="sc"><thead><tr><td className="lab">Day</td><td className="lab">Spent</td></tr></thead><tbody>{days.map(([d, v]) => <tr key={d}><td>{d}</td><td>{usd(v)}</td></tr>)}</tbody></table>}
        {projects.length > 0 && <table className="sc"><thead><tr><td className="lab">Project</td><td className="lab">Spent</td></tr></thead><tbody>{projects.map(([d, v]) => <tr key={d}><td>{d}</td><td>{usd(v)}</td></tr>)}</tbody></table>}
      </div>
    </Section>
  )
}

function ModelSection({ cfg }: { cfg: AppConfig }) {
  const [results, setResults] = useState<CapabilityResult[]>([])
  const [running, setRunning] = useState(false)
  const setConfig = async (models: ModelCaps[]) => useApp.setState({ config: await api.invoke('app:setConfig', { models }) })
  const edit = (id: string, patch: Partial<ModelCaps>) => void setConfig(cfg.models.map((m) => (m.id === id ? { ...m, ...patch } : m)))
  return (
    <Section id="s-models" title="Models, prices and capabilities">
      <div className="muted">Prices come from OpenAI’s model pages and you can edit them. The real cost is calculated from each response’s usage. The cost shown before you generate is a prediction: output tokens per megapixel start as a guess and are learned from your own images.</div>
      {cfg.models.map((m) => (
        <div key={m.id} className="box col" style={{ padding: 10 }} data-testid={`model-${m.id}`}>
          <strong>{m.label}</strong> <span className="muted">{m.id}</span>
          <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
            <MoneyField label="Text input US$ per M tokens" value={m.priceInPerM} onCommit={(n) => edit(m.id, { priceInPerM: n })} />
            <MoneyField label="Image input US$ per M tokens" value={m.priceImageInPerM ?? m.priceInPerM} onCommit={(n) => edit(m.id, { priceImageInPerM: n })} />
            <MoneyField label="Output US$ per M tokens" value={m.priceOutPerM} onCommit={(n) => edit(m.id, { priceOutPerM: n })} />
            <MoneyField label="Tokens per partial image" value={m.partialTokens} onCommit={(n) => edit(m.id, { partialTokens: n })} />
          </div>
          <div className="muted" data-testid={`rates-${m.id}`}>
            Output tokens per megapixel used for the prediction: {m.qualities.filter((q) => q !== 'auto').map((q) => `${q} ${m.tokensPerMP[q] ?? '?'}${(m.learned?.[q] ?? 0) > 0 ? ` (learned from ${m.learned![q]})` : ' (guess)'}`).join(' · ')}
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {CAP_ITEMS.map((c) => (
              <span key={c} className="box" style={{ padding: '2px 8px' }} title={m.verified[c] === null || m.verified[c] === undefined ? 'Not verified with a real call yet' : m.verified[c] ? 'Verified with a real call' : 'A real call failed'}>
                {c}: {m.verified[c] === true ? 'verified' : m.verified[c] === false ? 'failed' : 'not verified'}
              </span>
            ))}
          </div>
        </div>
      ))}
      <div className="row">
        <Btn disabledReason={running ? 'Checks are running.' : undefined} onClick={async () => {
          if (!(await useApp.getState().ask('Run capability checks?', 'This makes a few small real API calls (about US$0.50 in total, capped at US$5 across all checks) to verify transparency, markup, xhigh and max for each model. With the mock provider nothing is sent and nothing is verified.', { confirmLabel: 'Run checks' }))) return
          setRunning(true)
          try { setResults(await api.invoke('cap:run', { models: cfg.models.map((m) => m.id), items: CAP_ITEMS })); useApp.setState({ config: await api.invoke('app:getConfig', undefined) }) } finally { setRunning(false) }
        }}>{running ? 'Running checks…' : 'Run capability checks'}</Btn>
      </div>
      {results.length > 0 && (
        <table className="sc" data-testid="cap-results"><tbody>{results.map((r, i) => <tr key={i}><td>{r.model}</td><td>{r.item}</td><td>{r.status}</td><td className="muted">{r.note}</td></tr>)}</tbody></table>
      )}
    </Section>
  )
}

function ShortcutSection() {
  const [capturing, setCapturing] = useState<string | null>(null)
  const shortcuts = useApp((s) => s.appState?.shortcuts ?? {})
  const patch = useApp((s) => s.patchAppState)
  useEffect(() => {
    if (!capturing) return
    const fn = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation()
      if (['control', 'shift', 'alt', 'meta'].includes(e.key.toLowerCase())) return
      if (e.key === 'Escape') return setCapturing(null)
      const k = normaliseKey(e)
      const clash = commands.find((c) => c.id !== capturing && keysFor(c).includes(k))
      if (clash) { useApp.getState().toast({ kind: 'info', text: `${formatKey(k)} is already used by “${clash.label}”.` }); return }
      patch({ shortcuts: { ...shortcuts, [capturing]: [k] } }); setCapturing(null)
    }
    window.addEventListener('keydown', fn, true)
    return () => window.removeEventListener('keydown', fn, true)
  }, [capturing, shortcuts, patch])
  const rows = commands.filter((c) => c.keys !== undefined)
  return (
    <Section id="s-keys" title="Shortcuts">
      <div className="muted">Single-key shortcuts are switched off while you type in a text field.</div>
      <table className="sc"><tbody>
        {rows.map((c) => (
          <tr key={c.id}>
            <td>{c.label}</td>
            <td><span className="kbd">{shortcutLabel(c) || 'none'}</span></td>
            <td style={{ textAlign: 'right' }}>
              <Btn small onClick={() => setCapturing(capturing === c.id ? null : c.id)}>{capturing === c.id ? 'Press a key… (Esc cancels)' : 'Change'}</Btn>
            </td>
          </tr>
        ))}
      </tbody></table>
      <div><Btn small disabledReason={Object.keys(shortcuts).length ? undefined : 'Shortcuts are already the defaults.'} onClick={() => patch({ shortcuts: {} })}>Reset all shortcuts</Btn></div>
    </Section>
  )
}

export function Settings() {
  const { config, appState, patchAppState, info } = useApp()
  const [exportDirText, setExportDir] = useState('')
  useEffect(() => setExportDir(appState?.exportDir ?? ''), [appState?.exportDir])
  const setCfg = async (p: Partial<AppConfig>) => useApp.setState({ config: await api.invoke('app:setConfig', p) })
  if (!appState) return null
  return (
    <div className="center" style={{ overflow: 'auto', padding: 20 }} data-testid="view-settings">
      <div className="col" style={{ maxWidth: 860, width: '100%', margin: '0 auto', gap: 14 }}>
        <h2 style={{ margin: 0 }}>Settings</h2>
        {isWeb && <div className="muted">The API key, provider, spend limits and folders can only be changed on the PC running Lucent.</div>}
        {!isWeb && <KeySection />}
        {!isWeb && <WebAccessSection />}
        <Section id="s-provider" title="Provider">
          <label className="row">
            <input type="checkbox" checked={config.provider === 'mock'} disabled={info?.testMode && false} onChange={(e) => void setCfg({ provider: e.target.checked ? 'mock' : 'openai' })} />
            Use the offline demo provider (no key, no cost, made-up images)
          </label>
        </Section>
        <Section id="s-folders" title="Folders">
          <div className="row"><span style={{ width: 120 }}>Projects folder</span><input aria-label="Projects folder" readOnly style={{ flex: 1 }} value={appState.projectsDir ?? '(default: Documents\\Lucent)'} />
            <Btn onClick={async () => { const f = await api.invoke('dialog:folder', { title: 'Projects folder' }); if (f) patchAppState({ projectsDir: f }) }}>Browse…</Btn></div>
          <div className="row"><span style={{ width: 120 }}>Export folder</span><input aria-label="Export folder" readOnly style={{ flex: 1 }} value={exportDirText || '(asks each time)'} />
            <Btn onClick={async () => { const f = await api.invoke('dialog:folder', { title: 'Export folder' }); if (f) patchAppState({ exportDir: f }) }}>Browse…</Btn></div>
        </Section>
        <Section id="s-preset" title="Default preset">
          <div className="row">{(['draft', 'edit', 'final'] as PresetName[]).map((p) => <Btn key={p} on={appState.preset === p} onClick={() => { useApp.getState().setPreset(p) }}>{p[0].toUpperCase() + p.slice(1)}</Btn>)}</div>
        </Section>
        <Section id="s-moderation" title="Moderation">
          <select aria-label="Global moderation" value={appState.moderation} onChange={(e) => patchAppState({ moderation: e.target.value as Moderation })} style={{ maxWidth: 320 }}>
            <option value="auto">auto</option><option value="low">low (relaxes the filter a little)</option>
          </select>
          <div className="muted">Applies to every project and image. One image can override it under Advanced settings.</div>
        </Section>
        <ModelSection cfg={config} />
        <Section id="s-limits" title="Spend limits">
          <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
            <MoneyField label="Ask before a job above (US$)" value={config.confirmAbove} onCommit={(n) => void setCfg({ confirmAbove: n })} />
            <MoneyField label="Warn if a job costs more than (US$)" value={config.spendLimitJob} onCommit={(n) => void setCfg({ spendLimitJob: n })} />
            <MoneyField label="Warn if a day exceeds (US$)" value={config.spendLimitDay} onCommit={(n) => void setCfg({ spendLimitDay: n })} />
          </div>
        </Section>
        <LedgerSection />
        <Section id="s-overlay" title="Selection overlay colour">
          <input type="color" aria-label="Overlay colour" value={appState.overlayColor} onChange={(e) => patchAppState({ overlayColor: e.target.value })} style={{ width: 64, padding: 2 }} />
        </Section>
        <ShortcutSection />
      </div>
    </div>
  )
}
