import { defineStore } from 'pinia'
import type { AssistantMemory } from '../../../shared/assistant'
import { useAssistantReferences } from './assistant-references'
import { tr } from '../utils/i18n'

export const useAssistantMemoriesStore = defineStore('assistant-memories', () =>
  useAssistantReferences<AssistantMemory, 'remember' | 'forget'>(window.pantry.assistantMemories, code => {
    switch (code) {
      case 'temporary': return tr('临时存储下无法使用个人记忆')
      case 'stale': return tr('原消息已失效，无法更新记忆')
      case 'load': return tr('记忆读取失败，请重试')
      case 'save': return tr('记忆保存失败，请检查本机存储')
    }
  }))
