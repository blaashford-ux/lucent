/** Version tree: each generation sits under the generation it continued from. */
export interface TreeItem {
  id: string
  parentId: string | null
  createdAt: number
}

export interface TreeNode<T extends TreeItem> {
  job: T
  depth: number
  /** 1-based order in the displayed tree. */
  n: number
}

export function buildTree<T extends TreeItem>(jobs: T[]): TreeNode<T>[] {
  const byId = new Map(jobs.map((j) => [j.id, j]))
  const kids = new Map<string | null, T[]>()
  for (const j of jobs) {
    const parent = j.parentId && byId.has(j.parentId) && j.parentId !== j.id ? j.parentId : null
    kids.set(parent, [...(kids.get(parent) ?? []), j])
  }
  const out: TreeNode<T>[] = []
  const seen = new Set<string>()
  let n = 0
  const walk = (id: string | null, depth: number) => {
    for (const j of (kids.get(id) ?? []).sort((a, b) => a.createdAt - b.createdAt)) {
      if (seen.has(j.id)) continue
      seen.add(j.id)
      out.push({ job: j, depth, n: ++n })
      walk(j.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}
