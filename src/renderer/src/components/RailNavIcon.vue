<script setup lang="ts">
// Local Lucide 0.468.0 artwork; see build/licenses/navigation-icons.txt.
// Keep these navigation glyphs separate from the smaller in-content icon family.
withDefaults(
  defineProps<{
    name: 'chat' | 'contacts' | 'cabinet' | 'refresh' | 'settings'
    size?: number
  }>(),
  { size: 26 }
)
</script>

<template>
  <svg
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
    <g v-else-if="name === 'cabinet'">
      <rect x="3" y="3.5" width="18" height="17" rx="2" />
      <path d="M3 8h18M10 12h4" />
    </g>
    <!-- lucide: refresh-cw; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'refresh'">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </g>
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
