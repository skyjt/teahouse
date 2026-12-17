import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantTodo } from '../../../shared/assistant'
import { progressLabel } from '../utils/assistant-recap'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'

// 连同模板一起编译，直接操作渲染出的按钮，确保最新进展与个人操作引用不同的原话。
const source = readFileSync(new URL('../components/AssistantTodos.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'todos', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

const original = { convId: 'group:a', seq: 1, msgId: 'q', ts: 100, text: '今天能发清单吗？', sender: '陈晨' }
const latest = { ...original, seq: 2, msgId: 'a', ts: 200, text: '我来发，你不用发了。', sender: '小林' }
function harness() {
  const todo: AssistantTodo = { source: original, latest, updatedAt: 80, status: 'pending', progress: 'taken' }
  const todos = vue.reactive({ items: [todo], busy: false, error: '', act: vi.fn().mockResolvedValue(true) })
  const modules: Record<string, object> = {
    vue: { ...vue, onMounted: vi.fn() }, './PantryIcon.vue': { default: () => null },
    './AssistantWorkTimeline.vue': { default: () => null },
    '../stores/assistant-todos': { useAssistantTodosStore: () => todos },
    '../utils/assistant-recap': { progressLabel }, '../utils/i18n': { tr },
    '../utils/ime': { isImeCompositionKey }, '../utils/time': { separatorTime: () => '09:35' }
  }
  const component = new Function('require', 'exports', code + '\nreturn exports.default')(
    (id: string) => modules[id], {})
  const emit = vi.fn()
  const props = { sourceTitle: () => '项目组 · 陈晨', locateFailed: false }
  const render = component.setup(props, { emit })
  const tree = (): vue.VNode => render(props, [])
  function nodes(node: vue.VNode): vue.VNode[] {
    const children = Array.isArray(node.children) ? node.children.filter(vue.isVNode).flatMap(nodes) : []
    return [node, ...children]
  }
  function find(attr: string, value: string) {
    return nodes(tree()).find(node => node.props?.[attr] === value)!.props!
  }
  return { todos, emit, html: () => renderToString(tree()), find }
}

describe('我的待办', () => {
  it('筛选支持左右方向键循环切换，不截获输入法组词按键', async () => {
    const { find, html } = harness()
    const buttons = ['pending', 'done', 'cancelled'].map(status => ({
      focus: vi.fn(), click: find('data-status', status).onClick
    }))
    const key = { currentTarget: { querySelectorAll: () => buttons }, target: buttons[0], key: 'ArrowLeft', preventDefault: vi.fn() }
    const filters = find('class', 'filters choice-group')
    filters.onKeydown({ ...key, isComposing: true })
    expect(key.preventDefault).not.toHaveBeenCalled()
    filters.onKeydown(key)
    expect(buttons[2].focus).toHaveBeenCalledOnce()
    expect(await html()).toContain('暂无已取消事项')
  })

  it('手动状态独立于聊天进展，两条原话都能定位，完成和取消只操作最初的消息', async () => {
    const { todos, html, find, emit } = harness()
    const content = await html()
    for (const text of ['项目组 · 陈晨', original.text, '小林已接手', latest.text]) expect(content).toContain(text)
    expect(content.match(/项目组/g)).toHaveLength(1)
    expect(content).toContain('09:35')
    find('class', 'todo-source').onClick()
    expect(emit).toHaveBeenLastCalledWith('locate', original)
    find('class', 'todo-latest').onClick()
    expect(emit).toHaveBeenLastCalledWith('locate', latest)
    for (const action of ['done', 'cancelled'] as const) {
      await find('data-action', action).onClick()
      expect(todos.act).toHaveBeenLastCalledWith(action, original)
      todos.items[0].status = action
      expect(await html()).toContain('暂无待处理事项')
      find('data-status', action).onClick()
      expect(await html()).toContain(original.text)
      await find('data-action', 'pending').onClick()
      expect(todos.act).toHaveBeenLastCalledWith('pending', original)
      todos.items[0].status = 'pending'
      find('data-status', 'pending').onClick()
    }
  })

  it('等待写入时不重复操作，读取失败时显示重试，空态不误报', async () => {
    const { todos, html, find, emit } = harness()
    todos.busy = true
    await find('data-action', 'done').onClick()
    expect(todos.act).not.toHaveBeenCalled()
    todos.items = []
    expect(await html()).toContain('加载中')
    todos.error = '读取失败'
    todos.busy = false
    expect(await html()).toContain('读取失败')
    expect(await html()).not.toContain('暂无待处理事项')
    find('class', 'retry').onClick()
    expect(emit).toHaveBeenCalledWith('retry')
  })
})
