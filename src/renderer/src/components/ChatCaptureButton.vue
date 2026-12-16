<script setup lang="ts">
import { computed } from 'vue'
import type { SettingsView } from '../../../shared/ipc'
import { tr } from '../utils/i18n'
import { captureShortcutHint } from '../utils/shortcut-label'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ convId: string | null; settings: SettingsView | null }>()
const isMac = /Mac/i.test(navigator.platform)
const hint = computed(() => captureShortcutHint(props.settings, isMac))

function capture(): void {
  const target = props.convId
  if (!target) return
  const start = () => { void window.pantry.startCapture(target) }
  // 主窗保留在截图里时，先让「＋」菜单收起并完成绘制。
  if (props.settings?.hideOnCapture === false) requestAnimationFrame(() => requestAnimationFrame(start))
  else start()
}
</script>

<template>
  <button type="button" :title="hint" @click="capture">
    <PantryIcon name="scissors" />{{ tr('截图') }}
  </button>
</template>
