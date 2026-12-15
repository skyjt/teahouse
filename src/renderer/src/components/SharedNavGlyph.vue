<script setup lang="ts">
// 导航与内容区共用图形，尺寸和描边由外层 SVG 按使用场景决定。
defineProps<{ name: 'cabinet' | 'refresh' }>()
</script>

<template>
  <g v-if="name === 'cabinet'">
    <rect x="3" y="3.5" width="18" height="17" rx="2" />
    <path d="M3 8h18M10 12h4" />
  </g>
  <!-- Lucide 0.468.0 refresh-cw，许可见 build/licenses/navigation-icons.txt。 -->
  <g v-else>
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
    <path d="M8 16H3v5" />
  </g>
</template>
