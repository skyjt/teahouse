import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantSource } from '../../../shared/assistant'
import { tr } from '../utils/i18n'

const source = readFileSync(new URL('../components/AssistantMemories.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'memories', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

const original = { convId: 'group:a', seq: 1, msgId: 'q', ts: 100, text: '清单用 V2 版', sender: '陈晨' }
const other = { ...original, convId: 'single:b', msgId: 'b', text: '周三联调', sender: '小林' }
function harness() {
  const memories = vue.reactive({
    items: [original, other].map(source => ({ source, createdAt: 10 })),
    busy: false, error: '', act: vi.fn().mockResolvedValue(true)
  })
  const onActivated = vi.fn()
  const onDeactivated = vi.fn()
  const modules: Record<string, object> = {
    vue: {
      ...vue, onMounted: vi.fn(), onUnmounted: vi.fn(), onActivated, onDeactivated,
      withDirectives: (node: vue.VNode) => node
    },
    './PantryIcon.vue': { default: () => null }, '../utils/i18n': { tr },
    '../stores/assistant-memories': { useAssistantMemoriesStore: () => memories }
  }
  const body = {}
  const doc = { body, activeElement: body }
  const component = new Function('require', 'exports', 'document', code + '\nreturn exports.default')(
    (id: string) => modules[id], {}, doc)
  const emit = vi.fn()
  const conversationName = (id: string) => id === original.convId ? '项目组' : '小林'
  const props = {
    conversationName, sourceTitle: (s: AssistantSource) => conversationName(s.convId) + ' · 09:35', locateFailed: false
  }
  const render = component.setup(props, { emit })
  const tree = (): vue.VNode => render(props, [])
  const focus = vi.fn()
  const focusRow = vi.fn()
  const container = tree().props!.ref as vue.Ref
  container.value = {
    isConnected: true, querySelector: () => ({ focus }),
    querySelectorAll: () => memories.items.map(() => ({ focus: focusRow }))
  }
  function nodes(node: vue.VNode): vue.VNode[] {
    const children = Array.isArray(node.children) ? node.children.filter(vue.isVNode).flatMap(nodes) : []
    return [node, ...children]
  }
  function find(attr: string, value: string) {
    return nodes(tree()).find(node => node.props?.[attr] === value)!.props!
  }
  return { memories, emit, props, html: () => renderToString(tree()), find, focus, focusRow,
    enter: onActivated.mock.calls[0][0], leave: onDeactivated.mock.calls[0][0] }
}

describe('个人记忆', () => {
  it('按聊天名或原话筛选，保留时间，定位和忘记都作用于筛选后的原消息', async () => {
    const { memories, html, find, emit, focus, enter, leave } = harness()
    enter()
    expect(focus).toHaveBeenCalledOnce()
    const search = find('type', 'search')['onUpdate:modelValue']
    search('  v2 ')
    expect(await html()).toContain('项目组 · 09:35')
    expect(await html()).not.toContain(other.text)
    search('没有这个词')
    expect(await html()).toContain('没有匹配的记忆')
    search('小林')
    expect(await html()).toContain(other.text)
    find('class', 'memory-source').onClick()
    expect(emit).toHaveBeenCalledWith('locate', other)
    expect(memories.act).not.toHaveBeenCalled()
    const forgetting = find('data-action', 'forget').onClick()
    memories.items = []
    await forgetting
    expect(memories.act).toHaveBeenCalledWith('forget', other)
    expect(focus).toHaveBeenCalledTimes(2)
    expect(await html()).toContain('已忘记，原消息仍在聊天中。')
    expect(await html()).toContain('选择「记住这条」')
    leave()
    expect(await html()).not.toContain('已忘记')
  })

  it('忙碌时不重复忘记，移除后接续下一条的焦点，定位失败可重试', async () => {
    const { memories, html, find, emit, props, focusRow, leave } = harness()
    memories.busy = true
    await find('data-action', 'forget').onClick()
    expect(memories.act).not.toHaveBeenCalled()
    memories.busy = false
    const forgetting = find('data-action', 'forget').onClick()
    memories.items.shift()
    await forgetting
    expect(focusRow).toHaveBeenCalledOnce()
    leave()
    props.locateFailed = true
    expect(await html()).toContain('无法定位这条记录')
    find('class', 'retry').onClick()
    expect(emit).toHaveBeenCalledWith('retry')
  })

  it('读取中和失败时不误报为空，忘记失败不会显示成功', async () => {
    const { memories, html, find } = harness()
    memories.act.mockResolvedValue(false)
    await find('data-action', 'forget').onClick()
    memories.error = '写入失败'
    expect(await html()).toContain('写入失败')
    expect(await html()).not.toContain('已忘记')
    memories.items = []
    expect(await html()).not.toContain('还没有记住')
    memories.error = ''
    memories.busy = true
    expect(await html()).toContain('加载中')
  })
})
