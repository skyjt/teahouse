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
const images = computed(() => props.items.filter(item => item.preview && !broken.value.has(item.id)))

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
        <span class="attachment-count">{{ tr('{0} 个附件', { 0: items.length }) }} · {{ totalSize }}</span>
        <button ref="selectButton" type="button" class="select-attachments" :disabled="busy" @click="selecting = true">{{ tr('多选') }}</button>
        <button type="button" class="cancel-attachments" :disabled="busy" @click="emit('cancel')">{{ tr('清空') }}</button>
      </template>
    </div>
    <ul ref="list" class="attachment-list">
      <li v-for="item in items" :key="item.id" class="attachment-card" :class="{ selected: selecting && selected.has(item.id) }">
        <component :is="selecting ? 'label' : 'div'" class="attachment-content">
          <input v-if="selecting" v-model="selected" type="checkbox" :value="item.id" :aria-label="item.name" />
          <button v-if="item.preview && !broken.has(item.id) && !selecting" type="button" class="attachment-preview"
            :disabled="busy" :aria-label="tr('预览图片') + ' · ' + item.name" @click="previewId = item.id">
            <img :src="item.preview" alt="" decoding="async" @error="broken.add(item.id)" />
          </button>
          <img v-else-if="item.preview && !broken.has(item.id)" class="attachment-preview"
            :src="item.preview" alt="" decoding="async" @error="broken.add(item.id)" />
          <FileTypeIcon v-else :name="item.name" :size="36" />
          <span class="attachment-info">
            <FileName class="attachment-name" :name="item.name" />
            <span class="attachment-size">{{ formatBytes(item.size) }}</span>
          </span>
        </component>
        <button v-if="!selecting" type="button" class="remove-attachment" :disabled="busy"
          :aria-label="tr('移除附件：{0}', { 0: item.name })" :title="tr('移除附件：{0}', { 0: item.name })" @click="emit('remove', item.id)">
          <PantryIcon name="x" :size="14" />
        </button>
      </li>
    </ul>
    <p v-if="failed" class="attachment-status" role="status">{{ tr('未发送的附件已保留，请重试或移除') }}</p>
    <AttachmentPreview v-if="previewId !== undefined" :images="images" :initial-id="previewId" @close="previewId = undefined" />
  </section>
</template>

<style scoped>
.attachments { margin: 4px 0; font-size: var(--font-sm); font-variant-numeric: tabular-nums; }
.attachment-heading, .attachment-status {
  padding: 0 6px;
  border-radius: var(--radius-control);
  background: var(--material-strong);
}
.attachments:has(.attachment-card:only-child) { max-width: 380px; }
.attachment-heading, .select-all, .attachment-card, .attachment-content { display: flex; align-items: center; gap: 8px; }
.attachment-heading { margin-bottom: 6px; }
.attachment-count, .select-all { margin-right: auto; color: var(--text-2); }
button { border: 0; background: transparent; color: var(--text-2); font-size: inherit; padding: 0; cursor: pointer; border-radius: var(--radius-control); }
.attachment-heading button { padding: 4px 6px; }
.select-attachments, .remove-selected:enabled { color: var(--primary); }
input { accent-color: var(--primary); margin: 0; width: 15px; height: 15px; flex: none; cursor: pointer; }
label { cursor: pointer; }
.attachment-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 208px), 1fr)); gap: 7px; list-style: none; padding: 0; margin: 0; overflow-y: auto; overscroll-behavior: contain; }
.attachment-card { min-width: 0; padding: 0 6px 0 8px; border-radius: var(--radius-control); background: var(--bg-list); }
.attachment-card.selected { background: var(--primary-weak); box-shadow: inset 0 0 0 1px var(--primary-border); }
.attachment-content { min-width: 0; flex: 1; height: 56px; }
.attachment-preview, .attachment-preview img { width: 42px; height: 42px; flex: none; object-fit: contain; display: block; border-radius: 5px; }
button.attachment-preview:enabled { cursor: zoom-in; }
.attachment-info { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; color: var(--text-1); }
.attachment-size { font-size: var(--font-xs); color: var(--text-2); }
.remove-attachment { display: grid; place-items: center; flex: 0 0 28px; height: 28px; color: var(--text-3); }
button:hover:enabled { background: var(--surface-hover); color: var(--text-1); }
button:disabled { opacity: .55; cursor: default; }
.attachment-status { margin: 6px 0 0; color: var(--danger); font-size: var(--font-xs); }
</style>
