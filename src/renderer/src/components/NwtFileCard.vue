<script setup lang="ts">
import { computed, ref } from 'vue'
import type { NwtMessage, NwtMode, NwtResult } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { formatBytes } from '../utils/format'
import { fileProgress } from '../utils/file-transfer'
import FileCardLayout from './FileCardLayout.vue'
import ReceivedFileActions from './ReceivedFileActions.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  id: string
  file: NonNullable<NwtMessage['file']>
  received: boolean
  mode: NwtMode
  available: boolean
  canDirect: boolean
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

const progress = computed(() => {
  const { state, size, transferred } = props.file
  if ((state === 'saving' || state === 'waiting') && transferred !== undefined && size > 0) {
    return fileProgress({ bytesDone: transferred, totalSize: size }, 0)
  }
})
// IPC 先于文件快照返回时，按本次请求的消息 ID 阻止再次直发。
const requestedId = ref<string>()
const directRequested = computed(() => props.id === requestedId.value || props.file.directRequested)
const showDirect = computed(() => props.canDirect && !directRequested.value && !progress.value)
const meta = computed(() => {
  if (progress.value) return progress.value.text
  const size = formatBytes(props.file.size)
  if (props.file.state !== 'waiting' || !props.canCancel) return size
  return size + ' · ' + (directRequested.value ? tr('已请求直发') : tr(states.waiting))
})

function requestDirect(): void {
  if (!showDirect.value) return
  const id = props.id
  perform(async () => {
    const result = await api.directNwtFile(id)
    if (result === 'ok') requestedId.value = id
    return result
  })
}
</script>

<template>
  <FileCardLayout class="file-card" :name="file.name" :meta="meta" :progress="progress">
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
      <button v-if="showDirect" type="button" class="act primary direct-act" :disabled="pending"
        :title="tr('请求对方免确认接收文件')" @click="requestDirect">{{ tr('直接发送') }}</button>
      <span v-else-if="progress" class="badge">{{ tr('发送中') }}</span>
      <button type="button" class="icon-act danger" :disabled="!running || pending" :aria-label="tr('取消发送')" :title="tr('取消发送')"
        @click="perform(() => api.cancelNwtFile(id))"><PantryIcon name="x" :size="14" /></button>
    </div>
    <span v-else class="badge" :class="{ done: file.state === 'served', failed: file.state === 'failed' || file.state === 'declined' }">
      <PantryIcon v-if="file.state === 'served'" name="check" :size="13" />{{ tr(states[file.state]) }}
    </span>
  </FileCardLayout>
</template>
