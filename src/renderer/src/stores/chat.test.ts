import { createPinia, setActivePinia } from 'pinia'
import { computed, ref, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversationView, MessageView } from '../../../shared/ipc'
import { useChatStore } from './chat'
import { usePendingAttachments } from '../utils/pending-attachments'

function msg(id: string, convId = 'single:node-bob', seq = 1): MessageView {
  return {
    id,
    convId,
    senderId: 'node-self',
    isMine: true,
    kind: 'image',
    text: '[图片]',
    ts: Date.now(),
    seq,
    status: 'sending'
  }
}

function conv(id = 'single:node-bob'): ConversationView {
  return {
    id,
    type: id.startsWith('group:') ? 'group' : 'single',
    peerId: id.startsWith('group:') ? id.slice(6) : id.slice(7),
    unread: 0,
    lastTs: Date.now(),
    preview: '',
    pinned: false,
    muted: false,
    mentioned: false
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('普通会话内存草稿', () => {
  const id = 'single:node-bob'
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  function edit(key = id) {
    const draft = ref(''), replyToId = ref<string | null>(null)
    const attachments = usePendingAttachments()
    const save = useChatStore().drafts.bind(key, { draft, replyToId, attachments })
    return { draft, replyToId, attachments, close() { save(); attachments.clear() } }
  }

  it('列表只订阅本会话草稿有无，重新挂载、连续输入和其他会话不触发额外更新', () => {
    const store = useChatStore()
    const action = vi.fn()
    store.$onAction(action)
    const render = vi.fn(() => store.hasDraft(id))
    const badge = computed(render)
    const editor = edit()
    editor.draft.value = '  \n'
    expect(badge.value).toBe(false)
    editor.replyToId.value = 'quote'
    expect(badge.value).toBe(true)
    editor.close()
    const other = edit('group:other')
    other.draft.value = '无关的草稿'
    other.close()
    const back = edit()
    expect(back.replyToId.value).toBe('quote')
    expect(back.draft.value).toBe('  \n')
    for (let i = 0; i < 100; i++) {
      back.draft.value += '字'
      expect(badge.value).toBe(true)
    }
    back.replyToId.value = null
    back.attachments.add(null, '资料.pdf', '/资料.pdf', 100)
    back.draft.value = ''
    expect(badge.value).toBe(true)
    expect(render).toHaveBeenCalledTimes(2)
    back.attachments.clear()
    expect(badge.value).toBe(false)
    expect(render).toHaveBeenCalledTimes(3)
    expect(store.hasDraft('group:other')).toBe(true)
    expect(action).not.toHaveBeenCalled()
    expect(JSON.stringify(store.$state)).not.toContain('无关的草稿')
    back.close()
  })

  it.each([false, true])('切走后发送失败，只有实际删除才作废原会话（已撤销 %s）', async undo => {
    const pending = deferred<MessageView | null>()
    const sendText = vi.fn(() => pending.promise)
    vi.stubGlobal('window', { pantry: { sendText, removeConversation: vi.fn() } })
    const store = useChatStore()
    store.convs = [conv(id)]
    store.activeConvId = id
    const editor = edit()
    const sending = store.drafts.sendText(id, { text: '原文' }, () => store.send('原文'))
    editor.draft.value = '补充'
    editor.close()
    store.requestRemoveConversation(id, 'Bob')
    if (undo) store.undoRemoveConversation()
    else await store.commitRemoval()
    expect(store.hasDraft(id)).toBe(undo)
    const back = edit()
    if (!undo) back.draft.value = '重新建立的会话'
    pending.resolve(null)
    await expect(sending).resolves.toBe(false)
    expect(sendText.mock.calls).toEqual([['node-bob', '原文', undefined, undefined]])
    expect(back.draft.value).toBe(undo ? '原文\n补充' : '重新建立的会话')
    back.close()
  })

  it('仅普通手输向单聊和讨论组传递学习版本，保留其他发送的原参数', async () => {
    const store = useChatStore()
    const group = 'group:team'
    store.convs = [conv(id), conv(group)]
    const sendText = vi.fn().mockResolvedValue(null)
    const sendGroupText = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('window', { pantry: { sendText, sendGroupText } })
    store.activeConvId = id
    await store.send('手输', [], undefined, undefined, 0)
    await store.send('引用', [], 'quote', undefined, 1)
    await store.send('格式', [], undefined, 'markdown', 1)
    expect(sendText.mock.calls).toEqual([
      ['node-bob', '手输', undefined, undefined, 0], ['node-bob', '引用', 'quote', undefined],
      ['node-bob', '格式', undefined, 'markdown']
    ])
    store.activeConvId = group
    await store.send('手输', [], undefined, undefined, 5)
    await store.send('@Alice', ['alice'], undefined, undefined, 5)
    await store.send('普通')
    expect(sendGroupText.mock.calls).toEqual([
      ['team', '手输', [], undefined, undefined, 5], ['team', '@Alice', ['alice'], undefined, undefined],
      ['team', '普通', [], undefined, undefined]
    ])
  })

  it('格式化草稿连续编辑只更新一次列表标记，发送给原会话并保留普通草稿', async () => {
    const store = useChatStore()
    store.convs = [conv(id)]
    store.activeConvId = id
    const render = vi.fn(() => store.hasDraft(id))
    const badge = computed(render)
    expect(badge.value).toBe(false)
    for (let n = 1; n <= 50; n++) {
      store.drafts.setFormatted(id, '# ' + n)
      expect(badge.value).toBe(true)
    }
    expect(render).toHaveBeenCalledTimes(2)
    const editor = edit()
    editor.draft.value = '普通草稿'
    const sendText = vi.fn(async () => msg('sent', id, 1))
    vi.stubGlobal('window', { pantry: { sendText } })
    expect(await store.send(store.drafts.getFormatted(id), [], undefined, 'markdown')).toBe(true)
    expect(sendText).toHaveBeenCalledWith('node-bob', '# 50', undefined, 'markdown')
    store.drafts.setFormatted(id, '')
    expect(editor.draft.value).toBe('普通草稿')
    expect(badge.value).toBe(true)
    editor.close()
  })

  it.each([true, false])('原会话在后台收到首个附件的提交结果（成功 %s）', async sent => {
    const store = useChatStore()
    const editor = edit()
    const pending = deferred<boolean>()
    editor.attachments.add(null, '1.pdf', '/1.pdf')
    const sending = editor.attachments.send(() => pending.promise)
    editor.close()
    pending.resolve(sent)
    await sending
    expect(store.hasDraft(id)).toBe(!sent)
    const back = edit()
    expect(back.attachments.items.value).toHaveLength(sent ? 0 : 1)
    expect(back.attachments.busy.value).toBe(false)
    back.close()
  })

  it.each([true, false])('在途附件切走再切回，结果只作用于原项（成功 %s）', async sent => {
    const editor = edit()
    const pending = deferred<boolean>()
    const submit = vi.fn(() => pending.promise)
    editor.attachments.add(null, '同名.pdf', '/1.pdf')
    editor.attachments.add(null, '同名.pdf', '/2.pdf')
    const sending = editor.attachments.send(submit)
    editor.close()
    const back = edit()
    back.attachments.add(null, '同名.pdf', '/3.pdf')
    expect(back.attachments.busy.value).toBe(true)
    await back.attachments.send(submit)
    pending.resolve(sent)
    await sending
    expect(submit).toHaveBeenCalledTimes(1)
    expect(back.attachments.items.value.map(item => item.path))
      .toEqual(sent ? ['/2.pdf', '/3.pdf'] : ['/1.pdf', '/2.pdf', '/3.pdf'])
    expect(back.attachments.busy.value).toBe(false)
    expect(back.attachments.failed.value).toBe(!sent)
    back.close()
  })
})

describe('引用消息索引与进行中读取去重', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it.each([50, 300, 1000])('%s 条缓存按 ID 读取，保持所属会话隔离', (count) => {
    const store = useChatStore()
    store.setConversationMessages('group:a', Array.from({ length: count }, (_, i) => msg(`m${i}`, 'group:a', i)))
    store.setConversationMessages('group:b', [msg('other', 'group:b')])
    const find = vi.spyOn(store.messages['group:a'], 'find')
    expect(store.getCachedMessage('group:a', `m${count - 1}`)?.seq).toBe(count - 1)
    expect(store.getCachedMessage('group:a', 'other')).toBeUndefined()
    expect(store.getCachedMessage('group:b', 'm0')).toBeUndefined()
    expect(find).not.toHaveBeenCalled()
  })

  it('引用订阅跟随追加、撤回、同数组重建、重载与裁剪，其他 ID 更新不触发重算', () => {
    const store = useChatStore()
    store.setConversationMessages('group:a', [])
    const read = vi.fn(() => {
      const target = store.getCachedMessage('group:a', 'target')
      return target ? `${target.text}:${target.status}` : '缺失'
    })
    const summary = computed(read)
    const changes: string[] = []
    const stop = watch(summary, (next) => changes.push(next), { immediate: true, flush: 'sync' })
    store.appendConversationMessage('group:a', msg('other', 'group:a'))
    expect(read).toHaveBeenCalledTimes(1)
    store.appendConversationMessage('group:a', msg('target', 'group:a'))
    store.updateConversationMessageStatus('group:a', 'target', 'recalled')
    store.setConversationMessages('group:a', store.messages['group:a'])
    store.updateConversationMessageStatus('group:a', 'target', 'sent')
    store.setConversationMessages('group:a', [{ ...msg('target', 'group:a'), text: '重新加载' }])
    store.trimConversationHead('group:a', 0)
    store.prependEarlierMessages('group:a', [msg('target', 'group:a')])
    expect(changes).toEqual(['缺失', '[图片]:sending', '[图片]:recalled', '[图片]:sent', '重新加载:sending', '缺失', '[图片]:sending'])
    stop()
  })

  it('50 个相同页外目标合并成一次读取，结束后重新读取最新值', async () => {
    const pending = deferred<MessageView | null>()
    const source = msg('source', 'group:a')
    const getMessageById = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ...source, status: 'recalled' })
    vi.stubGlobal('window', { pantry: { getMessageById } })
    const store = useChatStore()
    const reads = Array.from({ length: 50 }, () => store.getMessageById('source'))
    expect(getMessageById).toHaveBeenCalledTimes(1)
    pending.resolve(source)
    const results = await Promise.all(reads)
    expect(results.every((value) => value === source)).toBe(true)
    expect((await store.getMessageById('source'))?.status).toBe('recalled')
    expect(getMessageById).toHaveBeenCalledTimes(2)
  })

  it('不同目标独立读取，失败与缺失均释放并允许重试', async () => {
    const getMessageById = vi.fn()
      .mockRejectedValueOnce(new Error('临时失败'))
      .mockResolvedValueOnce(null)
      .mockResolvedValue(msg('a'))
    vi.stubGlobal('window', { pantry: { getMessageById } })
    const store = useChatStore()
    expect(await Promise.all([store.getMessageById('a'), store.getMessageById('b')])).toEqual([null, null])
    await store.getMessageById('a')
    await store.getMessageById('b')
    expect(getMessageById.mock.calls).toEqual([['a'], ['b'], ['a'], ['b']])
  })
})

