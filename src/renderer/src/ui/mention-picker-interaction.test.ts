import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { describe, expect, it } from 'vitest'
import * as picker from '../utils/mention-picker'
import { splitEmojiText } from '../utils/compat-emoji'
import { usePendingAttachments } from '../utils/pending-attachments'
import { createConversationDrafts } from '../utils/conversation-drafts'
import { isImeCompositionKey } from '../utils/ime'
import { chatEnterAction } from '../utils/chat-enter'
import { useTypedDraft } from '../utils/typed-draft'

// 执行真实组件的事件函数和 watcher；显式模拟 keydown 之后才发生的原生光标移动。
// 旧实现会在下面的 Enter / 鼠标确认用例中覆盖正文，源码字符串断言无法发现此问题。
const source = readFileSync(new URL('../components/ChatPane.vue', import.meta.url), 'utf8')
  .split('<script setup lang="ts">')[1].split('</script>')[0]
const ast = ts.createSourceFile('ChatPane.ts', source, ts.ScriptTarget.Latest, true)
const functions = new Set([
  'inputSelectionRange', 'focusInput', 'setInputSelection', 'insertNewline', 'mentionLabel', 'send',
  'openMentionFromInsertion', 'closeMentionPicker', 'syncMentionQuery',
  'scrollMentionActiveIntoView', 'moveMentionActive', 'confirmMention',
  'onKeydown', 'onInputCompositionStart', 'onInputCompositionEnd', 'insertMention',
  'onWin7EditorValue', 'writeAssistantDraft'
])
const actual = ast.statements.filter(statement =>
  (ts.isFunctionDeclaration(statement) && functions.has(statement.name?.text ?? '')) ||
  statement.getText(ast).startsWith('watch(draft,') ||
  statement.getText(ast).includes('chatStore.drafts.bind(') ||
  ['mentionCandidates', 'draftEmojiParts', 'draftUsesEmojiMirror', 'assistantEnabled', 'learning'].some(name =>
    statement.getText(ast).startsWith(`const ${name} =`)
  )
).map(statement => statement.getText(ast)).join('\n')

