import { ProjectImageGrid } from '../components/ProjectImages'
import { Btn } from '../components/ui'
import { byId } from '../commands'
import { useApp } from '../store'

export function Images() {
  const { doc, openDoc, setView, addProjectReference, canvasFromProject } = useApp()
  return (
    <div className="col" style={{ flex: 1, minWidth: 0, padding: 20, overflow: 'auto', gap: 12 }} data-testid="view-images">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Project images</h1>
        <Btn onClick={() => void byId('file.openImage').run()}>Import image…</Btn>
      </div>
      <div className="muted">{doc ? `“Use as reference” adds to “${doc.name}”, the image that is open.` : 'Open an image to add references to it.'}</div>
      <ProjectImageGrid
        actions={(i) => (
          <>
            {'documentId' in i.source && <Btn small ariaLabel={`Open ${i.label}`} onClick={() => { const id = (i.source as { documentId: string }).documentId; void openDoc(id).then(() => setView('editor')) }}>Open</Btn>}
            <Btn small ariaLabel={`Use ${i.label} as reference`} disabledReason={doc ? undefined : 'Open an image first.'} onClick={() => void addProjectReference(i)}>Use as reference</Btn>
            <Btn small ariaLabel={`Use ${i.label} in the scene composer`} title="Copy this picture into a new image and compose a scene on it" onClick={() => void canvasFromProject(i)}>Use in scene</Btn>
          </>
        )}
      />
    </div>
  )
}
