import { useEffect, useState } from 'react'
import { fileUrl } from '../api'

const imageCache = new Map<string, HTMLImageElement>()

export function loadImage(rel: string): Promise<HTMLImageElement> {
  const hit = imageCache.get(rel)
  if (hit) return Promise.resolve(hit)
  return new Promise((resolve, reject) => {
    const el = new window.Image()
    el.crossOrigin = 'anonymous'
    el.onload = () => { imageCache.set(rel, el); resolve(el) }
    el.onerror = () => reject(new Error(`Could not load ${rel}`))
    el.src = fileUrl(rel)
  })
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
