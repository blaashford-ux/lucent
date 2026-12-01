import { useEffect, useState, useSyncExternalStore } from 'react'
import { fileUrl } from '../api'

const imageCache = new Map<string, HTMLImageElement>()

/** Image files that could not be loaded, so the canvas can say so instead of silently showing nothing. */
const missing = new Set<string>()
const listeners = new Set<() => void>()
let snapshot = ''
function notify() { snapshot = [...missing].sort().join('|'); listeners.forEach((l) => l()) }
export const clearMissing = () => { missing.clear(); notify() }
export function useMissingFiles(): string[] {
  const s = useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn) }, () => snapshot)
  return s ? s.split('|') : []
}

export function loadImage(rel: string): Promise<HTMLImageElement> {
  const hit = imageCache.get(rel)
  if (hit) return Promise.resolve(hit)
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new window.Image()
    el.crossOrigin = 'anonymous'
    el.onload = () => { imageCache.set(rel, el); resolve(el) }
    el.onerror = () => { missing.add(rel); notify(); reject(new Error(`Could not load ${rel}`)) }
    el.src = fileUrl(rel)
  })
  p.catch(() => undefined) // callers handle failure; this keeps a missing file from also raising an unhandled rejection
  return p
}

export function useImg(rel: string | undefined): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(rel ? (imageCache.get(rel) ?? null) : null)
  useEffect(() => {
    if (!rel) return setImg(null)
    let alive = true
    loadImage(rel).then((el) => alive && setImg(el), () => alive && setImg(null))
    return () => { alive = false }
  }, [rel])
  return img
}


/** Synchronous lookup for an image that is already loaded. */
export const cachedImage = (rel: string) => imageCache.get(rel) ?? null
export const rememberImage = (rel: string, el: HTMLImageElement) => imageCache.set(rel, el)
