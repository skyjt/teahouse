<script setup lang="ts">
import { tr } from '../utils/i18n'
import { computed, ref, watch } from 'vue'
import type { MessageView, TransferView } from '../../../shared/ipc'
import { useTransfersStore } from '../stores/transfers'
import { fileProgress, fileRecovery, isActiveTransfer } from '../utils/file-transfer'
import { formatBytes } from '../utils/format'
import { sentTransferText, sentTransferTitle, transferFailureText } from '../utils/transfer-status'
import { usePeersStore } from '../stores/peers'
import FileCardLayout from './FileCardLayout.vue'
import ReceivedFileActions from './ReceivedFileActions.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ msg: MessageView }>()
const transfers = useTransfersStore()
const peersStore = usePeersStore()

interface TransferStats {
  total: number
  done: number
  failed: number
  canceled: number
  expired: number
  active: boolean
  receivedNames: string[]
}

const ref_ = computed(() => props.msg.fileRef)
const transferIds = computed(() => {
  if (!ref_.value) return []
  return ref_.value.transferIds && ref_.value.transferIds.length > 0
    ? ref_.value.transferIds
    : [ref_.value.transferId]
})
const transferList = computed(() =>
  transferIds.value.map((id) => transfers.byId[id]).filter((item): item is TransferView => !!item)
)
const transfer = computed(() => transferList.value[0])
const failureText = computed(() => transferList.value
  .filter((t) => t.status === 'failed' && (t.failureReason ? t.failureReason !== 'canceled' : !!retry.value))
  .map((t) => `${multiOut.value ? `${peersStore.nameOf(t.peerId)}: ` : ''}${transferFailureText(t)}`)
  .join('；'))
const directFile = computed(() => ref_.value?.direct === true || transfer.value?.direct === true)
const multiOut = computed(
  () => transferIds.value.length > 1 && transferList.value.every((t) => t.direction === 'out')
)
const transferStats = computed<TransferStats>(() => {
  const stats: TransferStats = {
    total: transferIds.value.length,
    done: 0,
    failed: 0,
    canceled: 0,
    expired: 0,
    active: false,
    receivedNames: []
  }
  for (const t of transferList.value) {
    if (t.status === 'done') {
      stats.done += 1
      stats.receivedNames.push(peersStore.nameOf(t.peerId))
    } else if (t.status === 'failed' || t.status === 'declined') {
      stats.failed += 1
    } else if (t.status === 'canceled') {
      stats.canceled += 1
    } else if (t.status === 'expired') {
      stats.expired += 1
    } else if (isActiveTransfer(t)) {
      stats.active = true
    }
  }
  return stats
})
const multiActive = computed(() => multiOut.value && transferStats.value.active)
// 群聊文件接收名单（决议 #75）：x/x 计数 + 已接收成员名（备注优先）
const totalCount = computed(() => transferIds.value.length)
const doneCount = computed(() => transferStats.value.done)
const receivedNames = computed(() => transferStats.value.receivedNames)
const speed = computed(() =>
  transferIds.value.reduce((sum, id) => sum + (transfers.speed[id] ?? 0), 0)
)

const progress = computed(() => {
  const t = transfer.value
  if (!multiOut.value && t?.status === 'accepted') return fileProgress(t, speed.value)
})

const metaText = computed(() => {
  const t = transfer.value
  if (progress.value) return progress.value.text
  if (directFile.value && t?.direction === 'in' && t.status === 'done') {
    return tr('已保存本地')
  }
  const r = ref_.value
  if (!r) return ''
  const base = r.count > 1 ? tr('{0} · {1} 个文件', { 0: formatBytes(r.size), 1: r.count }) : formatBytes(r.size)
  if (multiActive.value && speed.value > 0) return `${base} · ${formatBytes(speed.value)}/s`
  if (multiOut.value) {
    const allNotified = !doneCount.value && transferList.value.length === totalCount.value &&
      transferList.value.every((item) => item.notified && item.status === 'offering')
    return allNotified ? `${base} · ${tr('已通知')}` : base
  }
  return t?.direction === 'out' && t.status === 'offering' ? `${base} · ${sentTransferText(t)}` : base
})

