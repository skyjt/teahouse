import type { ForwardTarget, GroupView, PeerView } from '../../../shared/ipc'
import type { NwtPeer } from '../../../shared/nwt'
import { matchesPerson, personMatchRank } from '../../../shared/person-search'
import { contactIdentities, contactNameKey, searchContactDetail, type ContactIdentities } from './contact-identity'
import { rankedPeople } from './person-filter'
import { tr } from './i18n'

export type PickerPerson = PeerView | (NwtPeer & { uid: string })
export interface Recipient {
  id: string
  name: string
  identity: string
  source: PickerPerson | GroupView
}

// 已在群内、暂时离线的同名同事也参与辨认，但不会因此变为可选项。
// 转发使用完整会话键。即使不允许转发给群，也传入空的 forwardGroups。
export function recipientOptions(
  people: readonly PickerPerson[],
  excludedIds: readonly string[] = [],
  forwardGroups?: readonly GroupView[],
  identities: ContactIdentities = contactIdentities(people)
): Recipient[] {
  const excluded = new Set(excludedIds)
  const candidates = people.filter(p => !excluded.has('nodeId' in p ? p.nodeId : p.uid))
  const options: Recipient[] = candidates.map(p => ({
    id: 'nodeId' in p ? (forwardGroups ? 'single:' : '') + p.nodeId : p.uid,
    name: 'nodeId' in p ? p.remark || p.nick : p.name,
    identity: identities.get(p) || '',
    source: p
  }))
  for (const group of forwardGroups ?? []) {
    if (!group.amMember) continue
    options.push({
      id: 'group:' + group.groupId, name: group.name, identity: tr('讨论组'), source: group
    })
  }
  return options
}

export function matchingRecipients(options: Recipient[], query: string): Recipient[] {
  if (!query.trim()) return options
  return rankedPeople(options, ({ source: p }) => {
    if ('groupId' in p) return personMatchRank(query, [], [p.name])
    if (!('nodeId' in p)) return personMatchRank(query, [p.name], [p.group, p.ip])
    // 保留按相邻字段组合检索的用法，如“小明 茶话科技”。
    const fields = [p.remark, p.nick, p.company, p.dept, p.team, p.ip, p.host]
    return personMatchRank(query, [p.remark, p.nick], [fields.filter(Boolean).join(' ')])
  }, row => !row.identity || 'groupId' in row.source ? '' : contactNameKey(row.source))
}

// 只为当前批次生成显示文字。备注遮住昵称时，把实际命中的昵称放到姓名旁。
export function recipientDetail({ source: p, identity, name }: Recipient, query: string) {
  if ('groupId' in p) return { alias: '', detail: identity, full: [name, identity].join(' · ') }
  const native = 'nodeId' in p
  const alias = native && p.remark && !matchesPerson(query, [p.remark]) && matchesPerson(query, [p.nick])
    ? p.nick : ''
  const info = searchContactDetail(p, query, identity)
  const needle = query.trim().toLowerCase()
  const host = native && needle && p.host.toLowerCase().includes(needle) ? p.host : ''
  let detail = info.detail
  if (host && !info.full.toLowerCase().includes(needle) && !matchesPerson(query, [name, alias])) {
    detail = [identity, host].filter(Boolean).join(' · ')
  } else if (detail === p.ip && !identity && !(needle && p.ip.includes(needle))) {
    detail = ''
  }
  const full = [name, native && p.remark && p.nick, info.full, host].filter(Boolean).join(' · ')
  return { alias, detail, full }
}

export function toggleRecipient(selected: string[], id: string, maxPick: number): string[] {
  if (selected.includes(id)) return selected.filter(key => key !== id)
  return selected.length < maxPick ? [...selected, id] : selected
}

export function validRecipients(selected: string[], byId: ReadonlyMap<string, Recipient>, maxPick: number): string[] {
  return [...new Set(selected)].filter(id => byId.has(id)).slice(0, Math.max(0, maxPick))
}

export function forwardTargets(ids: string[]): ForwardTarget[] {
  return ids.map(key => key.startsWith('group:')
    ? { type: 'group', id: key.slice('group:'.length) }
    : { type: 'single', id: key.slice('single:'.length) })
}

/** 以主进程返回的成功会话为准，同 ID 的群和单聊各自结算。 */
export function remainingRecipients(ids: string[], messages: readonly { convId: string }[]): string[] {
  const sent = new Set(messages.map(message => message.convId))
  return ids.filter(id => !sent.has(id))
}
