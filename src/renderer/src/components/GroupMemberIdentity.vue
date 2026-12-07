<script setup lang="ts">
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'

defineProps<{ name: string; self: boolean; detail?: string }>()
const emit = defineEmits<{ chat: [] }>()
</script>

<template>
  <component :is="self ? 'span' : 'button'" class="member-identity"
    :type="self ? undefined : 'button'"
    :title="self ? undefined : tr('与{0}私聊', { 0: name })"
    :aria-label="self ? undefined : [tr('与{0}私聊', { 0: name }), detail].filter(Boolean).join(' · ')"
    @click="!self && emit('chat')">
    <slot />
    <span class="member-copy">
      <span class="member-name"><span class="label">{{ name }}</span><slot name="mark" /></span>
      <small v-if="detail">{{ detail }}</small>
    </span>
    <PantryIcon v-if="!self" class="chat-hint" name="chat" :size="14" />
  </component>
</template>

<style scoped>
.member-identity {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 7px;
  padding: 3px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}
button.member-identity { cursor: pointer; }
button.member-identity:hover, button.member-identity:focus-visible { color: var(--primary); background: var(--primary-weak); }
button.member-identity:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.member-copy { min-width: 0; display: grid; }
.member-name { display: flex; align-items: center; gap: 4px; min-width: 0; }
.label, small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
small { font-size: 11px; color: var(--text-2); }
.chat-hint { flex: none; margin-inline-start: auto; opacity: 0; }
button:hover .chat-hint, button:focus-visible .chat-hint { opacity: 1; }
</style>
