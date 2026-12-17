import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { AssistantHabit, AssistantResult } from '../../../shared/assistant'
import { tr } from '../utils/i18n'

const source = readFileSync(new URL('../components/AssistantMemoryPage.vue', import.meta.url), 'utf8')
  .split('<script setup lang="ts">')[1].split('</script>')[0]
const script = ts.transpileModule(source.replace(/^import .*$/gm, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText

function harness() {
  const chat = reactive({ selfId: 'self', pendingRemoval: null as { convId: string } | null })
  const assistant = reactive({ settings: { revision: 1, enabled: true, excluded: [] as string[] } })
  const api = {
    assistantHabits: vi.fn(() => new Promise<AssistantResult<AssistantHabit[]>>(resolve => requests.push(resolve))),
    onAssistantHabitsChanged: vi.fn()
  }
  const requests: Array<(reply: AssistantResult<AssistantHabit[]>) => void> = []
  const deps = {
    computed, ref, shallowRef, watch, tr, window: { pantry: api },
    onActivated: vi.fn(), onDeactivated: vi.fn(), onUnmounted: vi.fn(),
    useAssistantStore: () => assistant, useChatStore: () => chat,
    defineEmits: () => vi.fn(), defineProps: vi.fn()
  }
  const page = new Function(...Object.keys(deps), script +
    '\nreturn { showingHabits, items, error, run, busy }')(...Object.values(deps))
  const reply = async (index: number, token: string) => {
    requests[index]({ ok: true, value: [{ token, sources: [], convId: 'group:team' }] })
    await Promise.resolve()
  }
  return { page, api, chat, assistant, requests, reply,
    leave: deps.onDeactivated.mock.calls[0][0], enter: deps.onActivated.mock.calls[0][0] }
}

describe('个人记忆与表达习惯分开读取', () => {
  it('只在进入习惯页后读取，撤回时先清空，旧结果不能覆盖新状态', async () => {
    const { page, api, reply, leave, enter } = harness()
    const refresh = api.onAssistantHabitsChanged.mock.calls[0][0]
    refresh()
    expect(api.assistantHabits).not.toHaveBeenCalled()
    page.showingHabits.value = true
    refresh()
    await reply(1, 'new')
    await reply(0, 'stale')
    expect(page.items.value[0].token).toBe('new')
    refresh()
    expect(page.items.value).toEqual([])
    leave()
    await reply(2, 'after-leave')
    expect(page.items.value).toEqual([])
    enter()
    expect(api.assistantHabits).toHaveBeenCalledTimes(4)
  })

  it('切换身份、删除倒计时、排除和停用时都不展示旧会话', async () => {
    const { page, chat, assistant, reply } = harness()
    page.showingHabits.value = true
    chat.selfId = 'new-self'
    await reply(0, 'old-self')
    expect(page.items.value).toEqual([])
    expect(page.busy.value).toBe(true)
    await reply(1, 'current')
    chat.pendingRemoval = { convId: 'group:team' }
    await reply(2, 'removed')
    expect(page.items.value).toEqual([])
    chat.pendingRemoval = null
    assistant.settings.excluded = ['group:team']
    assistant.settings.revision++
    await reply(4, 'excluded')
    expect(page.items.value).toEqual([])
    assistant.settings.enabled = false
    await reply(3, 'late')
    expect(page.items.value).toEqual([])
  })

  it('提交期间不重复写入，依据失效时移除旧列表并提示刷新', async () => {
    const { page, requests, reply } = harness()
    page.showingHabits.value = true
    await reply(0, 'sample')
    const request = { action: 'forget', convId: 'group:team', token: 'sample' }
    const saving = page.run(request)
    await page.run(request)
    expect(requests).toHaveLength(2)
    requests[1]({ ok: false, error: 'stale' })
    await saving
    expect(page.items.value).toEqual([])
    expect(page.error.value).toContain('原话已变化')
  })
})
