<script setup lang="ts">
import FileTypeIcon from './FileTypeIcon.vue'
import FileName from './FileName.vue'

defineProps<{ name: string; directory?: boolean; meta: string; actionTitle?: string }>()
</script>

<template>
  <div class="card chat-file-card">
    <div class="icon"><FileTypeIcon :name="name" :dir="directory" :size="40" /></div>
    <div class="info">
      <div class="name-line"><FileName class="name" :name="name" /><slot name="badges" /></div>
      <div class="meta">{{ meta }}</div>
      <slot name="details" />
    </div>
    <div class="tail" :title="actionTitle"><slot /></div>
  </div>
</template>

<style src="../styles/file-card.css"></style>
