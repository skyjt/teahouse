<script setup lang="ts">
import { ref, watch } from 'vue'
import { NImage } from 'naive-ui'
import { tr } from '../utils/i18n'

const emit = defineEmits<{ loaded: [] }>()
const props = defineProps<{ imageKey: string }>()
const url = ref('')
const error = ref('')

watch(() => props.imageKey, async (key, _, onCleanup) => {
  let active = true
  let local = ''
  url.value = ''
  error.value = ''
  onCleanup(() => {
    active = false
    if (local) URL.revokeObjectURL(local)
  })
  try {
    const data = await window.pantry.readNwtImage(key)
    if (!active) return
    if (data) {
      local = URL.createObjectURL(new Blob([data.bytes], { type: data.mime }))
      url.value = local
    } else error.value = '图片已从预览缓存移除'
  } catch { if (active) error.value = '无法读取这张图片' }
}, { immediate: true })
</script>
<template>
  <NImage v-if="url && !error" class="inline-image" :src="url" :alt="tr('内网通图片')" @load="emit('loaded')" @error="error = '无法解码这张图片'" />
  <span v-else role="status">{{ tr(error || '正在加载图片') }}</span>
</template>
<style scoped>
.inline-image { display: block; max-width: 100%; margin-top: 4px; }
.inline-image :deep(img) { display: block; max-width: min(100%, 320px); max-height: 240px; object-fit: contain; border-radius: 6px; }
</style>
