import { api, errorInfo } from '../api'
import { useApp } from '../store'
import { Btn } from './ui'

/** A strip under the top bar when a newer release is found. Nothing is downloaded or installed without a click. */
export function UpdateBar() {
  const u = useApp((s) => s.update)
  const hidden = useApp((s) => s.updateHidden)
  if (hidden || !(u.state === 'available' || u.state === 'downloading' || u.state === 'ready')) return null
  const install = async () => {
    try {
      await useApp.getState().flush()
      await api.invoke('update:install', undefined)
    } catch (e) {
      useApp.getState().toast({ kind: 'info', text: errorInfo(e).message })
    }
  }
  return (
    <div className="row" role="status" data-testid="update-bar" style={{ padding: '6px 16px', gap: 10, borderBottom: '1px solid var(--border)' }}>
      {u.state === 'available' && <><span>Lucent {u.version} is available.</span><Btn small className="primary" onClick={() => void api.invoke('update:download', undefined)}>Download</Btn></>}
      {u.state === 'downloading' && <span>Downloading Lucent {u.version}… {u.percent}%</span>}
      {u.state === 'ready' && <><span>Lucent {u.version} is ready. Lucent closes, installs it and reopens.</span><Btn small className="primary" onClick={() => void install()}>Restart and install</Btn></>}
      <Btn small onClick={() => useApp.setState({ updateHidden: true })}>Later</Btn>
    </div>
  )
}
