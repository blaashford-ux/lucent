import { useCallback, useEffect, useState } from 'react'
import type { ProjectImage } from '@core/ipc'
import { api, errorInfo } from '../api'
import { useApp } from '../store'
import { Btn, Empty, Modal } from './ui'

const KINDS: Record<ProjectImage['kind'], string> = { image: 'Images', result: 'Results', reference: 'References' }

/** Thumbnails of every picture in the project, filtered by kind. `actions` renders the buttons under each one. */
export function ProjectImageGrid(p: { actions: (img: ProjectImage) => React.ReactNode; reload?: number; onOpen?: (img: ProjectImage) => void }) {
  const [images, setImages] = useState<ProjectImage[] | null>(null)
  const [kind, setKind] = useState<ProjectImage['kind'] | 'all'>('all')
  const toast = useApp((s) => s.toast)
  const docs = useApp((s) => s.docs)
  const load = useCallback(async () => {
    try {
      await useApp.getState().flush() // thumbnails show the picture as it is on screen
      setImages(await api.invoke('project:images', undefined))
    } catch (e) {
      setImages([])
      toast({ kind: 'error', text: errorInfo(e).message, error: errorInfo(e) })
    }
  }, [toast])
  useEffect(() => { void load() }, [load, docs, p.reload])
  const shown = images?.filter((i) => kind === 'all' || i.kind === kind) ?? []
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Btn small on={kind === 'all'} onClick={() => setKind('all')}>All</Btn>
        {(Object.keys(KINDS) as ProjectImage['kind'][]).map((k) => <Btn key={k} small on={kind === k} onClick={() => setKind(k)}>{KINDS[k]}</Btn>)}
      </div>
      {images === null && <div className="muted">Loading images…</div>}
      {images && shown.length === 0 && <Empty title="No pictures here yet">Generate or open an image, and it appears here.</Empty>}
      <div className="row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
        {shown.map((i) => (
          <div key={i.id} className="box col" data-testid="project-image" data-kind={i.kind} style={{ width: 190, padding: 8, gap: 6 }}>
            <img src={i.thumb} alt={i.label} title={p.onOpen ? 'Open in the editor' : undefined} onClick={p.onOpen && (() => p.onOpen!(i))} style={{ width: '100%', height: 150, objectFit: 'contain', background: 'var(--bg-deep)', borderRadius: 4, cursor: p.onOpen ? 'pointer' : undefined }} />
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={i.label}>{i.label}</div>
            <div className="muted" style={{ fontSize: 12 }}>{KINDS[i.kind].replace(/s$/, '')} · {i.width}×{i.height}</div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>{p.actions(i)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ProjectImagePicker(p: { title: string; verb: string; onPick: (img: ProjectImage) => void; onClose: () => void }) {
  return (
    <Modal title={p.title} wide onClose={p.onClose} actions={<Btn onClick={p.onClose}>Cancel</Btn>}>
      <div style={{ width: 'min(820px, 80vw)', maxHeight: '60vh', overflow: 'auto' }} data-testid="image-picker">
        <ProjectImageGrid actions={(i) => <Btn small ariaLabel={`${p.verb} ${i.label}`} onClick={() => { p.onClose(); p.onPick(i) }}>{p.verb}</Btn>} />
      </div>
    </Modal>
  )
}
