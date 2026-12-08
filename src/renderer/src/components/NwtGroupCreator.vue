<script setup lang="ts">
import NwtMark from './NwtMark.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { nwtAvatarUrl, type NwtPeer } from '../../../shared/nwt'
import { nwtErrors } from '../utils/nwt-feedback'
import { tr } from '../utils/i18n'
import AvatarMark from './AvatarMark.vue'
import PantryIcon from './PantryIcon.vue'

const props = defineProps<{ peers: NwtPeer[] }>()
const emit = defineEmits<{ close: []; created: [id: string] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const nameInput = ref<InstanceType<typeof NInput> | null>(null)
const name = ref('')
const query = ref('')
const selected = ref<string[]>([])
const limit = 32
const visible = ref(40)
const busy = ref(false)
const error = ref('')
const candidates = computed(() => props.peers.filter((p): p is NwtPeer & { uid: string } =>
  !!p.uid && p.online && p.supportsGroup === true))
const byId = computed(() => new Map(candidates.value.map(p => [p.uid, p])))
const matches = computed(() => {
  const term = query.value.trim().toLowerCase()
  return candidates.value.filter(p => p.name.toLowerCase().includes(term) || p.ip.includes(term))
})
const picked = computed(() => new Set(selected.value))
const canSend = computed(() => !busy.value && !!name.value.trim() && selected.value.length > 0)

watch(query, () => { visible.value = 40 })
watch([byId, busy], ([people, sending]) => {
  const keep = selected.value.filter(id => people.has(id))
  if (keep.length === selected.value.length || sending) return
  selected.value = keep
  error.value = tr('有联系人已离线，已从邀请名单中移除。')
})
onMounted(() => { dialog.value?.showModal(); nameInput.value?.focus() })

function toggle(uid: string): void {
  if (busy.value) return
  error.value = ''
  if (picked.value.has(uid)) selected.value = selected.value.filter(x => x !== uid)
  else if (byId.value.has(uid) && selected.value.length < limit) selected.value = [...selected.value, uid]
}
function close(): void { if (!busy.value) emit('close') }
async function create(): Promise<void> {
  if (!canSend.value) return
  busy.value = true
  error.value = ''
  try {
    const id = crypto.randomUUID().replace(/-/g, '')
    const result = await window.pantry.createNwtGroup(name.value.trim(), [...selected.value], id)
    if (result === 'ok') emit('created', id)
    else error.value = tr(nwtErrors[result])
  } catch { error.value = tr(nwtErrors.network) }
  finally { busy.value = false }
}
</script>
<template>
  <Teleport to="body">
    <dialog ref="dialog" class="nwt-create" aria-modal="true" aria-labelledby="nwt-create-title"
      @cancel.prevent="close" @click="event => { if (event.target === dialog) close() }">
      <form class="sheet" @submit.prevent="create">
        <header>
          <span class="group-icon"><PantryIcon name="users" :size="22" /></span>
          <h2 id="nwt-create-title">{{ tr('新建内网通群') }}</h2>
          <button type="button" class="icon-control" :disabled="busy" :aria-label="tr('关闭')" @click="close"><PantryIcon name="x" /></button>
        </header>
        <div class="body">
          <label for="nwt-create-name">{{ tr('群名称') }}</label>
          <NInput ref="nameInput" v-model:value="name" :input-props="{ id: 'nwt-create-name' }" maxlength="64"
            :disabled="busy" :placeholder="tr('输入群名称')" />
          <div class="field-heading"><label for="nwt-member-search">{{ tr('邀请联系人') }}</label>
            <small>{{ tr('最多 {0} 人', { 0: limit }) }}</small>
          </div>
          <NInput v-model:value="query" :input-props="{ id: 'nwt-member-search' }" clearable :placeholder="tr('搜索昵称或 IP')">
            <template #prefix><PantryIcon name="search" :size="16" /></template>
          </NInput>
          <div class="choices" role="group" :aria-label="tr('邀请联系人')">
            <label v-for="p in matches.slice(0, visible)" :key="p.uid" class="choice" :class="{ picked: picked.has(p.uid) }">
              <AvatarMark class="person-avatar" :name="p.name" :avatar="-1" :compat-ready="p.chatConnected" :compat-photo="nwtAvatarUrl(p)" />
              <span class="identity"><span class="member-name"><strong>{{ p.name }}</strong><NwtMark v-if="p.client === 'nwt'" :size="15" /></span><small>{{ p.ip }}</small></span>
              <input type="checkbox" :checked="picked.has(p.uid)" :disabled="busy || (selected.length >= limit && !picked.has(p.uid))"
                @change="toggle(p.uid)" />
            </label>
            <button v-if="matches.length > visible" type="button" class="more" @click="visible += 40">{{ tr('显示更多联系人') }}</button>
            <p v-if="!matches.length" class="empty">{{ candidates.length ? tr('没有匹配的联系人') : tr('等待支持群聊的内网通联系人上线。') }}</p>
          </div>
          <div v-if="selected.length" class="chips" :aria-label="tr('已选联系人')">
            <button v-for="uid in selected" :key="uid" type="button" :disabled="busy" :aria-label="tr('移除 {0}', { 0: byId.get(uid)?.name ?? uid })" @click="toggle(uid)">
              <span>{{ byId.get(uid)?.name ?? uid }}</span><PantryIcon name="x" :size="12" />
            </button>
          </div>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
        </div>
        <footer><span class="count" role="status">{{ tr('已选 {0} 人', { 0: selected.length }) }}</span>
          <NButton :disabled="busy" @click="close">{{ tr('取消') }}</NButton>
          <NButton attr-type="submit" type="primary" :loading="busy" :disabled="!canSend">{{ tr('发送群邀请') }}</NButton>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.member-name { display: flex; align-items: center; gap: 5px; min-width: 0; }
.nwt-create { position: fixed; inset: 0; margin: auto; padding: 0; width: min(456px, calc(100vw - 28px)); max-height: calc(100vh - 28px); overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-overlay); background: var(--bg-window); color: var(--text-1); box-shadow: var(--shadow-float); }
.nwt-create::backdrop { background: var(--scrim); }
.sheet { display: flex; flex-direction: column; margin: 0; }
header, footer, .field-heading, .choice, .chips button { display: flex; align-items: center; }
header { gap: 10px; padding: 16px 20px; border-bottom: 1px solid var(--line); }
h2 { flex: 1; font-size: 17px; margin: 0; }
.group-icon { display: grid; width: 34px; height: 34px; place-items: center; color: var(--primary-hover); background: var(--primary-weak); border-radius: 10px; }
.body { min-height: 0; padding: 14px 20px 8px; }
.body > label, .field-heading label { display: block; margin-bottom: 5px; font-weight: 600; font-size: 13px; }
.field-heading { justify-content: space-between; margin: 14px 0 0; }
small, .count, .empty { color: var(--text-2); font-size: 12px; }
.choices,.chips { overflow-y: auto; overscroll-behavior: contain; }
.choices { height: clamp(100px, 29vh, 220px); margin-top: 8px; border: 1px solid var(--line); border-radius: var(--radius-control); }
.choice { gap: 10px; min-height: 45px; padding: 5px 12px; cursor: pointer; }
.choice:hover, .more:hover { background: var(--surface-hover); }
.choice.picked { background: var(--surface-selected); }
.choice:focus-within { outline: 2px solid var(--primary); outline-offset: -2px; }
.person-avatar { width: 30px; height: 30px; flex: none; }
.identity { min-width: 0; flex: 1; display: grid; }
.identity strong, .chips button span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.identity strong { font-size: 13px; font-weight: 600; }
.identity small,.count { font-variant-numeric: tabular-nums; }
.choice input { width: 16px; height: 16px; accent-color: var(--primary); }
.chips { display: flex; flex-wrap: wrap; gap: 4px; max-height: 58px; margin-top: 8px; }
.chips button, .more { background: transparent; color: var(--primary-hover); font: inherit; cursor: pointer; border: 0; }
.chips button { gap: 5px; max-width: 145px; border: 1px solid var(--primary-border); border-radius: 6px; padding: 1px 6px; font-size: 12px; }
.more { width: 100%; min-height: 32px; font-size: 12px; }
footer { gap: 8px; padding: 12px 20px; border-top: 1px solid var(--line); }
.count { margin-inline-end: auto; }
.empty { text-align: center; padding: 18px 6px; }
.error { margin: 6px 0; color: var(--danger); font-size: 12px; }
</style>
