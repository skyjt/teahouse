<script setup lang="ts">
import mark from '../assets/brand/nwt-mark.svg'
import { tr } from '../utils/i18n'
withDefaults(defineProps<{ size?: number; group?: boolean; decorative?: boolean }>(), { size: 17 })
</script>
<template>
  <img class="nwt-mark" :src="mark" :width="size" :height="size" draggable="false"
    :alt="decorative ? '' : tr(group ? '内网通群' : '内网通')" :title="decorative ? undefined : tr(group ? '内网通群' : '内网通')" />
</template>
<style scoped>
.nwt-mark { display: inline-block; vertical-align: middle; flex: none; object-fit: contain; }
</style>
