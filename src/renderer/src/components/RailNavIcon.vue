<script setup lang="ts">
import SharedNavGlyph from './SharedNavGlyph.vue'
import AssistantMark from './AssistantMark.vue'

// Local Lucide 0.468.0 artwork; see build/licenses/navigation-icons.txt.
withDefaults(
  defineProps<{
    name: 'chat' | 'contacts' | 'cabinet' | 'assistant' | 'refresh' | 'settings'
    size?: number
  }>(),
  { size: 26 }
)
</script>

<template>
  <AssistantMark v-if="name === 'assistant'" class="rail-icon" :data-icon="name" :size="size" />
  <svg v-else
    class="rail-icon"
    :data-icon="name"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g v-if="name === 'chat'">
      <path class="chat-bubble" d="M12 2C6.2 2 1.8 6 1.8 11.5c0 2.3.9 4.4 2.5 6.1L3 22l4.7-1.9c1.3.5 2.8.9 4.3.9 5.8 0 10.2-4.1 10.2-9.5S17.8 2 12 2Z" />
      <path class="chat-dots" d="M7 11.7h.1m4.9 0h.1m4.9 0h.1" stroke-width="2.7" />
    </g>
    <!-- lucide: users; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'contacts'">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </g>
    <SharedNavGlyph v-else-if="name === 'cabinet' || name === 'refresh'" :name="name" />
    <!-- lucide: settings; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'settings'">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  </svg>
</template>

<style scoped>
.rail-icon {
  display: block;
  flex-shrink: 0;
  pointer-events: none;
}
[aria-current] > .rail-icon .chat-bubble { fill: currentColor; }
[aria-current] > .rail-icon .chat-dots { stroke: var(--rail-bg); }
</style>
