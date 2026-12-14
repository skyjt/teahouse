<script setup lang="ts">
import { tr } from '../utils/i18n'
import { useImagePreview } from '../utils/use-image-preview'
import { computed, ref, watch } from 'vue'
import type { MessageView, TransferView } from '../../../shared/ipc'
import { sentTransferText, sentTransferTitle, transferFailureText } from '../utils/transfer-status'
import { useTransfersStore } from '../stores/transfers'
import { vCachedImage } from '../directives/cached-image'
import ChatImageActions from './ChatImageActions.vue'

const emit = defineEmits<{ forward: []; recall: [] }>()
const props = withDefaults(
  defineProps<{
    msg: MessageView
    recallVisible?: boolean
    recallDisabledReason?: string
  }>(),
  {
    recallVisible: false,
    recallDisabledReason: ''
  }
)
const transfers = useTransfersStore()
const broken = ref(false)
const isSticker = computed(() => props.msg.kind === 'sticker')
const tableViewMode = ref<'image' | 'text'>('image')
const hasTableText = computed(
  () => !isSticker.value && typeof props.msg.fileRef?.tableText === 'string' && props.msg.fileRef.tableText.length > 0
)
const showTableText = computed(() => hasTableText.value && tableViewMode.value === 'text')

function onPreviewError(event: Event): void {
  const image = event.currentTarget as HTMLImageElement | null
  if (
    image?.src.startsWith('pantry-thumb:') &&
    image.dataset.previewOriginalFallback !== 'true'
  ) {
    image.dataset.previewOriginalFallback = 'true'
    image.src = `pantry-img://${transferId.value}`
    return
  }
  broken.value = true
  if (!props.msg.isMine) void window.pantry.reportImageDecodeFailure(transferId.value)
}

const transferId = computed(() => props.msg.fileRef?.transferId ?? '')
const { opening, openFailed, open: openImageViewer } = useImagePreview(
  () => isSticker.value || showTableText.value ? undefined : transferId.value
)
watch(transferId, () => {
  broken.value = false
  tableViewMode.value = 'image'
})
const transferIds = computed(() => props.msg.fileRef?.transferIds ?? [transferId.value])
const transferList = computed(() => transferIds.value.map((id) => transfers.byId[id]).filter((t): t is TransferView => !!t))
const transfer = computed(() => transfers.byId[transferId.value])
const deliveryText = computed(() => {
  if (props.msg.status === 'canceled') return tr('发送取消')
  const list = transferList.value
  const failed = list.find((t) => t.status === 'failed')
  if (failed) return sentTransferText(failed)
  if (transferIds.value.length > 1) {
    const done = list.filter((t) => t.status === 'done').length
    if (done === 0) return list.some((t) => t.status === 'canceled') ? tr('接收方已取消') :
      list.every((t) => t.notified) && list.length === transferIds.value.length ? tr('已通知') : tr('发送中')
    return done === transferIds.value.length ? tr('已全部送达') : tr('已送达 {0}/{1}', { 0: done, 1: transferIds.value.length })
  }
  return transfer.value ? sentTransferText(transfer.value) : props.msg.status === 'failed' ? tr('传输失败') : tr('发送中')
})
const ready = computed(
  () => transfer.value?.status === 'done' || (props.msg.isMine && !!transfer.value?.savedPath)
)
const deliveryFailed = computed(() => {
  // offer ACK 仅表示已通知；发送方也必须展示接收端报告的传输结果。
  if (props.msg.isMine) return props.msg.status === 'failed' || transferList.value.some((t) => t.status === 'failed')
  const s = transfer.value?.status
  return s === 'failed' || s === 'canceled' || s === 'declined'
})

const showThumbnail = computed(() => ready.value && !broken.value && (props.msg.isMine || !deliveryFailed.value))
const placeholder = computed(() => {
  if (broken.value) return tr('无法解码这张图片')
  if (props.msg.isMine) return deliveryText.value
  const label = isSticker.value ? tr('表情') : tr('图片')
  if (!deliveryFailed.value) return tr('{0}接收中…', { 0: label })
  return transfer.value?.failureReason ? transferFailureText(transfer.value) : tr('{0}传输失败', { 0: label })
})

watch(transferIds, (ids, _previous, onCleanup) => {
  const releases = ids.filter(Boolean).map((id) => transfers.retain(id))
  onCleanup(() => releases.forEach((release) => release()))
}, { immediate: true })

