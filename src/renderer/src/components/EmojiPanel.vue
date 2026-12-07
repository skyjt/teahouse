<script setup lang="ts">
import { tr } from '../utils/i18n'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useStickersStore } from '../stores/stickers'
import { defaultEmojiSections, type PickerSection } from '../utils/emoji-picker'
import CompatEmoji from './CompatEmoji.vue'
import PantryIcon from './PantryIcon.vue'

// 表情面板双页签（ui-design §5）：emoji / 我的表情包。
// Win7 / UOS 缺字平台：emoji 页使用本地 SVG 展示，点击仍插入原始 UTF-8 字符。

const emit = defineEmits<{ select: [emoji: string]; sticker: [id: string] }>()
const props = defineProps<{ stickerEnabled: boolean; sections?: PickerSection[] }>()

const tab = ref<'emoji' | 'sticker'>('emoji')
const sections = computed(() => props.sections ?? defaultEmojiSections)
const category = ref('')
const query = ref('')
const visible = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return sections.value.filter(s => !category.value || s.label === category.value)
    .flatMap(s => s.items.filter(item => !needle || [item.label, tr(item.label), item.text, item.symbol].some(
      term => term.toLowerCase().includes(needle))))
})
const stickers = useStickersStore()
const importLabel = ref(tr('导入'))
let importLabelTimer: ReturnType<typeof setTimeout> | null = null

onMounted(() => void stickers.init())
onBeforeUnmount(() => {
  if (importLabelTimer) clearTimeout(importLabelTimer)
})

async function importStickers(): Promise<void> {
  tab.value = 'sticker'
  const result = await stickers.importFiles()
  if (!result) return
  importLabel.value = result.added === 0 ? tr('导入失败') : result.added < result.selected ? tr('部分失败') : tr('已导入')
  if (importLabelTimer) clearTimeout(importLabelTimer)
  importLabelTimer = setTimeout(() => {
    importLabel.value = tr('导入')
    importLabelTimer = null
  }, 2000)
}
</script>

<template>
  <div class="panel" role="dialog" :aria-label="tr('选择表情')">
    <div class="tabs">
      <button :class="{ on: tab === 'emoji' }" :aria-pressed="tab === 'emoji'" @click="tab = 'emoji'">
        <PantryIcon name="smile" :size="15" />{{ tr('表情') }}</button>
      <button :class="{ on: tab === 'sticker' }" :aria-pressed="tab === 'sticker'" @click="tab = 'sticker'">
        <PantryIcon name="sticker" :size="15" />{{ tr('表情包') }}</button>
      <button
        class="import-button"
        type="button"
        :disabled="stickers.importing"
        :aria-label="stickers.importing ? tr('正在导入表情包') : tr('导入表情包')"
        @click="importStickers"
      >
        <PantryIcon name="plus" :size="14" />{{ stickers.importing ? tr('导入中…') : importLabel }}
      </button>
    </div>

    <template v-if="tab === 'emoji'">
      <label class="search"><PantryIcon name="search" :size="14" />
        <input v-model="query" type="search" :placeholder="tr('搜索表情')" :aria-label="tr('搜索表情')" />
      </label>
      <div class="categories" role="group" :aria-label="tr('表情分类')">
        <button v-for="key in ['', ...sections.map(s => s.label)]" :key="key" type="button"
          :aria-pressed="category === key" @click="category = key">{{ tr(key || '全部') }}</button>
      </div>
      <div v-if="visible.length" class="grid emoji-grid">
        <button v-for="item in visible" :key="item.text" type="button" class="emo"
          :aria-label="tr(item.label)" :title="tr(item.label)" @mousedown.prevent @click="emit('select', item.text)">
          <CompatEmoji :emoji="item.symbol" :label="tr(item.label)" />
        </button>
      </div>
      <p v-else class="no-matches" role="status">{{ tr('没有匹配的表情') }}</p>
    </template>

    <div v-else class="grid sticker-grid" :class="{ 'is-empty': stickers.list.length === 0 }">
      <div
        v-for="(s, index) in stickers.list"
        :key="s.id"
        class="stk"
        :class="{ disabled: !props.stickerEnabled }"
        :title="props.stickerEnabled ? tr('点击发送，右键删除') : tr('当前会话不可发表情包')"
        @contextmenu.prevent="stickers.remove(s.id)"
      >
        <button type="button" class="sticker-send" :disabled="!props.stickerEnabled"
          :aria-label="tr('发送表情 {0}', { 0: index + 1 })" @click="emit('sticker', s.id)">
          <img :src="`pantry-sticker://${s.id}`" alt="" loading="lazy" decoding="async" />
        </button>
        <span class="stk-actions" @click.stop>
          <button
            type="button"
            :aria-label="tr('上移表情')"
            :disabled="index === 0"
            @click="stickers.move(s.id, -1)"
          >
            <PantryIcon name="chevron-up" :size="12" />
          </button>
          <button
            type="button"
            :aria-label="tr('下移表情')"
            :disabled="index === stickers.list.length - 1"
            @click="stickers.move(s.id, 1)"
          >
            <PantryIcon name="chevron-down" :size="12" />
          </button>
        </span>
      </div>
      <p v-if="stickers.list.length === 0" class="empty">{{ tr('还没有收藏的表情') }}<br />{{ tr('在聊天图片上右键「添加到表情」') }}</p>
    </div>
  </div>
