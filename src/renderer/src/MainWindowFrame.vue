<script setup lang="ts">
import { ref, watch, type Component, type ShallowRef } from 'vue'
import type { AppInfo, SettingsView } from '../../shared/ipc'
import WindowControls from './components/WindowControls.vue'
import WindowDragStrip from './components/WindowDragStrip.vue'
import { applyAppearance } from './utils/appearance'
import { applyPerformanceProfile } from './utils/performance-profile'
import { useChatStore } from './stores/chat'
import { useGroupsStore } from './stores/groups'
import { usePeersStore } from './stores/peers'

const props = defineProps<{
  snapshot: ShallowRef<SettingsView>
  info: AppInfo
  content: ShallowRef<Component | undefined>
}>()
const main = ref<{ showChat(): void }>()
const inlineTitleBar = props.info.platform === 'win32' || props.info.platform === 'linux'
const chat = useChatStore()
applyPerformanceProfile(props.info)
watch(props.snapshot, next => {
  applyAppearance(next)
  chat.setSelfProfile(props.info.nodeId, next)
}, { immediate: true })

// 窗口控件先就绪，业务模块加载时就开始订阅并读取列表。主窗默认打开聊天页。
void usePeersStore().init()
void chat.init(() => main.value?.showChat())
void useGroupsStore().init()
</script>

<template>
  <WindowDragStrip :info="info" class="main-window" :class="{ 'inline-titlebar': inlineTitleBar, windows: info.platform === 'win32' }">
    <WindowControls :info="info" />
    <component :is="content.value" v-if="content.value" ref="main" :snapshot="snapshot" :info="info" />
  </WindowDragStrip>
</template>

<style scoped>
/* Windows 和 Linux 三栏共用一行。拖动区避开右上角，最大化时仍可顶边点关闭。 */
.inline-titlebar {
  --window-bar: 64px;
  --window-buttons: 126px; /* 3 个 42px 窗口按钮 */
}
.inline-titlebar :deep(.drag-strip) { height: 12px; right: var(--window-buttons); }
/* Windows 原生拖动区按矩形命中。只选标题区，避免覆盖搜索、会话操作和窗口按钮。 */
.main-window.windows :deep(:is(
  .content-drag, .directory-heading, .history-head h2,
  .head > .title-text, .head-txt, .peer-profile-scope
)) {
  -webkit-app-region: drag;
}
/* 允许点击个人资料、悬停查看被截断的姓名和部门。 */
.main-window.windows :deep(:is(.title-button, .title-text > *, .head-title, .online-count)) {
  -webkit-app-region: no-drag;
}

.inline-titlebar :deep(.win-controls) {
  top: 16px;
  width: var(--window-buttons);
  align-items: center;
}
.inline-titlebar :deep(.ctrl) { flex: 1; position: relative; }
/* 最大化时鼠标推到屏幕右上角仍能直接关闭。 */
.inline-titlebar :deep(.ctrl::before) {
  content: '';
  position: absolute;
  inset: -16px 0 100%;
}
.inline-titlebar :deep(.rail) { padding-top: 12px; }
.inline-titlebar :deep(.history-head) { height: var(--window-bar); padding-top: 0; }
</style>
