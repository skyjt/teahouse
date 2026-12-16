<script setup lang="ts">
import { tr } from '../utils/i18n'
// 沉浸式无标题栏（决议 #49）：Windows / Linux 右上角自绘窗口控制按钮。
// macOS 使用系统红绿灯（hiddenInset），只保留设置窗的内描边。
// 关闭走 window.close()，主窗复用「关闭进托盘」逻辑；最小化/最大化经 IPC。
import { onMounted, onUnmounted, ref } from 'vue'
import type { AppInfo } from '../../../shared/ipc'

const props = withDefaults(defineProps<{ buttons?: 'all' | 'close'; info?: AppInfo }>(), { buttons: 'all' })

const platform = ref('')
const solidEdge = ref(false)
const maximized = ref<boolean>()
let stopMaximize: (() => void) | null = null

onMounted(async () => {
  const info = props.info ?? await window.pantry.getAppInfo()
  platform.value = info.platform
  solidEdge.value = info.platform === 'linux' || info.windows7
  if (info.platform === 'darwin' || props.buttons !== 'all') return
  stopMaximize = window.pantry.onWinMaximizeChanged((next) => {
    maximized.value = next
  })
  const initial = await window.pantry.isWindowMaximized()
  maximized.value ??= initial
})

onUnmounted(() => {
  stopMaximize?.()
})

function minimize(): void {
  void window.pantry.minimizeWindow()
}

function toggleMaximize(): void {
  // Linux 窗口管理器异步切换，IPC 的即时返回值可能滞后于 maximize / unmaximize 事件。
  void window.pantry.toggleMaximizeWindow()
}

function close(): void {
  // 决议 #59：不许用 DOM window.close() —— Electron 对渲染层发起的关闭走
  // CloseImmediately，绕过主进程 close 事件，"关闭进托盘"会失效直接退出。
  void window.pantry.closeWindow()
}
</script>

<template>
  <div
    v-if="buttons === 'close' || (solidEdge && !maximized)"
    class="window-edge"
    :class="{ solid: solidEdge }"
    aria-hidden="true"
  ></div>
  <div v-if="platform && platform !== 'darwin'" class="win-controls">
    <button
      v-if="buttons === 'all'"
      type="button"
      class="ctrl"
      :title="tr('最小化')"
      :aria-label="tr('最小化')"
      @click="minimize"
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M1 5h8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
    </button>
    <button
      v-if="buttons === 'all'"
      type="button"
      class="ctrl"
      :title="maximized ? tr('还原') : tr('最大化')"
      :aria-label="maximized ? tr('还原') : tr('最大化')"
      @click="toggleMaximize"
    >
      <svg v-if="maximized" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path
          d="M3 3V1.6c0-.33.27-.6.6-.6h4.8c.33 0 .6.27.6.6v4.8c0 .33-.27.6-.6.6H7"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
        />
        <rect x="1" y="3" width="6" height="6" rx="0.6" fill="none" stroke="currentColor" stroke-width="1.2" />
      </svg>
      <svg v-else width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <rect x="1" y="1" width="8" height="8" rx="0.6" fill="none" stroke="currentColor" stroke-width="1.2" />
      </svg>
    </button>
    <button type="button" class="ctrl close" :title="tr('关闭')" :aria-label="tr('关闭')" @click="close">
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
/* 边线跟随视口，避开内容尺寸和缩放的影响。保留边缘拖拽、缩放和按钮命中区。 */
.window-edge {
  position: fixed;
  inset: 0;
  z-index: 1201;
  pointer-events: none;
  border: 1px solid rgba(45, 63, 88, 0.26);
}
html[data-theme='dark'] .window-edge { border-color: rgba(255, 255, 255, 0.18); }
/* Linux 和 Windows 7 可能没有窗口阴影，用不透明灰线分隔同色窗口。 */
.window-edge.solid { border-color: #9da4ad; }
html[data-theme='dark'] .window-edge.solid { border-color: #68717d; }
.win-controls {
  position: fixed;
  top: 0;
  right: 0;
  height: 32px;
  display: flex;
  z-index: 60; /* 永远盖在弹层之上，任何状态都能操作窗口 */
  -webkit-app-region: no-drag;
}
.ctrl {
  width: 42px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--text-2);
  display: grid;
  place-items: center;
  padding: 0;
}
.ctrl:focus-visible { outline-offset: -3px; }
.ctrl:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}
.ctrl.close:hover {
  background: #e81123;
  color: #fff;
}
</style>
