import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantSource, AssistantTodo } from '../../../shared/assistant'
import { tr } from '../utils/i18n'

// 编译模板以核对实际按钮的点击、无障碍名称和等待状态，无需启动渲染窗口。
const file = readFileSync(new URL('../components/AssistantTodoButton.vue', import.meta.url), 'utf8')
const script = compileScript(parse(file).descriptor, { id: 'todo-button', inlineTemplate: true })
const code = ts.transpileModule(script.content, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText

const source: AssistantSource = { convId: 'group:a', msgId: 'm1', seq: 1, ts: 1, text: '清单准备好了吗？', sender: '小林' }

function harness() {
  const props = vue.shallowReactive({ source })
  const todos = vue.shallowReactive({
    busy: false, error: '', item: undefined as AssistantTodo | undefined,
    find(row: AssistantSource) { return this.item?.source.msgId === row.msgId ? this.item : undefined },
    act: vi.fn().mockResolvedValue(true)
  })
  const modules: Record<string, unknown> = {
    vue, '../utils/i18n': { tr }, './PantryIcon.vue': { default: {} },
    '../stores/assistant-todos': { useAssistantTodosStore: () => todos }
  }
  const component = new Function('require', 'exports', code + '\nreturn exports.default')((name: string) => modules[name], {})
  const emit = vi.fn()
  const render = component.setup(props, { emit })
  const button = () => render(props, []).props
  return { button, props, todos, emit }
}

describe('手动记为待办', () => {
  it('打开不自动保存，等待时连续点击仅添加所选原话一次', async () => {
    const { button, todos, emit } = harness()
    expect(button()).toMatchObject({ type: 'button', 'aria-label': '记为待办', 'aria-description': source.text })
    expect(todos.act).not.toHaveBeenCalled()
    const save = button().onClick()
    expect(button()).toMatchObject({ 'aria-busy': true, 'aria-disabled': true })
    await button().onClick()
    todos.item = { source, status: 'pending', updatedAt: 2 }
    await save
    expect(emit).toHaveBeenCalledWith('recorded', source)
    expect(button()['aria-label']).toBe('已记为待办')
    await button().onClick()
    expect(todos.act).toHaveBeenCalledOnce()
    expect(todos.act).toHaveBeenCalledWith('add', source)
  })

  it.each(['done', 'cancelled'] as const)('个人清单中的 %s 项不能在回顾中被重开', async status => {
    const { button, todos } = harness()
    todos.item = { source, status, updatedAt: 2 }
    expect(button()).toMatchObject({ 'aria-disabled': true, 'data-status': status })
    expect(button().title).toContain('我的待办')
    await button().onClick()
    expect(todos.act).not.toHaveBeenCalled()
  })

  it('其他操作占用时忽略点击，失败原位提示并允许重试', async () => {
    const { button, todos } = harness()
    todos.busy = true
    await button().onClick()
    expect(todos.act).not.toHaveBeenCalled()
    todos.busy = false
    todos.error = '原消息不可用'
    todos.act.mockResolvedValueOnce(false)
    await button().onClick()
    expect(button().class).toContain('failed')
    expect(button().title).toContain(todos.error)
    expect(button()['aria-disabled']).toBe(false)
    await button().onClick()
    expect(button().class).not.toContain('failed')
    expect(todos.act).toHaveBeenCalledTimes(2)
  })

  it('复用按钮时不把迟到的错误带给另一条来源', async () => {
    const { button, props, todos } = harness()
    todos.act.mockRejectedValueOnce(new Error())
    const save = button().onClick()
    props.source = { ...source, msgId: 'm2' }
    await save
    expect(button().title).toBe('记为待办')
    expect(button()['aria-busy']).toBe(false)
  })
})
