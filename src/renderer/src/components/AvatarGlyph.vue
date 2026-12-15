<script setup lang="ts">
import { computed } from 'vue'
import { AVATAR_EMOJIS } from '../utils/avatar'
import { emojiToTwemojiCode, twemojiUrl } from '../utils/twemoji-assets'

const props = defineProps<{ index: number }>()

const emoji = computed(() => AVATAR_EMOJIS[props.index] ?? AVATAR_EMOJIS[0])
const src = computed(() => twemojiUrl(emojiToTwemojiCode(emoji.value)))
</script>

<template>
  <img v-if="src" class="avatar-glyph" :src="src" alt="" aria-hidden="true" draggable="false" />
  <span v-else class="avatar-fallback">{{ emoji }}</span>
</template>

<style scoped>
.avatar-glyph {
  /* 图标四周留白，避免圆角裁掉耳尖、角和尾巴。 */
  width: 70%;
  height: 70%;
  display: block;
  object-fit: contain;
  pointer-events: none;
}
.avatar-fallback {
  font-size: 0.78em;
  line-height: 1;
}
</style>
