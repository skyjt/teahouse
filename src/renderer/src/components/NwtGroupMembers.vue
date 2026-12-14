<script setup lang="ts">
import NwtMark from './NwtMark.vue'
import { computed, onMounted, ref } from 'vue'
import { nwtAvatarUrl, type NwtGroup, type NwtView } from '../../../shared/nwt'
import { matchesPerson } from '../../../shared/person-search'
import { tr } from '../utils/i18n'
import GroupMemberIdentity from './GroupMemberIdentity.vue'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'
const props = defineProps<{ group: NwtGroup; view: NwtView }>()
const emit = defineEmits<{ close: []; chat: [uid: string] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const query = ref('')
const peers = computed(() => new Map(props.view.peers.map(p => [p.uid, p])))
const members = computed(() => {
  const term = query.value.trim()
  return props.group.members.map(m => {
    const peer = peers.value.get(m.id)
    return { ...m, name: peer?.name || m.name || m.id, peer, self: m.id === props.view.selfUid, owner: m.id === props.group.owner }
  }).filter(m => !term || matchesPerson(term, [m.name], [m.peer?.ip ?? '']))
})
onMounted(() => dialog.value?.showModal())
</script>
<template>
  <Teleport to="body">
    <dialog ref="dialog" class="roster" aria-modal="true" aria-labelledby="nwt-roster-title"
      @cancel.prevent="emit('close')" @click="e => { if (e.target === dialog) emit('close') }">
      <section>
        <header><div><h2 id="nwt-roster-title">{{ tr('群成员') }}</h2><p>{{ group.name }} · {{ tr('{0} 位成员', { 0: group.members.length }) }}</p></div>
          <button class="icon-control" type="button" :aria-label="tr('关闭')" @click="emit('close')"><PantryIcon name="x" /></button>
        </header>
        <input v-if="group.members.length > 10" v-model="query" class="filter" :placeholder="tr('搜索昵称、首字母或 IP')" :aria-label="tr('搜索群成员')" />
        <ul><li v-for="m in members" :key="m.id">
          <GroupMemberIdentity :name="m.name" :self="m.self"
            :detail="m.self ? tr('我') : [m.peer?.online ? tr('在线') : tr('离线'), m.peer?.ip || m.id.slice(0, 8)].join(' · ')"
            @chat="emit('chat', m.id)">
            <AvatarMark class="avatar" :avatar="-1" :name="m.name" :compat-ready="m.peer?.chatConnected" :compat-photo="m.peer ? nwtAvatarUrl(m.peer) : ''"
              :presence="m.self || m.peer?.online ? 'online' : 'offline'" />
            <template v-if="!m.self && m.peer?.client === 'nwt'" #mark><NwtMark :size="15" /></template>
          </GroupMemberIdentity>
          <span v-if="m.owner" class="owner">{{ tr('群主') }}</span>
        </li></ul>
        <p v-if="!members.length">{{ tr('没有匹配的联系人') }}</p>
        <p v-if="group.pendingInvitations" class="pending">{{ tr('{0} 人待接受邀请', { 0: group.pendingInvitations }) }}</p>
      </section>
    </dialog>
  </Teleport>
</template>
<style scoped>
.roster { position: fixed; inset: 0; margin: auto; padding: 0; width: min(340px, calc(100vw - 28px)); max-height: 85vh; overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-overlay); background: var(--bg-window); color: var(--text-1); box-shadow: var(--shadow-float); }
.roster::backdrop { background: var(--scrim); }
section { padding: 16px 18px; }
header, li { display: flex; align-items: center; gap: 10px; }
header { justify-content: space-between; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
h2, p { margin: 0; }
h2 { font-size: 17px; }
p { font-size: 12px; color: var(--text-2); }
ul { list-style: none; margin: 4px 0 0; padding: 0; max-height: 50vh; overflow-y: auto; }
li { padding: 6px 0; }
header > div { min-width: 0; display: grid; }
header p { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.avatar { width: 32px; height: 32px; flex: none; }
.owner { margin-inline-start: auto; flex: none; padding: 1px 6px; border-radius: 5px; color: var(--primary-hover); background: var(--primary-weak); font-size: 12px; }
.filter { width: 100%; padding: 6px 8px; margin-top: 8px; border: 1px solid var(--line); border-radius: var(--radius-control); color: var(--text-1); background: var(--bg-input); font: inherit; }
.pending { padding-top: 8px; border-top: 1px solid var(--line); }
</style>
