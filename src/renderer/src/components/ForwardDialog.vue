<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton } from 'naive-ui'
import { MAX_FORWARD_TARGETS, type MessageView } from '../../../shared/ipc'
import { usePeersStore } from '../stores/peers'
import { useGroupsStore } from '../stores/groups'
import { useChatStore } from '../stores/chat'
import { tr } from '../utils/i18n'
import { forwardTargets, remainingRecipients } from '../utils/recipient-picker'
import { containTab, useRecipientDialog } from '../utils/recipient-dialog'
import RecipientPicker from './RecipientPicker.vue'

const props = defineProps<{ msg: MessageView }>()
const emit = defineEmits<{ close: [] }>()

const peersStore = usePeersStore()
const groupsStore = useGroupsStore()
const chatStore = useChatStore()
const picked = ref<string[]>([])
const sending = ref(false)
const result = ref('')
const failed = ref(false)
const pickerRef = ref<InstanceType<typeof RecipientPicker> | null>(null)
const dialogRef = useRecipientDialog(() => pickerRef.value?.focusSearch(), requestClose, sending)

const forwardGroups = computed(() => props.msg.kind === 'text' ? Object.values(groupsStore.byId) : [])
const canSend = computed(() => picked.value.length > 0 && !sending.value)
const summary = computed(() => {
  if (props.msg.kind === 'text') return props.msg.text.slice(0, 256)
  if (props.msg.kind === 'image') return tr('[图片]')
  if (props.msg.kind === 'sticker') return tr('[表情]')
  return props.msg.fileRef ? tr('[文件] {0}', { 0: props.msg.fileRef.name }) : tr('[文件]')
})

function requestClose(): void {
  if (!sending.value) emit('close')
}

function updateSelection(ids: string[]): void {
  picked.value = ids
  result.value = ''
  failed.value = false
}

async function forward(): Promise<void> {
  if (!canSend.value) return
  sending.value = true
  result.value = ''
  try {
    const res = await chatStore.forward(props.msg.id, forwardTargets(picked.value))
    const total = picked.value.length
    picked.value = remainingRecipients(picked.value, res.messages)
    failed.value = picked.value.length > 0
    result.value = res.reason === 'legacy' ? tr('有人不支持长消息，本次未转发。请改发文本文件。')
      : res.reason === 'oversize' ? tr('消息过长，本次未转发。请改发文本文件。')
      : !res.ok ? tr('转发失败，请重试') : failed.value
      ? tr('已转发 {0}/{1}，其余可重试', { 0: res.ok, 1: total })
      : tr('已转发 {0}/{1}', { 0: res.ok, 1: total })
  } catch {
    failed.value = true
    result.value = tr('转发失败，请重试')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="mask dialog-mask recipient-mask" @mousedown.self="requestClose">
      <section
        ref="dialogRef"
        class="dialog dialog-panel recipient-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="forward-dialog-title"
        aria-describedby="forward-dialog-summary"
        tabindex="-1"
        @keydown.tab="containTab"
        @mousedown.stop
      >
        <header class="head">
          <h3 id="forward-dialog-title">{{ tr('转发') }}</h3>
          <span id="forward-dialog-summary" class="summary" :title="summary">{{ summary }}</span>
        </header>
        <RecipientPicker
          ref="pickerRef"
          :people="peersStore.peers"
          :forward-groups="forwardGroups"
          :selected-ids="picked"
          :max-pick="MAX_FORWARD_TARGETS"
          :disabled="sending"
          :search-aria-label="tr('搜索转发目标')"
          :empty-text="tr('没有可选目标')"
          @update:selected-ids="updateSelection"
        />
        <div class="foot">
          <span class="status result" :class="{ error: failed }" role="status">{{ result }}</span>
          <NButton secondary :disabled="sending" @click="requestClose">{{ tr('取消') }}</NButton>
          <NButton type="primary" :loading="sending" :disabled="!canSend" @click="forward">
            {{ sending ? tr('转发中') : tr('转发') }}
          </NButton>
        </div>
      </section>
    </div>
  </Teleport>
</template>
