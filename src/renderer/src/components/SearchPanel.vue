<script setup lang="ts">
import { isNwtGroup, nwtKey } from '../../../shared/nwt'
import { tr } from '../utils/i18n'
import { messageText } from '../utils/message-text'
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import type { ConversationSearchKind, PeerView } from '../../../shared/ipc'
import { useNwtStore } from '../stores/nwt'
import { usePeersStore } from '../stores/peers'
import { useChatStore } from '../stores/chat'
import { useGroupsStore } from '../stores/groups'
import { listTime } from '../utils/time'
import { useGlobalSearch } from '../utils/global-search'
import { useContactBatch } from '../utils/use-contact-batch'
import { contactHits, matchedContactName, mergeContactHits } from '../utils/person-filter'
import { searchContactDetail } from '../utils/contact-identity'
import { useDirectoryStore } from '../stores/directory'
import { snapshotList } from '../utils/nwt-snapshot'
import { isImeCompositionKey } from '../utils/ime'
import { createSearchHighlight } from '../utils/search-highlight'
import AvatarMark from './AvatarMark.vue'
import ConversationRow from './ConversationRow.vue'
import GroupAvatar from './GroupAvatar.vue'
import MoreContacts from './MoreContacts.vue'
import PantryBrandLogo from './PantryBrandLogo.vue'
import PantryIcon from './PantryIcon.vue'
import SearchMatch from './SearchMatch.vue'

// 全局搜索结果面板（ui-design §6）：联系人 / 聊天记录（按会话聚合）/ 文件，
// 聚合结果展开该会话的全部命中，文件结果可直接查看原文。

const NwtPeerRow = defineAsyncComponent(() => import('./NwtPeerRow.vue'))
const nwt = useNwtStore()
const props = defineProps<{ query: string; visible: boolean; queryFocused: boolean }>()
const emit = defineEmits<{
  chat: [nodeId: string]
  compat: [ip: string]
  focusQuery: []
  navigate: []
  located: []
  history: [request: { convId: string; query: string; kind: ConversationSearchKind }]
}>()
const selectedFile = ref('')
const locateFailed = ref(false)
const pane = ref<HTMLElement | null>(null)
const filters = ['全部', '联系人', '聊天记录', '文件'] as const
const filter = ref<typeof filters[number]>('全部')
const includes = (kind: typeof filters[number]) => filter.value === '全部' || filter.value === kind
const keyword = () => props.query
const highlight = computed(() => createSearchHighlight(props.query))
let locateRun = 0
watch([keyword, filter], () => {
  locateRun++
  selectedFile.value = ''
  locateFailed.value = false
  if (pane.value) pane.value.scrollTop = 0
}, { flush: 'sync' })
watch(() => props.visible, visible => { if (!visible) locateRun++ }, { flush: 'sync' })
onBeforeUnmount(() => { locateRun++ })

const peersStore = usePeersStore()
const chatStore = useChatStore()
const directory = useDirectoryStore()
// 联系人可直接从已有通讯录查找，聊天记录的防抖、慢查询或失败均不阻塞选人。
const ordinary = computed(() => contactHits(directory.ordinary, props.query, directory.aliases))
const compat = computed(() => contactHits(directory.compat, props.query, directory.aliases))
// 未读、回执、预览变化时复用原顺序。兼容联系人被发现、上线或仅打开窗口不算聊过天。
const recent = snapshotList(() => {
  const times: [string, number][] = []
  for (const c of chatStore.visibleConvs) if (c.type === 'single') times.push([c.id, c.lastTs])
  for (const c of nwt.recent) if (c.last && !isNwtGroup(c.peer)) times.push([c.id, c.last.at])
  return times
})
const times = computed(() => new Map(recent.value))
const { rows: peers, remaining, showMore, list: peerList } =
  useContactBatch(() => mergeContactHits(ordinary.value, compat.value, times.value), keyword, 5)
