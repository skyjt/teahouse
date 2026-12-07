<script setup lang="ts">
import NwtMark from './NwtMark.vue'
import { computed, onMounted, ref } from 'vue'
import { nwtAvatarUrl, type NwtGroup, type NwtView } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'
const props = defineProps<{ group: NwtGroup; view: NwtView }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const query = ref('')
const peers = computed(() => new Map(props.view.peers.map(p => [p.uid, p])))
const members = computed(() => {
  const term = query.value.trim().toLowerCase()
  return props.group.members.map(m => {
    const peer = peers.value.get(m.id)
    return { ...m, name: peer?.name || m.name || m.id, peer, self: m.id === props.view.selfUid, owner: m.id === props.group.owner }
  }).filter(m => m.name.toLowerCase().includes(term) || m.peer?.ip.includes(term))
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
        <input v-if="group.members.length > 10" v-model="query" class="filter" :placeholder="tr('搜索昵称或 IP')" :aria-label="tr('搜索群成员')" />
        <ul><li v-for="m in members" :key="m.id">
          <AvatarMark class="avatar" :avatar="-1" :name="m.name" :compat-photo="m.peer ? nwtAvatarUrl(m.peer) : ''"
            :presence="m.self || m.peer?.online ? 'online' : 'offline'" />
          <div><span class="member-name"><strong>{{ m.name }}</strong><NwtMark v-if="!m.self && m.peer?.client === 'nwt'" :size="15" /></span><small>{{ m.self ? tr('我') : m.peer?.online ? tr('在线') : tr('离线') }}</small></div>
          <span v-if="m.owner" class="owner">{{ tr('群主') }}</span>
        </li></ul>
        <p v-if="!members.length">{{ tr('没有匹配的联系人') }}</p>
        <p v-if="group.pendingInvitations" class="pending">{{ tr('{0} 人待接受邀请', { 0: group.pendingInvitations }) }}</p>
      </section>
    </dialog>
  </Teleport>
</template>
<style scoped>
.member-name { display: flex; align-items: center; gap: 5px; min-width: 0; }
.roster { position: fixed; inset: 0; margin: auto; padding: 0; width: min(340px, calc(100vw - 28px)); max-height: 85vh; overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-overlay); background: var(--bg-window); color: var(--text-1); box-shadow: var(--shadow-float); }
.roster::backdrop { background: var(--scrim); }
section { padding: 16px 18px; }
header, li { display: flex; align-items: center; gap: 10px; }
header { justify-content: space-between; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
h2, p { margin: 0; }
h2 { font-size: 17px; }
p, small { font-size: 12px; color: var(--text-2); }
ul { list-style: none; margin: 4px 0 0; padding: 0; max-height: 50vh; overflow-y: auto; }
li { padding: 6px 0; }
li > div, header > div { min-width: 0; display: grid; }
strong, header p { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
strong { font-size: 14px; }
.avatar { width: 32px; height: 32px; flex: none; }
.owner { margin-inline-start: auto; flex: none; padding: 1px 6px; border-radius: 5px; color: var(--primary-hover); background: var(--primary-weak); font-size: 12px; }
.filter { width: 100%; padding: 6px 8px; margin-top: 8px; border: 1px solid var(--line); border-radius: var(--radius-control); color: var(--text-1); background: var(--bg-input); font: inherit; }
.pending { padding-top: 8px; border-top: 1px solid var(--line); }
</style>
