import { initLanguage } from './utils/i18n'
import { createApp, nextTick, shallowRef, type Component } from 'vue'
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
  if (entry === 'main') {
    // 共用一次设置读取和订阅。窗口先提供可用的拖动、最小化等操作，挂载信号仍等主界面就绪。
    const snapshot = shallowRef<SettingsView>()
    const content = shallowRef<Component>()
    const frameReady = Promise.all([
      import('./MainWindowFrame.vue'), window.pantry.getAppInfo(), initLanguage(snapshot)
    ]).then(([frame, info]) => {
      mount(frame.default, { info, snapshot, content })
      // 让控件绘制和列表 IPC 与后续模块解析重叠。最小化或离屏时不能依赖动画帧唤醒。
      if (document.hidden) return
      return new Promise<void>(resolve => {
        const fallback = window.setTimeout(resolve, 32)
        requestAnimationFrame(() => {
          clearTimeout(fallback)
          window.setTimeout(resolve, 0)
        })
      })
    })
    const [root] = await Promise.all([loadRendererRoot(entry), frameReady])
    content.value = root.default
    await nextTick()
    window.pantry.mainReady()
    return
  }
  const snapshot = entry === 'settings' ? shallowRef<SettingsView>() : undefined
  const [root] = await Promise.all([loadRendererRoot(entry), initLanguage(snapshot)])
  mount(root.default, snapshot ? { snapshot } : null)
}

function mount(root: Component, props: Record<string, unknown> | null): void {
  const app = createApp(root, props).use(createPinia())
  app.config.errorHandler = error => {
    window.pantry.reportDiagnosticError('vue', error instanceof Error ? error.name : 'Error')
    console.error(error)
  }
  app.mount('#app')
}

void bootstrap().catch(error => {
  window.pantry.reportDiagnosticError('bootstrap', error instanceof Error ? error.name : 'Error')
  console.error(error)
})