describe('闲置会话缓存边界', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.stubGlobal('window', { pantry: {
      pageMessages: vi.fn(async (id: string) => Array.from({ length: 50 }, (_, i) => msg(`${id}-${i}`, id, i + 1))),
      markRead: vi.fn().mockResolvedValue(undefined),
      getMessageContext: vi.fn(async (id: string, seq: number) => [msg('target', id, seq)])
    } })
  })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('100 会话只保留最近 10 个闲置快照，淘汰后最新页和指定历史仍可加载', async () => {
    const store = useChatStore()
    for (let i = 0; i < 100; i++) await store.openConv(`group:${i}`)
    expect(Object.keys(store.messages)).toHaveLength(11)
    expect(store.getCachedMessage('group:0', 'group:0-0')).toBeUndefined()
    expect(store.messages['group:89']).toHaveLength(50)
    await store.openConv('group:0')
    expect(window.pantry.pageMessages).toHaveBeenLastCalledWith('group:0', null, 50)
    expect(store.messages['group:0']).toHaveLength(50)
    expect(store.openScrollMode).toBe('latest')
    store.convs = [conv('group:1')]
    await store.jumpToMessage('group:1', 500, 'target')
    expect(store.getCachedMessage('group:1', 'target')?.seq).toBe(500)
    expect(store.highlightId).toBe('target')
    expect(store.openScrollMode).toBe('target')
  })

  it('闲置消息总量受限，当前历史和移除撤回项保持完整，外部引用仍可转发', async () => {
    const store = useChatStore()
    store.activeConvId = 'group:active'
    store.setConversationMessages('group:active', Array.from({ length: 5000 }, (_, i) => msg(`a${i}`, 'group:active', i)))
    store.requestRemoveConversation('group:active', '待撤回')
    const source = store.messages['group:active'][0]
    await store.openConv('group:reading')
    store.setConversationMessages('group:reading', Array.from({ length: 5000 }, (_, i) => msg(`r${i}`, 'group:reading', i)))
    store.viewingHistory = true
    for (let i = 0; i < 10; i++) {
      store.setConversationMessages(`group:idle${i}`, Array.from({ length: 1000 }, (_, j) => msg(`${i}-${j}`, `group:idle${i}`, j)))
    }
    expect(Object.keys(store.messages)).toHaveLength(5)
    expect(store.messages['group:active']).toHaveLength(5000)
    expect(store.activeMessages).toHaveLength(5000)
    expect(store.viewingHistory).toBe(true)
    store.undoRemoveConversation()
    store.pruneInactiveMessages()
    expect(store.messages['group:active']).toBeUndefined()
    expect(source.id).toBe('a0')
    const forwardMessage = vi.fn().mockResolvedValue({ messages: [], failed: [] })
    window.pantry.forwardMessage = forwardMessage
    await store.forward(source.id, [{ type: 'group', id: 'target' }])
    expect(forwardMessage).toHaveBeenCalledWith('a0', [{ type: 'group', id: 'target' }])
  })

  it('离开且淘汰后，迟到分页不能复活缓存或改变当前视图', async () => {
    const store = useChatStore()
    await store.openConv('group:old')
    const earlier = deferred<MessageView[]>()
    vi.mocked(window.pantry.pageMessages).mockReturnValueOnce(earlier.promise)
    const loading = store.loadEarlier()
    for (let i = 0; i < 12; i++) await store.openConv(`group:${i}`)
    earlier.resolve([msg('stale', 'group:old')])
    expect(await loading).toBe(0)
    expect(store.messages['group:old']).toBeUndefined()
    expect(store.activeConvId).toBe('group:11')
    expect(store.activeMessages).toHaveLength(50)
  })
})

