import { useId, useState } from 'react'
import { fitLegalSize, inchesToPixels, pixelsToInches } from '@core/size'
import { Btn, NumberField } from './ui'
import { useApp } from '../store'

/** Width/height with swap, ratio lock, saved size presets (T5), inches + DPI, and a plain-words fit hint. */
export function SizeFields(p: {
  width: number
  height: number
  onChange: (w: number, h: number) => void
  ratioLock: boolean
  onRatioLock: (b: boolean) => void
  dpi?: number
  onDpi?: (n: number) => void
}) {
  const uid = useId()
  const presets = useApp((s) => s.appState?.sizePresets ?? [])
  const patch = useApp((s) => s.patchAppState)
  const [unit, setUnit] = useState<'px' | 'in'>('px')
  const dpi = p.dpi ?? 300
  const ratio = p.width / p.height
  const fit = fitLegalSize(p.width, p.height)
  const setW = (w: number) => p.onChange(w, p.ratioLock ? Math.max(1, Math.round(w / ratio)) : p.height)
  const setH = (h: number) => p.onChange(p.ratioLock ? Math.max(1, Math.round(h * ratio)) : p.width, h)
  let hint = ''
  if (fit.beyondLimits) hint = `Beyond API limits: generates ${fit.request.w}×${fit.request.h}, then scales up (may look soft).`
  else if (fit.mode === 'crop') {
    const parts = [fit.trim.w ? `${fit.trim.w} columns` : '', fit.trim.h ? `${fit.trim.h} rows` : ''].filter(Boolean)
    hint = `Requests ${fit.request.w}×${fit.request.h} and trims ${parts.join(' and ')}.`
  } else if (fit.mode === 'scale') hint = `Requests ${fit.request.w}×${fit.request.h}, then scales to ${p.width}×${p.height}.`
  return (
    <div className="col" data-testid="size-fields">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="lab" htmlFor={`${uid}-w`}>W</label>
        {unit === 'px' ? (
          <NumberField id={`${uid}-w`} label="Width in pixels" value={p.width} min={16} max={16384} step={16} onCommit={setW} />
        ) : (
          <NumberField id={`${uid}-w`} label="Width in tenths of an inch" value={Math.round(pixelsToInches(p.width, dpi) * 10)} min={1} max={1000} onCommit={(v) => setW(inchesToPixels(v / 10, dpi))} suffix="/10 in" />
        )}
        <Btn title="Swap width and height" ariaLabel="Swap width and height" onClick={() => p.onChange(p.height, p.width)} small>⇄</Btn>
        <label className="lab" htmlFor={`${uid}-h`}>H</label>
        {unit === 'px' ? (
          <NumberField id={`${uid}-h`} label="Height in pixels" value={p.height} min={16} max={16384} step={16} onCommit={setH} />
        ) : (
          <NumberField id={`${uid}-h`} label="Height in tenths of an inch" value={Math.round(pixelsToInches(p.height, dpi) * 10)} min={1} max={1000} onCommit={(v) => setH(inchesToPixels(v / 10, dpi))} suffix="/10 in" />
        )}
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="row" title="Keep the current width to height ratio">
          <input type="checkbox" checked={p.ratioLock} onChange={(e) => p.onRatioLock(e.target.checked)} /> Lock ratio
        </label>
        <select aria-label="Units" value={unit} onChange={(e) => setUnit(e.target.value as 'px' | 'in')}>
          <option value="px">pixels</option>
          <option value="in">inches</option>
        </select>
        {unit === 'in' && p.onDpi && (
          <>
            <label className="lab" htmlFor={`${uid}-dpi`}>DPI</label>
            <NumberField id={`${uid}-dpi`} label="DPI" value={dpi} min={72} max={1200} onCommit={p.onDpi} />
          </>
        )}
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select
          aria-label="Size presets"
          value=""
          onChange={(e) => {
            const pr = presets[Number(e.target.value)]
            if (pr) p.onChange(pr.w, pr.h)
          }}
        >
          <option value="">Size presets…</option>
          {presets.map((pr, i) => (
            <option key={pr.name} value={i}>{pr.name}</option>
          ))}
        </select>
        <Btn
          small
          title="Save this size as a preset"
          onClick={() => {
            const name = `${p.width}×${p.height}`
            if (!presets.some((x) => x.name === name)) patch({ sizePresets: [...presets, { name, w: p.width, h: p.height }] })
          }}
        >
          Save size
        </Btn>
      </div>
      {hint && (
        <div className={fit.beyondLimits ? 'warn' : 'muted'} style={{ fontSize: 12 }} data-testid="fit-hint">
          {hint}
        </div>
      )}
    </div>
  )
}
