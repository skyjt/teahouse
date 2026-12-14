<script setup lang="ts">
import { ref } from 'vue'
import type { NwtMessage, NwtMode, NwtResult } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { formatBytes } from '../utils/format'
import FileCardLayout from './FileCardLayout.vue'
import ReceivedFileActions from './ReceivedFileActions.vue'
import PantryIcon from './PantryIcon.vue'

defineProps<{
  id: string
  file: NonNullable<NwtMessage['file']>
  received: boolean
  mode: NwtMode
  available: boolean
  canCancel: boolean
  running: boolean
}>()
const emit = defineEmits<{ action: [run: () => Promise<NwtResult>] }>()
const api = window.pantry
const pending = ref(false)
function perform(run: () => Promise<NwtResult>): void {
  if (pending.value) return
  pending.value = true
  emit('action', async () => {
    try {
      return await run()
    } finally {
      pending.value = false
    }
  })
}

const states = { offered: '等待接收', saving: '正在接收', saved: '文件已保存', failed: '文件传输失败',
  waiting: '等待对端领取', served: '文件数据已发出', expired: '文件已过期', declining: '正在拒收', declined: '已拒收', cancelled: '已取消' } as const
</script>

<template>
  <FileCardLayout class="file-card" :name="file.name" :meta="file.state === 'waiting' && canCancel
    ? `${formatBytes(file.size)} · ${tr(states.waiting)}` : formatBytes(file.size)">
    <template v-if="received && file.state === 'failed'" #details>
      <div class="failure-reason">{{ tr(states.failed) }}</div>
    </template>
    <ReceivedFileActions v-if="received && file.state === 'saved'" :id="id" :source="mode" />
    <div v-else-if="received && (file.state === 'offered' || file.state === 'failed')" class="action-row">
      <button type="button" class="act primary recv-primary" :disabled="!available || pending"
        :title="file.state === 'failed' ? tr('重新接收文件') : undefined"
        @click="perform(() => api.saveNwtFile(id, true))">
        {{ tr(file.state === 'failed' ? '重试' : '接收') }}
      </button>
      <button type="button" class="icon-act" :disabled="!available || pending" :aria-label="tr('另存为')" :title="tr('另存为')"
        @click="perform(() => api.saveNwtFile(id))"><PantryIcon name="folder" :size="14" /></button>
      <button type="button" class="icon-act danger" :disabled="!available || pending" :aria-label="tr('拒绝接收')" :title="tr('拒绝接收')"
        @click="perform(() => api.declineNwtFile(id))"><PantryIcon name="x" :size="14" /></button>
    </div>
    <div v-else-if="file.state === 'waiting' && canCancel" class="action-row">
      <button type="button" class="icon-act danger" :disabled="!running || pending" :aria-label="tr('取消发送')" :title="tr('取消发送')"
        @click="perform(() => api.cancelNwtFile(id))"><PantryIcon name="x" :size="14" /></button>
    </div>
    <span v-else class="badge" :class="{ done: file.state === 'served', failed: file.state === 'failed' || file.state === 'declined' }">
      <PantryIcon v-if="file.state === 'served'" name="check" :size="13" />{{ tr(states[file.state]) }}
    </span>
  </FileCardLayout>
</template>