describe('搜索定位后发送消息', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

  async function locate(id: string) {
    const rows = Array.from({ length: 501 }, (_, i) => ({
      ...msg(`m${i + 1}`, id, i + 1), kind: 'text' as const, text: String(i + 1), ts: i + 1
    }))
    const sent = rows[500]
    const page = deferred<MessageView[]>()
    const pageMessages = vi.fn(() => page.promise)
    vi.stubGlobal('window', { pantry: {
      getMessageContext: vi.fn(async () => rows.slice(74, 125)),
      sendText: vi.fn(async () => sent),
      sendGroupText: vi.fn(async () => sent),
      pageMessages
    } })
    const store = useChatStore()
    store.activeConvId = id
    store.convs = [{ ...conv(id), lastTs: 500 }]
    await store.jumpToMessage(id, 100, 'm100')
    expect(store.viewingHistory).toBe(true)
    return { store, pageMessages, page, sent, latest: rows.slice(-50) }
  }

  it.each(['single:node-bob', 'group:team'])('%s 发言后恢复连续最新页，保留读取中的新消息和状态', async (id) => {
    const { store, pageMessages, page, latest, sent } = await locate(id)
    const sending = store.send('501')
    await Promise.resolve()
    expect(pageMessages).toHaveBeenCalledWith(id, null, 50)
    expect(store.activeMessages.at(-1)?.seq).toBe(125)
    store.appendConversationMessage(id, { ...msg('m502', id, 502), isMine: false })
    store.updateConversationMessageStatus(id, sent.id, 'sent')
    page.resolve(latest)
    await expect(sending).resolves.toBe(true)
    expect(store.activeMessages.map(m => m.seq)).toEqual(Array.from({ length: 51 }, (_, i) => i + 452))
    expect(store.getCachedMessage(id, 'm501')?.status).toBe('sent')
    expect(store.viewingHistory).toBe(false)
    expect(store.highlightId).toBeNull()
    expect(store.openScrollMode).toBe('latest')
  })

  it('连续发送的图片和文件按序合入正在读取的最新页，去除重复回显', async () => {
    const id = 'group:team'
    const { store, page, latest, pageMessages } = await locate(id)
    const image = msg('m501', id, 501)
    const file = { ...msg('m502', id, 502), kind: 'file' as const }
    const first = store.pushOwn(image)
    const second = store.pushOwn(file)
    page.resolve([...latest.slice(0, -1), image])
    await Promise.all([first, second])
    expect(pageMessages).toHaveBeenCalledTimes(1)
    expect(store.activeMessages.slice(-3).map(m => m.id)).toEqual(['m500', 'm501', 'm502'])
  })

  it('切换会话后迟到的发送刷新不抢焦点', async () => {
    const { store, page, latest, sent } = await locate('group:team')
    const sending = store.pushOwn(sent)
    const other = msg('new', 'group:other')
    vi.mocked(window.pantry.pageMessages).mockResolvedValueOnce([other])
    await store.openConv(other.convId)
    const run = store.openScrollRun
    page.resolve(latest)
    await sending
    expect(store.activeConvId).toBe(other.convId)
    expect(store.activeMessages).toEqual([other])
    expect(store.openScrollRun).toBe(run)
  })

  it('消息发送和最新页读取迟到时，保留用户随后选择的同会话搜索结果', async () => {
    const id = 'group:team'
    const { store, page, pageMessages, latest, sent } = await locate(id)
    const file = deferred<MessageView>()
    window.pantry.offerGroupFiles = vi.fn(() => file.promise)
    const sendingFile = store.sendFilePaths(['/tmp/example.txt'])
    const sendingText = store.pushOwn(sent)
    const next = msg('m300', id, 300)
    vi.mocked(window.pantry.getMessageContext).mockResolvedValueOnce([next])
    await store.jumpToMessage(id, 300, next.id)
    file.resolve({ ...msg('m502', id, 502), kind: 'file' })
    page.resolve(latest)
    await Promise.all([sendingText, sendingFile])
    expect(pageMessages).toHaveBeenCalledTimes(1)
    expect(store.activeMessages).toEqual([next])
    expect(store.highlightId).toBe(next.id)
    expect(store.openScrollMode).toBe('target')
  })

  it('同一毫秒的历史时间戳也不代表最新页，转发到当前聊天应重新读取', async () => {
    const id = 'group:team'
    const { store, page, pageMessages, latest, sent } = await locate(id)
    store.convs[0].lastTs = 125
    await store.jumpToMessage(id, 100, 'm100')
    window.pantry.forwardMessage = vi.fn().mockResolvedValue({ messages: [sent], ok: 1, total: 1 })
    page.resolve(latest)
    await store.forward('m100', [{ type: 'group', id: 'team' }])
    expect(pageMessages).toHaveBeenCalledWith(id, null, 50)
    expect(store.activeMessages).toEqual(latest)
  })

  it('最新页读取失败不把已发出的消息当作失败，也不把历史片段拼到新消息前面', async () => {
    const { store, pageMessages, latest } = await locate('group:team')
    pageMessages.mockRejectedValueOnce(new Error('busy'))
    await expect(store.send('501')).resolves.toBe(true)
    expect(store.viewingHistory).toBe(true)
    expect(store.activeMessages.at(-1)?.seq).toBe(125)
    vi.mocked(window.pantry.pageMessages).mockResolvedValueOnce(latest)
    await store.backToLatest()
    expect(store.activeMessages).toEqual(latest)
  })
})

