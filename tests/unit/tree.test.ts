import { describe, expect, it } from 'vitest'
import { buildTree } from '@core/tree'

const g = (id: string, parentId: string | null, createdAt: number) => ({ id, parentId, createdAt })

describe('buildTree', () => {
  it('nests children under their parent and orders siblings by time', () => {
    const t = buildTree([g('c', 'a', 3), g('a', null, 1), g('b', 'a', 2), g('d', 'b', 4)])
    expect(t.map((n) => `${n.job.id}:${n.depth}`)).toEqual(['a:0', 'b:1', 'd:2', 'c:1'])
    expect(t.map((n) => n.n)).toEqual([1, 2, 3, 4])
  })
  it('treats a missing parent as a root and survives cycles', () => {
    const t = buildTree([g('x', 'gone', 1), g('y', 'z', 2), g('z', 'y', 3)])
    expect(t.map((n) => n.job.id)).toContain('x')
    expect(t.find((n) => n.job.id === 'x')!.depth).toBe(0)
    expect(t.length).toBeLessThanOrEqual(3)
  })
  it('a branch from an earlier version forks the tree', () => {
    const t = buildTree([g('v1', null, 1), g('v2', 'v1', 2), g('v3', 'v1', 3)])
    expect(t.filter((n) => n.depth === 1).map((n) => n.job.id)).toEqual(['v2', 'v3'])
  })
})
