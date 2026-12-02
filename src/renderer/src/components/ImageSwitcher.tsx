import { useMemo } from 'react'
import { buildTree } from '@core/tree'
import { useApp } from '../store'

/** Every image in the project, with branches indented under the image they came from, so any branch can be reopened. */
export function ImageSwitcher() {
  const docs = useApp((s) => s.docs)
  const doc = useApp((s) => s.doc)
  const openDoc = useApp((s) => s.openDoc)
  const rows = useMemo(
    () => buildTree(docs.map((d) => ({ ...d, parentId: d.parentDocumentId, createdAt: d.updatedAt }))),
    [docs]
  )
  if (docs.length < 2) return null
  const parent = doc && docs.find((d) => d.id === docs.find((x) => x.id === doc.id)?.parentDocumentId)
  return (
    <span className="row" style={{ gap: 6 }} data-testid="image-switcher">
      <label className="muted" htmlFor="image-select">Image</label>
      <select id="image-select" aria-label="Switch image or branch" value={doc?.id ?? ''} onChange={(e) => void openDoc(e.target.value)} style={{ maxWidth: 260 }}>
        {rows.map(({ job: d, depth }) => (
          <option key={d.id} value={d.id}>{`${'  '.repeat(depth)}${depth ? '↳ ' : ''}${d.name}`}</option>
        ))}
      </select>
      {parent && <button type="button" title={`Open “${parent.name}”, the image this one was branched from`} onClick={() => void openDoc(parent.id)}>↩ {parent.name}</button>}
    </span>
  )
}
