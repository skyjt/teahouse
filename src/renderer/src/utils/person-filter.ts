import type { SelectOption } from 'naive-ui'
import type { PeerView } from '../../../shared/ipc'
import { isNwtGroup, nwtKey, type NwtContact } from '../../../shared/nwt'
import { matchesPerson, peerMatchRank, personMatchRank } from '../../../shared/person-search'
import { contactNameKey } from './contact-identity'

/** 按姓名得分稳定分组。提供姓名键时，将一位同分的同名联系人移到首条旁边。 */
export function rankedPeople<T>(
  people: readonly T[],
  rankOf: (person: T) => number,
  nameKey?: (person: T) => string
): T[] {
  // 姓名匹配只有六个正分值，按分值分组可保持原有同分顺序。
  const groups: T[][] = []
  for (const person of people) {
    const rank = rankOf(person)
    if (rank > 0) (groups[rank] ??= []).push(person)
  }
  const top = groups[groups.length - 1]
  if (!top) return []
  if (nameKey && top.length > 2) {
    const name = nameKey(top[0])
    if (name) {
      const index = top.findIndex((person, i) => i > 0 && nameKey(person) === name)
      if (index > 1) top.splice(1, 0, top.splice(index, 1)[0])
    }
  }
  const result: T[] = []
  for (let rank = groups.length - 1; rank > 0; rank--) {
    if (groups[rank]) for (const person of groups[rank]) result.push(person)
  }
  return result
}

export function matchingPeers(peers: readonly PeerView[], query: string): PeerView[] {
  return rankedPeople(peers, peer => peerMatchRank(query, peer, peer.remark, peer.ip))
}

export function nwtMatchRank(query: string, peer: NwtContact): number {
  return isNwtGroup(peer)
    ? personMatchRank(query, peer.members.map(m => m.name), [peer.name, '内网通群 neiwangtong nwt group'])
    : personMatchRank(query, [peer.name], [peer.ip, peer.group,
      peer.client === 'nwt' ? '内网通 neiwangtong nwt' : peer.client === 'unknown' ? '' : 'IP Messenger'])
}

type Contact = PeerView | NwtContact
type ContactHit = { peer: Contact; rank: number; id: string }

/** 各来源按自己的通讯录快照计算匹配分，聊天时间变化不重复拆分姓名。 */
export function contactHits(peers: readonly Contact[], query: string): ContactHit[] {
  const hits: ContactHit[] = []
  for (const peer of peers) {
    if ('nodeId' in peer) {
      const rank = peerMatchRank(query, peer, peer.remark, peer.ip)
      if (rank) hits.push({ peer, rank, id: 'single:' + peer.nodeId })
    } else {
      const rank = nwtMatchRank(query, peer)
      // 群成员的姓名命中可找到所在群，但不能把群当成该联系人。
      if (rank) hits.push({ peer, rank: isNwtGroup(peer) ? 1 : rank, id: 'compat:' + nwtKey(peer) })
    }
  }
  return hits
}

/** 仅排序聊过的匹配项，再按姓名得分稳定分桶。同名和同地址的不同身份各自保留。 */
export function mergeContactHits(ordinary: ContactHit[], compat: ContactHit[], times: ReadonlyMap<string, number>): Contact[] {
  const recent: { hit: ContactHit; time: number }[] = []
  const rest: ContactHit[] = []
  for (const source of [ordinary, compat]) {
    for (const hit of source) {
      const time = times.get(hit.id)
      if (time) recent.push({ hit, time })
      else rest.push(hit)
    }
  }
  recent.sort((a, b) => b.time - a.time)
  const hits = recent.length ? recent.map(row => row.hit).concat(rest) : rest
  const ranked = rankedPeople(hits, hit => hit.rank, hit => contactNameKey(hit.peer))
  return ranked.map(hit => hit.peer)
}

/** 下拉项的离线标记、会话预览等只按原文检索。 */
export function filterPersonOption(query: string, option: SelectOption): boolean {
  const names = Array.isArray(option.personNames) ? option.personNames : []
  return matchesPerson(query, names, typeof option.label === 'string' ? [option.label] : [])
}
