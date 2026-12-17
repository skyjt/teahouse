import { defineStore } from 'pinia'
import type { AssistantTodo, AssistantTodoStatus } from '../../../shared/assistant'
import { useAssistantReferences } from './assistant-references'
import { tr } from '../utils/i18n'

export const useAssistantTodosStore = defineStore('assistant-todos', () =>
  useAssistantReferences<AssistantTodo, 'add' | AssistantTodoStatus>(window.pantry.assistantTodos, code => {
    switch (code) {
      case 'temporary': return tr('聊天记录正使用临时存储，原待办已保留，暂时无法读写。')
      case 'stale': return tr('原消息已失效，无法更新待办')
      case 'load': return tr('待办读取失败，请重试')
      case 'save': return tr('待办保存失败，请检查本机存储')
    }
  }, true))
