<script setup lang="ts">
// 沉浸式拖拽带（决议 #49/#52）：Windows 和 Linux 主窗还允许在标题行的空白处拖动。
// macOS / Windows 用 CSS 拖拽区（-webkit-app-region: drag，系统级实现）；
// Linux 上 Electron 的 CSS 拖拽区命中计算不可靠（UOS 实测会吞掉客户区点击），
// 改为 Pointer Capture + 主进程光标跟随的 JS 拖拽，行为对用户无差异。
import { onMounted, onUnmounted, ref } from 'vue'
import type { AppInfo } from '../../../shared/ipc'

const props = defineProps<{ info?: AppInfo }>()
const jsDrag = ref(false)
const cssDrag = ref(false)
let dragPointer: number | undefined

onMounted(async () => {
  const info = props.info ?? await window.pantry.getAppInfo()
  jsDrag.value = info.platform === 'linux'
  cssDrag.value = !jsDrag.value
})

onUnmounted(() => endDrag())

// 只接受空白区域本身的事件。按钮、输入框和弹层即使位于标题行也不能启动拖动。
function isDragSurface(target: EventTarget | null): target is HTMLElement {
  return jsDrag.value && target instanceof HTMLElement && target.hasAttribute('data-window-drag')
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || dragPointer !== undefined || !isDragSurface(event.target)) return
  event.target.setPointerCapture(event.pointerId)
  dragPointer = event.pointerId
  void window.pantry.beginWindowDrag()
}

function endDrag(event?: PointerEvent): void {
  if (dragPointer === undefined || (event && event.pointerId !== dragPointer)) return
  dragPointer = undefined
  void window.pantry.endWindowDrag()
}

function onDoubleClick(event: MouseEvent): void {
  if (!isDragSurface(event.target)) return
  void window.pantry.toggleMaximizeWindow()
}
</script>

<template>
  <div
    class="window-drag"
    @pointerdown="onPointerDown"
    @pointerup="endDrag"
    @pointercancel="endDrag"
    @lostpointercapture="endDrag"
    @dblclick="onDoubleClick"
  >
    <div class="drag-strip" :class="{ 'css-drag': cssDrag }" data-window-drag></div>
    <slot />
  </div>
</template>

<style scoped>
.window-drag { display: contents; }
.drag-strip {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 32px;
  /* z 在常规内容之上、全屏弹层之下：弹层遮罩自然盖住拖拽带，顶部交互不受影响 */
  z-index: 12;
}
.drag-strip.css-drag {
  -webkit-app-region: drag;
}
</style>
