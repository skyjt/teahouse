<script setup lang="ts">
import { computed, ref } from 'vue'
import { NAutoComplete } from 'naive-ui'
import { tr } from '../utils/i18n'
import { isPlainEscape } from '../utils/escape'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  value: string
  models: string[]
  size: 'small' | 'medium'
  disabled: boolean
  invalid: boolean
  available: boolean
  loading: boolean
  notice: string
}>()
const emit = defineEmits<{ 'update:value': [value: string]; load: [refresh?: boolean] }>()
const input = ref<InstanceType<typeof NAutoComplete>>()
const focused = ref(false)
const filtering = ref(false)
const options = computed(() => {
  const query = filtering.value ? props.value.trim().toLowerCase() : ''
  return query ? props.models.filter(id => id.toLowerCase().includes(query)) : props.models
})
const showNotice = computed(() => props.notice && (focused.value || !props.value))

function open(): void {
  focused.value = true
  filtering.value = false
  emit('load')
}

function onKey(event: KeyboardEvent): void {
  if (focused.value && options.value.length && isPlainEscape(event)) {
    event.preventDefault()
    input.value?.blur()
  }
}

function refresh(): void {
  filtering.value = false
  emit('load', true)
  input.value?.focus()
}

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="picker" @keydown="onKey">
    <!-- 主窗的原生 dialog 会屏蔽 body 下的弹层，菜单必须挂在助手设置内。 -->
    <NAutoComplete ref="input" :value="value" :options="options" :get-show="() => true" blur-after-select
      to=".assistant-settings" placement="top-start" :theme-overrides="{ peers: { InternalSelectMenu: { height: '150px' } } }"
      :size="size" :disabled="disabled" :status="invalid ? 'error' : undefined" :loading="loading"
      :placeholder="tr('选择或输入模型 ID')" :input-props="{ id: 'assistant-model', spellcheck: false,
        autocomplete: 'off', 'aria-autocomplete': 'list', 'aria-describedby': showNotice ? 'assistant-model-notice' : undefined }"
      @focus="open" @blur="focused = false" @update:value="filtering = true; emit('update:value', $event)">
      <template #suffix>
        <button v-if="available && !loading" type="button" class="icon-control compact-icon"
          :disabled="disabled" :title="tr('刷新模型列表')" :aria-label="tr('刷新模型列表')"
          @mousedown.prevent @click="refresh">
          <PantryIcon name="refresh" :size="15" />
        </button>
      </template>
    </NAutoComplete>
  </div>
  <p v-if="showNotice" id="assistant-model-notice" role="status">{{ notice }}</p>
</template>

<style scoped>
.picker { min-width: 0; }
p { grid-column: 2; color: var(--text-2); font-size: var(--font-sm); line-height: 1.5; overflow-wrap: anywhere; }
</style>
