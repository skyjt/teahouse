import { createHash } from 'node:crypto'
import { personalStyles, type AssistantHabit, type AssistantHabitRequest, type PersonalStyle } from '../../shared/assistant'
import type { AssistantHabitFile, HabitRecord } from '../store/assistant-references'
import type { AssistantContext } from './assistant-context'
import { sourceOf } from './assistant-progress'
import { fingerprint } from './assistant-references'
import { inferStyle, styleSampleKey } from './assistant-style-rules'

const sampleLimit = 12

// 只读取有明确输入来源的消息，永远不扫描历史补样。按会话重新检查本人、状态和指纹。
function verify(context: AssistantContext, refs: HabitRecord[], limit = sampleLimit) {
  const rows = new Map(context.referenceSources(refs, true).map(row => [row.msgId, row]))
  const groups = new Map<string, { records: HabitRecord[]; keys: Set<string> }>()
  for (const ref of refs) {
    const row = rows.get(ref.msgId)
    if (!row || fingerprint(row) !== ref.fingerprint) continue
    const key = styleSampleKey(row.text)
    if (!key) continue
    const group = groups.get(ref.convId) ?? { records: [] as HabitRecord[], keys: new Set<string>() }
    if (group.records.length >= limit || group.keys.has(key)) continue
    group.keys.add(key)
    group.records.push(ref)
    groups.set(ref.convId, group)
  }
  const items: AssistantHabit[] = []
  const valid: HabitRecord[] = []
  for (const [convId, { records }] of groups) {
    const sources = records.map(record => sourceOf(rows.get(record.msgId)!))
    const suggested = inferStyle(sources.map(source => source.text))
    // 需要当前仍有足够的依据。撤回后不能把旧的确认自动套在以后新收集的原话上。
    const applied = suggested && records.every(r => r.applied === records[0].applied) ? records[0].applied : undefined
    if (!applied) for (const record of records) delete record.applied
    const token = createHash('sha256').update(JSON.stringify(records)).digest('hex')
    items.push({ convId, token, sources, suggested, applied })
    valid.push(...records)
  }
  return { valid, items }
}

export function learnFromSent(file: AssistantHabitFile, context: AssistantContext, ref: HabitRecord): boolean {
  const records = file.read()
  if (records.some(r => r.msgId === ref.msgId)) return false
  const same = records.filter(r => r.convId === ref.convId)
  // 已确认的习惯不悄悄漂移。用户忘记后才开始新一轮收集。
  if (same.some(r => r.applied) && verify(context, same).items[0]?.applied) return false
  // 先去重再截取，重复发送同一句不能挤走另一条例句。
  const { valid } = verify(context, [...same, ref], sampleLimit + 1)
  const latest = valid.sort((a, b) => b.seq - a.seq).slice(0, sampleLimit)
  if (!latest.includes(ref)) return false
  file.save([...latest, ...records.filter(r => r.convId !== ref.convId)])
  return true
}

export function confirmedStyle(file: AssistantHabitFile, context: AssistantContext, convId: string): PersonalStyle | undefined {
  const refs = file.read().filter(r => r.convId === convId)
  if (!refs.some(r => r.applied)) return
  return verify(context, refs).items[0]?.applied
}

export function personalHabits(
  request: AssistantHabitRequest, file: AssistantHabitFile, context: AssistantContext, excluded: Set<string>, learning: boolean
): AssistantHabit[] {
  if (!request || typeof request !== 'object' || !['list', 'apply', 'forget', 'defer', 'clear'].includes(request.action)) {
    throw new Error('parameters')
  }
  if (request.action === 'clear') {
    file.save([])
    return []
  }
  const stored = file.read()
  const hadApplied = stored.filter(r => r.applied).length
  const { valid, items } = verify(context, stored.filter(r => !excluded.has(r.convId)))
  if (request.action === 'list') {
    if (stored.length !== valid.length || hadApplied !== valid.filter(r => r.applied).length) file.save(valid)
    return items
  }
  if (!('convId' in request) || typeof request.convId !== 'string' || typeof request.token !== 'string') throw new Error('parameters')
  const { convId, token } = request
  if (excluded.has(convId)) throw new Error('excluded')
  const current = items.find(item => item.convId === convId)
  if (!current || current.token !== token) throw new Error('stale')
  if (request.action === 'apply') {
    if (!learning) throw new Error('disabled')
    if (!current.suggested) throw new Error('stale')
    if (!personalStyles.includes(request.style)) throw new Error('parameters')
    for (const row of valid) if (row.convId === convId) row.applied = request.style
    file.save(valid)
    return verify(context, valid).items
  }
  if (request.action === 'defer' && current.applied) throw new Error('stale')
  file.save(valid.filter(r => r.convId !== convId))
  return items.filter(item => item.convId !== convId)
}
