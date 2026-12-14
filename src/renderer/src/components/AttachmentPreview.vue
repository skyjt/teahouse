<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PendingAttachment } from '../utils/pending-attachments'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

// 仅使用当前草稿持有的缩略图 URL，不读取路径或申请发送授权。
const props = defineProps<{ images: PendingAttachment[]; initialId: number }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const currentId = ref(props.initialId)
const index = computed(() => props.images.findIndex(item => item.id === currentId.value))
const current = computed(() => props.images[index.value])
watch(current, image => { if (!image) emit('close') })

function step(delta: number): void {
  const next = props.images[index.value + delta]
  if (next) currentId.value = next.id
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="attachment-viewer dialog-panel" aria-modal="true" :aria-label="tr('预览图片')"
    @cancel.prevent="emit('close')" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
    <header v-if="current">
      <span class="name" :title="current.name" aria-live="polite">{{ current.name }}</span>
      <template v-if="images.length > 1">
        <button type="button" :disabled="index === 0" :aria-label="tr('上一张')" @click="step(-1)">
          <PantryIcon name="chevron-left" size="inline" />
        </button>
        <span class="position">{{ index + 1 }} / {{ images.length }}</span>
        <button type="button" :disabled="index === images.length - 1" :aria-label="tr('下一张')" @click="step(1)">
          <PantryIcon name="chevron-right" size="inline" />
        </button>
      </template>
      <button type="button" autofocus :aria-label="tr('关闭')" @click="emit('close')"><PantryIcon name="x" size="inline" /></button>
    </header>
    <img v-if="current" :src="current.preview" :alt="current.name" @error="emit('close')" />
  </dialog>
</template>

<style scoped>
.attachment-viewer { margin: auto; padding: 0; width: min(84vw, 1040px); background: var(--bg-window); color: var(--text-1); }
.attachment-viewer::backdrop { background: var(--scrim); }
header { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 18px; font-size: var(--font-sm); }
.name { flex: 1; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.position { color: var(--text-2); font-variant-numeric: tabular-nums; }
button { display: grid; place-items: center; width: 30px; height: 30px; color: inherit; background: transparent; border: 0; border-radius: var(--radius-control); cursor: pointer; }
button:hover:enabled { background: var(--surface-hover); }
button:disabled { opacity: .35; cursor: default; }
img { display: block; width: 100%; height: min(72vh, 780px); object-fit: scale-down; background: var(--bg-list); }
</style>
