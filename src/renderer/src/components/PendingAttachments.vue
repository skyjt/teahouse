<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PendingAttachment } from '../utils/pending-attachments'
import { isPlainEscape } from '../utils/escape'
import { formatBytes } from '../utils/format'
import { tr } from '../utils/i18n'
import AttachmentPreview from './AttachmentPreview.vue'
import FileName from './FileName.vue'
import FileTypeIcon from './FileTypeIcon.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ items: PendingAttachment[]; busy: boolean; failed: boolean }>()
const selecting = defineModel<boolean>('selecting', { required: true })
const emit = defineEmits<{ remove: [id: number]; removeMany: [ids: number[]]; cancel: [] }>()
const broken = ref(new Set<number>())
const selected = ref(new Set<number>())
const allSelected = computed(() => selected.value.size === props.items.length)
const totalSize = computed(() => formatBytes(props.items.reduce((sum, item) => sum + item.size, 0)))
const selectButton = ref<HTMLButtonElement>()
const selectAll = ref<HTMLInputElement>()
const list = ref<HTMLUListElement>()
const previewId = ref<number>()
function hasPreview(item: PendingAttachment): boolean {
  return !!item.preview && !broken.value.has(item.id)
}
const images = computed(() => props.items.filter(hasPreview))

function toggleAll(): void {
  selected.value = allSelected.value ? new Set() : new Set(props.items.map(item => item.id))
}

watch(selecting, active => {
  selected.value.clear()
  if (active) selectAll.value?.focus()
  else (selectButton.value ?? list.value?.querySelector('button'))?.focus()
}, { flush: 'post' })

function onEscape(event: KeyboardEvent): void {
  if (!selecting.value || !isPlainEscape(event)) return
  event.preventDefault()
  selecting.value = false
}

function removeSelected(): void {
  if (allSelected.value) emit('cancel')
  else emit('removeMany', [...selected.value])
}
</script>

<template>
  <section class="attachments" :aria-label="tr('待发送附件')" :aria-busy="busy" @keydown.esc="onEscape">
    <div v-if="items.length > 1" class="attachment-heading">
      <template v-if="selecting">
        <label class="select-all">
          <input ref="selectAll" type="checkbox" :checked="allSelected"
            :indeterminate="selected.size > 0 && !allSelected" @change="toggleAll" />
          {{ tr('全选') }}
        </label>
        <button type="button" class="remove-selected" :disabled="!selected.size || busy" @click="removeSelected">
          {{ tr('移除（{0}）', { 0: selected.size }) }}
        </button>
        <button type="button" @click="selecting = false">{{ tr('取消') }}</button>
      </template>
      <template v-else>
        <span v-if="images.length !== items.length" class="attachment-count">{{ tr('{0} 个附件', { 0: items.length }) }} · {{ totalSize }}</span>
        <button ref="selectButton" type="button" class="select-attachments" :disabled="busy" @click="selecting = true">{{ tr('多选') }}</button>
        <button type="button" class="cancel-attachments" :disabled="busy" @click="emit('cancel')">{{ tr('清空') }}</button>
      </template>
    </div>
    <ul ref="list" class="attachment-list">
      <li v-for="item in items" :key="item.id" class="attachment-card"
        :class="{ picture: hasPreview(item), selected: selecting && selected.has(item.id) }">
        <component :is="selecting ? 'label' : 'div'" class="attachment-content">
          <input v-if="selecting" v-model="selected" type="checkbox" :value="item.id" :aria-label="item.name" />
          <button v-if="hasPreview(item) && !selecting" type="button" class="attachment-preview"
            :disabled="busy" :aria-label="tr('预览图片') + ' · ' + item.name" @click="previewId = item.id">
            <img :src="item.preview" alt="" draggable="false" @error="broken.add(item.id)" />
          </button>
          <img v-else-if="hasPreview(item)" class="attachment-preview"
            :src="item.preview" alt="" draggable="false" @error="broken.add(item.id)" />
          <template v-else>
            <FileTypeIcon :name="item.name" :size="36" />
            <span class="attachment-info">
              <FileName class="attachment-name" :name="item.name" />
              <span class="attachment-size">{{ formatBytes(item.size) }}</span>
            </span>
          </template>
        </component>
        <button v-if="!selecting" type="button" class="remove-attachment" :disabled="busy"
          :title="hasPreview(item) ? undefined : tr('移除附件：{0}', { 0: item.name })"
          :aria-label="tr('移除附件：{0}', { 0: item.name })" @click="emit('remove', item.id)">
          <PantryIcon name="x" :size="14" />
        </button>
      </li>
    </ul>
    <p v-if="failed" class="attachment-status" role="status">{{ tr('未发送的附件已保留，请重试或移除') }}</p>
    <AttachmentPreview v-if="previewId !== undefined" :images="images" :initial-id="previewId" @close="previewId = undefined" />
  </section>
</template>

<style scoped>
.attachments {
  display: flex;
  flex-direction: column;
  padding: 10px 12px 4px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: var(--font-sm);
  font-variant-numeric: tabular-nums;
}
.attachment-heading, .select-all, .attachment-card, .attachment-content { display: flex; align-items: center; gap: 8px; }
.attachment-heading { flex: none; justify-content: flex-end; margin-bottom: 6px; }
.attachment-count, .select-all { margin-right: auto; color: var(--text-2); }
button { border: 0; background: transparent; color: var(--text-2); font-size: inherit; padding: 0; cursor: pointer; border-radius: var(--radius-control); }
.attachment-heading button { padding: 4px 6px; }
.select-attachments, .remove-selected:enabled { color: var(--primary); }
input { accent-color: var(--primary); margin: 0; width: 15px; height: 15px; flex: none; cursor: pointer; }
label { cursor: pointer; }
.attachment-list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  list-style: none;
  padding: 0;
  margin: 0;
  /* 最小窗口高 640px 时也能完整显示两排缩略图，缩放后至少留一排。 */
  max-height: clamp(76px, 100vh - 480px, 160px);
  overflow-y: auto;
}
.attachment-card {
  position: relative;
  min-width: 0;
  max-width: 100%;
  width: 228px;
  padding: 0 6px 0 8px;
  border-radius: var(--radius-control);
  background: var(--bg-window);
}
.attachment-content { min-width: 0; flex: 1; min-height: 56px; }
.picture { width: auto; padding: 0; border-radius: 10px; }
.picture input { position: absolute; top: 6px; right: 6px; width: 18px; height: 18px; }
.attachment-card.selected::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 2px solid var(--primary);
  pointer-events: none;
}
.attachment-preview, .attachment-preview img {
  display: block;
  height: 76px;
  min-width: 64px;
  max-width: 144px;
  object-fit: contain;
  border-radius: 10px;
}
button.attachment-preview:enabled { cursor: zoom-in; }
.attachment-preview:focus-visible { outline-offset: -2px; }
.attachment-info { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; color: var(--text-1); }
.attachment-size { font-size: var(--font-xs); color: var(--text-2); }
.remove-attachment { display: grid; place-items: center; flex: 0 0 28px; height: 28px; color: var(--text-3); }
button:hover:enabled { background: var(--surface-hover); color: var(--text-1); }
.picture .remove-attachment {
  position: absolute;
  right: 4px;
  top: 4px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: rgb(0 0 0 / 58%);
  color: white;
}
.picture .remove-attachment:hover:enabled { background: rgb(0 0 0 / 78%); color: white; }
button:disabled { opacity: .55; cursor: default; }
.attachment-status { margin: 6px 0 0; color: var(--danger); font-size: var(--font-xs); }
</style>
