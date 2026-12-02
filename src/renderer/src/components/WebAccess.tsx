import { useEffect, useState } from 'react'
import { DEFAULT_WEB_PORT, MIN_PASSWORD, type WebStatus } from '@core/web'
import { api } from '../api'
import { Btn } from './ui'

/** Settings on the PC: let a browser on this computer or on the tailnet use the app. */
export function WebAccessSection() {
  const [status, setStatus] = useState<WebStatus | null>(null)
  const [port, setPort] = useState(String(DEFAULT_WEB_PORT))
  const [password, setPassword] = useState('')
  const apply = (s: WebStatus) => { setStatus(s); setPort(String(s.port)) }
  useEffect(() => { void api.invoke('web:status', undefined).then(apply) }, [])
  const configure = async (enabled: boolean) => {
    const s = await api.invoke('web:configure', { enabled, port: Number(port), password: password || undefined })
    apply(s)
    if (!s.error) setPassword('')
  }
  const on = !!status?.urls.length
  const canStart = status?.hasPassword || password.length >= MIN_PASSWORD
  return (
    <section className="box col" style={{ padding: 14, gap: 10 }} aria-labelledby="s-web">
      <h3 id="s-web" style={{ margin: 0, fontSize: 14 }}>Web access</h3>
      <div className="muted">Use Lucent from a browser on another device over Tailscale. This PC must be on with Lucent open. Anyone with the password can generate, and spend your OpenAI credit.</div>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label className="col" style={{ gap: 2 }}><span className="lab">{status?.hasPassword ? 'New password (optional)' : `Password (${MIN_PASSWORD} characters or more)`}</span>
          <input type="password" aria-label="Web password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label className="col" style={{ gap: 2 }}><span className="lab">Port</span>
          <input aria-label="Web port" inputMode="numeric" style={{ width: 90 }} value={port} onChange={(e) => setPort(e.target.value)} /></label>
        <Btn className="primary" disabledReason={canStart ? undefined : 'Set a password first.'} onClick={() => void configure(true)}>{on ? 'Apply' : 'Turn on'}</Btn>
        <Btn disabledReason={status?.enabled ? undefined : 'Web access is off.'} onClick={() => void configure(false)}>Turn off</Btn>
      </div>
      {status?.error && <div className="err" role="alert">{status.error}</div>}
      <div data-testid="web-status" role="status">
        {on ? <>On. Open one of these: {status!.urls.map((u) => <code key={u} style={{ marginRight: 10, userSelect: 'text' }}>{u}</code>)}</> : 'Off.'}
      </div>
      {on && !status!.tailscale && <div className="err">No Tailscale address was found, so only this PC can connect. Start Tailscale, then press Apply.</div>}
    </section>
  )
}
