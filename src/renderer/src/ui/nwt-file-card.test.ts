import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { computed, reactive, ref, type Ref } from 'vue'
import { expect, it, vi } from 'vitest'
import type { NwtMessage, NwtResult } from '../../../shared/nwt'
import { fileProgress } from '../utils/file-transfer'
import { formatBytes } from '../utils/format'
import { tr } from '../utils/i18n'

// 直接执行卡片的 setup，分别控制点击、IPC 返回与下一次消息快照的顺序。
const source = readFileSync(new URL('../components/NwtFileCard.vue', import.meta.url), 'utf8')
const script = parse(source).descriptor.scriptSetup!.content
const ast = ts.createSourceFile('card.ts', script, ts.ScriptTarget.Latest, true)
const body = ast.statements.filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(ast)).join('\n')
const setup = new Function('deps', ts.transpileModule(`
  const { window, defineProps, defineEmits, computed, ref, fileProgress, formatBytes, tr } = deps
  ${body}
  return { pending, showDirect, meta, progress, requestDirect }
`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText)

function card(directNwtFile: (id: string) => Promise<NwtResult>) {
  const file: NonNullable<NwtMessage['file']> = { name: '说明.txt', size: 1024, state: 'waiting' }
  const props = reactive({ id: 'file-id', canDirect: true, canCancel: true, file })
  const actions: Promise<NwtResult>[] = []
  const ui = setup({
    window: { pantry: { directNwtFile } }, defineProps: () => props,
    defineEmits: () => (_: string, run: () => Promise<NwtResult>) => actions.push(run()),
    computed, ref, fileProgress, formatBytes, tr
  }) as {
    pending: Ref<boolean>
    showDirect: Ref<boolean>
    meta: Ref<string>
    progress: Ref<ReturnType<typeof fileProgress> | undefined>
    requestDirect: () => void
  }
  return { ...ui, props, actions }
}

it('同一文件仅发起一次直发，回包先于快照时也不会重复提交或误报已保存', async () => {
  const direct = vi.fn(async () => 'ok' as const)
  const ui = card(direct)
  expect(ui.showDirect.value).toBe(true)
  ui.requestDirect()
  ui.requestDirect()
  expect(ui.pending.value).toBe(true)
  expect(direct).toHaveBeenCalledWith('file-id')
  expect(await ui.actions[0]).toBe('ok')
  expect(ui.meta.value).toBe('1.0 KB · 已请求直发')
  expect(ui.progress.value).toBeUndefined()
  expect(ui.showDirect.value).toBe(false)
  ui.requestDirect()
  expect(direct).toHaveBeenCalledTimes(1)
})

it('直发受限后仍保留原文件等待接收，切换会话再回来读取快照中的直发状态', async () => {
  const ui = card(async () => 'direct-unavailable')
  ui.requestDirect()
  expect(await ui.actions[0]).toBe('direct-unavailable')
  expect(ui.pending.value).toBe(false)
  expect(ui.meta.value).toBe('1.0 KB · 等待对端领取')
  ui.props.canDirect = false
  ui.requestDirect()
  expect(ui.actions).toHaveLength(1)
  ui.props.canDirect = true
  ui.props.file.directRequested = true
  expect(ui.showDirect.value).toBe(false)
  expect(ui.meta.value).toBe('1.0 KB · 已请求直发')
})

it('已发出的请求只关联点击时的消息，不能覆盖另一份同名文件', async () => {
  const ui = card(async () => 'ok')
  ui.requestDirect()
  ui.props.id = 'next-file'
  await ui.actions[0]
  expect(ui.showDirect.value).toBe(true)
  expect(ui.meta.value).toBe('1.0 KB · 等待对端领取')
})

it.each(['waiting', 'saving'] as const)('只展示真实的文件进度，终态移除进度条（%s）', state => {
  const ui = card(async () => 'ok')
  ui.props.file.state = state
  expect(ui.progress.value).toBeUndefined()
  ui.props.file.transferred = 512
  expect(ui.progress.value?.percent).toBe(50)
  expect(ui.meta.value).toBe('50% · 512 B / 1.0 KB')
  expect(ui.showDirect.value).toBe(false)
  ui.props.file.state = state === 'waiting' ? 'served' : 'saved'
  expect(ui.progress.value).toBeUndefined()
  expect(ui.meta.value).toBe('1.0 KB')
})