const rows = computed(() => peers.value.map(p => {
  const alternate = directory.aliases.get(p)
  const alias = matchedContactName(p, props.query, alternate)
  const key = 'nodeId' in p ? 'single:' + p.nodeId : 'compat:' + nwtKey(p)
  const info = 'kind' in p || ('profilePending' in p && p.profilePending) ? { detail: '', full: '' }
    : searchContactDetail(p, props.query, directory.identities.get(p), alternate)
  return { p, key, alias, ...info }
}))
const { result, searching, failed, retry } = useGlobalSearch(keyword, () => props.visible && filter.value !== '联系人')

const groupsStore = useGroupsStore()
const matchingGroups = computed(() => {
  const query = props.query.trim().toLocaleLowerCase()
  return Object.values(groupsStore.byId).filter((g) => g.amMember && g.name.toLocaleLowerCase().includes(query))
})
const empty = computed(() => {
  if (includes('联系人') && (rows.value.length || matchingGroups.value.length)) return false
  if (filter.value === '联系人') return true
  return !searching.value && !failed.value &&
    !(includes('聊天记录') && result.value.messageGroups.length) &&
    !(includes('文件') && result.value.files.length)
})

const nickOf = computed(() => peersStore.nameOf) // 备注优先（F-DISC-9）

// 兼容群也能根据成员姓名命中，直接回车只进入个人会话。
const firstContact = computed(() => props.visible && includes('联系人')
  ? rows.value.find(({ p }) => 'nodeId' in p || !isNwtGroup(p))
  : undefined)
const previewKey = computed(() => props.queryFocused ? firstContact.value?.key : undefined)

function openFirstContact(): boolean {
  const peer = firstContact.value?.p
  if (!peer) return false
  if ('nodeId' in peer) emit('chat', peer.nodeId)
  else emit('compat', nwtKey(peer))
  return true
}

function focusFirst(fromQuery = false): boolean {
  const first = props.visible && pane.value?.querySelector<HTMLButtonElement>('button:enabled')
  if (!first) return false
  // 输入框已预选首人，↓ 可直接改选下一位。筛选栏的 ↓ 仍从首行开始。
  const next = fromQuery && previewKey.value && first.matches('.conversation-row[aria-current]') ? first.nextElementSibling : null
  if (next instanceof HTMLButtonElement) next.focus()
  else first.focus()
  return true
}
defineExpose({ focusFirst, openFirstContact })

function onFilterKey(event: KeyboardEvent): void {
  if (!props.visible || event.defaultPrevented || isImeCompositionKey(event, false) ||
    event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  if (event.key === 'ArrowUp') emit('focusQuery')
  else if (event.key === 'ArrowDown') focusFirst()
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll('button')
    const index = Array.from(buttons).indexOf(event.target as HTMLButtonElement)
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const next = (index + offset + filters.length) % filters.length
    filter.value = filters[next]
    buttons[next].focus()
  } else return
  event.preventDefault()
}

