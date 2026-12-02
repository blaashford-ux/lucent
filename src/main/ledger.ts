import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { userDataDir } from './paths'
import { ensureDir } from './fsutil'

export interface LedgerEntry {
  ts: number
  project: string
  kind: 'generation' | 'capability-check'
  ref: string
  costUsd: number
  /** Free text for the cost breakdown, for example "top pass 1 of 3". */
  note?: string
}

const file = () => join(userDataDir(), 'ledger.jsonl')

/** Append-only spend ledger across every project, so spend can be totalled by day and by project. */
export async function appendLedger(e: LedgerEntry) {
  await ensureDir(userDataDir())
  await fs.appendFile(file(), JSON.stringify(e) + '\n')
}

export async function readLedger(): Promise<LedgerEntry[]> {
  try {
    return (await fs.readFile(file(), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

const dayKey = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function summarise(entries: LedgerEntry[]) {
  const byDay: Record<string, number> = {}
  const byProject: Record<string, number> = {}
  let total = 0
  for (const e of entries) {
    byDay[dayKey(e.ts)] = (byDay[dayKey(e.ts)] ?? 0) + e.costUsd
    byProject[e.project] = (byProject[e.project] ?? 0) + e.costUsd
    total += e.costUsd
  }
  return { total, byDay, byProject, today: byDay[dayKey(Date.now())] ?? 0 }
}
