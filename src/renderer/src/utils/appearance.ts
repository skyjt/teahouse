import { ref } from 'vue'
import type { SettingsView } from '../../../shared/ipc'
import { DEFAULT_APPEARANCE } from '../../../shared/appearance'
import '../styles/appearance.css'

// 输入框还需要根据字号重测草稿折行和表情占位宽度。
export const chatFontSize = ref<number>(DEFAULT_APPEARANCE.chatFontSize)

export function applyAppearance(settings: Pick<SettingsView, 'theme' | 'accentColor' | 'messageDensity' | 'chatFontSize'>): void {
  const { dataset, style } = document.documentElement
  dataset.theme = settings.theme ?? DEFAULT_APPEARANCE.theme
  dataset.accent = settings.accentColor ?? DEFAULT_APPEARANCE.accentColor
  dataset.density = settings.messageDensity ?? DEFAULT_APPEARANCE.messageDensity
  chatFontSize.value = settings.chatFontSize ?? DEFAULT_APPEARANCE.chatFontSize
  style.setProperty('--chat-font-size', chatFontSize.value + 'px')
  // 界面缩放由主进程 webContents.setZoomFactor 统一应用（决议 #257）。
  // 清理热更新或旧 renderer 留下的 inline CSS zoom，避免它参与输入法坐标换算。
  document.body.style.removeProperty('zoom')
}
