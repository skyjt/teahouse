import { GROUP_MAX_MEMBERS, LIMITS, MENTION_ALL } from './protocol'

/** UTF-16 offsets into the stored message, bound to a member when it was sent or received. */
export interface GroupMentionLink {
  start: number
  end: number
  memberId: string
}

export function groupMentionLinks(
  text: string, mentions: readonly string[], members: readonly string[], namesOf: (id: string) => readonly string[]
): GroupMentionLink[] {
  const mentioned = new Set(mentions)
  mentioned.delete(MENTION_ALL)
  if (!mentioned.size || !/[@＠]/.test(text)) return []

  // A sender's private remark may be unknown here. Bind only names that identify one actual member.
  const owners = new Map<string, string | null>()
  for (const id of members) {
    for (const name of namesOf(id)) {
      if (!name || /^(所有人|everyone|all|全体)$/iu.test(name)) continue
      if (!owners.has(name)) owners.set(name, id)
      else if (owners.get(name) !== id) owners.set(name, null)
    }
  }
  const names = [...owners.keys()].sort((a, b) => b.length - a.length)
  const links: GroupMentionLink[] = []
  const tokens = /\bhttps?:\/\/[^\s<>"']+|[@＠]/gi
  let match: RegExpExecArray | null
  while (links.length < GROUP_MAX_MEMBERS && (match = tokens.exec(text))) {
    if (match[0].length !== 1 || /[\w.@%+\-/]/.test(text.charAt(match.index - 1))) continue
    const start = tokens.lastIndex
    const name = names.find(n => text.startsWith(n, start) && !/^[\p{L}\p{N}\p{M}_]/u.test(text.slice(start + n.length)))
    if (!name) continue
    const memberId = owners.get(name)
    tokens.lastIndex = start + name.length
    if (memberId && mentioned.has(memberId)) links.push({ start: match.index, end: tokens.lastIndex, memberId })
  }
  return links
}

/** Imported and older history can carry arbitrary metadata. Only apply ordered ranges inside an @ token. */
export function storedMentionLinks(text: string, value: unknown): GroupMentionLink[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > GROUP_MAX_MEMBERS) return
  let previousEnd = 0
  for (const link of value) {
    if (!link || !Number.isSafeInteger(link.start) || !Number.isSafeInteger(link.end) ||
      link.start < previousEnd || link.end <= link.start + 1 || link.end > text.length ||
      link.end - link.start > LIMITS.nick + 1 || !['@', '＠'].includes(text[link.start]) ||
      typeof link.memberId !== 'string' || !link.memberId || link.memberId.length > LIMITS.from || link.memberId === MENTION_ALL) return
    previousEnd = link.end
  }
  return value
}
