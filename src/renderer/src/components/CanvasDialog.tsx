import { useState } from 'react'
import { api } from '../api'
import { useAssets } from './SetupDialogs'
import { ProjectImagePicker } from './ProjectImages'
import { SizeFields } from './SizeFields'
import { Btn, Modal } from './ui'
import { useApp } from '../store'

/** Where the scene canvas comes from. Every choice makes a new image, so nothing already made is changed. */
export function CanvasDialog({ onClose }: { onClose: () => void }) {
  const { form, doc, generateCanvas, canvasFromProject, startFromPlate, importCanvas } = useApp()
  const plates = useAssets().filter((a) => a.type === 'background')
  const [name, setName] = useState('Scene')
  const [bg, setBg] = useState(form.fields.background)
  const [w, setW] = useState(doc?.width ?? 1536)
  const [h, setH] = useState(doc?.height ?? 1024)
  const [lock, setLock] = useState(false)
  const [picking, setPicking] = useState(false)
  const run = (f: () => Promise<void> | void) => { onClose(); void f() }
  if (picking) return <ProjectImagePicker title="Choose a picture from this project" verb="Use" onClose={() => setPicking(false)} onPick={(i) => run(() => canvasFromProject(i))} />
  return (
    <Modal title="Scene canvas" wide onClose={onClose} actions={<Btn onClick={onClose}>Cancel</Btn>}>
      <div className="col" data-testid="canvas-dialog" style={{ gap: 8, maxHeight: '65vh', overflow: 'auto' }}>
        <div className="lab">Use a picture you have</div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Btn onClick={() => setPicking(true)}>From this project…</Btn>
          <Btn onClick={async () => { const path = await api.invoke('doc:pickImage', undefined); if (path) run(() => importCanvas(path)) }}>Import a file…</Btn>
          {plates.map((p) => <Btn key={p.id} onClick={() => run(() => startFromPlate(p.id))}>Use plate “{p.name}”</Btn>)}
        </div>
        <div className="lab" style={{ marginTop: 10 }}>Or generate a background</div>
        <label className="lab" htmlFor="cv-name">Name</label>
        <input id="cv-name" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="lab" htmlFor="cv-bg">What the background shows</label>
        <textarea id="cv-bg" data-autofocus value={bg} style={{ height: 70 }} onChange={(e) => setBg(e.target.value)} placeholder="A lane outside a cottage garden, a low rock wall along one side." />
        <SizeFields width={w} height={h} onChange={(a, b) => { setW(a); setH(b) }} ratioLock={lock} onRatioLock={setLock} />
        <div className="row">
          <Btn className="primary" id="generate-background" disabledReason={bg.trim() ? undefined : 'Describe the background first.'} onClick={() => run(() => generateCanvas(name.trim() || 'Scene', w, h, bg.trim()))}>Generate background</Btn>
          <span className="muted">One request, billed like a new image. It uses your style text and quality preset.</span>
        </div>
      </div>
    </Modal>
  )
}
