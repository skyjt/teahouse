<script setup lang="ts">
import PresenceDot from './PresenceDot.vue'
import { computed, ref, watch } from 'vue'
import { avatarImageUrl } from '../../../shared/avatar-url'
import { useAvatarsStore } from '../stores/avatars'
import { avatarEmojiIndex, avatarStyle, avatarText } from '../utils/avatar'
import AvatarGlyph from './AvatarGlyph.vue'

const props = defineProps<{
  avatar: number
  name: string
  avatarHash?: string
  compatPhoto?: string
  compatReady?: boolean
  offline?: boolean
  // 在线状态点：'online' 绿 / 'offline' 灰；不传则不显示任何点。
  // 不能用 boolean —— Vue 对未传的 Boolean prop 会强制转成 false（而非 undefined），
  // 会让"不想显示点"的调用方（如导航栏自己头像）也冒出一个灰点（决议 #85）。
  presence?: 'online' | 'offline'
}>()

const avatarsStore = useAvatarsStore()
avatarsStore.init()
const failedKey = ref('')
const glyphIndex = computed(() => avatarEmojiIndex(props.avatar))
const version = computed(() => avatarsStore.versionOf(props.avatarHash ?? ''))
const imageKey = computed(() => props.compatPhoto ? `${props.compatPhoto}:${props.presence}:${!!props.compatReady}` : `${props.avatarHash ?? ''}:${version.value}`)
const imageSrc = computed(() => props.compatPhoto || avatarImageUrl(props.avatarHash ?? '', version.value))
const showImage = computed(
  () => Boolean(imageSrc.value) && failedKey.value !== imageKey.value
)
const markStyle = computed(() => {
  if (props.offline) return { backgroundColor: 'var(--bg-pinned)', color: 'var(--text-2)' }
  return avatarStyle(props.avatar, props.name)
})

watch(imageKey, () => {
  failedKey.value = ''
})
</script>

<template>
  <span class="avatar-mark">
    <span class="avatar-face" :style="markStyle">
      <img
        v-if="showImage"
        :key="imageKey"
        class="avatar-photo"
        :class="{ 'custom-offline': offline }"
        :src="imageSrc"
        alt=""
        draggable="false"
        decoding="async"
        :loading="compatPhoto ? 'lazy' : undefined"
        @error="failedKey = imageKey"
      />
      <AvatarGlyph v-else-if="glyphIndex >= 0" :index="glyphIndex" />
      <span v-else class="avatar-initial">{{ avatarText(avatar, name) }}</span>
    </span>
    <PresenceDot v-if="presence" class="avatar-presence" :online="presence === 'online'" />
  </span>
</template>

<style scoped>
/* 根只作定位容器：圆形裁切交给 .avatar-face，状态点要露在头像圆形外缘，故根不裁切。
   尺寸 / 背景 / 字号仍由调用方 class（如 .conv-avatar）落到根，.avatar-face 撑满继承。 */
.avatar-mark {
  position: relative;
  border-radius: 50%;
}
.avatar-face {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: grid;
  grid-template: 100% / 100%;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  font-weight: 600;
}
.avatar-initial {
  line-height: 1;
}
/* 仅照片铺满圆形。AvatarGlyph 的根元素也是 img，尺寸由它自己控制。 */
.avatar-photo {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.custom-offline {
  filter: grayscale(1);
  opacity: 0.72;
}
.avatar-presence {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: clamp(9px, 25%, 12px);
  height: clamp(9px, 25%, 12px);
  box-shadow: 0 0 0 2px var(--bg-window);
}
</style>
