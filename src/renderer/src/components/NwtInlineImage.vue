<script setup lang="ts">
import { ref, watch } from 'vue'
import { NImage } from 'naive-ui'
import { tr } from '../utils/i18n'

const emit = defineEmits<{ loaded: [] }>()
const props = defineProps<{ imageKey: string }>()
const url = ref('')
const failed = ref(false)

watch(() => props.imageKey, async (key, _, onCleanup) => {
  let active = true
  let local = ''
  url.value = ''
  failed.value = false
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
    } else failed.value = true
  } catch { if (active) failed.value = true }
}, { immediate: true })
</script>
<template>
  <NImage v-if="url && !failed" class="inline-image" :src="url" :alt="tr('内网通图片')" @load="emit('loaded')" @error="failed = true" />
  <span v-else role="status">{{ tr(failed ? '这张图片未能显示' : '正在加载图片') }}</span>
</template>
<style scoped>
.inline-image { display: block; max-width: 100%; margin-top: 4px; }
.inline-image :deep(img) { display: block; max-width: min(100%, 320px); max-height: 240px; object-fit: contain; border-radius: 6px; }
</style>
