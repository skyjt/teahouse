import { initLanguage } from './utils/i18n'
import { createApp, shallowRef } from 'vue'
import { createPinia } from 'pinia'
import type { SettingsView } from '../../shared/ipc'
import { loadRendererRoot, resolveRendererEntry } from './renderer-entry'
import { installLinuxNumpad } from './utils/linux-numpad'
import { copyEmojiSelection } from './utils/emoji-selection'
import './styles/tokens.css'

async function bootstrap(): Promise<void> {
  document.addEventListener('copy', copyEmojiSelection)
  if (navigator.platform.startsWith('Linux')) installLinuxNumpad()
  const entry = resolveRendererEntry(location.hash)
  if (entry === 'capture') document.documentElement.dataset.window = 'capture'
  // 设置窗复用语言初始化读取的配置，入口模块加载期间的更新也不会丢失。
  const snapshot = entry === 'settings' ? shallowRef<SettingsView>() : undefined
  const [root] = await Promise.all([loadRendererRoot(entry), initLanguage(snapshot)])
  const app = createApp(root.default, snapshot ? { snapshot } : null).use(createPinia())
  app.config.errorHandler = error => {
    window.pantry.reportDiagnosticError('vue', error instanceof Error ? error.name : 'Error')
    console.error(error)
  }
  app.mount('#app')
  if (entry === 'main') window.pantry.mainReady()
}

void bootstrap().catch(error => {
  window.pantry.reportDiagnosticError('bootstrap', error instanceof Error ? error.name : 'Error')
  console.error(error)
})
