import assert from 'node:assert/strict'
import { AssistantContext } from '../services/assistant-context'
import { mergeMatches } from '../services/assistant-tasks'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

export function verifyAssistantSemanticFixes(): void {
  const db = openMemoryDatabase()
  try {
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const dev = convs.ensureGroup('dev'), ops = convs.ensureGroup('ops'), hidden = convs.ensureGroup('hidden')
    const lin = convs.ensureSingle('lin'), li = convs.ensureSingle('li')
    const names: Record<string, string> = { lin: '林晓', twin: '林晓', li: '李航' }
    const context = new AssistantContext(db, id => names[id] || '', 'self')
    const group = db.prepare('INSERT INTO groups(group_id, name, rev) VALUES(?, ?, 1)')
    group.run('dev', '研发群')
    group.run('ops', '运营群')
    group.run('hidden', '安保群')
    const today = new Date().setHours(0, 0, 0, 0)
    const base = { kind: 'text', status: 'sent', ts: today - 5, convId: dev, senderId: 'lin', isMine: false } as const
    const request = (text: string, convId?: string) => ({ id: 'ask', task: 'ask' as const, text, convId })
    const search = (question: string, query: string, semantic = true, convId?: string) =>
      context.search(request(query, convId), [hidden], undefined, undefined, question, semantic)
    const empty = { matches: [], candidates: [] }
    const gate = '外来人员的临时门禁权限已激活，有效期到本周日。'
    messages.insert({ ...base, id: 'gate', content: gate })
    messages.insert({ ...base, id: 'change', ts: today - 2, replyTo: 'gate', content: '更正，有效期到周五。' })
    messages.insert({ ...base, id: 'later', ts: today, replyTo: 'gate', content: '更正，暂停。' })
    messages.insert({ ...base, id: 'daytrip', content: '秋游安排去海边徒步。' })
    messages.insert({ ...base, id: 'stamp', content: '正本已经盖好公章。' })
    messages.insert({ ...base, id: 'hidden', convId: hidden, content: gate })
    messages.insert({ ...base, id: 'private', convId: lin, content: gate })
    messages.insert({ ...base, id: 'recalled', content: gate })
    messages.recall('recalled')
    messages.insert({ ...base, id: 'failed', status: 'failed', content: gate })
    messages.insert({ ...base, id: 'wrong', convId: ops, content: '访客刷卡就餐要登记。' })
    messages.insert({ ...base, id: 'login', content: '访客账号的登录权限已开通。' })
    for (let i = 0; i < 112; i++) {
      messages.insert({ ...base, id: 'noise' + i, content: '午餐拼单还剩' + (i % 6) + '分钟。' })
    }

    // 工具可能只保留两字。即使关闭向量服务，同义词也能在原问题的会话和日期范围内查旧消息。
    const question = '昨天访客能刷卡进楼吗，看看群聊里怎么说的？'
    for (const query of ['访客 刷卡 进楼', '访客', '门禁', question]) {
      for (const semantic of [false, true]) {
        const result = search(question, query, semantic)
        assert.deepEqual(result.matches.map(row => row.msgId), ['gate', 'change'])
        assert.deepEqual(result.candidates, result.matches)
      }
    }
    assert.equal(search('同事说用印办完了吗？', '用印', false).matches[0]?.msgId, 'stamp')
    assert.deepEqual(search('昨天群里的“用印”', '公章'), empty)
    assert.deepEqual(search('帮我查群聊，谁发过用印单V3.xlsx？', '用印单V3.xlsx'), empty)
    assert.deepEqual(search('安保群里的访客能进楼吗？', '访客'), empty)
    assert.deepEqual(search(question, '访客', true, hidden), empty)
    assert.deepEqual(search(question, '访客', true, lin), empty)
    assert.deepEqual(search(question, '   ', true, dev), empty)
    assert.deepEqual(search(question, '？', true, dev), empty)
    assert.deepEqual(search(question, '群聊', true, dev), empty)
    assert.deepEqual(search('   ', '访客', true, dev), empty)

    // 词表外的说法只送有限候选给向量排序。用确定向量验证旧记录在合并后才成为回答依据。
    const trip = '昨天研发群里的团建去哪儿？'
    assert.deepEqual(search(trip, '团建', false), empty)
    const { matches, candidates } = search(trip, '团建')
    assert.deepEqual(matches, [])
    assert(candidates.length <= 16 && candidates.some(row => row.msgId === 'daytrip'))
    assert(candidates.every(row => row.convId === dev && row.ts < today && !['recalled', 'failed'].includes(row.msgId)))
    const vectors = [[1, 0], ...candidates.map(row => row.msgId === 'daytrip' ? [1, 0] : [0, 1])]
    const merged = context.completeMatches(request('团建'), matches, mergeMatches(matches, candidates, vectors), undefined, trip)
    assert.deepEqual(merged.map(row => row.msgId), ['daytrip'])

    // 同名群成员、被提及的人、收发方向都不能因工具删掉限定词而混淆。
    messages.insert({ ...base, id: 'twin', convId: ops, senderId: 'twin', content: '门牌号码 311。' })
    messages.insert({ ...base, id: 'mention', senderId: 'li', content: '林晓说门牌号码 312。' })
    messages.insert({ ...base, id: 'author', content: '门牌号码 313。' })
    assert.deepEqual(search('研发群里林晓说的门牌号码是多少？', '门牌号码').matches.map(r => r.msgId), ['author'])
    messages.insert({ ...base, id: 'incoming', convId: lin, content: '快递单号 123。' })
    const mine = { ...base, senderId: 'self', isMine: true }
    messages.insert({ ...mine, id: 'sent', convId: lin, content: '快递单号 456。' })
    messages.insert({ ...mine, id: 'unrelated', convId: lin, content: '我发一张聚会照片。' })
    messages.insert({ ...mine, id: 'other', convId: li, content: '快递单号 789。' })
    const sentQuestion = '昨天我发给林晓的快递单号是什么？'
    for (const query of ['快递单号', '林晓 快递', '林晓']) {
      const sent = search(sentQuestion, query)
      assert.deepEqual(sent.matches.map(r => r.msgId), ['sent'])
      assert.deepEqual(sent.candidates, sent.matches)
      assert.deepEqual(context.search(request(query), [lin], undefined, undefined, sentQuestion), empty)
    }
    assert.deepEqual(search('昨天林晓给我发的快递单号是什么？', '快递单号').matches.map(r => r.msgId), ['incoming'])
    console.log('[db-selftest] PASS —— 助手同义查找、较早语义候选、原问和隐私范围')
  } finally {
    db.close()
  }
}
