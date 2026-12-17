import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import { personalStyles, type AssistantHabit, type AssistantSource } from '../../../shared/assistant'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'

const source = readFileSync(new URL('../components/AssistantHabits.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'habits', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

function habit(convId: string): AssistantHabit {
  const sources = ['清单收到了', '下午两点见', '下周再核对'].map((text, seq) => ({
    convId, text, seq, msgId: convId + seq, ts: seq + 100, sender: '我'
  }))
  return { convId, token: 'v1-' + convId, suggested: 'concise', sources }
}

function harness(items: AssistantHabit[] = [habit('group:a')]) {
  const onDeactivated = vi.fn()
  const modules: Record<string, object> = {
    vue: { ...vue, onDeactivated }, './PantryIcon.vue': { default: () => null },
    '../utils/i18n': { tr }, '../utils/escape': { isPlainEscape }, '../../../shared/assistant': { personalStyles }
  }
  const component = new Function('require', 'exports', code + '\nreturn exports.default')(
    (id: string) => modules[id], {})
  const emit = vi.fn()
  const conversationName = (id: string) => id === 'group:a' ? '项目组' : '小林'
  const props = vue.reactive({
    items, busy: false, error: '', learning: true, manual: false, locateFailed: false, conversationName,
    sourceTitle: (s: AssistantSource) => conversationName(s.convId) + ' · 09:35'
  })
  const render = component.setup(props, { emit })
  const tree = (): vue.VNode => render(props, [])
  function nodes(node: vue.VNode): vue.VNode[] {
    const children = Array.isArray(node.children) ? node.children.filter(vue.isVNode).flatMap(nodes) : []
    return [node, ...children]
  }
  function find(value: string, attr = 'data-action', index = 0) {
    return nodes(tree()).filter(node => node.props?.[attr] === value)[index]?.props
  }
  const dialog = { open: false, showModal() { this.open = true }, close() { this.open = false } }
  const focus = vi.fn()
  const root = tree()
  const rootRef = root.props!.ref as vue.Ref
  const dialogRef = nodes(root).find(node => node.type === 'dialog')!.props!.ref as vue.Ref
  rootRef.value = { querySelector: () => ({ focus }) }
  dialogRef.value = dialog
  return { props, emit, html: () => renderToString(tree()), find, dialog, focus,
    leave: onDeactivated.mock.calls[0][0], key: root.props!.onKeydown }
}

describe('会话表达习惯', () => {
  it('样例不足或没有一致建议时不提供采纳入口，展开原话后可定位到对应消息', async () => {
    const first = habit('group:a')
    first.sources.pop()
    const other = habit('single:b')
    delete other.suggested
    const { html, find, emit } = harness([first, other])
    const content = await html()
    for (const label of ['项目组', '小林', '积累中 · 2/3', '近期表达还不够一致']) expect(content).toContain(label)
    expect(content).not.toContain(other.sources[2].text)
    expect(find('apply')).toBeUndefined()
    expect(find('edit')).toBeUndefined()
    find('sources', 'data-action', 1)!.onClick()
    expect(await html()).toContain('小林 · 09:35')
    expect(await html()).toContain(other.sources[2].text)
    find('habit-source', 'class', 2)!.onClick()
    expect(emit).toHaveBeenCalledWith('locate', other.sources[2])
  })

  it('采纳前后都能修改，选择后仍需确认，提交只含当前会话和版本、选项', async () => {
    const { html, find, emit, props } = harness()
    const item = props.items[0]
    const request = { action: 'apply', convId: item.convId, token: item.token }
    expect(await html()).toContain('建议 · 简短直接')
    find('edit')!.onClick()
    expect(find('concise', 'data-style')!['aria-pressed']).toBe(true)
    find('plain', 'data-style')!.onClick()
    expect(find('plain', 'data-style')!['aria-pressed']).toBe(true)
    expect(emit).not.toHaveBeenCalled()
    find('apply')!.onClick()
    expect(emit).toHaveBeenCalledWith('act', { ...request, style: 'plain' })
    item.applied = 'plain'
    expect(await html()).toContain('已采纳 · 句末少用句号')
    expect(find('apply')).toBeUndefined()
    find('edit')!.onClick()
    expect(find('apply')!.disabled).toBe(true)
    find('polite', 'data-style')!.onClick()
    expect(find('apply')!.disabled).toBe(false)
    find('apply')!.onClick()
    expect(emit).toHaveBeenLastCalledWith('act', { ...request, style: 'polite' })
  })

  it('Esc 取消编辑并交还焦点，样例刷新后不把旧的选择套到新建议', async () => {
    const { find, props, emit, key, focus } = harness()
    find('edit')!.onClick()
    await vue.nextTick()
    expect(focus).toHaveBeenCalledOnce()
    const event = { key: 'Escape', preventDefault: vi.fn() }
    key({ ...event, isComposing: true })
    expect(event.preventDefault).not.toHaveBeenCalled()
    key(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledTimes(2)
    expect(find('casual', 'data-style')).toBeUndefined()
    find('edit')!.onClick()
    find('casual', 'data-style')!.onClick()
    props.items[0].token = 'v2'
    expect(find('casual', 'data-style')).toBeUndefined()
    find('apply')!.onClick()
    expect(emit).toHaveBeenCalledWith('act', { action: 'apply', convId: 'group:a', token: 'v2', style: 'concise' })
  })

  it('手动习惯优先。暂停学习后可核对和忘记，不能确认建议，忙碌时不重复写入', async () => {
    const { props, emit, find, html } = harness()
    const { convId, token } = props.items[0]
    props.manual = true
    expect(await html()).toContain('手动设置的回复习惯优先')
    find('defer')!.onClick()
    expect(emit).toHaveBeenCalledWith('act', { action: 'defer', convId, token })
    props.learning = false
    expect(await html()).toContain('已暂停学习和使用')
    expect(find('apply')).toBeUndefined()
    expect(find('defer')).toBeUndefined()
    find('settings')!.onClick()
    expect(emit).toHaveBeenCalledWith('settings')
    find('sources')!.onClick()
    expect(await html()).toContain(props.items[0].sources[0].text)
    props.busy = true
    find('forget')!.onClick()
    expect(emit).toHaveBeenCalledTimes(2)
    props.busy = false
    find('forget')!.onClick()
    expect(emit).toHaveBeenLastCalledWith('act', { action: 'forget', convId, token })
  })

  it('清除全部须再次确认，取消或离开页面后不执行旧确认', () => {
    const { dialog, find, emit, leave } = harness()
    find('clear')!.onClick()
    expect(dialog.open).toBe(true)
    expect(emit).not.toHaveBeenCalled()
    find('cancel-clear')!.onClick()
    expect(dialog.open).toBe(false)
    find('clear')!.onClick()
    leave()
    expect(dialog.open).toBe(false)
    find('confirm-clear')!.onClick()
    expect(emit).not.toHaveBeenCalled()
    find('clear')!.onClick()
    find('confirm-clear')!.onClick()
    expect(dialog.open).toBe(false)
    expect(emit).toHaveBeenCalledWith('act', { action: 'clear' })
  })

  it('读取中和读取失败不误报为空，原话定位失败可重试', async () => {
    const { html, find, emit, props } = harness([])
    expect(await html()).toContain('至少 3 条不同的消息')
    props.busy = true
    expect(await html()).toContain('加载中')
    props.busy = false
    props.error = '读取失败'
    expect(await html()).not.toContain('还没有表达习惯')
    expect(await html()).toContain('读取失败')
    props.error = ''
    props.locateFailed = true
    expect(await html()).toContain('无法定位这条记录')
    find('retry')!.onClick()
    expect(emit).toHaveBeenCalledWith('retry')
  })
})
