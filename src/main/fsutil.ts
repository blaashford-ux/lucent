import { promises as fs } from 'node:fs'
import { dirname, extname, join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'

export async function ensureDir(d: string) {
  await fs.mkdir(d, { recursive: true })
}

/** Write via a temp file and rename, so a crash never leaves a half-written file. */
export async function writeFileAtomic(file: string, data: string | Buffer) {
  await ensureDir(dirname(file))
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, file)
}

export async function exists(p: string) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

/** Returns a path that does not exist yet, so nothing is ever overwritten. */
export async function uniquePath(dir: string, name: string): Promise<string> {
  await ensureDir(dir)
  const ext = extname(name)
  const stem = basename(name, ext)
  let p = join(dir, name)
  for (let i = 2; await exists(p); i++) p = join(dir, `${stem}-${i}${ext}`)
  return p
}

export function safeName(s: string): string {
  const n = s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim()
  return n || 'untitled'
}
