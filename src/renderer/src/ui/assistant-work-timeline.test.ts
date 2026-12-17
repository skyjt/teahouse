import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantWorkThread } from '../../../shared/assistant'
import { workLabel } from '../utils/assistant-work'
import { tr } from '../utils/i18n'
import { separatorTime } from '../utils/time'

const source = readFileSync(new URL('../components/AssistantWorkTimeline.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'work', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

const first = { convId: 'group:a', seq: 1, msgId: 'q', ts: 100, sender: '陈晨', text: '请提交采购清单' }
const reply = { ...first, seq: 2, msgId: 'r', ts: 120000, sender: '本人', text: '好，我来办。' }
const latest = { ...reply, seq: 3, msgId: 's', ts: 180000, text: '发过去了。' }

function harness(embedded = false) {
  const thread: AssistantWorkThread = { events: [
    { kind: 'waiting', source: first }, { kind: 'promised', source: reply }, { kind: 'submitted', source: latest }
  ] }
  const props = vue.reactive({ thread, chatName: '项目组', embedded, disabled: false })
  const modules: Record<string, object> = {
    vue, './PantryIcon.vue': { default: () => null }, '../utils/i18n': { tr },
    '../utils/assistant-work': { workLabel }, '../utils/time': { separatorTime }
  }
  const component = new Function('require', 'exports', code + '\nreturn exports.default')(
    (id: string) => modules[id], {})
  const emit = vi.fn()
  const render = component.setup(props, { emit })
  const tree = (): vue.VNode => render(props, [])
  function buttons(node: vue.VNode): vue.VNode[] {
    if (node.type === 'button') return [node]
    return Array.isArray(node.children) ? node.children.filter(vue.isVNode).flatMap(buttons) : []
  }
  const toggle = () => buttons(tree()).find(node => node.props?.class === 'work-toggle')?.props
  const rows = () => buttons(tree()).filter(node => node.props?.['data-kind']).map(node => node.props!)
  return { props, emit, html: () => renderToString(tree()), toggle, rows }
}

describe('工作进展时间线', () => {
  it('折叠时保留事项和最近原话，发出只显示已提交，点击定位到最近一条', async () => {
    const { html, emit, toggle, rows } = harness()
    const content = await html()
    for (const text of [first.text, '项目组', '已提交', latest.sender, separatorTime(latest.ts), latest.text]) {
      expect(content).toContain(text)
    }
    expect(content).not.toContain(reply.text)
    expect(content).not.toContain('已完成')
    expect(toggle()!['aria-expanded']).toBe(false)
    expect(rows()).toHaveLength(1)
    rows()[0].onClick()
    expect(emit).toHaveBeenCalledWith('locate', latest)
  })

  it('展开按发生顺序显示每条原话一次，逐条定位后可收起', async () => {
    const { html, emit, toggle, rows } = harness()
    toggle()!.onClick()
    expect(toggle()!['aria-expanded']).toBe(true)
    expect(rows().map(row => row['data-kind'])).toEqual(['waiting', 'promised', 'submitted'])
    const content = await html()
    for (const [index, message] of [first, reply, latest].entries()) {
      expect(content.split(message.text)).toHaveLength(2)
      rows()[index].onClick()
      expect(emit).toHaveBeenNthCalledWith(index + 1, 'locate', message)
    }
    expect(content.match(/项目组/g)).toHaveLength(1)
    toggle()!.onClick()
    expect(rows()).toHaveLength(1)
  })

  it('待办已有原话，折叠和展开时只显示后续进展', async () => {
    const { html, emit, toggle, rows } = harness(true)
    const content = await html()
    expect(content).not.toContain(first.text)
    expect(content).not.toContain('项目组')
    expect(content).toContain('聊天进展')
    expect(rows()[0].class).toContain('todo-latest')
    toggle()!.onClick()
    expect(rows().filter(row => row.class.includes('todo-latest'))).toHaveLength(1)
    rows()[0].onClick()
    expect(emit).toHaveBeenLastCalledWith('locate', reply)
    expect(await html()).not.toContain(first.text)
    rows()[1].onClick()
    expect(emit).toHaveBeenLastCalledWith('locate', latest)
  })

  it('折叠时显示项目名，不把已变更的旧安排当成标题', async () => {
    const { props, html, toggle } = harness()
    props.thread.title = '星河项目'
    expect(await html()).toContain('星河项目')
    expect(await html()).not.toContain(first.text)
    toggle()!.onClick()
    expect(await html()).toContain(first.text)
  })

  it('切换事项后收起，单条原话没有展开按钮，私聊不重复发言人', async () => {
    const { props, toggle, rows, html } = harness()
    toggle()!.onClick()
    props.chatName = '陈晨 · 采购部'
    props.thread = { events: [{ kind: 'topic', source: { ...first, convId: 'single:a', msgId: 'new' } }] }
    const content = await html()
    expect(content).toContain('相关原话')
    expect(content).toContain(props.chatName)
    expect(content.match(/陈晨/g)).toHaveLength(1)
    expect(toggle()).toBeUndefined()
    props.thread.events = []
    expect(rows()).toHaveLength(0)
  })

  it('标明待确认、分歧和不完整的记录，核对来源时禁用展开与定位', async () => {
    const { props, toggle, rows, html } = harness()
    props.thread.incomplete = true
    props.thread.events[2].kind = 'pending'
    expect(await html()).toContain('尚待确认')
    props.thread.events[2].kind = 'conflict'
    const content = await html()
    expect(content).toContain('有分歧，需核对')
    expect(content).toContain('仅显示部分记录')
    props.disabled = true
    expect(toggle()!.disabled).toBe(true)
    expect(rows()[0].disabled).toBe(true)
  })
})
