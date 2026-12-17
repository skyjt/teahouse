import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import ts from 'typescript'
import { compile, computed, proxyRefs, reactive, ref, shallowRef, type VNode } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assistantTextLimit, isSourceRef } from '../../../shared/assistant'
import type { MessageView } from '../../../shared/ipc'
import { useAssistantStore } from '../stores/assistant'
import { useAssistantMemoriesStore } from '../stores/assistant-memories'
import { useChatStore } from '../stores/chat'
import { tr } from '../utils/i18n'

// 执行聊天菜单的真实事件函数、按钮模板和 Pinia 状态，仅模拟鼠标、选区与主进程。
const file = readFileSync(new URL('../components/ChatPane.vue', import.meta.url), 'utf8')
const script = file.split('<script setup lang="ts">')[1].split('</script>')[0]
const ast = ts.createSourceFile('ChatPane.ts', script, ts.ScriptTarget.Latest, true)
const names = new Set([
  'msgMenu', 'menuRun', 'MSG_MENU_WIDTH', 'MSG_MENU_ITEM_HEIGHT', 'MSG_MENU_PADDING', 'MENU_MARGIN',
  'canCopyMessage', 'canForwardMessage', 'canQuoteMessage', 'isRecallableKind', 'isRecallableMediaKind',
  'assistantEnabled', 'memories', 'memoryLoadFailed', 'memoryTarget', 'loadMemories', 'memoryAction',
  'updateMemory', 'messageMenuItemCount', 'clampMenuPosition', 'openMessageMenu'
])
const selected = ast.statements.filter(s => {
  if (ts.isFunctionDeclaration(s)) return names.has(s.name?.text ?? '')
  return ts.isVariableStatement(s) && names.has(s.declarationList.declarations[0].name.getText(ast))
}).map(s => s.getText(ast)).join('\n')
const code = ts.transpileModule(selected, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText
const render = compile(file.match(/<button v-if="memoryAction"[^]*?<\/button>/)![0]) as (context: object, cache: unknown[]) => VNode

function harness(convId = 'single:lin', isMine = false) {
  const api = {
    assistantMemories: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    onMsgStatus: vi.fn(), onMsgUpdated: vi.fn(), onConvsUpdated: vi.fn()
  }
  vi.stubGlobal('window', { pantry: api, innerWidth: 600, innerHeight: 320 })
  setActivePinia(createPinia())
  const assistant = useAssistantStore(), chatStore = useChatStore()
  assistant.apply({ ...assistant.settings, enabled: true })
  chatStore.activeConvId = convId
  chatStore.selfId = 'me'
  chatStore.setConversationMessages(convId, [{
    id: 'm', convId, seq: 7, ts: 66, isMine, senderId: isMine ? 'me' : 'lin',
    kind: 'text', status: 'sent', text: '**周五交付**', format: 'markdown'
  }])
  const msg = chatStore.activeMessages[0]
  const feedback = vi.fn()
  const props = reactive({ temporaryStorage: false })
  const loadModule = vi.fn(() => ({ useAssistantMemoriesStore }))
  const deps = {
    ref, shallowRef, computed, assistant, chatStore, props, feedback, tr, assistantTextLimit, isSourceRef,
    textActions: ref(null), chatTextSurface: () => true, selectedChatText: () => '周五', require: loadModule
  }
  const pane = new Function(...Object.keys(deps), code +
    '\nreturn { msgMenu, openMessageMenu, memoryAction, updateMemory, memories, tr }')(...Object.values(deps))
  const button = () => render(proxyRefs(pane), [])
  const open = () => pane.openMessageMenu({ clientX: 600, clientY: 320 }, msg)
  return { open, pane, button, msg, assistant, chatStore, props, feedback, loadModule, calls: api.assistantMemories }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))
afterEach(() => vi.unstubAllGlobals())

