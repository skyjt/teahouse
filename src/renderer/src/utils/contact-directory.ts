import type { PeerView } from '../../../shared/ipc'

export interface ContactBranch {
  key: string
  label: string
  level: number
  online: number
  total: number
  peers: PeerView[]
  groups: ContactBranch[]
}

interface Bucket {
  node: ContactBranch
  children: Map<string, Bucket>
}

export function buildContactDirectory(
  peers: readonly PeerView[],
  locale: string,
  ungrouped: string
): ContactBranch[] {
  const roots = new Map<string, Bucket>()
  for (const peer of peers) {
    const path = [peer.company || '']
    if (peer.company && peer.dept) {
      path.push(peer.dept)
      if (peer.team) path.push(peer.team)
    }
    let siblings = roots
    for (const [level, name] of path.entries()) {
      let bucket = siblings.get(name)
      if (!bucket) {
        bucket = {
          node: {
            key: JSON.stringify(path.slice(0, level + 1)),
            label: name || ungrouped,
            level,
            online: 0,
            total: 0,
            peers: [],
            groups: []
          },
          children: new Map()
        }
        siblings.set(name, bucket)
      }
      bucket.node.total++
      if (peer.online) bucket.node.online++
      if (level === path.length - 1) bucket.node.peers.push(peer)
      siblings = bucket.children
    }
  }
  const finish = (siblings: Map<string, Bucket>): ContactBranch[] => [...siblings.entries()]
    .sort(([a], [b]) => (a === b ? 0 : !a ? 1 : !b ? -1 : a.localeCompare(b, locale)))
    .map(([, bucket]) => {
      bucket.node.groups = finish(bucket.children)
      return bucket.node
    })
  return finish(roots)
}

export type DirectoryRow =
  | { kind: 'group'; key: string; branch: ContactBranch; expanded: boolean }
  | { kind: 'peer'; key: string; branch: ContactBranch; peer: PeerView }
  | { kind: 'more'; key: string; branch: ContactBranch; remaining: number }

export function directoryRows(
  roots: readonly ContactBranch[],
  collapsed: ReadonlySet<string>,
  limits: ReadonlyMap<string, number>,
  batchSize: number
): DirectoryRow[] {
  const rows: DirectoryRow[] = []
  function visit(branch: ContactBranch): void {
    const expanded = !collapsed.has(branch.key)
    rows.push({ kind: 'group', key: 'group:' + branch.key, branch, expanded })
    if (!expanded) return
    const count = Math.min(limits.get(branch.key) ?? batchSize, branch.peers.length)
    for (let i = 0; i < count; i++) {
      const peer = branch.peers[i]
      rows.push({ kind: 'peer', key: 'peer:' + peer.nodeId, branch, peer })
    }
    const remaining = branch.peers.length - count
    if (remaining) rows.push({ kind: 'more', key: 'more:' + branch.key, branch, remaining })
    branch.groups.forEach(visit)
  }
  roots.forEach(visit)
  return rows
}