function stepResult(event: KeyboardEvent): void {
  if (!props.visible || event.defaultPrevented || isImeCompositionKey(event, false) ||
    event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  const buttons = Array.from(pane.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  const next = index + (event.key === 'ArrowUp' ? -1 : 1)
  if (next >= buttons.length) return
  event.preventDefault()
  if (next < 0) emit('focusQuery')
  else buttons[next].focus()
}

function peerName(peer: PeerView): string {
  return peer.remark || peer.nick
}

/** 会话显示名：群会话用群名，单聊用联系人名 */
function convName(convId: string, peerId: string): string {
  return convId.startsWith('group:') ? groupsStore.nameOf(convId.slice(6)) : nickOf.value(peerId)
}

async function openGroup(groupId: string): Promise<void> {
  const id = 'group:' + groupId
  if (chatStore.pendingRemoval?.convId === id) chatStore.undoRemoveConversation()
  if (!chatStore.convs.some((conv) => conv.id === id)) {
    const restored = await window.pantry.openConversation(groupId, 'group')
    if (!restored) return
    chatStore.upsertConversation(restored)
  }
  await chatStore.openConv(id)
  emit('navigate')
}

async function openHit(convId: string, seq: number, msgId: string): Promise<void> {
  const run = ++locateRun
  const current = () => run === locateRun && props.visible
  locateFailed.value = false
  try {
    const found = await chatStore.jumpToMessage(convId, seq, msgId, current)
    if (!current()) return
    if (found) {
      selectedFile.value = msgId
      emit('located')
    } else locateFailed.value = true
  } catch {
    if (current()) locateFailed.value = true
  }
}
</script>

<template>
  <div class="search-filters list-tabs" role="group" :aria-label="tr('搜索结果筛选')" @keydown="onFilterKey">
    <button v-for="kind in filters" :key="kind" type="button"
      :aria-pressed="filter === kind" :title="kind === '联系人' ? tr('联系人和讨论组') : undefined"
      @click="filter = kind">{{ tr(kind) }}</button>
  </div>
  <div ref="pane" class="pane recipient-list" @keydown.up="stepResult" @keydown.down="stepResult">
    <div v-if="locateFailed" class="placeholder" role="status">{{ tr('无法定位这条记录，请刷新结果后再试。') }}
      <button type="button" class="retry" @click="locateFailed = false; retry()">{{ tr('刷新结果') }}</button>
    </div>
    <div v-if="empty" class="placeholder" role="status">{{ tr('没有找到匹配结果') }}</div>
    <div v-else class="results">
      <template v-if="includes('联系人') && rows.length">
        <div ref="peerList" class="search-contacts" role="group" :aria-label="tr('联系人')">
          <template v-for="{ p, key, alias, detail, full } in rows" :key="key">
            <ConversationRow v-if="'nodeId' in p" class="peer-item" :name="peerName(p)" :active="key === previewKey"
              :detail-title="[alias, full].filter(Boolean).join(' · ')"
              @click="emit('chat', p.nodeId)">
              <template #name><SearchMatch :text="peerName(p)" :highlight="highlight" field="name" /></template>
              <template #avatar>
                <AvatarMark
                  class="conv-avatar"
                  :avatar="p.avatar"
                  :avatar-hash="p.avatarHash"
                  :name="peerName(p)"
                  :presence="p.online ? 'online' : 'offline'"
                  :offline="!p.online"
                />
              </template>
              <template #source><PantryBrandLogo :size="17" :title="tr('茶话间')" /></template>
              <template #default>
                <template v-if="alias"><SearchMatch :text="alias" :highlight="highlight" field="name" />{{ detail ? ' · ' : '' }}</template>
                <SearchMatch :text="detail" :highlight="highlight" />
              </template>
            </ConversationRow>
            <NwtPeerRow v-else :peer="p" :summary="detail" :detail-title="[alias, full].filter(Boolean).join(' · ')" :active="key === previewKey" @open="ip => emit('compat', ip)">
              <template #name>
                <SearchMatch :text="p.name" :highlight="highlight" :field="isNwtGroup(p) ? 'literal' : 'name'" />
              </template>
              <template #default="{ detail: subtitle }">
                <template v-if="isNwtGroup(p) || p.profilePending">{{ subtitle }}</template>
                <template v-else>
                  <template v-if="alias"><SearchMatch :text="alias" :highlight="highlight" field="name" />{{ subtitle ? ' · ' : '' }}</template>
                  <SearchMatch :text="subtitle" :highlight="highlight" />
                </template>
              </template>
            </NwtPeerRow>
          </template>
        </div>
        <MoreContacts v-if="remaining" :remaining="remaining" @click="showMore" />
      </template>

      <template v-if="includes('联系人') && matchingGroups.length">
        <h3 class="sec">{{ tr('讨论组') }}</h3>
        <button v-for="g in matchingGroups" :key="g.groupId" type="button" class="item group-item" :title="g.name" @click="openGroup(g.groupId)">
          <GroupAvatar :avatar-hash="g.avatarHash" />
          <span class="t"><SearchMatch :text="g.name" :highlight="highlight" /></span>
        </button>
      </template>

      <div v-if="filter !== '联系人' && searching" class="placeholder" role="status">{{ tr('正在搜索…') }}</div>
      <div v-else-if="filter !== '联系人' && failed" class="placeholder" role="status">{{ tr('聊天记录读取失败') }} <button type="button" class="retry" @click="retry">{{ tr('重试') }}</button></div>
      <template v-if="includes('聊天记录') && result.messageGroups.length > 0">
        <h3 v-if="filter === '全部'" class="sec">{{ tr('聊天记录') }}</h3>
        <button
          type="button"
          v-for="g in result.messageGroups"
          :key="g.convId"
          class="item"
          @click="emit('history', { convId: g.convId, query: props.query, kind: 'message' })"
        >
          <span class="result-title">
            <span class="t" :title="convName(g.convId, g.peerId)">{{ convName(g.convId, g.peerId) }}</span>
            <span class="match-count" :aria-label="tr('{0} 条结果', { 0: g.count })">{{ tr('{0} 条', { 0: g.count }) }}</span>
          </span>
          <span class="result-sub">
            <span class="s"><SearchMatch :text="g.previewMessage ? messageText(g.previewMessage) : g.snippet" :highlight="highlight" field="record" /></span>
            <time>{{ listTime(g.ts) }}</time>
          </span>
        </button>
      </template>

      <template v-if="includes('文件') && result.files.length > 0">
        <h3 v-if="filter === '全部'" class="sec">{{ tr('文件') }}</h3>
        <button
          type="button"
          v-for="f in result.files"
          :key="f.msgId"
          class="item"
          :aria-current="selectedFile === f.msgId ? 'true' : undefined"
          @click="openHit(f.convId, f.seq, f.msgId)"
        >
          <span class="result-title file-title" :title="f.name">
            <PantryIcon name="file" :size="16" />
            <span class="t"><SearchMatch :text="f.name" :highlight="highlight" field="record" /></span>
          </span>
          <span class="result-sub">
            <span class="s" :title="tr('来自与 {0} 的聊天', { 0: convName(f.convId, f.peerId) })">{{ convName(f.convId, f.peerId) }}</span>
            <time>{{ listTime(f.ts) }}</time>
          </span>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.search-filters {
  grid-template-columns: repeat(4, auto);
  column-gap: 4px;
  margin: 0 14px 7px;
}
.search-filters button { font-size: var(--font-xs); }
.pane { flex: 1; min-height: 0; padding: 0 8px 10px; }
.placeholder {
  color: var(--text-2);
  font-size: var(--font-sm);
  text-align: center;
  padding: 24px 10px;
  overflow-wrap: anywhere;
}
.retry { color: var(--primary-hover); background: transparent; border: 0; cursor: pointer; font: inherit; }
.sec {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--text-3);
  margin: 0 10px;
  padding: 6px 0 2px;
}
.sec:not(:first-child) { margin-top: 8px; padding-top: 14px; border-top: 1px solid var(--line); }
.item {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  padding: 10px;
  border-radius: var(--radius-control);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
}
.item:focus-visible { outline-offset: -2px; }
.item:hover { background: var(--surface-hover); }
.item[aria-current="true"] { background: var(--surface-selected); }
.item[aria-current="true"] .file-title { color: var(--primary-hover); font-weight: 600; }
.item:active { background: var(--surface-pressed); }
.group-item, .result-title, .result-sub { display: flex; align-items: center; gap: 6px; }
.result-title, .result-sub { width: 100%; min-width: 0; }
.group-item { flex-direction: row; gap: 12px; font-size: 15px; font-weight: 500; }
.group-avatar { flex: none; width: var(--avatar-list); height: var(--avatar-list); }
.result-title { font-size: var(--font-md); font-weight: 500; line-height: 20px; }
.result-sub { font-size: var(--font-sm); color: var(--text-2); line-height: 18px; }
.t, .s { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.file-title svg { flex: none; color: var(--primary); }
.match-count, time {
  margin-inline-start: auto;
  flex: none;
  color: var(--text-3);
  font-weight: 400;
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
}
</style>
