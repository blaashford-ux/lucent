import { useState } from 'react'
import { commands, shortcutLabel } from '../commands'
import { useApp } from '../store'
import { Modal, Btn } from './ui'
import { SizeFields } from './SizeFields'
import { AdvancedDialog, CanvasSizeDialog, ExportDialog, FirstRunDialog } from './MoreDialogs'
import { LoadSetupDialog, SaveSetupDialog } from './SetupDialogs'
import { NewProjectDialog } from './NewProject'

export function PromptDialog() {
  const p = useApp((s) => s.prompt)
  if (!p) return null
  return (
    <Modal
      title={p.title}
      onClose={() => p.resolve(false)}
      actions={
        <>
          <Btn onClick={() => p.resolve(false)}>Cancel</Btn>
          <Btn className={p.danger ? 'danger' : 'primary'} onClick={() => p.resolve(true)}>{p.confirmLabel ?? 'OK'}</Btn>
        </>
      }
    >
      <div style={{ whiteSpace: 'pre-wrap' }}>{p.body}</div>
    </Modal>
  )
}

export function NewImageDialog() {
  const close = () => useApp.getState().openDialog(null)
  const form = useApp((s) => s.form)
  const [name, setName] = useState('Untitled')
  const [w, setW] = useState(form.width || 1024)
  const [h, setH] = useState(form.height || 1024)
  const [lock, setLock] = useState(false)
  const [dpi, setDpi] = useState(300)
  const create = async () => {
    close()
    await useApp.getState().createDoc(name.trim() || 'Untitled', w, h)
  }
  return (
    <Modal
      title="New image"
      onClose={close}
      actions={
        <>
          <Btn onClick={close}>Cancel</Btn>
          <Btn className="primary" onClick={create}>Create</Btn>
        </>
      }
    >
      <label className="lab" htmlFor="ni-name">Name</label>
      <input id="ni-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
      <SizeFields width={w} height={h} onChange={(a, b) => { setW(a); setH(b) }} ratioLock={lock} onRatioLock={setLock} dpi={dpi} onDpi={setDpi} />
    </Modal>
  )
}

export function ShortcutsDialog() {
  const close = () => useApp.getState().openDialog(null)
  const rows = commands.filter((c) => c.shortcut)
  return (
    <Modal title="Keyboard shortcuts" onClose={close} actions={<Btn className="primary" onClick={close}>Close</Btn>}>
      <table className="sc">
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}><td>{c.label}</td><td><span className="kbd">{shortcutLabel(c)}</span></td></tr>
          ))}
          <tr><td>Pan</td><td><span className="kbd">Space + drag</span></td></tr>
          <tr><td>See image before last change</td><td><span className="kbd">\ (hold)</span></td></tr>
        </tbody>
      </table>
    </Modal>
  )
}

export function AboutDialog() {
  const close = () => useApp.getState().openDialog(null)
  const info = useApp((s) => s.info)
  return (
    <Modal title="About Lucent" onClose={close} actions={<Btn className="primary" onClick={close}>Close</Btn>}>
      <div>Lucent {info?.version}. Inpainting, outpainting and prompt-to-edit with OpenAI GPT-Image.</div>
      <div className="muted">Provider: {info?.provider}</div>
    </Modal>
  )
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  return (
    <div className="toast" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`box${t.kind === 'error' ? ' errbox' : ''}`} role={t.kind === 'error' ? 'alert' : 'status'} data-testid={t.kind === 'error' ? 'error-toast' : 'toast'}>
          <div><strong>{t.text}</strong></div>
          {t.error && (
            <>
              <div>{t.error.advice}</div>
              {(t.error.mayHaveBeenBilled || !/not billed/i.test(t.error.advice)) && <div className="muted">{t.error.mayHaveBeenBilled ? 'May have been billed.' : 'Not billed.'}</div>}
              <pre className="details">{t.error.details || 'No further details.'}</pre>
            </>
          )}
          <div className="row">
            {t.action && <Btn small className="primary" onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</Btn>}
            {t.retry && <Btn small className="primary" onClick={() => { t.retry!(); dismiss(t.id) }}>Retry</Btn>}
            {t.error && <Btn small onClick={() => void navigator.clipboard.writeText(`${t.error!.code}: ${t.error!.message}\n${t.error!.details}`)}>Copy details</Btn>}
            <Btn small onClick={() => dismiss(t.id)}>Dismiss</Btn>
          </div>
        </div>
      ))}
    </div>
  )
}

export function Dialogs() {
  const d = useApp((s) => s.dialog)
  return (
    <>
      {d === 'newProject' && <NewProjectDialog />}
      {d === 'newImage' && <NewImageDialog />}
      {d === 'shortcuts' && <ShortcutsDialog />}
      {d === 'about' && <AboutDialog />}
      {d === 'advanced' && <AdvancedDialog />}
      {d === 'export' && <ExportDialog />}
      {d === 'canvasSize' && <CanvasSizeDialog />}
      {d === 'saveSetup' && <SaveSetupDialog />}
      {d === 'loadSetup' && <LoadSetupDialog />}
      <FirstRunDialog />
      <PromptDialog />
      <Toasts />
    </>
  )
}
