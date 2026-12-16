<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NSelect } from 'naive-ui'
import { CHAT_FONT_SIZE_MAX, CHAT_FONT_SIZE_MIN, DEFAULT_APPEARANCE, isMessageDensity } from '../../../shared/appearance'
import type { SettingsView } from '../../../shared/ipc'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import PantryIcon from './PantryIcon.vue'

type Appearance = Pick<SettingsView, keyof typeof DEFAULT_APPEARANCE>
const props = defineProps<{ settings: Appearance }>()
const emit = defineEmits<{ save: [patch: Partial<Appearance>] }>()

// 拖动只更新示例，松手或键盘调整后再保存，避免连续写盘和广播。
const previewSize = ref(props.settings.chatFontSize ?? DEFAULT_APPEARANCE.chatFontSize)
watch(() => props.settings.chatFontSize, size => {
  previewSize.value = size ?? DEFAULT_APPEARANCE.chatFontSize
})

const accents = computed(() => [
  { label: tr('雾蓝'), value: 'blue', swatch: '#416d9f' },
  { label: tr('茶青'), value: 'tea', swatch: '#08745e' },
  { label: tr('石墨灰'), value: 'graphite', swatch: '#495768' }
] as const)
const densityOptions = computed(() => [
  { label: tr('紧凑'), value: 'compact' },
  { label: tr('标准'), value: 'standard' },
  { label: tr('舒适'), value: 'relaxed' }
])
const fontScaleOptions = [100, 110, 125].map(value => ({ label: value + '%', value }))

function changeMessageDensity(value: unknown): void {
  if (isMessageDensity(value)) emit('save', { messageDensity: value })
}
function changeFontScale(value: unknown): void {
  if (value === 100 || value === 110 || value === 125) emit('save', { fontScale: value })
}

function switchTheme(event: KeyboardEvent): void {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || isImeCompositionKey(event, false) ||
      !(event.currentTarget instanceof HTMLElement) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const target = event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="false"]')
  target?.focus()
  target?.click()
}
</script>

<template>
  <section class="appearance-settings panel">
    <header>
      <strong id="preview-label">{{ tr('聊天示例') }}</strong>
      <NButton text type="primary" size="small" class="reset-appearance"
        @click="emit('save', DEFAULT_APPEARANCE)">{{ tr('恢复默认外观') }}</NButton>
    </header>
    <!-- 仅用固定示例，随窗口主题、间距和实际缩放变化，不访问任何会话。 -->
    <div class="chat-preview" role="group" aria-labelledby="preview-label" :style="{ fontSize: previewSize + 'px' }">
      <p class="preview-bubble">{{ tr('下午三点开会吗？') }}</p>
      <p class="preview-bubble mine">{{ tr('对，在小会议室。') }}</p>
    </div>
    <label class="setting-line">
      <strong>{{ tr('聊天字号') }} <span class="font-value">{{ previewSize }} px</span></strong>
      <input v-model.number="previewSize" class="font-slider" type="range"
        :min="CHAT_FONT_SIZE_MIN" :max="CHAT_FONT_SIZE_MAX" step="1"
        :aria-label="tr('聊天字号')" :aria-valuetext="previewSize + ' px'"
        @change="emit('save', { chatFontSize: previewSize })" />
    </label>
    <div class="setting-line">
      <strong>{{ tr('主题') }}</strong>
      <div class="choice-group theme-segment" role="radiogroup" :aria-label="tr('主题')" @keydown="switchTheme">
        <button type="button" role="radio" :aria-label="tr('浅色主题')" :aria-checked="settings.theme === 'light'"
          :tabindex="settings.theme === 'light' ? 0 : -1"
          @click="emit('save', { theme: 'light' })">
          <PantryIcon name="sun" :size="16" /><span>{{ tr('浅色') }}</span>
        </button>
        <button type="button" role="radio" :aria-label="tr('深色主题')" :aria-checked="settings.theme === 'dark'"
          :tabindex="settings.theme === 'dark' ? 0 : -1"
          @click="emit('save', { theme: 'dark' })">
          <PantryIcon name="moon" :size="16" /><span>{{ tr('深色') }}</span>
        </button>
      </div>
    </div>
    <div class="setting-line">
      <strong>{{ tr('主题色') }}</strong>
      <div class="choice-group accent-options" role="group" :aria-label="tr('主题色')">
        <button v-for="item in accents" :key="item.value" type="button"
          :aria-pressed="(settings.accentColor ?? DEFAULT_APPEARANCE.accentColor) === item.value"
          @click="emit('save', { accentColor: item.value })">
          <span :style="{ backgroundColor: item.swatch }"></span>{{ item.label }}
        </button>
      </div>
    </div>
    <!-- 缩放时避免菜单退场和虚拟列表在同一帧反复测量高度。 -->
    <label class="setting-line">
      <strong>{{ tr('消息间距') }}</strong>
      <NSelect class="control-select" size="small" :value="settings.messageDensity ?? DEFAULT_APPEARANCE.messageDensity"
        :options="densityOptions" :virtual-scroll="false" :aria-label="tr('消息间距')" @update:value="changeMessageDensity" />
    </label>
    <label class="setting-line">
      <strong>{{ tr('界面缩放') }}</strong>
      <NSelect class="control-select" size="small" :value="settings.fontScale"
        :options="fontScaleOptions" :virtual-scroll="false" :aria-label="tr('界面缩放')" @update:value="changeFontScale" />
    </label>
  </section>
</template>

<style scoped>
header, .setting-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  flex-wrap: wrap;
  font-size: var(--fs-body);
}
header { margin-bottom: 8px; }
.chat-preview {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: var(--msg-gap, 14px);
  /* 预留两行最大字号的空间，拖动时滑轨不随气泡移动。 */
  min-height: calc(2 * var(--max-preview-line) + 4 * var(--msg-padding-y, 8px) + var(--msg-gap, 14px) + 12px);
  --max-preview-line: v-bind("CHAT_FONT_SIZE_MAX * 1.5 + 'px'");
  padding: 6px 14px;
  margin-bottom: 6px;
  border-radius: var(--r-control);
  background: var(--bg-chat);
}
.preview-bubble {
  max-width: 88%;
  line-height: 1.5;
  padding: var(--msg-padding-y, 8px) 13px;
  background: var(--bubble-peer);
  border-radius: 16px;
}
.preview-bubble.mine {
  align-self: flex-end;
  background: var(--bubble-mine);
  color: var(--bubble-mine-text);
}
.setting-line { min-height: 40px; padding: 4px 0; }
.setting-line + .setting-line { border-top: 1px solid var(--line); }
.setting-line:last-child { padding-bottom: 0; }
.setting-line strong { font-weight: 600; }
.control-select, .theme-segment, .font-slider { width: 156px; }
.font-value {
  margin-left: 4px;
  font-weight: 400;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}
.font-slider {
  height: 30px;
  margin: 0;
  accent-color: var(--primary);
  cursor: pointer;
}
.font-slider:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: 4px;
}
.accent-options { flex-wrap: wrap; max-width: 100%; }
.accent-options button {
  flex: none;
  padding: 6px 8px;
}
.accent-options span { width: 12px; height: 12px; border-radius: 50%; }
@media (max-width: 590px) {
  .accent-options button { padding: 6px 4px; }
  .chat-preview { padding-inline: 8px; }
}
@media (max-height: 430px) {
  header, .chat-preview { margin-bottom: 4px; }
  .chat-preview { padding-block: 4px; }
  .setting-line { min-height: 36px; padding-block: 1px; }
}
</style>