</template>

<style scoped>
.panel {
  position: absolute;
  bottom: 100%;
  left: 0;
  margin-bottom: 6px;
  width: min(324px, 100%);
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  z-index: 8;
}
.search { display: flex; align-items: center; gap: 7px; margin: 8px 8px 4px; padding: 0 8px; border: 1px solid var(--line); border-radius: var(--radius-control); color: var(--text-2); }
.search input { flex: 1; min-width: 0; padding: 5px 0; color: var(--text-1); background: transparent; border: 0; outline: 0; font: inherit; font-size: 12px; }
.categories { display: flex; flex-wrap: wrap; gap: 2px; padding: 2px 8px; }
.categories button { min-height: 24px; padding: 2px 7px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--text-2); font: inherit; font-size: 12px; cursor: pointer; }
.categories button[aria-pressed="true"] { color: var(--primary-hover); background: var(--surface-selected); font-weight: 600; }
.no-matches { height: clamp(100px, 29vh, 200px); display: grid; place-items: center; margin: 0; color: var(--text-2); font-size: 13px; }
.tabs {
  display: flex;
  border-bottom: 1px solid var(--line);
}
.tabs button {
  flex: 1;
  border: none;
  background: transparent;
  font-size: 12px;
  padding: 8px 0;
  cursor: pointer;
  color: var(--text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}
.tabs button.on {
  color: var(--primary);
  font-weight: 600;
}
.tabs .import-button {
  flex: 0 0 auto;
  min-width: 78px;
  padding-inline: 9px;
  border-left: 1px solid var(--line);
  color: var(--primary);
}
.tabs .import-button:hover:not(:disabled) {
  background: var(--bg-list);
}
.tabs .import-button:disabled {
  cursor: default;
  opacity: 0.55;
}
.grid {
  height: clamp(100px, 29vh, 200px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px;
  display: grid;
  gap: 2px;
}
.emoji-grid {
  grid-template-columns: repeat(8, minmax(0, 1fr));
  grid-auto-rows: 34px;
  align-content: start;
}
.sticker-grid {
  grid-template-columns: repeat(4, 1fr);
  grid-auto-rows: max-content;
  gap: 6px;
}
.sticker-grid.is-empty {
  display: flex;
  align-items: center;
  justify-content: center;
}
.emo {
  border: none;
  background: transparent;
  /* 16px × CompatEmoji 1.3em ≈ 21px 图标：比正文（1.3em ≈ 18px）略大便于点选，
     不再用 22px 字号（≈ 29px 图标，与消息/输入框尺度脱节，ui-design §9） */
  font-size: 16px;
  padding: 6px 4px;
  border-radius: 4px;
  cursor: pointer;
  line-height: 1.2;
  display: grid;
  place-items: center;
}
.panel button:focus-visible, .search:focus-within { outline: 2px solid var(--primary); outline-offset: -2px; }
.emo:hover {
  background: var(--line);
}
.stk {
  aspect-ratio: 1;
  border-radius: 6px;
  overflow: hidden;
  cursor: pointer;
  display: grid;
  place-items: center;
  background: var(--bg-list);
  position: relative;
}
.stk:hover {
  outline: 2px solid var(--primary);
}
.stk.disabled {
  opacity: 0.45;
  cursor: default;
}
.sticker-send {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  cursor: inherit;
}
.sticker-send:focus-visible { outline-offset: -2px; }
.stk img {
  max-width: 100%;
  max-height: 100%;
}
.stk-actions {
  position: absolute;
  right: 3px;
  bottom: 3px;
  display: flex;
  opacity: 0;
  pointer-events: none;
  gap: 2px;
}
.stk:hover .stk-actions, .stk:focus-within .stk-actions {
  opacity: 1;
  pointer-events: auto;
}
@media (hover: none) {
  .stk-actions { opacity: 1; pointer-events: auto; }
}
.stk-actions button {
  border: none;
  width: 24px;
  height: 24px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  cursor: pointer;
  display: grid;
  place-items: center;
  padding: 0;
}
.stk-actions button:disabled {
  opacity: 0.35;
  cursor: default;
}
.empty {
  grid-column: 1 / -1;
  text-align: center;
  font-size: 12px;
  line-height: 1.8;
  color: var(--text-3);
  padding: 20px 8px;
}
</style>
