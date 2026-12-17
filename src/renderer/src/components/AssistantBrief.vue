<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AssistantBriefItem, AssistantSource } from '../../../shared/assistant'
import { briefGroups } from '../utils/assistant-brief'
import { tr } from '../utils/i18n'
import AssistantTodoButton from './AssistantTodoButton.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{
  items: AssistantBriefItem[]
  sourceTitle: (source: AssistantSource) => string
  disabled?: boolean
}>()
const emit = defineEmits<{ locate: [source: AssistantSource] }>()
const groups = computed(() => briefGroups(props.items, props.sourceTitle))
const expanded = ref(false)
watch(() => props.items, () => { expanded.value = false })
</script>

<template>
  <section v-for="group in groups" :key="group.kind" class="brief-group" :data-kind="group.kind">
    <h3>
      <button v-if="group.kind === 'updated'" type="button" class="brief-toggle"
        :aria-expanded="expanded" :disabled="disabled" @click="expanded = !expanded">
        {{ group.title }} <small>{{ group.entries.length }}</small>
        <PantryIcon :name="expanded ? 'chevron-up' : 'chevron-down'" size="inline" />
      </button>
      <template v-else>{{ group.title }} <small>{{ group.entries.length }}</small></template>
    </h3>
    <ul v-if="group.kind !== 'updated' || expanded">
      <li v-for="entry in group.entries" :key="entry.source.msgId" class="brief-entry">
        <div>
          <button v-for="line in entry.messages" :key="line.source.msgId" type="button"
            :class="line.kind === 'possible' ? 'brief-possible' : line.kind ? 'brief-latest' : 'brief-source'"
            :data-kind="line.kind"
            :title="tr('查看原消息')" :disabled="disabled" @click="emit('locate', line.source)">
            <span>
              <small><strong v-if="line.label">{{ line.label }}</strong>{{ line.byline }}</small>
              <span class="quote">{{ line.text }}</span>
            </span>
            <PantryIcon name="chevron-right" size="inline" />
          </button>
        </div>
        <AssistantTodoButton v-if="group.kind !== 'updated'" :source="entry.source" />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.brief-group { margin-block: 12px; }
.brief-group + .brief-group { border-top: 1px solid var(--line); padding-top: 10px; }
h3, button {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
}
h3 { font-size: inherit; font-weight: 600; }
small { font-size: var(--font-sm); font-weight: 400; color: var(--text-3); }
ul { list-style: none; }
.brief-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  column-gap: 4px;
}
.brief-entry + .brief-entry { margin-top: 6px; }
button {
  width: 100%;
  padding: 5px 10px;
  border: 0;
  border-radius: var(--radius-control);
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
button:disabled { cursor: default; }
button:focus-visible { outline-offset: -2px; }
button:hover:enabled:not([aria-disabled="true"]) { background: var(--surface-hover); }
button > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
button svg { color: var(--text-3); }
.brief-toggle { width: auto; padding-inline: 0 10px; color: var(--text-2); }
.brief-entry small { display: block; }
.quote { white-space: pre-wrap; font-size: var(--font-md); line-height: 1.6; }
.brief-latest { color: var(--text-2); background: var(--bg-list); }
.brief-possible {
  color: var(--text-2);
  margin-block-start: 4px;
  border-inline-start: 2px solid var(--control-edge);
  border-start-start-radius: 0;
  border-end-start-radius: 0;
  padding-inline-start: 8px;
}
strong { color: var(--primary-hover); font-weight: 500; margin-inline-end: 8px; }
.brief-possible strong { color: var(--text-2); font-weight: 600; }
[data-kind="conflict"] strong { color: var(--danger); }
</style>