function harness() {
  const compiled = ts.transpileModule(`
    const { ref, reactive, computed, watch, nextTick, isImeCompositionKey, chatEnterAction, usePendingAttachments, createConversationDrafts, splitEmojiText, useTypedDraft, ...helpers } = deps;
    const { filterMentionCandidates, detectMentionInsertion, hasMentionAllToken,
      matchesMentionAll, parseMentionQuery, stepMentionIndex } = helpers;
    const MENTION_ALL = '@all', props = reactive({ win7ImeCompat: false, temporaryStorage: false });
    const assistant = reactive({ settings: { enabled: true, learnStyle: true, excluded: [], revision: 5 } });
    const forwardMsg = ref(null), formattedOpen = ref(false), formattedDraft = ref('');
    const assistantEl = ref(null), draftVersion = ref(1), readAssistantDraft = () => ({ version: 1, text: draft.value });
    const draft = ref(''), inputEl = ref({ selectionStart: 0, selectionEnd: 0, focus() {} });
    const win7EditorEl = ref({
      selectionRange: () => ({ start: inputEl.value.selectionStart, end: inputEl.value.selectionEnd }),
      setSelectionRange(start, end) { inputEl.value.selectionStart = start; inputEl.value.selectionEnd = end },
      focus() {}
    });
    const showMentionPicker = ref(false), pendingMentionAt = ref(null), mentionQuery = ref('');
    const mentionActiveIndex = ref(0), mentionPickerEl = ref(null), mentionIds = ref([]);
    const inputComposing = ref(false), isGroup = ref(true), canSend = ref(true), overLimit = ref(false);
    const replyToId = ref(null), tablePasteHint = ref(null), settings = ref({ sendKey: 'enter' });
    const mentionMembers = ref(['alice', 'bob']);
    const names = { alice: 'Alice', bob: 'Bob' };
    const peersStore = { nameOf: id => names[id], byId: id => id === 'alice'
      ? { nick: '张三', remark: names[id] } : { nick: names[id], remark: '' } };
    const tr = text => text, syncInputMirrorScroll = () => {}, tablePasteHintIntact = () => true;
    const clearTablePasteHint = () => {}, markClipboardPasteHandled = () => {};
    const attachments = usePendingAttachments(), sendDisabled = computed(() => attachments.busy.value || !draft.value.trim());
    const LEGACY_TEXT_LIMIT = 4096, draftBytes = computed(() => new TextEncoder().encode(draft.value.trim()).length);
    const canSendMedia = ref(true), textNotice = ref(null), pendingAttachments = attachments.items;
    const choice = { choose: async () => 'text' }, choose = (...args) => choice.choose(...args);
    const submitAttachment = async () => true;
    const sent = [], chatStore = reactive({ selfId: 'me', activeConvId: 'test', drafts: createConversationDrafts(), send: async (...args) => { sent.push(args); return true } });
    ${actual}
    return { draft, inputEl, showMentionPicker, mentionCandidates, mentionIds, mentionActiveIndex, replyToId, choice, textNotice,
      learning, assistant, forwardMsg, formattedOpen, formattedDraft, onWin7EditorValue, writeAssistantDraft, readAssistantDraft,
      settings, props, sent, chatStore, attachments, onKeydown, insertMention, syncMentionQuery, send,
      onInputCompositionStart, onInputCompositionEnd, setInputSelection };
  `, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
  const h = new Function('deps', compiled)({ ref, reactive, computed, watch, nextTick, isImeCompositionKey, chatEnterAction, usePendingAttachments, createConversationDrafts, splitEmojiText, useTypedDraft, ...picker })
  h.edit = async (text: string, start = text.length, end = start) => {
    h.draft.value = text
    h.setInputSelection(start, end)
    await nextTick()
    await nextTick()
  }
  h.key = (key: string, extra = {}) => {
    const event = { key, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 0,
      prevented: false, preventDefault() { this.prevented = true }, ...extra }
    h.onKeydown(event)
    return event
  }
  return h
}

describe('提及真实事件函数回归', () => {
  it.each(['enter', 'ctrlEnter'])('用 %s 确认后焦点回到草稿，按住不应触发发送', async mode => {
    const h = harness()
    h.settings.value.sendKey = mode
    await h.edit('我先确认一下。')
    const ctrlKey = mode === 'ctrlEnter'
    expect(h.key('Enter', { ctrlKey, repeat: true }).prevented).toBe(true)
    expect(h.sent).toEqual([])
    expect(h.draft.value).toBe('我先确认一下。')
    h.key('Enter', { ctrlKey, repeat: false })
    await nextTick()
    expect(h.sent).toHaveLength(1)
  })

  it.each(['enter', 'ctrlEnter'])('使用 %s 发送时 Shift+Enter 保留原生换行，不确认候选也不发送', async mode => {
    const h = harness()
    h.settings.value.sendKey = mode
    await h.edit('第一行')
    expect(h.key('Enter', { shiftKey: true }).prevented).toBe(false)
    expect(h.sent).toEqual([])
    await h.edit('第一行\n')
    await h.edit('第一行\n@')
    expect(h.showMentionPicker.value).toBe(true)
    expect(h.key('Enter', { shiftKey: true }).prevented).toBe(false)
    expect(h.draft.value).toBe('第一行\n@')
    await h.edit('第一行\n@\n')
    expect(h.showMentionPicker.value).toBe(false)
    expect(h.mentionIds.value).toEqual([])
    expect(h.sent).toEqual([])
  })

  it('Win7 编辑器在选区处插入换行，组词期间和 229 不拦截 Shift+Enter', async () => {
    const h = harness()
    h.props.win7ImeCompat = true
    await h.edit('一😄中二', 3, 4)
    h.onInputCompositionStart({ isTrusted: false })
    expect(h.key('Enter', { shiftKey: true }).prevented).toBe(false)
    h.onInputCompositionEnd()
    expect(h.key('Enter', { shiftKey: true, keyCode: 229 }).prevented).toBe(false)
    expect(h.draft.value).toBe('一😄中二')
    expect(h.key('Enter', { shiftKey: true }).prevented).toBe(true)
    await nextTick()
    expect(h.draft.value).toBe('一😄\n二')
    expect(h.inputEl.value.selectionStart).toBe(4)
    h.settings.value.sendKey = 'ctrlEnter'
    expect(h.key('Enter').prevented).toBe(true)
    await nextTick()
    expect(h.draft.value).toBe('一😄\n\n二')
    expect(h.sent).toEqual([])
  })

  it('用昵称首字母选择成员后插入显示备注，发送时仍提及原成员 ID', async () => {
    const h = harness()
    await h.edit('@')
    await h.edit('@ZS')
    h.key('Enter')
    await nextTick()
    expect(h.draft.value).toBe('@Alice ')
    h.key('Enter')
    await nextTick()
    expect(h.sent[0]).toEqual(['@Alice', ['alice'], undefined])
  })

  it('keydown 之后左移出令牌，下一次 Enter 不使用旧候选', async () => {
    const h = harness()
    await h.edit('@')
    h.key('ArrowLeft')
    await nextTick() // 原实现会在此读到旧 caret=1
    h.setInputSelection(0) // 原生默认动作晚于 keydown listener/microtask
    h.key('Enter')
    await nextTick()
    expect(h.sent[0]).toEqual(['@', [], undefined])
    expect(h.mentionIds.value).toEqual([])
  })

  it('鼠标移到后续正文后，Enter 保留并发送完整正文', async () => {
    const h = harness()
    await h.edit(' suffix', 0)
    await h.edit('@ suffix', 1)
    h.setInputSelection(8)
    h.key('Enter')
    await nextTick()
    expect(h.sent[0]).toEqual(['@ suffix', [], undefined])
  })

  it('鼠标确认与非折叠选区也不能覆盖已失效的正文范围', async () => {
    const h = harness()
    await h.edit(' suffix', 0)
    await h.edit('@ suffix', 1)
    h.setInputSelection(8)
    h.insertMention('alice')
    expect(h.draft.value).toBe('@ suffix')
    expect(h.showMentionPicker.value).toBe(false)
    await h.edit('')
    await h.edit('@')
    h.setInputSelection(0, 1)
    h.insertMention('alice')
    expect(h.draft.value).toBe('@')
  })

  it('选区同步关闭失效面板，令牌内部选择替换整个查询串', async () => {
    const h = harness()
    await h.edit('@')
    await h.edit('@alice')
    h.setInputSelection(3)
    h.insertMention('alice')
    expect(h.draft.value).toBe('@Alice ')
    await h.edit('')
    await h.edit('@')
    h.setInputSelection(0)
    h.syncMentionQuery()
    expect(h.showMentionPicker.value).toBe(false)
  })

  it('方向键循环选择，短查询不抢占单人候选，明确输入才能选择全员', async () => {
    const h = harness()
    await h.edit('@')
    h.key('ArrowUp')
    expect(h.mentionActiveIndex.value).toBe(1)
    h.key('ArrowDown')
    expect(h.mentionActiveIndex.value).toBe(0)
    await h.edit('@a')
    h.key('Enter')
    await nextTick()
    expect(h.draft.value).toBe('@Alice ')
    await h.edit('')
    await h.edit('@')
    await h.edit('@all')
    h.key('Enter')
    await nextTick()
    expect(h.draft.value).toBe('@所有人 ')
    h.key('Enter')
    await nextTick()
    expect(h.sent[0]).toEqual(['@所有人', ['@all'], undefined])
  })

  it('编辑全员标签后发送不再附带广播标记', async () => {
    const h = harness()
    await h.edit('@')
    await h.edit('@所有人')
    h.key('Enter')
    await nextTick()
    await h.edit('@所有人Else')
    h.key('Enter')
    await nextTick()
    expect(h.sent[0]).toEqual(['@所有人Else', [], undefined])
  })

  it('组合输入及 229 不消费 Enter；全角上屏打开面板', async () => {
    const h = harness()
    await h.edit('＠')
    h.onInputCompositionStart({ isTrusted: false })
    expect(h.key('Enter').prevented).toBe(false)
    h.insertMention('alice')
    expect(h.draft.value).toBe('＠')
    h.onInputCompositionEnd()
    expect(h.key('Enter', { keyCode: 229 }).prevented).toBe(false)
    expect(h.sent).toEqual([])
    h.key('Enter')
    await nextTick()
    expect(h.draft.value).toBe('@Alice ')
  })

  it('无匹配时遵守 Ctrl+Enter 发送设置', async () => {
    const h = harness()
    h.settings.value.sendKey = 'ctrlEnter'
    await h.edit('@')
    await h.edit('@zzz')
    expect(h.key('Enter').prevented).toBe(false)
    expect(h.sent).toEqual([])
    h.key('Enter', { ctrlKey: true })
    expect(h.sent[0]).toEqual(['@zzz', [], undefined])
  })
})


describe('普通消息的手输来源', () => {
  function editor(win7 = false) {
    const h = harness()
    h.props.win7ImeCompat = win7
    const target = () => win7 ? { textContent: h.draft.value } : { value: h.draft.value }
    const type = (data: string, changes = {}) => {
      const event = { target: target(), isTrusted: true, inputType: 'insertText', data, ...changes }
      h.learning.before(event)
      if (win7) h.onWin7EditorValue(h.draft.value + data)
      else h.draft.value += data
      h.learning.input(event)
    }
    const compose = (text: string, between = () => {}, end = { isTrusted: true, data: text }) => {
      const initial = h.draft.value
      h.onInputCompositionStart({ target: target(), isTrusted: true })
      for (const data of ['pin', text]) {
        const event = { isTrusted: true, isComposing: true, inputType: 'insertCompositionText', data }
        h.learning.before(event)
        if (win7) h.onWin7EditorValue(initial + data)
        h.learning.input(event)
        if (data === 'pin') between()
      }
      h.learning.end(end)
      if (win7) h.onWin7EditorValue(initial + text)
      else {
        // Vue 的 v-model 在 compositionend 同步草稿并分发合成 input。
        h.draft.value = initial + text
        h.learning.input({ isTrusted: false })
      }
      h.onInputCompositionEnd()
    }
    return { h, type, compose }
  }

  it.each([false, true])('Win7=%s 时键入和连续中文上屏只在发送时带上设置版本', async win7 => {
    const { h, type, compose } = editor(win7)
    type('A')
    compose('拼音')
    compose('输入')
    type('。')
    expect(h.sent).toEqual([])
    await h.send()
    type('B')
    await h.send()
    expect(h.sent).toEqual([['A拼音输入。', [], undefined, undefined, 5], ['B', [], undefined, undefined, 5]])
  })

  it.each([false, true])('Win7=%s 时组词中打开学习或切换版本不追认旧输入', async win7 => {
    const { h, type, compose } = editor(win7)
    h.assistant.settings.learnStyle = false
    compose('旧输入', () => { h.assistant.settings.learnStyle = true })
    type('。')
    await h.send()
    compose('旧版本', () => { h.assistant.settings.revision++ })
    await h.send()
    compose('新版本')
    await h.send()
    expect(h.sent).toEqual([['旧输入。', [], undefined], ['旧版本', [], undefined], ['新版本', [], undefined, undefined, 6]])
  })

  it.each([false, true])('Win7=%s 时允许原生组词后的合成结束事件，结束数据不一致时跳过', async win7 => {
    const { h, compose } = editor(win7)
    compose('收到', undefined, { isTrusted: false, data: '收到' })
    await h.send()
    compose('了解', undefined, { isTrusted: false, data: '其他内容' })
    await h.send()
    expect(h.sent).toEqual([['收到', [], undefined, undefined, 5], ['了解', [], undefined]])
  })

  it('粘贴、拖放、填充、撤销、非可信或无法匹配的输入再轻改也只正常聊天', async () => {
    const { h, type } = editor()
    for (const changes of [
      { inputType: 'insertFromPaste' }, { inputType: 'insertFromDrop' }, { inputType: 'insertReplacementText' },
      { inputType: 'historyUndo' }, { isTrusted: false }, { data: '一次插入多字' }, { dataTransfer: {} },
      { target: { value: '自动填入' } }
    ]) {
      type('A')
      type('B', changes)
      type('C')
      await h.send()
      expect(h.sent.at(-1)).toEqual(['ABC', [], undefined])
    }
  })

  it('缺少 beforeinput 或后续 input 来源异常，照发但不学习，清空后手输重新判断', async () => {
    const { h, type } = editor()
    const event = { isTrusted: true, inputType: 'insertText', target: { value: '' }, data: 'A' }
    for (const paired of [false, true]) {
      if (paired) h.learning.before(event)
      h.draft.value = 'A'
      h.learning.input({ ...event, isTrusted: !paired })
      type('!')
      await h.send()
      expect(h.sent.at(-1)).toEqual(['A!', [], undefined])
    }
    type('A')
    await h.send()
    expect(h.sent.at(-1)).toEqual(['A', [], undefined, undefined, 5])
  })

  it('助手写入、选区替换为同文和切回旧稿都不因后续手输得到许可', async () => {
    const { h, type } = editor()
    for (const text of ['助手', 'A']) {
      type('A')
      h.writeAssistantDraft(h.readAssistantDraft(), { text }, false)
      type('!')
      await h.send()
      expect(h.sent.at(-1)).toEqual([text + '!', [], undefined])
    }
    type('A')
    h.chatStore.activeConvId = 'other'
    h.chatStore.activeConvId = 'test'
    type('!')
    await h.send()
    expect(h.sent.at(-1)).toEqual(['A!', [], undefined])
  })

  it('发送失败后恢复的原稿与后续手输入合并时取消学习', async () => {
    const { h, type } = editor()
    const submit = h.chatStore.send
    h.chatStore.send = async () => false
    type('A')
    const sending = h.send()
    type('B')
    await sending
    h.chatStore.send = submit
    type('C')
    await h.send()
    expect(h.sent).toEqual([['A\nBC', [], undefined]])
  })

  it('开关、排除、临时存储、身份、引用、转发、提及、格式和附件即使立刻恢复也作废', async () => {
    const { h, type } = editor()
    for (const [target, key, value] of [
      [h.assistant.settings, 'enabled', false], [h.assistant.settings, 'learnStyle', false],
      [h.assistant.settings, 'excluded', ['test']], [h.props, 'temporaryStorage', true],
      [h.chatStore, 'selfId', 'other'], [h.replyToId, 'value', 'quoted'], [h.forwardMsg, 'value', {}],
      [h.mentionIds, 'value', ['alice']], [h.formattedOpen, 'value', true], [h.formattedDraft, 'value', '# 标题'],
      [h.attachments.items, 'value', [{ name: 'test' }]]
    ]) {
      type('A')
      const original = target[key]
      target[key] = value
      type('B')
      target[key] = original
      type('C')
      await h.send()
      expect(h.sent.at(-1)).toEqual(['ABC', [], undefined])
    }
  })
})

describe('混合发送的文字草稿保护', () => {
  it('长文本确认后只将原文转成文件，取消不动引用或草稿', async () => {
    const h = harness()
    const text = '  ' + '茶'.repeat(1500) + '\n'
    await h.edit(text)
    h.replyToId.value = 'original'
    h.choice.choose = async () => 'cancel'
    await h.send()
    expect(h.draft.value).toBe(text)
    expect(h.replyToId.value).toBe('original')
    h.choice.choose = async () => 'file'
    const files: string[][] = []
    h.chatStore.sendTextFile = async (...args: string[]) => { files.push(args); return true }
    await h.send()
    expect(files).toEqual([['test', text]])
    expect(h.sent).toEqual([])
    expect(h.draft.value).toBe('')
    expect(h.replyToId.value).toBeNull()
  })

  it('长文本预检过程中编辑草稿，旧结果不能清空新输入', async () => {
    const h = harness()
    const text = '茶'.repeat(1500)
    await h.edit(text)
    const sending = h.send()
    h.draft.value = text + '新输入'
    await sending
    expect(h.draft.value).toBe(text + '新输入')
    expect(h.sent).toEqual([])
  })

  it('发送期间继续输入不会把旧正文保留到下一次发送', async () => {
    const h = harness()
    await h.edit('本次正文')
    let finish!: (value: boolean) => void
    h.chatStore.send = () => new Promise<boolean>(resolve => { finish = resolve })
    const sending = h.send()
    expect(h.draft.value).toBe('')
    expect(h.chatStore.drafts.has('test')).toBe(false)
    await h.edit('下一次正文')
    finish(true); await sending
    expect(h.draft.value).toBe('下一次正文')
  })
  it('失败恢复原正文，并保留期间新增的文字', async () => {
    const h = harness()
    await h.edit('本次正文')
    let finish!: (value: boolean) => void
    h.chatStore.send = () => new Promise<boolean>(resolve => { finish = resolve })
    const sending = h.send()
    await h.edit('补充')
    finish(false); await sending
    expect(h.draft.value).toBe('本次正文\n补充')
  })
  it('切换会话后文字失败，仅归还原稿和未发送附件，不串到新会话', async () => {
    const h = harness()
    await h.edit(' 旧会话 @Alice ')
    h.mentionIds.value = ['alice']
    h.replyToId.value = 'quote'
    h.attachments.add(null, '资料.pdf', '/files/资料.pdf', 160)
    let finish!: (value: boolean) => void
    h.chatStore.send = () => new Promise<boolean>(resolve => { finish = resolve })
    const sending = h.send()
    await h.edit('补充')
    h.chatStore.activeConvId = 'other'
    await h.edit('新会话')
    finish(false); await sending
    expect(h.draft.value).toBe('新会话')
    expect(h.attachments.items.value).toHaveLength(0)
    expect(h.replyToId.value).toBeNull()
    h.chatStore.activeConvId = 'test'
    expect(h.draft.value).toBe(' 旧会话 @Alice \n补充')
    expect(h.replyToId.value).toBe('quote')
    expect(h.mentionIds.value).toEqual(['alice'])
    expect(h.attachments.items.value).toMatchObject([{ name: '资料.pdf', size: 160 }])
  })

  it('失败发生前已经重新打开原会话，保留后续输入、@ 和新引用', async () => {
    const h = harness()
    await h.edit('@Alice 好')
    h.mentionIds.value = ['alice']
    h.replyToId.value = 'first'
    let reject!: (reason: Error) => void
    h.chatStore.send = () => new Promise<boolean>((_resolve, fail) => { reject = fail })
    const sending = h.send()
    h.chatStore.activeConvId = null
    h.chatStore.activeConvId = 'test'
    await h.edit('请 @Bob 看一下')
    h.mentionIds.value = ['bob']
    h.replyToId.value = 'second'
    reject(new Error('写入失败'))
    await sending
    expect(h.draft.value).toBe('@Alice 好\n请 @Bob 看一下')
    expect(h.mentionIds.value).toEqual(['alice', 'bob'])
    expect(h.replyToId.value).toBe('second')
  })
})
