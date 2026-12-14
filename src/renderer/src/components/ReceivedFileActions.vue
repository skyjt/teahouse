<script setup lang="ts">
import { ref } from 'vue'
import type { NwtMode } from '../../../shared/nwt'
import type { ReceivedFileAction, ReceivedFileResult } from '../../../shared/ipc'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ id: string; source: 'teahouse' | NwtMode }>()
const pending = ref(false)
const error = ref('')
const errors: Record<Exclude<ReceivedFileResult, 'ok'>, string> = {
  missing: '文件已移动或删除。',
  'folder-only': '请在所在文件夹中手动打开此类文件。',
  'wrong-file': '所选文件与接收记录的大小不符。',
  failed: '系统无法打开文件或所在文件夹。'
}

async function access(action: ReceivedFileAction): Promise<void> {
  if (pending.value) return
  error.value = ''
  pending.value = true
  try {
    const result = await window.pantry.receivedFileAction(props.source, props.id, action)
    if (result !== 'ok') error.value = errors[result]
  } catch {
    error.value = errors.failed
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="saved-actions">
    <div class="action-row">
      <button type="button" class="act reveal" :disabled="pending" @click="access('open')">{{ tr('打开文件') }}</button>
      <button type="button" class="icon-act" :disabled="pending" :aria-label="tr('打开所在文件夹')"
        :title="tr('打开所在文件夹')" @click="access('reveal')">
        <PantryIcon name="folder" :size="16" />
        <span class="sr-only">{{ tr('打开所在文件夹') }}</span>
      </button>
    </div>
    <small v-if="error" role="status">{{ tr(error) }}</small>
  </div>
</template>

<style scoped>
.sr-only { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
.saved-actions { display: grid; justify-items: end; gap: 3px; }
.saved-actions small { max-width: 13em; text-align: end; color: var(--danger); font-size: var(--font-xs); }
</style>
