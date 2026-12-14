import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import ts from 'typescript'
import { computed, ref, type Ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { NWT_MAX_INLINE_IMAGE_BYTES, nwtKey, type NwtResult } from '../../../shared/nwt'
import { nwtDraftKey, useNwtStore } from '../stores/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { usePendingAttachments } from '../utils/pending-attachments'

// 在可正常发送的会话中执行真实编辑器逻辑，模拟网络接口和组件生命周期。
const source = readFileSync(new URL('../components/NwtChatPane.vue', import.meta.url), 'utf8')
  .split('<script setup lang="ts">')[1].split('</script>')[0]
const ast = ts.createSourceFile('NwtChatPane.ts', source, ts.ScriptTarget.Latest, true)
const actual = ast.statements.map(node => node.getText(ast)).filter(text =>
  /^(const|let) (conversationKey|draftKey|draft|notice|showFaces|attachments|saveDraft|pasteEpoch|key|busy|canSendAttachments|sendDisabled)\b/.test(text) ||
  text.startsWith('const { items: pendingAttachments') ||
  /^(onBeforeUnmount\(|(async )?function (send|action|submitAttachment|inlineAttachment|supportsAttachment)\()/.test(text)
).join('\n')
const editor = new Function('deps', ts.transpileModule(`
  const { props, store, api, ref, computed, nwtKey, nwtDraftKey, nwtErrors, usePendingAttachments, NWT_MAX_INLINE_IMAGE_BYTES } = deps
  let close
  const onBeforeUnmount = fn => { close = fn }
  const available = ref(true), fileCap = ref(true), clipboardImageCap = ref(true)
  ${actual}
  return { draft, attachments, send, close, notice }
`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText)

const ip = '192.0.2.7'
const other = '192.0.2.8'
function open(key: string | { kind: 'group'; id: string } = ip, api = {}) {
  const store = useNwtStore()
  const peer = typeof key === 'string' ? { ip: key } : key
  return editor({ props: { view: store.view, peer }, store, api, ref, computed, nwtKey,
    nwtDraftKey, nwtErrors, usePendingAttachments, NWT_MAX_INLINE_IMAGE_BYTES }) as {
    draft: Ref<string>
    notice: Ref<string>
    attachments: ReturnType<typeof usePendingAttachments>
    send: () => Promise<void>
    close: () => void
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  setActivePinia(createPinia())
  const store = useNwtStore()
  store.view = { ...store.view, mode: 'native' }
})

it('列表只响应指定会话草稿有无变化，输入、切换、重开和清空均不发送', async () => {
  const store = useNwtStore()
  const action = vi.fn()
  store.$onAction(action)
  const api = { sendNwt: vi.fn(), offerNwtFile: vi.fn() }
  const render = vi.fn(() => store.hasDraft(ip))
  const badge = computed(render)
  const a = open(ip, api)
  a.draft.value = '  \n'
  expect(badge.value).toBe(false)
  await a.send()
  a.draft.value = '未发送'
  expect(badge.value).toBe(true)
  for (let i = 0; i < 100; i++) {
    a.draft.value += '字'
    expect(badge.value).toBe(true)
  }
  a.attachments.add(null, '原稿.pdf', '/tmp/原稿.pdf', 54)
  a.close()
  const b = open(other, api)
  b.draft.value = '其他会话'
  b.close()
  const back = open(ip, api)
  expect(back.draft.value).toBe('未发送' + '字'.repeat(100))
  expect(back.attachments.items.value[0].name).toBe('原稿.pdf')
  back.draft.value = ' '
  expect(badge.value).toBe(true)
  expect(render).toHaveBeenCalledTimes(2)
  back.attachments.clear()
  expect(badge.value).toBe(false)
  expect(render).toHaveBeenCalledTimes(3)
  expect(store.hasDraft(other)).toBe(true)
  expect(action).not.toHaveBeenCalled()
  expect(JSON.stringify(store.$state)).not.toContain('其他会话')
  expect(api.sendNwt).not.toHaveBeenCalled()
  expect(api.offerNwtFile).not.toHaveBeenCalled()
  back.close()
})

it.each([false, true])('文字失败归还原协议的同一会话，保留后续文字和未提交附件（已重开 %s）', async reopened => {
  const store = useNwtStore()
  const pending = deferred<NwtResult>()
  const api = { sendNwt: vi.fn(() => pending.promise), offerNwtFile: vi.fn() }
  const a = open(ip, api)
  a.draft.value = ' 原文 '
  a.attachments.add(null, '附件.pdf', '/tmp/附件.pdf', 54)
  const sending = a.send()
  a.draft.value = '后续'
  a.close()
  store.view = { ...store.view, mode: 'ipmsg' }
  expect(store.hasDraft(ip)).toBe(false)
  const b = open(ip, api)
  expect(b.draft.value).toBe('')
  b.draft.value = '另一个协议'
  const reopen = () => {
    expect(b.draft.value).toBe('另一个协议')
    b.close()
    store.view = { ...store.view, mode: 'native' }
    return open(ip, api)
  }
  const back = reopened ? reopen() : undefined
  if (back) back.draft.value += '新输入'
  pending.resolve('peer-unreachable')
  await sending
  const restored = back ?? reopen()
  expect(restored.draft.value).toBe(' 原文 \n后续' + (reopened ? '新输入' : ''))
  expect(restored.attachments.items.value.map(item => item.name)).toEqual(['附件.pdf'])
  expect(store.hasDraft(ip)).toBe(true)
  expect(api.sendNwt.mock.calls).toEqual([[ip, ' 原文 ']])
  expect(api.offerNwtFile).not.toHaveBeenCalled()
  restored.close()
})

it.each(['ok', 'partial-group', 'exception'])('正在发送时切走，%s 仅在异常时恢复文字', async result => {
  const store = useNwtStore()
  const pending = deferred<NwtResult>()
  const group = { kind: 'group' as const, id: 'team' }
  const a = open(group, { sendNwt: async () => {
    await pending.promise
    if (result === 'exception') throw new Error('IPC')
    return result
  } })
  a.draft.value = '待确认'
  expect(store.hasDraft('group:team')).toBe(true)
  const sending = a.send()
  expect(store.hasDraft('group:team')).toBe(false)
  a.close()
  const b = open(other)
  b.draft.value = '留在这里'
  pending.resolve('ok')
  await sending
  expect(b.draft.value).toBe('留在这里')
  expect(b.notice.value).toBe('')
  b.close()
  expect(store.hasDraft('group:team')).toBe(result === 'exception')
  const back = open(group)
  expect(back.draft.value).toBe(result === 'exception' ? '待确认' : '')
  back.close()
})

it.each(['ok', 'file-unavailable'] as const)('提交附件时切走，按 %s 结果恢复未发出的文件，保留后加项', async result => {
  const pending = deferred<NwtResult>()
  const offerNwtFile = vi.fn(() => pending.promise)
  const a = open(ip, { grantFilePaths: async (paths: string[]) => paths, offerNwtFile })
  a.attachments.add(null, '1.pdf', '/tmp/1.pdf')
  a.attachments.add(null, '2.pdf', '/tmp/2.pdf')
  const sending = a.send()
  await Promise.resolve()
  expect(offerNwtFile).toHaveBeenCalledWith(ip, undefined, '/tmp/1.pdf')
  a.attachments.add(null, '3.pdf', '/tmp/3.pdf')
  a.close()
  pending.resolve(result)
  await sending
  const back = open()
  expect(back.attachments.items.value.map(item => item.name)).toEqual(
    result === 'ok' ? ['2.pdf', '3.pdf'] : ['1.pdf', '2.pdf', '3.pdf']
  )
  expect(offerNwtFile).toHaveBeenCalledTimes(1)
  back.close()
})

it('授权时切走，不提交文件，重开时仍保留原件', async () => {
  const pending = deferred<string[]>()
  const offerNwtFile = vi.fn()
  const a = open(ip, { grantFilePaths: () => pending.promise, offerNwtFile })
  a.attachments.add(null, '附件.pdf', '/tmp/附件.pdf')
  const sending = a.send()
  a.close()
  pending.resolve(['/tmp/附件.pdf'])
  await sending
  expect(offerNwtFile).not.toHaveBeenCalled()
  expect(useNwtStore().hasDraft(ip)).toBe(true)
  const back = open()
  expect(back.attachments.items.value.map(item => item.name)).toEqual(['附件.pdf'])
  expect(back.attachments.busy.value).toBe(false)
  back.close()
})

it.each(['ok', 'network'] as const)('图片提交后重开会话，仅处理原图的 %s 结果，不重复发送', async result => {
  const pending = deferred<NwtResult>()
  const started = deferred<void>()
  const api = { sendNwtImageBytes: vi.fn(() => { started.resolve(); return pending.promise }) }
  const a = open(ip, api)
  const original = new Blob(['1']), next = new Blob(['2'])
  a.attachments.add(original, '截图.png')
  const sending = a.send()
  await started.promise
  a.close()
  const back = open(ip, api)
  expect(back.attachments.busy.value).toBe(true)
  back.attachments.add(next, '截图.png')
  await back.send()
  pending.resolve(result)
  await sending
  expect(back.attachments.busy.value).toBe(false)
  expect(back.attachments.failed.value).toBe(result === 'network')
  const files = back.attachments.items.value.map(item => item.file)
  expect(files).toHaveLength(result === 'ok' ? 1 : 2)
  expect(files.at(-1)).toBe(next)
  if (result !== 'ok') expect(files[0]).toBe(original)
  expect(api.sendNwtImageBytes).toHaveBeenCalledTimes(1)
  back.close()
})