describe('chat store 自己发送后的滚动意图', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('当前会话追加自己发送的媒体消息后请求定位到最新', async () => {
    const store = useChatStore()
    store.activeConvId = 'single:node-bob'
    store.viewingHistory = true
    store.messages['single:node-bob'] = []
    vi.stubGlobal('window', { pantry: { pageMessages: vi.fn().mockResolvedValue([]) } })

    await expect(store.pushOwn(msg('img-1'))).resolves.toBe(true)

    expect(store.messages['single:node-bob'].map((item) => item.id)).toEqual(['img-1'])
    expect(store.viewingHistory).toBe(false)
    expect(store.openScrollMode).toBe('latest')
    expect(store.openScrollRun).toBe(1)
  })

  it('非当前会话的自己消息不抢当前滚动位置', async () => {
    const store = useChatStore()
    store.activeConvId = 'single:node-alice'
    store.messages['single:node-bob'] = []

    await expect(store.pushOwn(msg('img-2'))).resolves.toBe(true)

    expect(store.openScrollRun).toBe(0)
  })

  it('群聊发送收藏表情时携带群目标并追加本地消息', async () => {
    const sent = { ...msg('sticker-1', 'group:team'), kind: 'sticker' as const, text: '[表情]' }
    const sendSticker = vi.fn().mockResolvedValue(sent)
    vi.stubGlobal('window', { pantry: { sendSticker } })
    const store = useChatStore()
    store.convs = [conv('group:team')]
    store.activeConvId = 'group:team'
    store.messages['group:team'] = []

    await expect(store.sendSticker('saved-1')).resolves.toBe(true)

    expect(sendSticker).toHaveBeenCalledWith('team', 'saved-1', true)
    expect(store.messages['group:team']).toEqual([sent])
    expect(store.openScrollMode).toBe('latest')
  })

  it('默认打开群会话时重载最新页并定位到底部', async () => {
    const latest = [msg('latest-1', 'group:team')]
    const pageMessages = vi.fn().mockResolvedValue(latest)
    const markRead = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      pantry: {
        pageMessages,
        markRead
      }
    })
    const store = useChatStore()
    store.messages['group:team'] = [msg('old-1', 'group:team')]
    store.scrollPositions['group:team'] = { top: 120, atBottom: false }

    await store.openConv('group:team')

    expect(pageMessages).toHaveBeenCalledWith('group:team', null, 50)
    expect(markRead).not.toHaveBeenCalled()
    expect(store.messages['group:team']).toEqual(latest)
    expect(store.openScrollMode).toBe('latest')
    expect(store.openScrollRun).toBe(1)
  })

  it('默认打开单聊会话时也按最新入口处理', async () => {
    const latest = [msg('latest-1', 'single:node-bob')]
    const pageMessages = vi.fn().mockResolvedValue(latest)
    const openConversation = vi.fn().mockResolvedValue(conv('single:node-bob'))
    vi.stubGlobal('window', {
      pantry: {
        openConversation,
        pageMessages
      }
    })
    const store = useChatStore()
    store.messages['single:node-bob'] = [msg('old-1')]
    store.scrollPositions['single:node-bob'] = { top: 240, atBottom: false }

    await store.openConv('single:node-bob')

    expect(openConversation).toHaveBeenCalledWith('node-bob')
    expect(pageMessages).toHaveBeenCalledWith('single:node-bob', null, 50)
    expect(store.messages['single:node-bob']).toEqual(latest)
    expect(store.openScrollMode).toBe('latest')
    expect(store.openScrollRun).toBe(1)
  })

  it('A 单聊打开迟到时不得覆盖已完成的 B 会话导航', async () => {
    const openingA = deferred<ConversationView | null>()
    const openingB = deferred<ConversationView | null>()
    const openConversation = vi.fn((peerId: string) =>
      peerId === 'node-a' ? openingA.promise : openingB.promise
    )
    const pageMessages = vi.fn(async (convId: string) => [msg(`latest-${convId}`, convId)])
    vi.stubGlobal('window', { pantry: { openConversation, pageMessages } })
    const store = useChatStore()

    const openA = store.openConv('single:node-a')
    const openB = store.openConv('single:node-b')
    openingB.resolve(conv('single:node-b'))
    await openB
    openingA.resolve(conv('single:node-a'))
    await openA

    expect(store.activeConvId).toBe('single:node-b')
    expect(store.messages['single:node-b']?.map((item) => item.id)).toEqual([
      'latest-single:node-b'
    ])
    expect(store.messages['single:node-a']).toBeUndefined()
  })

  it('命中已撤回或已清理时保留正在阅读的聊天', async () => {
    const gone = { ...msg('gone', 'group:b'), status: 'recalled' as const }
    vi.stubGlobal('window', { pantry: { getMessageContext: vi.fn().mockResolvedValue([gone]) } })
    const store = useChatStore()
    store.activeConvId = 'group:a'
    for (const id of ['gone', 'deleted']) {
      expect(await store.jumpToMessage('group:b', 3, id)).toBe(false)
      expect(store.activeConvId).toBe('group:a')
      expect(store.highlightId).toBeNull()
    }
  })

  it.each(['context', 'restore'])('搜索条件改变后忽略迟到的 %s，不打开会话、不覆盖当前阅读位置', async phase => {
    const context = deferred<MessageView[]>()
    const restored = deferred<ConversationView | null>()
    const openConversation = vi.fn(() => restored.promise)
    vi.stubGlobal('window', { pantry: { getMessageContext: () => context.promise, openConversation } })
    const store = useChatStore()
    const target = 'single:node-bob'
    const previous = 'group:current'
    store.convs = [conv(previous)]
    store.activeConvId = previous
    store.messages[previous] = [msg('reading', previous)]
    store.highlightId = 'reading'
    let current = true
    const jump = store.jumpToMessage(target, 10, 'old', () => current)
    if (phase === 'context') current = false
    context.resolve([msg('old', target, 10)])
    await Promise.resolve()
    expect(openConversation).toHaveBeenCalledTimes(phase === 'restore' ? 1 : 0)
    current = false
    restored.resolve(conv(target))
    expect(await jump).toBe(false)
    expect(store.convs.map(c => c.id)).toEqual([previous])
    expect(store.activeConvId).toBe(previous)
    expect(store.activeMessages[0].id).toBe('reading')
    expect(store.highlightId).toBe('reading')
    expect(store.openScrollRun).toBe(0)
    expect(store.messages[target]).toBeUndefined()
  })

  it('已过期的定位请求不打断正在打开的会话', async () => {
    const page = deferred<MessageView[]>()
    const getMessageContext = vi.fn()
    vi.stubGlobal('window', { pantry: { pageMessages: () => page.promise, getMessageContext } })
    const store = useChatStore()
    const open = store.openConv('group:current')
    expect(await store.jumpToMessage('group:old', 10, 'old', () => false)).toBe(false)
    page.resolve([msg('reading', 'group:current')])
    await open
    expect(getMessageContext).not.toHaveBeenCalled()
    expect(store.activeMessages[0].id).toBe('reading')
  })

  it('迟到的历史搜索上下文不得改写新会话的高亮与滚动意图', async () => {
    const contextA = deferred<MessageView[]>()
    const pageMessages = vi.fn(async (convId: string) => [msg(`latest-${convId}`, convId)])
    const markRead = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      pantry: {
        getMessageContext: vi.fn(() => contextA.promise),
        pageMessages,
        markRead
      }
    })
    const store = useChatStore()
    store.convs = [conv('group:a'), conv('group:b')]

    const jump = store.jumpToMessage('group:a', 10, 'target-a')
    await Promise.resolve()
    await store.openConv('group:b')
    const scrollRun = store.openScrollRun
    contextA.resolve([msg('target-a', 'group:a', 10)])
    await jump

    expect(store.activeConvId).toBe('group:b')
    expect(store.highlightId).toBeNull()
    expect(store.openScrollMode).toBe('latest')
    expect(store.openScrollRun).toBe(scrollRun)
    expect(store.messages['group:a']).toBeUndefined()
  })

  it('迟到的返回最新结果不得覆盖离开会话后的状态', async () => {
    const latestA = deferred<MessageView[]>()
    const oldA = [msg('old-a', 'group:a')]
    const pageMessages = vi.fn((convId: string) =>
      convId === 'group:a' ? latestA.promise : Promise.resolve([msg('latest-b', 'group:b')])
    )
    vi.stubGlobal('window', {
      pantry: {
        pageMessages,
        markRead: vi.fn().mockResolvedValue(undefined)
      }
    })
    const store = useChatStore()
    store.activeConvId = 'group:a'
    store.messages['group:a'] = oldA

    const back = store.backToLatest()
    await store.openConv('group:b')
    const scrollRun = store.openScrollRun
    latestA.resolve([msg('latest-a', 'group:a')])
    await back

    expect(store.activeConvId).toBe('group:b')
    expect(store.messages['group:a'].map((item) => item.id)).toEqual(['old-a'])
    expect(store.openScrollRun).toBe(scrollRun)
  })

  it('裁剪长会话头部消息后保持消息缓存一致', () => {
    const store = useChatStore()
    const convId = 'single:node-bob'
    store.setConversationMessages(
      convId,
      Array.from({ length: 5 }, (_item, index) => msg(`msg-${index + 1}`, convId, index + 1))
    )

    const trimmed = store.trimConversationHead(convId, 3)

    expect(trimmed).toBe(2)
    expect(store.messages[convId].map((item) => item.id)).toEqual(['msg-3', 'msg-4', 'msg-5'])

    store.updateConversationMessageStatus(convId, 'msg-4', 'sent')
    expect(store.messages[convId][1].status).toBe('sent')
    expect(store.appendConversationMessage(convId, msg('msg-4', convId, 4))).toBe(false)
    expect(store.prependEarlierMessages(convId, [msg('msg-1', convId, 1), msg('msg-3', convId, 3)])).toBe(1)
    expect(store.messages[convId].map((item) => item.id)).toEqual([
      'msg-1',
      'msg-3',
      'msg-4',
      'msg-5'
    ])
  })
})

