<script setup lang="ts">
import { ref, watch } from 'vue'
import ChatImageActions from './ChatImageActions.vue'
import { tr } from '../utils/i18n'
import { useImagePreview } from '../utils/use-image-preview'

const emit = defineEmits<{ loaded: [] }>()
const props = defineProps<{ viewerId?: string; mine?: boolean }>()
const error = ref('')
watch(() => props.viewerId, () => { error.value = '' })
const { opening, openFailed, open } = useImagePreview(() => props.viewerId)
</script>
<template>
  <ChatImageActions v-if="viewerId && !error" v-slot="{ openMenu }" class="nwt-image-frame" :media-id="viewerId" :mine="mine">
    <button class="inline-image" :class="{ mine }" type="button" :aria-label="tr('查看大图')" :aria-busy="opening || undefined" @click="open" @contextmenu.prevent.stop="openMenu">
      <img :src="`pantry-nwt-image://${viewerId}`" :alt="tr('内网通图片')" loading="lazy" decoding="async"
        @load="emit('loaded')" @error="error = '无法解码这张图片'" />
    </button>
    <span v-if="openFailed" role="status">{{ tr('图片已从预览缓存移除') }}</span>
  </ChatImageActions>
  <span v-else role="status">{{ tr(error || '图片已从预览缓存移除') }}</span>
</template>
<style scoped>
/* Constrain the whole thumbnail so intrinsic image width cannot shift sent photos inward. */
.nwt-image-frame { width: fit-content; min-width: 0; max-width: min(100%, 280px); }
.inline-image { display: flex; justify-content: flex-start; min-width: 0; max-width: 100%; border: 0; margin: 0; padding: 0; background: transparent; border-radius: 8px; cursor: zoom-in; }
.inline-image.mine { justify-content: flex-end; }
.inline-image img { display: block; width: auto; height: auto; min-width: 0; max-width: 100%; max-height: 280px; border-radius: inherit; outline: 1px solid var(--image-edge); outline-offset: -1px; }
.inline-image:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
</style>
