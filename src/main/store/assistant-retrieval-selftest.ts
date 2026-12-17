import assert from 'node:assert/strict'
import { AssistantContext } from '../services/assistant-context'
import { ConvRepo } from './conv-repo'
import { openMemoryDatabase } from './db'
import { MsgRepo } from './msg-repo'

export function verifyAssistantRetrieval(): void {
  const db = openMemoryDatabase()
  try {
    const convs = new ConvRepo(db), messages = new MsgRepo(db)
    const project = convs.ensureGroup('project'), other = convs.ensureGroup('other')
    const excluded = convs.ensureSingle('excluded')
    const context = new AssistantContext(db, id => id === 'chen' ? '小陈' : '小王', 'self')
    const search = (text: string, convId?: string) =>
      context.search({ id: 'retrieval', task: 'ask', text, convId }, [excluded])
    const today = new Date().setHours(0, 0, 0, 0)
    const msg = { convId: project, kind: 'text', senderId: 'wang', isMine: false, status: 'sent', ts: today } as const

    // 问句和原话没有共同的双字词。把原话和更正都挤出最近 64 条，验证全文检索也能找到它们。
    messages.insert({ ...msg, id: 'yesterday', ts: today - 1, content: '联调时间还没敲定。' })
    messages.insert({ ...msg, id: 'joint', content: '联调安排在周三下午三点。' })
    messages.insert({ ...msg, id: 'change', replyTo: 'joint', content: '更正，改到周四下午四点。' })
    for (let i = 0; i < 70; i++) messages.insert({ ...msg, id: 'noise' + i, content: '会议资料第' + i + '页' })
    messages.insert({ ...msg, id: 'contact', content: '物业对接人换了。' })
    messages.insert({ ...msg, id: 'training', content: '培训定在下周一。' })
    messages.insert({ ...msg, id: 'dinner', content: '聚餐几点出发？' })
    const question = '群里接口对接定在几点？'
    const result = search(question)
    for (const rows of [result.matches, result.candidates]) {
      assert.equal(rows[0]?.msgId, 'joint')
      assert(rows.some(row => row.msgId === 'change' && row.replyTo === 'joint'))
    }

    // 范围同时约束命中、邻居和向量候选，昨天最后一条与今天第一条恰好相邻。
    messages.insert({ ...msg, convId: other, id: 'outside', content: '接口对接定在周五。' })
    messages.insert({ ...msg, convId: excluded, id: 'private', content: '联调改到下个月。' })
    const all = search(question)
    assert(all.matches.some(row => row.msgId === 'outside'))
    assert([...all.matches, ...all.candidates].every(row => row.convId !== excluded))
    assert.deepEqual(search(question, excluded), { matches: [], candidates: [] })
    const scoped = search('今天' + question, project)
    for (const rows of [scoped.matches, scoped.candidates]) {
      assert(rows.some(row => row.msgId === 'joint'))
      assert(rows.every(row => row.convId === project && row.ts >= today))
    }
    const prior = search('昨天' + question, project)
    assert.deepEqual(prior.matches.map(row => row.msgId), ['yesterday'])
    assert.deepEqual(prior.candidates, prior.matches)

    messages.insert({ ...msg, id: 'production', content: '生产环境周五晚上上线。' })
    messages.insert({ ...msg, convId: other, id: 'test', content: '测试环境下午发布。' })
    const release = search('群里正式发布是什么时候？')
    assert.equal(release.matches[0]?.msgId, 'production')
    assert([...release.matches, ...release.candidates].every(row => row.msgId !== 'test'))
    const test = search('群里测试环境什么时候发布？')
    assert.equal(test.matches[0]?.msgId, 'test')
    assert([...test.matches, ...test.candidates].every(row => row.msgId !== 'production'))

    const office = convs.ensureGroup('office')
    messages.insert({ ...msg, convId: office, id: 'stamp', content: '请找行政小王盖章。' })
    assert.equal(search('群里用印要找谁？').matches[0]?.msgId, 'stamp')
    assert.deepEqual(search('“用印”'), { matches: [], candidates: [] })
    assert.deepEqual(search('群里打印机卡纸了吗？').matches, [])
    assert.deepEqual(search('查找橙色雨伞'), { matches: [], candidates: [] })

    // 点名时不能把另一个群的盖章消息带进来。小陈所在群的邻居仍可保留。
    messages.insert({ ...msg, convId: other, senderId: 'chen', id: 'chen', content: '行政的电话我稍后发。' })
    const named = search('群里小陈说用印要找谁？')
    assert(named.matches.some(row => row.msgId === 'chen'))
    assert([...named.matches, ...named.candidates].every(row => row.convId === other))

    const file = { ...msg, convId: convs.ensureGroup('forms'), kind: 'file', content: '' } as const
    messages.insert({ ...file, id: 'form', fileRef: JSON.stringify({ name: '用印申请_v2.xlsx' }) })
    messages.insert({ ...file, convId: office, id: 'similar', fileRef: JSON.stringify({ name: '盖章申请_v2.xlsx' }) })
    const exact = search('“用印申请_v2.xlsx”')
    assert.deepEqual(exact.matches.map(row => row.msgId), ['form'])
    assert.deepEqual(exact.candidates, exact.matches)
    messages.insert({ ...file, id: 'older', fileRef: JSON.stringify({ name: '用印申请_v1.xlsx' }) })
    messages.insert({ ...file, id: 'prefix', fileRef: JSON.stringify({ name: '其他用印申请_v2.xlsx' }) })
    assert.deepEqual(search('谁发过用印申请_v2.xlsx？').matches.map(row => row.msgId), ['form'])
    assert.deepEqual(search('谁发过用印申请_v3.xlsx？'), { matches: [], candidates: [] })
    assert.deepEqual(search('“用印申请_v3.xlsx”'), { matches: [], candidates: [] })

    // 大量旧通知和最近无关的聊天不应把新安排挤出全文候选。附件只有可见名称，没有正文索引。
    const flood = convs.ensureGroup('flood')
    db.transaction(() => {
      for (let i = 0; i < 2100; i++) {
        messages.insert({ ...msg, convId: flood, id: 'old' + i, ts: today - 1, content: '联调安排在周三。' })
      }
      messages.insert({ ...msg, convId: flood, id: 'last', content: '联调改到周五。' })
      messages.insert({ ...msg, convId: excluded, id: 'unrelated', content: '联调改到周六。' })
      for (let i = 0; i < 80; i++) {
        messages.insert({ ...msg, convId: flood, id: 'later' + i, content: '会议材料' + i })
      }
    })()
    const latest = '群里说联调改到几点？'
    assert.equal(search(latest).matches[0]?.msgId, 'last')
    for (const scope of [undefined, flood]) {
      const scoped = search('今天' + latest, scope)
      assert.equal(scoped.matches[0]?.msgId, 'last')
      assert([...scoped.matches, ...scoped.candidates].every(r => r.ts >= today && r.convId !== excluded))
    }
    assert.deepEqual(context.indexedWork(project, [excluded], ['联调']).map(r => r.msgId), ['joint', 'yesterday'])
    assert.deepEqual(context.indexedWork(excluded, [excluded], ['联调']), [])
    assert.deepEqual(search('谁发过用印申请_v2.xlsx？').matches.map(r => r.msgId), ['form'])
    assert.deepEqual(search('谁发过用印申请_v2.xlsx？', flood).matches, [])
    assert.deepEqual(search('昨天谁发过用印申请_v2.xlsx？').matches, [])
    console.log('[db-selftest] PASS —— 助手自然问法检索、改期、范围与精确查找')
  } finally {
    db.close()
  }
}
