<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NInput } from 'naive-ui'
import { matchesPerson } from '../../../shared/person-search'
import { useCabinetStore } from '../stores/cabinet'
import { useDirectoryStore } from '../stores/directory'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import DirectoryContact from './DirectoryContact.vue'
import ListHeading from './ListHeading.vue'
import PantryIcon from './PantryIcon.vue'

const cabinet = useCabinetStore()
const directory = useDirectoryStore()
const query = ref('')
const visiblePeers = computed(() => {
  const q = query.value.trim()
  return cabinet.cabinetPeers.filter(p => !q || matchesPerson(q, [p.remark, p.nick], [p.dept, p.ip]))
})
function clearSearch(event: KeyboardEvent): void {
  if (!query.value || !isPlainEscape(event)) return
  event.preventDefault()
  query.value = ''
}
onMounted(() => { void cabinet.init() })
</script>

<template>
  <nav class="cabinet-list" :aria-label="tr('文件柜')">
    <ListHeading :title="tr('文件柜')">
      <NInput v-model:value="query" class="search" size="small" :bordered="false" clearable
        :placeholder="tr('搜索同事')" :input-props="{ 'aria-label': tr('搜索同事'), title: tr('搜索，支持首字母') }"
        @keydown="clearSearch">
        <template #prefix><PantryIcon name="search" size="compact" /></template>
      </NInput>
    </ListHeading>
    <button
      type="button" class="tree-row mine" :aria-current="cabinet.target.kind === 'mine' ? 'page' : undefined"
      @click="cabinet.selectMine()"
    >
      <span class="mine-icon"><PantryIcon name="cabinet" size="action" /></span>
      <span class="mine-label truncate">{{ tr('我的文件柜') }}</span>
    </button>

    <h3>{{ tr('同事的文件柜') }}</h3>
    <div class="peers">
      <DirectoryContact
        v-for="p in visiblePeers" :key="p.nodeId" :peer="p" :duplicate="directory.identities.has(p)"
        :detail="p.dept" :selected="cabinet.target.kind === 'peer' && cabinet.target.peerId === p.nodeId ? 'page' : false"
        @click="cabinet.selectPeer(p.nodeId)"
      />
      <p v-if="!visiblePeers.length">{{ query.trim() ? tr('没有匹配的同事') : tr('还没有找到支持文件柜的同事。') }}</p>
    </div>
  </nav>
</template>

<style scoped>
.cabinet-list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding-bottom: 8px;
}
.mine {
  flex: none;
  width: auto;
  min-height: 38px;
  margin-inline: 8px;
  gap: 8px;
  font-size: var(--font-md);
}
.mine[aria-current] { background: var(--surface-selected); color: var(--primary-hover); font-weight: 700; }
.mine-icon {
  display: grid;
  place-items: center;
  flex: none;
  color: var(--primary);
}
h3 {
  display: flex;
  align-items: center;
  min-height: 38px;
  padding-inline: 18px;
  font-size: var(--font-sm);
  font-weight: 600;
  color: var(--text-2);
}
.peers {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-inline: 8px;
}
p { margin: 12px 10px; color: var(--text-2); font-size: var(--font-xs); }
</style>
