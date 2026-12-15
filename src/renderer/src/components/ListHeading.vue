<script setup lang="ts">
defineProps<{ title: string; compact?: boolean }>()
</script>

<template>
  <header class="list-heading" :class="{ compact }" data-window-drag>
    <h2 v-if="compact" class="chat-heading">{{ title }}</h2>
    <div v-else class="directory-heading" data-window-drag>
      <h2 class="pane-title" data-window-drag>{{ title }}</h2>
      <slot name="summary" />
    </div>
    <div class="search-row" data-window-drag>
      <div class="search-box"><slot /></div>
      <slot name="actions" />
    </div>
  </header>
</template>