</script>
<template>
  <ChatImageActions v-slot="{ openMenu }" class="image-frame" :media-id="transferId" :mine="msg.isMine" forward-enabled
    :sent-at="msg.ts" :recall-visible="recallVisible" :recall-disabled-reason="recallDisabledReason"
    @forward="emit('forward')" @recall="emit('recall')">
    <div
      v-if="hasTableText"
      class="table-switch"
      :class="{ text: showTableText }"
      role="group"
      :aria-label="tr('表格消息视图')"
      @contextmenu.stop
    >
      <button
        type="button"
        :class="{ selected: tableViewMode === 'image' }"
        :aria-pressed="tableViewMode === 'image'"
        @click.stop="tableViewMode = 'image'"
      >{{ tr('图片') }}</button>
      <button
        type="button"
        :class="{ selected: tableViewMode === 'text' }"
        :aria-pressed="tableViewMode === 'text'"
        @click.stop="tableViewMode = 'text'"
      >{{ tr('文字') }}</button>
    </div>
    <div v-if="showTableText" class="table-text-shell" @contextmenu.stop>
      <div v-if="props.msg.fileRef?.tableTextTruncated" class="table-text-note">{{ tr('文字视图已截断，图片完整') }}</div>
      <pre class="table-text">{{ props.msg.fileRef?.tableText }}</pre>
    </div>
    <template v-else>
      <img
        v-if="showThumbnail"
        v-cached-image="{ transferId, cache: !isSticker }"
        class="thumb"
        :class="{ sticker: isSticker }"
        :alt="tr('[图片]')"
        loading="lazy"
        decoding="async"
        :aria-label="isSticker ? undefined : tr('查看大图')"
        :aria-busy="opening || undefined"
        @click="openImageViewer"
        @error="onPreviewError"
        @contextmenu.prevent.stop="openMenu"
        :tabindex="isSticker ? undefined : 0" :role="isSticker ? undefined : 'button'"
        @keydown.enter="openImageViewer" @keydown.space.prevent="openImageViewer"
      />
      <div v-else class="ph" :class="{ sticker: isSticker, fail: deliveryFailed || broken }" role="status">
        {{ placeholder }}
      </div>
    </template>
    <span v-if="openFailed && showThumbnail" class="delivery-state fail" role="status">{{ tr('图片不可用') }}</span>
    <span v-if="msg.isMine && (showTableText || showThumbnail || broken)" class="delivery-state" :class="{ fail: deliveryFailed }"
      :title="transfer ? sentTransferTitle(transfer) : undefined" role="status">{{ deliveryText }}</span>
  </ChatImageActions>
</template>
<style scoped>
.image-frame, .ph { max-width: 100%; }
.delivery-state { margin-top: 4px; max-width: 280px; color: var(--text-3); font-size: 12px; }
.delivery-state.fail { color: var(--danger); }
.table-switch {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 96px;
  height: 24px;
  margin-bottom: 4px;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--bg-list);
  overflow: hidden;
}
.table-switch::before {
  content: "";
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: calc(50% - 2px);
  border-radius: 999px;
  background: var(--primary);
  transition:
    transform 150ms ease,
    opacity 150ms ease;
}
.table-switch.text::before {
  transform: translateX(100%);
}
.table-switch button {
  position: relative;
  z-index: 1;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.table-switch button.selected {
  color: #fff;
}
.table-text-shell {
  width: 320px;
  max-width: min(70vw, 100%);
  max-height: 240px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg-window);
}
.table-text-note {
  position: sticky;
  top: 0;
  padding: 6px 10px 0;
  background: var(--bg-window);
  color: var(--text-3);
  font-size: 12px;
  line-height: 18px;
}
.table-text {
  margin: 0;
  padding: 8px 10px 10px;
  color: var(--text-1);
  font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre;
  user-select: text;
}
.thumb {
  max-width: min(100%, 280px);
  max-height: 280px;
  border-radius: 8px;
  cursor: zoom-in;
  display: block;
  outline: 1px solid var(--image-edge);
  outline-offset: -1px;
}
.thumb:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.thumb[data-preview-loading='true'] {
  width: 180px;
  height: 120px;
  cursor: default;
  background: var(--bg-list);
}
.thumb.sticker {
  max-width: 120px;
  max-height: 120px;
  cursor: default;
  outline: none;
}
.thumb.sticker[data-preview-loading='true'] {
  width: 120px;
  height: 120px;
}
.ph.sticker {
  width: 120px;
  height: 120px;
}
.ph {
  width: 180px;
  height: 120px;
  border-radius: 8px;
  background: var(--line);
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--text-3);
}
.ph.fail {
  color: var(--danger);
}
@media (prefers-reduced-motion: reduce) {
  .table-switch::before { transition: none; }
}
</style>