// 右侧状态徽标文字（仅在无操作按钮时显示）
const statusText = computed(() => {
  if (multiOut.value) {
    const total = transferIds.value.length
    const { done, failed, canceled, expired, active } = transferStats.value
    if (props.msg.status === 'canceled') return tr('发送取消')
    if (done === total) return ''
    if (expired > 0 && !active) return tr('发送已到期')
    if (failed === total && total > 0) return tr('传输失败')
    if (failed + canceled > 0) return tr('{0} 位未完成', { 0: failed + canceled })
    return tr('等待 {0} 位成员接收', { 0: total - done })
  }
  const t = transfer.value
  if (!t) return ''
  switch (t.status) {
    case 'done':
      return t.direction === 'out' ? tr('已送达') : tr('已完成')
    case 'declined':
      return t.direction === 'out' ? tr('对方已拒收') : tr('已拒收')
    case 'canceled':
      return t.direction === 'out' && props.msg.status === 'canceled' ? tr('发送取消') : tr('已取消')
    case 'expired':
      return t.direction === 'out' ? tr('发送已到期') : tr('文件已过期')
    case 'failed':
      if (directFile.value) return tr('直接发送失败')
      return failureText.value ? '' : tr('传输失败')
    default:
      return ''
  }
})

// 右侧操作判定（决议 #89）：有操作显示按钮，否则显示状态徽标
const showRecvActions = computed(
  () =>
    !directFile.value &&
    !multiOut.value &&
    transfer.value?.status === 'offering' &&
    transfer.value.direction === 'in'
)
const showCancel = computed(
  () => multiOut.value ? multiActive.value : transfer.value && isActiveTransfer(transfer.value)
)
const directPeer = computed(() => (transfer.value ? peersStore.byId(transfer.value.peerId) : undefined))
const showDirectButton = computed(
  () =>
    !multiOut.value &&
    !props.msg.convId.startsWith('group:') &&
    !directFile.value &&
    props.msg.kind === 'file' &&
    transfer.value?.direction === 'out' &&
    transfer.value.status === 'offering'
)
const canRequestDirect = computed(
  () =>
    showDirectButton.value &&
    props.msg.status === 'sent' &&
    directPeer.value?.online === true &&
    (directPeer.value?.caps ?? []).includes('fd1')
)
const directButtonTitle = computed(() => {
  if (!showDirectButton.value) return ''
  if (props.msg.status !== 'sent') return tr('文件信息送达后可直接发送')
  if (!directPeer.value?.online) return tr('对方离线，无法直接发送')
  if (!(directPeer.value?.caps ?? []).includes('fd1')) return tr('对方版本暂不支持直接发送')
  return tr('让对方免确认保存到发送人目录')
})
const showReveal = computed(
  () => !multiOut.value && transfer.value?.status === 'done' && transfer.value.direction === 'in'
)
// 失败「继续」/ 取消「重新下载」（决议 #211）：仅本会话传输上下文仍可恢复时展示
const retry = computed(() => multiOut.value ? undefined : fileRecovery(transfer.value))
const cancelLabel = computed(() => transfer.value?.direction === 'in' ? tr('取消接收') : tr('取消发送'))
// 徽标配色：完成绿（带对勾）、取消灰、拒收/失败红
const badgeTone = computed(() => {
  if (multiOut.value) {
    const { done, failed, total } = transferStats.value
    if (total > 0 && done === total) return 'done'
    return failed > 0 ? 'failed' : 'muted'
  }
  const s = transfer.value?.status
  if (s === 'done') return 'done'
  if (s === 'failed' || s === 'declined') return 'failed'
  return 'muted'
})

watch(transferIds, (ids, _previous, onCleanup) => {
  const releases = ids.map((id) => transfers.retain(id))
  onCleanup(() => releases.forEach((release) => release()))
}, { immediate: true })

// 接收请求可能在开始传输后才返回，进入新状态时仍可立即取消。
const pending = ref(false)
const actionError = ref(false)
let request = 0
watch(() => multiOut.value ? multiActive.value : transfer.value?.status, () => {
  request++
  pending.value = actionError.value = false
})

async function perform(run: (id: string) => Promise<unknown>): Promise<void> {
  if (pending.value || !ref_.value) return
  const current = ++request
  pending.value = true
  actionError.value = false
  try {
    await run(ref_.value.transferId)
  } catch {
    if (current === request) actionError.value = true
  } finally {
    if (current === request) pending.value = false
  }
}

function cancelActiveTransfers(): void {
  // 只取消仍在等待或传输的成员，避免改写已送达、已拒收等终态。
  const active = transferList.value.filter(isActiveTransfer)
  void perform(() => Promise.all(active.map((t) => transfers.cancel(t.transferId))))
}

function receive(saveAs = false): void {
  void perform((id) => transfers.accept(id, saveAs))
}

function requestDirect(): void {
  const t = transfer.value
  if (t && canRequestDirect.value) void perform(() => transfers.direct(t.transferId))
}
</script>

