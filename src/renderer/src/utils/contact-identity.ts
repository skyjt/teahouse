import type { PeerView } from '../../../shared/ipc'
import type { NwtContact, NwtPeer } from '../../../shared/nwt'
import { tr } from './i18n'

type Person = PeerView | NwtPeer
export type ContactIdentities = ReadonlyMap<PeerView | NwtContact, string>

/** 标题沿用通讯录的同名标注，仅在组织不足以辨认时直接显示地址。 */
export function chatSubtitle(name: string, peer: Person, identity?: string, pending?: string) {
  const org = organization(peer)
  const label = identity || org
  const state = pending || tr(peer.online ? '在线' : '离线')
  return {
    text: [peer.online && !pending ? '' : state, label === name ? '' : label].filter(Boolean).join(' · '),
    full: [state, peer.ip === name ? '' : peer.ip, org === name ? '' : org].filter(Boolean).join(' · ')
  }
}

export function contactNameKey(peer: PeerView | NwtContact): string {
  if ('kind' in peer) return ''
  return ('nodeId' in peer ? peer.remark || peer.nick : peer.name).trim().toLowerCase()
}

export function organization(peer: Person): string {
  if ('group' in peer) return peer.group.trim()
  return peer.dept.trim() || peer.team.trim() || peer.company.trim()
}

/** 列表只保留有区分度或命中关键词的字段，悬停时仍能核对完整组织和地址。 */
export function searchContactDetail(peer: Person, query: string, identity?: string) {
  const fields = 'group' in peer ? [peer.group] : [peer.company, peer.dept, peer.team]
  const values = [...new Set([...fields, peer.ip].map(value => value.trim()).filter(Boolean))]
  const needle = query.trim().toLowerCase()
  const match = needle && values.find(value => value.toLowerCase().includes(needle))
  const detail = [identity, match && match !== identity ? match : ''].filter(Boolean).join(' · ')
  return { detail: detail || organization(peer) || peer.ip, full: values.join(' · ') }
}

// 与原昵称并排时约能放下 8 个汉字或 16 个半角字符，仅比较这段可见前缀。
function organizationKey(label: string): string {
  let key = ''
  let width = 0
  for (const char of label.toLowerCase()) {
    width += char.charCodeAt(0) < 128 ? 1 : 2
    if (width > 16) break
    key += char
  }
  return key
}

/** 仅标注同名联系人。不同来源的同名同事也要比较，部门或分组难以区分时改用 IP。 */
export function contactIdentities(peers: readonly (PeerView | NwtContact)[]): Map<PeerView | NwtContact, string> {
  const names = new Map<string, Person[]>()
  for (const peer of peers) {
    if ('kind' in peer) continue
    const name = contactNameKey(peer)
    const group = names.get(name)
    if (group) group.push(peer)
    else names.set(name, [peer])
  }

  const identities = new Map<PeerView | NwtContact, string>()
  for (const group of names.values()) {
    if (group.length < 2) continue
    const counts = new Map<string, number>()
    for (const peer of group) {
      const key = organizationKey(organization(peer))
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    for (const peer of group) {
      const label = organization(peer)
      identities.set(peer, label && counts.get(organizationKey(label)) === 1 ? label : peer.ip || label)
    }
  }
  return identities
}
