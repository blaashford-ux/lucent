import { api, isWeb } from '../api'
import { useApp } from '../store'
import { Btn } from './ui'

export function InUseElsewhere() {
  const locked = useApp((s) => s.locked)
  if (!locked) return null
  const takeBack = async () => {
    // a browser takes control as it loads; the window is not reloaded by anyone else, so it asks first
    if (!isWeb) await api.invoke('web:takeControl', undefined)
    location.reload()
  }
  return (
    <div className="modalbg" style={{ zIndex: 200 }}>
      <div className="modal" role="alertdialog" aria-label="In use on another screen" data-testid="in-use">
        <h2>Lucent is in use on another screen</h2>
        <div>Your work here was saved. Only one screen works at a time, so nothing gets overwritten.</div>
        <div className="actions"><Btn className="primary" onClick={() => void takeBack()}>Use here</Btn></div>
      </div>
    </div>
  )
}
