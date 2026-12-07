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