<template>
  <FileCardLayout v-if="ref_" :name="ref_.name" :directory="ref_.dir" :meta="metaText"
    :action-title="!multiOut && transfer?.direction === 'out' ? sentTransferTitle(transfer) : undefined">
    <template #badges>
      <span v-if="directFile" class="direct-chip">{{ tr('直接') }}</span>
    </template>
    <template #details>
      <div v-if="failureText" class="failure-reason" :tabindex="multiOut ? 0 : undefined" :title="failureText">
        {{ failureText }}
      </div>
      <div v-if="actionError" class="failure-reason" role="status">{{ tr('文件操作失败，请重试。') }}</div>
      <div v-if="progress" class="bar" role="progressbar" :aria-label="ref_.name"
        :aria-valuenow="progress.percent" :aria-valuetext="progress.text">
        <div class="fill" :style="{ width: `${progress.percent ?? 0}%` }"></div>
      </div>
      <div v-if="multiOut" class="recv">
        <span class="recv-count" tabindex="0" :aria-describedby="`recipients-${msg.id}`">
          <PantryIcon v-if="doneCount === totalCount" name="check" :size="13" />
          {{ tr('已接收 {0}/{1}', { 0: doneCount, 1: totalCount }) }}
        </span>
        <span class="recv-pop" role="tooltip" :id="`recipients-${msg.id}`">
          <template v-if="receivedNames.length">{{ receivedNames.join('、') }}</template>
          <template v-else>{{ tr('还没有人接收') }}</template>
        </span>
      </div>
    </template>
    <template v-if="showRecvActions">
      <div class="action-row recv-action-row">
        <button class="act primary recv-primary" :disabled="pending" @click="receive()">{{ tr('接收') }}</button>
        <button
          class="icon-act"
          :aria-label="tr('另存为')"
          :title="tr('另存为')"
          :disabled="pending"
          @click="receive(true)"
        >
          <PantryIcon name="folder" :size="14" />
        </button>
        <button
          class="icon-act danger"
          :aria-label="tr('拒绝接收')"
          :title="tr('拒绝接收')"
          :disabled="pending"
          @click="perform(transfers.decline)"
        >
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
    </template>
    <template v-else-if="showCancel">
      <div class="action-row">
        <button
          v-if="showDirectButton"
          class="act primary direct-act"
          :disabled="!canRequestDirect || pending"
          :title="directButtonTitle"
          @click="requestDirect"
        >{{ tr('直接发送') }}</button>
        <button
          class="icon-act danger"
          :aria-label="cancelLabel"
          :title="cancelLabel"
          :disabled="pending"
          @click="cancelActiveTransfers"
        >
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
    </template>
    <ReceivedFileActions v-else-if="showReveal && !ref_.dir" source="teahouse" :id="ref_.transferId" />
    <button v-else-if="showReveal" class="icon-act" :title="tr('打开所在文件夹')" :aria-label="tr('打开所在文件夹')"
      :disabled="pending" @click="perform(transfers.reveal)">
      <PantryIcon name="folder" :size="16" />
    </button>
    <button v-else-if="retry" class="act primary" :disabled="pending"
      @click="receive(retry.saveAs)">
      {{ retry.label }}
    </button>
    <span v-else-if="statusText" class="badge" :class="badgeTone">
      <PantryIcon v-if="badgeTone === 'done'" name="check" :size="13" />
      {{ statusText }}
    </span>
  </FileCardLayout>
</template>

<style scoped>
.failure-reason[tabindex] {
  max-height: 4.5em;
  line-height: 1.5;
  overflow-y: auto;
}
.direct-chip {
  flex: 0 0 auto;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 10px;
  font-weight: 600;
  line-height: 18px;
}
.bar {
  height: 4px;
  background: var(--line);
  border-radius: 2px;
  margin-top: 6px;
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--primary);
  transition: width 0.2s;
}
.recv {
  position: relative;
  display: inline-block;
  margin-top: 6px;
}
.recv-count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
  border-bottom: 1px dashed currentColor;
  cursor: default;
}
.recv-pop {
  display: none;
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  min-width: 120px;
  max-width: 220px;
  padding: 7px 10px;
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: 6px;
  box-shadow: var(--shadow-float);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-1);
  white-space: normal;
  overflow-wrap: anywhere;
  z-index: 8;
}
.recv:focus-within .recv-pop,
.recv:hover .recv-pop {
  display: block;
}
@media (prefers-reduced-motion: reduce) {
  .fill { transition: none; }
}
</style>
