import { Empty } from '../components/ui'
import { useApp, type View } from '../store'

const COPY: Record<Exclude<View, 'editor'>, { title: string; body: string; cta?: string }> = {
  images: { title: 'No pictures yet', body: 'Every picture in the project appears here.' },
  library: { title: 'No assets yet', body: 'Characters, clothing, equipment, backgrounds and styles will live here.' },
  scenes: { title: 'No scene yet', body: 'Pick characters, outfits, a background and a style to compose a scene.' },
  setups: { title: 'No saved setups yet', body: 'Save a setup from the Editor to reuse a style, prompt or cast in any project.' },
  history: { title: 'Nothing in History yet', body: 'Every generation, including discarded ones, appears here once you generate.' },
  costs: { title: 'No costs yet', body: 'Each step and the project total appear here once something has been generated.' },
  settings: { title: 'Settings', body: 'API key, folders and prices live here.' }
}

export function Placeholder({ view }: { view: Exclude<View, 'editor'> }) {
  const c = COPY[view]
  const setView = useApp((s) => s.setView)
  return (
    <div className="center" style={{ justifyContent: 'center' }} data-testid={`view-${view}`}>
      <Empty title={c.title} action={<button type="button" onClick={() => setView('editor')}>Back to the Editor</button>}>{c.body}</Empty>
    </div>
  )
}
