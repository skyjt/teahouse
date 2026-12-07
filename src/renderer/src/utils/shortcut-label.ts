import type { SettingsView } from '../../../shared/ipc'
import { tr } from './i18n'

/** Display an Electron accelerator with the modifier shown on the user's keyboard. */
export function shortcutLabel(accelerator: string, isMac: boolean): string {
  return accelerator.trim().replace('CommandOrControl', isMac ? '⌘' : 'Ctrl').replace(/\+/g, ' + ')
}

export function captureShortcutHint(config: Pick<SettingsView, 'captureShortcut' | 'shortcutStatus'> | null, isMac: boolean): string {
  const keys = config?.shortcutStatus.capture && shortcutLabel(config.captureShortcut, isMac)
  return keys ? tr('截图（{0}）', { 0: keys }) : tr('截图')
}
