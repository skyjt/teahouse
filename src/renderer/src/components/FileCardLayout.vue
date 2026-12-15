<script setup lang="ts">
import FileTypeIcon from './FileTypeIcon.vue'
import FileName from './FileName.vue'
import type { fileProgress } from '../utils/file-transfer'

defineProps<{
  name: string
  directory?: boolean
  meta: string
  progress?: ReturnType<typeof fileProgress>
  actionTitle?: string
}>()
</script>

<template>
  <div class="card chat-file-card">
    <div class="icon"><FileTypeIcon :name="name" :dir="directory" :size="40" /></div>
    <div class="info">
      <div class="name-line"><FileName class="name" :name="name" /><slot name="badges" /></div>
      <div class="meta">{{ meta }}</div>
      <slot name="details" />
      <div v-if="progress" class="bar" role="progressbar" :aria-label="name"
        :aria-valuenow="progress.percent" :aria-valuetext="progress.text">
        <div class="fill" :style="{ width: `${progress.percent ?? 0}%` }"></div>
      </div>
    </div>
    <div class="tail" :title="actionTitle"><slot /></div>
  </div>
</template>

<style src="../styles/file-card.css"></style>