describe('聊天右键个人记忆', () => {
  it.each([['single:lin', false, 7], ['group:a', true, 6]] as const)(
    '%s 按整条原文提交定位，记住和忘记均保留聊天消息', async (convId, mine, count) => {
      const { button, open, calls, feedback, msg, pane } = harness(convId, mine)
      expect(calls).not.toHaveBeenCalled()
      open()
      expect(pane.msgMenu.value).toMatchObject({ x: 464, y: 320 - 8 - 12 - count * 32, selectedText: '周五' })
      expect(button().props?.disabled).toBe(true)
      await button().props?.onClick()
      await flush()
      expect(calls.mock.calls).toEqual([[{ action: 'list' }]])
      expect(button().children).toBe('记住这条')
      const source = { convId, msgId: msg.id, seq: msg.seq, ts: msg.ts }
      calls.mockResolvedValueOnce({ ok: true, value: [{ source: { ...source, text: msg.text, sender: '林' }, createdAt: 70 }] })
      const click = button().props!.onClick
      await Promise.all([click(), click()])
      expect(calls).toHaveBeenLastCalledWith({ action: 'remember', source })
      expect(feedback).toHaveBeenLastCalledWith('已记住这条消息')
      expect(pane.msgMenu.value).toBeNull()
      open()
      expect(button().children).toBe('忘记这条')
      expect(button().props?.title).toContain('保留聊天记录和待办')
      await button().props?.onClick()
      expect(calls).toHaveBeenLastCalledWith({ action: 'forget', source })
      expect(calls).toHaveBeenCalledTimes(3)
      expect(feedback).toHaveBeenLastCalledWith('已从记忆中移除，聊天记录和待办不变')
      expect(msg).toMatchObject({ text: '**周五交付**', status: 'sent' })
    }
  )

  it('不为无效来源、临时存储、禁用和排除会话导入记忆模块，按 UTF-16 核对完整长度', async () => {
    const { open, msg, assistant, props, pane, loadModule, chatStore, button } = harness()
    const saved = { ...msg }
    const invalid: Partial<MessageView>[] = [
      { id: '' }, { seq: 0 }, { ts: NaN }, { text: '\n ' }, { text: '😄'.repeat(700) + ' ' },
      { kind: 'file' }, { kind: 'image' }, { kind: 'system' }, { kind: 'pk' }, { kind: 'sticker' },
      { status: 'sending' }, { status: 'failed' }, { status: 'recalled' }, { status: 'unconfirmed' },
      { status: 'queued' }, { status: 'canceled' }
    ]
    const unavailable = () => { open(); expect(pane.memoryAction.value).toBeUndefined() }
    for (const patch of invalid) {
      Object.assign(msg, saved, patch)
      unavailable()
    }
    Object.assign(msg, saved)
    props.temporaryStorage = true
    unavailable()
    props.temporaryStorage = false
    assistant.apply({ ...assistant.settings, enabled: false })
    unavailable()
    assistant.apply({ ...assistant.settings, enabled: true, excluded: [msg.convId] })
    unavailable()
    assistant.apply({ ...assistant.settings, excluded: [] })
    chatStore.pendingRemoval = { convId: msg.convId, secondsLeft: 8, name: '林' }
    unavailable()
    chatStore.pendingRemoval = null
    await flush()
    expect(loadModule).not.toHaveBeenCalled()
    msg.text = '😄'.repeat(700)
    open()
    await flush()
    expect(button().children).toBe('记住这条')
  })

  it('不接受内网通来源', async () => {
    const { open, loadModule } = harness('nwt:lin')
    open()
    await flush()
    expect(loadModule).not.toHaveBeenCalled()
  })

  it('读取失败只能重试，保存失败显示原因', async () => {
    const { calls, button, open, feedback } = harness()
    calls.mockResolvedValueOnce({ ok: false, error: 'storage' }).mockResolvedValueOnce({ ok: false, error: 'storage' })
    open()
    await flush()
    expect(button().children).toBe('重试读取记忆')
    await button().props?.onClick()
    expect(feedback).toHaveBeenCalledWith('记忆读取失败，请重试')
    expect(button().children).toBe('重试读取记忆')
    await button().props?.onClick()
    expect(calls).toHaveBeenLastCalledWith({ action: 'list' })
    expect(button().children).toBe('记住这条')
    calls.mockResolvedValueOnce({ ok: false, error: 'storage' })
    await button().props?.onClick()
    expect(feedback).toHaveBeenCalledWith('记忆保存失败，请检查本机存储')
  })

  it('模块加载前关闭菜单不会读取，加载后原话变化不能记住替换后的正文', async () => {
    const { open, pane, msg, button, calls } = harness()
    open()
    pane.msgMenu.value = null
    await flush()
    expect(calls).not.toHaveBeenCalled()
    open()
    await flush()
    const click = button().props!.onClick
    msg.text = '后来导入的消息'
    await click()
    expect(calls).toHaveBeenCalledTimes(1)
  })

  it.each(['撤回', '切换会话', '排除', '切换身份', '新菜单'])('提交后%s不展示迟到反馈', async change => {
    const { open, msg, button, feedback, assistant, chatStore } = harness()
    open()
    await flush()
    const pending = button().props!.onClick()
    if (change === '撤回') msg.status = 'recalled'
    if (change === '切换会话') chatStore.activeConvId = 'group:other'
    if (change === '排除') assistant.apply({ ...assistant.settings, revision: 2, excluded: [msg.convId] })
    if (change === '切换身份') chatStore.selfId = 'another'
    if (change === '新菜单') open()
    await pending
    expect(feedback).not.toHaveBeenCalled()
  })
})
