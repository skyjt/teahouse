import type { SettingsView } from '../../../shared/ipc'
import { tr } from './i18n'

type SendKey = SettingsView['sendKey'] | undefined

/** 组词和 @ 候选已由调用方处理。原生 textarea 换行保留撤销，Win7 编辑器需手动替换选区。 */
export function chatEnterAction(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  mode: SendKey,
  win7Editor = false
): 'send' | 'newline' | 'native' {
  const modified = event.ctrlKey || event.metaKey
  if (!event.shiftKey && !event.altKey && (mode === 'ctrlEnter') === modified) return 'send'
  return modified || win7Editor ? 'newline' : 'native'
}

export function chatEnterHint(mode: SendKey, mac: boolean): string {
  if (mode !== 'ctrlEnter') return tr('Enter 发送，Shift+Enter 换行')
  return tr(mac ? '⌘+Enter 发送，Enter 换行' : 'Ctrl+Enter 发送，Enter 换行')
}
