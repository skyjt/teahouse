<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PeerView } from '../../../shared/ipc'
import type { ContactBranch } from '../utils/contact-directory'
import { tr } from '../utils/i18n'
import type { ContactIdentities } from '../utils/contact-identity'
import { useContactBatch } from '../utils/use-contact-batch'
import DirectoryContact from './DirectoryContact.vue'
import MoreContacts from './MoreContacts.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ branch: ContactBranch; identities: ContactIdentities; collapsed: ReadonlySet<string>; selectedId?: string | null }>()
const emit = defineEmits<{
  toggle: [key: string]
  select: [peer: PeerView]
  chat: [nodeId: string]
}>()
const expanded = computed(() => !props.collapsed.has(props.branch.key))
const visited = ref(expanded.value)
watch(expanded, open => { if (open) visited.value = true })
const retainChildren = computed(() => expanded.value || (visited.value && props.branch.total <= 32))
const { list, rows, remaining, showMore } = useContactBatch(() => props.branch.peers)
</script>

<template>
  <li :style="{ '--indent': branch.level * 12 + 'px' }">
    <button
      type="button"
      class="tree-row group"
      :title="branch.label + ' · ' + tr('{0} / {1} 在线', { 0: branch.online, 1: branch.total })"
      :aria-label="branch.label + ' · ' + tr('{0} / {1} 在线', { 0: branch.online, 1: branch.total })"
      :aria-expanded="expanded"
      @click="emit('toggle', branch.key)"
    >
      <PantryIcon class="arrow" name="chevron-right" size="inline" />
      <span class="g-label">{{ branch.label }}</span>
      <span class="g-count">{{ branch.online }}/{{ branch.total }}</span>
    </button>
    <ul v-if="retainChildren" v-show="expanded" ref="list" class="branch-children">
      <li v-for="peer in rows" :key="peer.nodeId">
        <DirectoryContact :peer="peer" :duplicate="identities.has(peer)" :selected="peer.nodeId === selectedId"
          @click="emit('select', peer)" @dblclick="emit('chat', peer.nodeId)" />
      </li>
      <li v-if="remaining">
        <MoreContacts :remaining="remaining" @click="showMore" />
      </li>
      <PeerDirectoryBranch
        v-for="child in branch.groups"
        :key="child.key"
        :branch="child"
        :identities="identities"
        :collapsed="collapsed"
        :selected-id="selectedId"
        @toggle="key => emit('toggle', key)"
        @select="p => emit('select', p)"
        @chat="id => emit('chat', id)"
      />
    </ul>
  </li>
</template>

<style scoped>
.branch-children { list-style: none; }
</style>