describe('未读置读需窗口可见且聚焦（决议 #220）', () => {
  let msgUpdatedHandler: ((m: MessageView) => void) | null
  let msgNewHandler: ((m: MessageView) => void) | null
  let focusHandler: (() => void) | null

  function stubEnv(options: { visibilityState: DocumentVisibilityState; focused: boolean }) {
    msgUpdatedHandler = null
    msgNewHandler = null
    focusHandler = null
    const markRead = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('document', {
      visibilityState: options.visibilityState,
      hasFocus: () => options.focused
    })
    vi.stubGlobal('window', {
      addEventListener: vi.fn((event: string, handler: () => void) => {
        if (event === 'focus') focusHandler = handler
      }),
      pantry: {
        conversationSnapshot: vi.fn().mockResolvedValue({ revision: 0, rows: [] }),
        getAppInfo: vi.fn().mockResolvedValue({ nodeId: 'node-self' }),
        getSettings: vi.fn().mockResolvedValue(null),
        onSettingsUpdated: vi.fn(),
        onConvsUpdated: vi.fn(),
        onMsgNew: vi.fn((handler: (m: MessageView) => void) => {
          msgNewHandler = handler
        }),
        onMsgStatus: vi.fn(),
        onMsgUpdated: vi.fn((handler: (m: MessageView) => void) => { msgUpdatedHandler = handler }),
        onNudgeReceived: vi.fn(),
        onOpenConv: vi.fn(),
        onCaptured: vi.fn(),
        markRead
      }
    })
    return { markRead }
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('启动沿用窗口资料，加载会话不重复读取或覆盖刚更新的昵称和头像', async () => {
    stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    store.setSelfProfile('self', { nick: '旧昵称', avatar: 1, avatarHash: '' })
    const initial = store.init()
    store.setSelfProfile('self', { nick: '新昵称', avatar: -1, avatarHash: 'a'.repeat(64) })
    await initial
    expect(store).toMatchObject({ selfId: 'self', selfNick: '新昵称', selfAvatar: -1, selfAvatarHash: 'a'.repeat(64) })
    expect(window.pantry.getSettings).not.toHaveBeenCalled()
    expect(window.pantry.getAppInfo).not.toHaveBeenCalled()
    expect(window.pantry.onSettingsUpdated).not.toHaveBeenCalled()
  })

  it('卡片更新原位合并，不追加消息或改动未读/滚动；缺失记录不回灌', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    const row = { ...msg('screen-1'), kind: 'system' as const }
    store.activeConvId = row.convId
    store.setConversationMessages(row.convId, [row])
    const run = store.openScrollRun
    msgUpdatedHandler?.({ ...row, text: '对方已拒绝查看请求' })
    expect(store.messages[row.convId]).toHaveLength(1)
    expect(store.getCachedMessage(row.convId, row.id)?.text).toBe('对方已拒绝查看请求')
    msgUpdatedHandler?.({ ...row, id: 'missing' })
    expect(store.messages[row.convId]).toHaveLength(1)
    expect(markRead).not.toHaveBeenCalled()
    expect(store.openScrollRun).toBe(run)
  })

  it('窗口可见且聚焦时，当前会话新消息在末行显示后置读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'

    store.setConversationMessages(store.activeConvId, [])
    store.convs = [{ ...conv(), unread: 1 }]
    msgNewHandler?.({ ...msg('in-1'), isMine: false })
    expect(markRead).not.toHaveBeenCalled()
    store.reportVisibleTail(store.activeConvId, 1)
    expect(markRead).toHaveBeenCalledWith('single:node-bob', 1)
  })

  it('上翻后重新聚焦保留未读，旧末行和落后于摘要的页也不能清空新消息', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    const id = 'single:node-bob'
    store.activeConvId = id
    store.setConversationMessages(id, [msg('m7', id, 7)])
    store.convs = [{ ...conv(), unread: 2, lastSeq: 9 }]
    store.reportVisibleTail(id, null)
    msgNewHandler?.({ ...msg('m8', id, 8), isMine: false })
    focusHandler?.()
    store.reportVisibleTail(id, 7)
    store.reportVisibleTail(id, 8)
    msgNewHandler?.({ ...msg('m9', id, 9), isMine: false })
    focusHandler?.()
    expect(markRead).not.toHaveBeenCalled()
    store.reportVisibleTail(id, 9)
    expect(markRead).toHaveBeenCalledOnce()
    expect(markRead).toHaveBeenCalledWith(id, 9)
  })

  it.each([false, true])('等待打开会话期间保留新消息、撤回和回执，已有缓存 = %s', async cached => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    const id = 'group:a'
    const page = deferred<MessageView[]>()
    window.pantry.pageMessages = vi.fn(() => page.promise)
    if (cached) store.setConversationMessages(id, [msg('m6', id, 6)])
    const opening = store.openConv(id)
    msgNewHandler?.({ ...msg('m8', id, 8), isMine: false })
    msgNewHandler?.({ ...msg('m9', id, 9), isMine: false })
    msgUpdatedHandler?.({ ...msg('m8', id, 8), status: 'recalled' })
    store.updateConversationMessageStatus(id, 'm7', 'sent')
    page.resolve([msg('m7', id, 7), msg('m8', id, 8)])
    await opening
    expect(store.activeMessages.map(m => m.id)).toEqual(['m7', 'm8', 'm9'])
    expect(store.activeMessages.map(m => m.status)).toEqual(['sent', 'recalled', 'sending'])
    expect(markRead).not.toHaveBeenCalled()
  })

  it('查看搜索片段时收到的新消息不拼到旧页或提前已读，返回最新才合并并置读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    const id = 'single:node-bob'
    const received = (seq: number) => ({ ...msg('m' + seq, id, seq), isMine: false })
    store.activeConvId = store.visibleConvId = id
    store.convs = [{ ...conv(id), unread: 2 }]
    store.setConversationMessages(id, [received(125)])
    store.viewingHistory = true
    store.requestConversationScroll('target')
    msgNewHandler?.(received(501))
    focusHandler?.()
    expect(store.activeMessages.map(m => m.seq)).toEqual([125])
    const latest = deferred<MessageView[]>()
    window.pantry.pageMessages = vi.fn(() => latest.promise)
    const loading = store.backToLatest()
    msgNewHandler?.(received(502))
    expect(markRead).not.toHaveBeenCalled()
    latest.resolve([received(500), received(501)])
    await loading
    expect(store.activeMessages.map(m => m.seq)).toEqual([500, 501, 502])
    expect(markRead).not.toHaveBeenCalled()
    store.reportVisibleTail(id, 502)
    expect(markRead).toHaveBeenCalledOnce()
    expect(markRead).toHaveBeenCalledWith(id, 502)
  })

  it('主动收起后，新消息和重新聚焦均不置读或打开聊天', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'
    store.convs = [{ ...conv(), unread: 2 }]
    store.setConversationMessages('single:node-bob', [])
    await store.toggleConv('single:node-bob')
    msgNewHandler?.(msg('hidden-new'))
    focusHandler?.()
    expect(store.activeConv).toBeNull()
    expect(store.messages['single:node-bob']).toHaveLength(1)
    expect(store.totalUnread).toBe(2)
    expect(markRead).not.toHaveBeenCalled()
  })

  it('隐藏时忽略远端抖一抖，但主动点击通知仍可重新打开', async () => {
    stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'
    await store.toggleConv('single:node-bob')
    const open = vi.spyOn(store, 'openConv').mockResolvedValue(undefined)
    const nudgeHandler = vi.mocked(window.pantry.onNudgeReceived).mock.calls[0][0]
    nudgeHandler({ convId: 'single:node-bob', peerId: 'node-bob', ts: Date.now() })
    expect(open).not.toHaveBeenCalled()
    const notificationHandler = vi.mocked(window.pantry.onOpenConv).mock.calls[0][0]
    notificationHandler('single:node-bob')
    expect(open).toHaveBeenCalledWith('single:node-bob', { scroll: 'latest' })
  })

  it('截图发出后只更新目标会话，保留用户后来打开的聊天', async () => {
    stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'group:other'
    store.setConversationMessages('group:other', [])
    store.setConversationMessages('single:node-bob', [])
    const screenshot = { ...msg('capture-1'), status: 'sent' as const }
    vi.mocked(window.pantry.onCaptured).mock.calls[0][0](screenshot)
    expect(store.messages['single:node-bob']).toEqual([screenshot])
    expect(store.activeConvId).toBe('group:other')
    expect(store.activeMessages).toEqual([])
  })

  it('浏览文件柜时消息到达和窗口聚焦都保留未读，返回消息面板才置读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'
    store.convs = [{ ...conv(), unread: 1 }]
    store.setConversationMessages(store.activeConvId, [])
    msgNewHandler?.({ ...msg('unseen'), isMine: false })
    focusHandler?.()
    expect(markRead).not.toHaveBeenCalled()
    store.reportVisibleTail(store.activeConvId, 1)
    expect(markRead).toHaveBeenCalledWith(store.activeConvId, 1)
  })

  it('窗口最小化 / 隐藏到托盘时，当前会话新消息保留未读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'hidden', focused: false })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'

    store.setConversationMessages(store.activeConvId, [])
    store.convs = [{ ...conv(), unread: 1 }]
    msgNewHandler?.({ ...msg('in-2'), isMine: false })
    store.reportVisibleTail(store.activeConvId, 1)

    expect(markRead).not.toHaveBeenCalled()
  })

  it('淘汰会话收到后台消息时不重新建缓存，也不置读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: true })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'group:active'
    store.convs = [{ ...conv(), unread: 3 }]
    for (let i = 0; i < 12; i++) store.setConversationMessages(`group:${i}`, [msg(`m${i}`, `group:${i}`)])
    expect(store.messages['group:0']).toBeUndefined()
    msgNewHandler?.(msg('background', 'group:0'))
    expect(store.messages['group:0']).toBeUndefined()
    expect(store.totalUnread).toBe(3)
    expect(markRead).not.toHaveBeenCalled()
  })

  it('窗口可见但被其他窗口压住失焦时，同样保留未读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: false })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'

    store.setConversationMessages(store.activeConvId, [])
    store.convs = [{ ...conv(), unread: 1 }]
    msgNewHandler?.({ ...msg('in-3'), isMine: false })
    store.reportVisibleTail(store.activeConvId, 1)

    expect(markRead).not.toHaveBeenCalled()
  })

  it('重新聚焦窗口时补置读当前会话攒下的未读', async () => {
    const attention = { visibilityState: 'visible' as const, focused: false }
    const { markRead } = stubEnv(attention)
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'
    store.convs = [{ ...conv('single:node-bob'), unread: 2 }]
    store.setConversationMessages(store.activeConvId, [msg('m2', store.activeConvId, 2)])
    store.reportVisibleTail(store.activeConvId, 2)
    expect(markRead).not.toHaveBeenCalled()
    attention.focused = true
    focusHandler?.()

    expect(markRead).toHaveBeenCalledWith('single:node-bob', 2)
  })

  it('重新聚焦时当前会话无未读则不重复置读', async () => {
    const { markRead } = stubEnv({ visibilityState: 'visible', focused: false })
    const store = useChatStore()
    await store.init()
    store.activeConvId = 'single:node-bob'
    store.convs = [conv('single:node-bob')]

    focusHandler?.()

    expect(markRead).not.toHaveBeenCalled()
  })
})

