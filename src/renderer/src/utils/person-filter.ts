import type { SelectOption } from 'naive-ui'
import type { PeerView } from '../../../shared/ipc'
import { isNwtGroup, nwtKey, type NwtContact, type NwtPeer } from '../../../shared/nwt'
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
type ContactHit = { peer: Contact; rank: number; id: string; alternateId?: string }

/** 搜索两个身份的姓名、备注和地址，协议标签和打开目标以当前显示的联系人为准。 */
export function contactHits(
  peers: readonly Contact[], query: string, aliases?: ReadonlyMap<Contact, PeerView | NwtPeer>
): ContactHit[] {
  const hits: ContactHit[] = []
  for (const peer of peers) {
    let rank = 'nodeId' in peer ? peerMatchRank(query, peer, peer.remark, peer.ip) : nwtMatchRank(query, peer)
    const alias = aliases?.get(peer)
    if (alias) {
      const other = 'nodeId' in alias ? peerMatchRank(query, alias, alias.remark, alias.ip)
        : personMatchRank(query, [alias.name], [alias.ip, alias.group])
      rank = Math.max(rank, other)
    }
    if (!rank) continue
    // 群成员的姓名命中可找到所在群，但不能把群当成该联系人。
    if ('kind' in peer) rank = 1
    hits.push({ peer, rank, id: conversationId(peer), alternateId: alias && conversationId(alias) })
  }
  return hits
}

function conversationId(peer: Contact): string {
  return 'nodeId' in peer ? 'single:' + peer.nodeId : 'compat:' + nwtKey(peer)
}

/** 只在姓名本身没有命中时补充原昵称或另一个身份的名字。 */
export function matchedContactName(peer: Contact, query: string, alternate?: PeerView | NwtPeer): string {
  if ('kind' in peer) return ''
  const name = 'nodeId' in peer ? peer.remark || peer.nick : peer.name
  if (matchesPerson(query, [name])) return ''
  if ('nodeId' in peer && peer.remark && matchesPerson(query, [peer.nick])) return peer.nick
  if (!alternate) return ''
  const names = 'nodeId' in alternate ? [alternate.remark, alternate.nick] : [alternate.name]
  return names.find(value => value && matchesPerson(query, [value])) ?? ''
}

/** 仅排序聊过的匹配项，再按姓名得分稳定分桶。同名和同地址的不同身份各自保留。 */
export function mergeContactHits(ordinary: ContactHit[], compat: ContactHit[], times: ReadonlyMap<string, number>): Contact[] {
  const recent: { hit: ContactHit; time: number }[] = []
  const rest: ContactHit[] = []
  for (const source of [ordinary, compat]) {
    for (const hit of source) {
      const time = hit.alternateId
        ? Math.max(times.get(hit.id) ?? 0, times.get(hit.alternateId) ?? 0)
        : times.get(hit.id)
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
