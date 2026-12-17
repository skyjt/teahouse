<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 26 })

const outline = 'M13.8 6C8.3 6 4.3 8.1 2.5 12.4l4.2-.6C4.2 14 3.1 16.7 3.1 19.4c0 2.2.6 4.2 1.8 5.6L3.8 29l5.4-1.9c4.5.8 8.2-1 9.7-5.7l1.7.2c1.5 1.5 2.8 2.5 4.5 2.5 3.4 0 5.2-3.8 3.3-6.5l-4-5.7c-1-2.5-2.2-4.5-5.5-5.1-.9-2-2.8-3.6-5.5-4.2-.2 1.2-.1 2.3.4 3.4Z'
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 32 32" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path fill="var(--primary-weak)" stroke="none" :d="outline" />
    <path fill="currentColor" opacity=".26" stroke="none"
      d="M13.8 6C8.3 6 4.3 8.1 2.5 12.4l4.2-.6C4.2 14 3.1 16.7 3.1 19.4c0 2.2.6 4.2 1.8 5.6L3.8 29c2.1-1.4 4.3-4.8 5.5-8.1-.3-3.7 1-5.8 3.1-7.8C14 11.6 14.8 10.6 15 9L13.8 6Z" />
    <path d="M13.8 6 15 9c-.2 1.6-1 2.6-2.6 4.1-2.1 2-3.4 4.1-3.1 7.8m9.6.5c-2.2-.4-3.9-1.7-4.8-3.4" />
    <circle cx="19.3" cy="12.8" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="25.3" cy="19.6" r="1.1" fill="currentColor" stroke="none" />
    <path :d="outline" />
  </svg>
</template>