describe('再次点击会话隐藏内容（#59）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('window', { pantry: {
      openConversation: vi.fn(async (id: string) => conv(`single:${id}`)),
      pageMessages: vi.fn(async (id: string) => [msg('latest', id)]),
      markRead: vi.fn().mockResolvedValue(undefined),
      removeConversation: vi.fn()
    } })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it.each(['single:node-bob', 'group:team'])('%s 打开、收起、重新打开，记录与会话条目不删除', async (id) => {
    const store = useChatStore()
    store.convs = [conv(id)]
    await store.toggleConv(id)
    expect(store.activeConvId).toBe(id)
    const messages = store.messages[id]
    const scroll = store.openScrollRun
    await store.toggleConv(id)
    expect(store.activeConvId).toBeNull()
    expect(store.hiddenConvId).toBe(id)
    expect(store.activeMessages).toEqual([])
    expect(store.messages[id]).toBe(messages)
    expect(store.visibleConvs).toHaveLength(1)
    expect(store.openScrollRun).toBe(scroll)
    expect(window.pantry.removeConversation).not.toHaveBeenCalled()
    await store.toggleConv(id)
    expect(store.activeConvId).toBe(id)
    expect(store.hiddenConvId).toBeNull()
    expect(store.activeMessages).toHaveLength(1)
  })

  it('收起使正在读取的最新页失效，不恢复高亮或滚动', async () => {
    const pending = deferred<MessageView[]>()
    vi.mocked(window.pantry.pageMessages).mockReturnValueOnce(pending.promise)
    const store = useChatStore()
    const opening = store.openConv('group:a')
    await store.toggleConv('group:a')
    pending.resolve([msg('late', 'group:a')])
    await opening
    expect(store.activeConvId).toBeNull()
    expect(store.messages['group:a']).toBeUndefined()
    expect(store.openScrollRun).toBe(0)
    expect(window.pantry.markRead).not.toHaveBeenCalled()
  })

  it('收起当前会话后，迟到的单聊打开结果不能恢复界面', async () => {
    const pending = deferred<ConversationView | null>()
    vi.mocked(window.pantry.openConversation).mockReturnValueOnce(pending.promise)
    const store = useChatStore()
    store.activeConvId = 'group:a'
    const opening = store.openConv('single:node-bob')
    await store.toggleConv('group:a')
    pending.resolve(conv())
    await opening
    expect(store.activeConvId).toBeNull()
    expect(window.pantry.pageMessages).not.toHaveBeenCalled()
  })

  it.each(['single:node-bob', 'group:a'])('%s 引用只定位本会话的源消息', async (id) => {
    const store = useChatStore()
    store.activeConvId = id
    store.convs = [conv(id)]
    const source = msg('source', id, 7)
    window.pantry.getMessageById = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(msg('other', 'group:other'))
      .mockResolvedValueOnce(source)
    window.pantry.getMessageContext = vi.fn().mockResolvedValue([source])

    await store.jumpToMessageById(id, 'missing')
    await store.jumpToMessageById(id, 'other')
    expect(store.activeConvId).toBe(id)
    expect(store.highlightId).toBeNull()
    expect(window.pantry.getMessageContext).not.toHaveBeenCalled()
    expect(window.pantry.openConversation).not.toHaveBeenCalled()

    await store.jumpToMessageById(id, 'source')
    expect(window.pantry.getMessageContext).toHaveBeenCalledWith(id, 7)
    expect(store.highlightId).toBe('source')
  })

  it('同页引用和返回都保留已加载的记录，来源记住搜索命中和原偏移', async () => {
    const id = 'group:a'
    const store = useChatStore()
    store.activeConvId = id
    store.convs = [conv(id)]
    const origin = { id: 'reply', seq: 58, offset: 123.2, historyId: 'hit' }
    const rows = [msg('source', id, 14), msg('hit', id, 57), msg('reply', id, 58)]
    store.setConversationMessages(id, rows)
    window.pantry.getMessageContext = vi.fn()
    expect(await store.jumpToMessageById(id, 'source', origin)).toBe(true)
    expect(store.scrollTarget).toEqual({ id: 'source', origin })
    expect(await store.returnFromQuote()).toBe(true)
    expect(store.scrollTarget).toEqual({ id: 'reply', offset: 123.2, historyId: 'hit' })
    expect(store.activeMessages).toEqual(rows)
    expect(window.pantry.getMessageContext).not.toHaveBeenCalled()
    store.showLatest()
    expect(store.scrollTarget).toBeNull()
  })

  it('同一毫秒的跨页引用用消息序号判断是否在历史页，返回失败仍能重试', async () => {
    const id = 'single:node-bob'
    const store = useChatStore()
    store.activeConvId = id
    const origin = { id: 'reply', seq: 120, offset: 35 }
    const reply = msg('reply', id, 120)
    const source = { ...msg('source', id, 14), ts: reply.ts }
    store.convs = [{ ...conv(id), lastTs: reply.ts, lastSeq: reply.seq }]
    store.setConversationMessages(id, [reply])
    window.pantry.getMessageById = vi.fn().mockResolvedValue(source)
    window.pantry.getMessageContext = vi.fn().mockResolvedValueOnce([source])
      .mockResolvedValueOnce([{ ...reply, status: 'recalled' }]).mockResolvedValueOnce([reply])
    await store.jumpToMessageById(id, source.id, origin)
    expect(store.viewingHistory).toBe(true)
    expect(await store.returnFromQuote()).toBe(false)
    expect(store.scrollTarget?.origin).toEqual(origin)
    expect(store.activeMessages).toEqual([source])
    expect(await store.returnFromQuote()).toBe(true)
    expect(store.viewingHistory).toBe(false)
    expect(store.scrollTarget?.offset).toBe(35)
  })

  it('已经滚回最新时，迟到的查找结果不能重新进入历史页', async () => {
    const store = useChatStore()
    const id = 'group:a'
    store.activeConvId = id
    store.convs = [conv(id)]
    const page = deferred<MessageView[]>()
    window.pantry.getMessageContext = vi.fn(() => page.promise)
    const jump = store.jumpToMessage(id, 5, 'hit')
    store.showLatest()
    page.resolve([msg('hit', id, 5)])
    expect(await jump).toBe(false)
    expect(store.openScrollMode).toBe('latest')
    expect(store.scrollTarget).toBeNull()
  })

  it('引用定位首阶段迟到时，也不能覆盖用户收起操作', async () => {
    const pending = deferred<MessageView | null>()
    window.pantry.getMessageById = vi.fn(() => pending.promise)
    const store = useChatStore()
    store.activeConvId = 'group:a'
    const jumping = store.jumpToMessageById('group:a', 'source')
    await store.toggleConv('group:a')
    pending.resolve(msg('source', 'group:a'))
    await jumping
    expect(store.activeConvId).toBeNull()
    expect(window.pantry.openConversation).not.toHaveBeenCalled()
  })

  it('程序化打开同一个会话始终保持可见，不套用列表的切换语义', async () => {
    const store = useChatStore()
    store.activeConvId = 'single:node-bob'
    await store.openConv('single:node-bob')
    expect(store.activeConvId).toBe('single:node-bob')
    await store.toggleConv('single:node-bob')
    await store.openConv('single:node-bob')
    expect(store.activeConvId).toBe('single:node-bob')
    expect(store.hiddenConvId).toBeNull()
  })
})
