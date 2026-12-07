<script setup lang="ts">
import { tr } from '../utils/i18n'

defineProps<{ online: boolean, decorative?: boolean }>()
</script>

<template>
  <span class="presence-dot" :class="{ 'is-online': online }"
    :role="decorative ? undefined : 'img'" :aria-hidden="decorative || undefined"
    :aria-label="decorative ? undefined : tr(online ? '在线' : '离线')"></span>
</template>

<style scoped>
.presence-dot {
  --dot-fill: #35e75e;
  --dot-edge: #166c32;
  --ring-edge: #69778a;
  display: inline-block;
  flex: none;
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 2px solid var(--ring-edge);
  background-color: var(--bg-window);
}
.presence-dot.is-online {
  border: 1px solid var(--dot-edge);
  background-color: var(--dot-fill);
}
html[data-theme='dark'] .presence-dot {
  --dot-fill: #45f36f;
  --dot-edge: #99ffaf;
  --ring-edge: #8c99aa;
}
@media (forced-colors: active) {
  .presence-dot { forced-color-adjust: none; border-color: CanvasText; background-color: Canvas; }
  .presence-dot.is-online { border-color: CanvasText; background-color: CanvasText; }
}
</style>
