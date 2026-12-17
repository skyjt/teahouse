import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantBriefItem, AssistantSource } from '../../../shared/assistant'
import { briefGroups } from '../utils/assistant-brief'
import { tr } from '../utils/i18n'
import { separatorTime } from '../utils/time'

const file = readFileSync(new URL('../components/AssistantBrief.vue', import.meta.url), 'utf8')
const script = compileScript(parse(file).descriptor, { id: 'brief', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

const first = { convId: 'group:a', seq: 1, msgId: 'q', ts: 100, sender: '陈晨', text: '验收能安排在周三吗？' }
const latest = { ...first, seq: 2, msgId: 'r', ts: 120000, sender: '小余', text: '我来安排，你不用管了。' }
const updated: AssistantBriefItem = { kind: 'updated', source: first, latest: { kind: 'taken', source: latest } }

function harness(items: AssistantBriefItem[]) {
  const props = vue.reactive({
    items, disabled: false,
    sourceTitle: (s: AssistantSource) => ['项目组', s.sender, separatorTime(s.ts)].join(' · ')
  })
  const todo = () => null
  const modules: Record<string, object> = {
    vue, './PantryIcon.vue': { default: () => null }, './AssistantTodoButton.vue': { default: todo },
    '../utils/i18n': { tr }, '../utils/assistant-brief': { briefGroups }
  }
  const component = new Function('require', 'exports', code + '\nreturn exports.default')(
    (id: string) => modules[id], {})
  const emit = vi.fn()
  const render = component.setup(props, { emit })
  const tree = (): vue.VNode => render(props, [])
  function controls(node: vue.VNode): vue.VNode[] {
    if (node.type === 'button' || node.type === todo) return [node]
    return Array.isArray(node.children) ? node.children.filter(vue.isVNode).flatMap(controls) : []
  }
  const buttons = (name: string) => controls(tree()).filter(node => node.props?.class === name).map(node => node.props!)
  const bookmarks = () => controls(tree()).filter(node => node.type === todo).map(node => node.props!.source)
  return { props, emit, html: () => renderToString(tree()), buttons, bookmarks }
}

describe('工作简报', () => {
  it('按类别显示非空组，组内保序，已转交的事项收起且不能记为待办', async () => {
    const items = (['review', 'waiting', 'todo', 'promise', 'reply', 'reply'] as const).map((kind, index) => ({
      kind, source: { ...first, seq: index + 3, msgId: 'm' + index, text: '问题' + index }
    }))
    const { html, buttons, bookmarks, emit, props } = harness([updated, ...items])
    const folded = await html()
    expect(folded).toMatch(/等我答复.*问题4.*问题5.*我已答应.*我的待办.*等待反馈.*需要核对.*已有进展/s)
    expect(folded).not.toContain(first.text)
    expect(buttons('brief-toggle')[0]['aria-expanded']).toBe(false)
    buttons('brief-toggle')[0].onClick()
    const expanded = await html()
    for (const text of ['项目组', first.sender, separatorTime(first.ts), first.text, '已接手', latest.sender,
      separatorTime(latest.ts), latest.text]) expect(expanded).toContain(text)
    expect(bookmarks()).toEqual([4, 5, 3, 2, 1, 0].map(index => items[index].source))
    buttons('brief-source').at(-1)!.onClick()
    buttons('brief-latest')[0].onClick()
    expect(emit.mock.calls).toEqual([['locate', first], ['locate', latest]])
    props.items = [updated]
    await vue.nextTick()
    expect(buttons('brief-toggle')[0]['aria-expanded']).toBe(false)
    expect(await html()).not.toContain('等我答复')
  })

  it('书签只关联原话，分歧和截断明确可见，核验期间禁用定位', async () => {
    const conflict = { ...latest, text: '验收是周四', truncated: true }
    const { html, buttons, bookmarks, props } = harness([
      { kind: 'review', source: first, latest: { kind: 'conflict', source: conflict } }
    ])
    expect(await html()).toMatch(/需要核对.*有分歧，需核对.*验收是周四…/s)
    expect(bookmarks()).toEqual([first])
    expect(buttons('brief-toggle')).toHaveLength(0)
    props.disabled = true
    expect(buttons('brief-source')[0].disabled).toBe(true)
    expect(buttons('brief-latest')[0].disabled).toBe(true)
  })

  it('可能的后续单列原话和可定位来源，保留原分组、明确进展和唯一书签', async () => {
    const possible = { ...latest, seq: 3, msgId: 'p', sender: '李佳', text: '场地已订好', truncated: true }
    const { html, buttons, bookmarks, emit, props } = harness([
      { kind: 'review', source: first, latest: updated.latest, possible }
    ])
    expect(await html()).toMatch(/需要核对.*验收能安排.*已接手.*我来安排.*可能的后续.*项目组.*李佳.*场地已订好…/s)
    expect(bookmarks()).toEqual([first])
    buttons('brief-possible')[0].onClick()
    expect(emit).toHaveBeenCalledWith('locate', possible)
    props.disabled = true
    expect(buttons('brief-possible')[0].disabled).toBe(true)
  })
})
