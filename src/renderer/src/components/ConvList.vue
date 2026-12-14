<script setup lang="ts">
import { nwtKey, type NwtChatSetting, type NwtMessage } from '../../../shared/nwt'
import { messageText } from '../utils/message-text'
import { tr } from '../utils/i18n'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch, type VNode } from 'vue'
import type { ConversationView } from '../../../shared/ipc'
import { useNwtStore } from '../stores/nwt'
import { usePeersStore } from '../stores/peers'
import { useChatStore } from '../stores/chat'
import { useGroupsStore } from '../stores/groups'
import { contactIdentities } from '../utils/contact-identity'
import { conversationFilters, conversationLists, orderConversations, type ConversationFilter } from '../utils/conversation-list'
import { isImeCompositionKey } from '../utils/ime'
import { splitEmojiText } from '../utils/compat-emoji'
import AvatarMark from './AvatarMark.vue'
import CompatEmoji from './CompatEmoji.vue'
import GroupAvatar from './GroupAvatar.vue'
import PantryIcon from './PantryIcon.vue'
import ConversationRow from './ConversationRow.vue'
import { isPlainEscape } from '../utils/escape'
import { clampMenuPosition } from '../utils/menu-position'

function nwtSummary(m?: NwtMessage): string | undefined {
  if (!m?.parts?.length) return m?.file?.name || m?.text
  return m.parts.map(part => {
    if (part.kind === 'text') return part.text
    if (part.kind === 'image' || part.image) return tr('[图片]')
    return tr('[不支持的内容]')
  }).join('')
}

const NwtPeerRow = defineAsyncComponent(() => import('./NwtPeerRow.vue'))
const nwt = useNwtStore()
const emit = defineEmits<{ compat: [ip: string]; native: []; focusQuery: [] }>()
const filter = defineModel<ConversationFilter>('filter', { required: true })
const peersStore = usePeersStore()
const chatStore = useChatStore()
const ordered = computed(() => orderConversations([...chatStore.visibleConvs, ...nwt.recent]))
const lists = computed(() => conversationLists(ordered.value, conv =>
  conv.type === 'compat' ? nwt.hasDraft(nwtKey(conv.peer)) : chatStore.hasDraft(conv.id)))
const conversations = computed(() => lists.value[filter.value])
const filters = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const choices = computed(() => {
  const unread = lists.value.unread.length
  const drafts = lists.value.drafts.length
  return [
    { key: 'all', label: tr('全部'), title: tr('全部会话'), count: 0 },
    { key: 'unread', label: tr('未读'), title: tr('未读会话（{0}）', { 0: unread }), count: unread },
    { key: 'drafts', label: tr('草稿'), title: tr('有草稿的会话（{0}）', { 0: drafts }), count: drafts }
  ] as const
})
const groupsStore = useGroupsStore()
type RecentConversation = ConversationView | (typeof nwt.recent)[number]
const menu = ref<{ x: number; y: number; conv: RecentConversation } | null>(null)
const actionError = ref(false)
const menuEl = ref<HTMLDivElement | null>(null)

function focusFilter(): boolean {
  const target = filters.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
  target?.focus()
  return !!target
}
defineExpose({ focusFilter })

watch(filter, () => {
  if (list.value) list.value.scrollTop = 0
})
function showAll(): void {
  filter.value = 'all'
  void nextTick(focusFilter)
}

// 打开未读会话后，该行会随置读消失。若用户尚未转到输入框，让键盘留在原来那一行。
function retainListFocus({ el }: VNode, index: number): void {
  if (!(el instanceof HTMLElement) || !el.contains(document.activeElement)) return
  void nextTick(() => {
    if (document.activeElement !== document.body) return
    const item = list.value?.children[index] ?? list.value?.lastElementChild
    const row = item?.querySelector<HTMLButtonElement>('.conversation-row')
    if (row) row.focus()
    else focusFilter()
  })
}

function onListKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
      isImeCompositionKey(event, false) || menu.value || confirmConv.value) return
  if (isPlainEscape(event) && filter.value !== 'all') {
    event.preventDefault()
    showAll()
    return
  }
  const target = event.target
  if (!(target instanceof HTMLButtonElement) || !event.key.startsWith('Arrow')) return
  const inFilters = filters.value?.contains(target)
  if (inFilters && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    const index = conversationFilters.findIndex(key => key === target.dataset.filter)
    const step = event.key === 'ArrowLeft' ? -1 : 1
    filter.value = conversationFilters[(index + step + conversationFilters.length) % conversationFilters.length]
    void nextTick(focusFilter)
    return
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const up = event.key === 'ArrowUp'
  if (inFilters) {
    event.preventDefault()
    if (up) emit('focusQuery')
    else list.value?.querySelector<HTMLButtonElement>('.conversation-row')?.focus()
  } else if (list.value?.contains(target)) {
    event.preventDefault()
    const item = target.closest('li')
    const next = up ? item?.previousElementSibling : item?.nextElementSibling
    if (!next && up) focusFilter()
    else next?.querySelector<HTMLButtonElement>('.conversation-row')?.focus()
  }
}

const nickOf = computed(() => peersStore.nameOf) // 备注优先（F-DISC-9）

// 会话排序和未读数变化时复用同一份判断，未开聊的同名联系人也参与区分。
const identities = computed(() => contactIdentities([...peersStore.peers, ...nwt.byKey.values()]))

function identityOf(conv: RecentConversation): string | undefined {
  if (conv.type === 'group') return
  const peer = conv.type === 'compat' ? conv.peer : peersStore.byId(conv.peerId)
  return peer && identities.value.get(peer)
}

function convName(conv: ConversationView): string {
  return conv.type === 'group' ? groupsStore.nameOf(conv.peerId) : nickOf.value(conv.peerId)
}

function openMenu(event: MouseEvent, conv: RecentConversation): void {
  actionError.value = false
  menu.value = { x: event.clientX, y: event.clientY, conv }
}

function closeMenu(): void {
  menu.value = null
}

function positionMenu(): void {
  if (!menu.value || !menuEl.value) return
  const { width, height } = menuEl.value.getBoundingClientRect()
  Object.assign(menu.value, clampMenuPosition(
    menu.value.x, menu.value.y, width, height, window.innerWidth, window.innerHeight
  ))
}

// 修复（决议 #128）：右键菜单原来只靠 .pane 的 @click 关闭，点到聊天栏那一侧（另一个组件）
// 时不会触发，菜单关不掉。改为菜单打开期间挂全局监听——点窗口任意处、再次右键、窗口失焦
// 都关闭；菜单本体的 @click.stop 保证点菜单项不会被这里误关。
watch(menu, (open) => {
  if (open) {
    positionMenu()
    document.addEventListener('click', closeMenu)
    document.addEventListener('contextmenu', closeMenu)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('resize', positionMenu)
  } else {
    document.removeEventListener('click', closeMenu)
    document.removeEventListener('contextmenu', closeMenu)
    window.removeEventListener('blur', closeMenu)
    window.removeEventListener('resize', positionMenu)
  }
}, { flush: 'post' })

onUnmounted(() => {
  document.removeEventListener('keydown', onEscape)
  document.removeEventListener('click', closeMenu)
  document.removeEventListener('contextmenu', closeMenu)
  window.removeEventListener('blur', closeMenu)
  window.removeEventListener('resize', positionMenu)
})

async function changeCompat(conv: (typeof nwt.recent)[number], setting: NwtChatSetting, enabled: boolean): Promise<void> {
  try { actionError.value = !await nwt.setChatSetting(nwtKey(conv.peer), setting, enabled) }
  catch { actionError.value = true }
}

async function togglePin(): Promise<void> {
  const conv = menu.value?.conv
  menu.value = null
  if (conv?.type === 'compat') await changeCompat(conv, 'pinned', !conv.pinned)
  else if (conv) await chatStore.pinConversation(conv.id, !conv.pinned)
}

async function toggleMute(): Promise<void> {
  const conv = menu.value?.conv
  menu.value = null
  if (conv?.type === 'compat') await changeCompat(conv, 'muted', !conv.muted)
  else if (conv) await chatStore.muteConversation(conv.id, !conv.muted)
}

const confirmConv = ref<ConversationView | null>(null)

function onEscape(event: KeyboardEvent): void {
  if (!isPlainEscape(event) || (!confirmConv.value && !menu.value)) return
  event.preventDefault()
  if (confirmConv.value) confirmConv.value = null
  else closeMenu()
}
onMounted(() => document.addEventListener('keydown', onEscape))

const confirmName = computed(() => (confirmConv.value ? convName(confirmConv.value) : ''))

// 移除聊天（决议 #125）：右键菜单先弹二次确认，确认后才进入 10 秒撤回窗口
function askRemoveConv(): void {
  const conv = menu.value?.conv
  menu.value = null
  if (conv?.type === 'compat') void changeCompat(conv, 'hidden', true)
  else if (conv) confirmConv.value = conv
}

function confirmRemove(): void {
  const conv = confirmConv.value
  confirmConv.value = null
  if (conv) chatStore.requestRemoveConversation(conv.id, convName(conv))
}
</script>

<template>
  <div class="pane" @click="menu = null" @keydown="onListKey">
    <div ref="filters" class="conversation-filters list-tabs" role="group" :aria-label="tr('会话筛选')">
      <button v-for="item in choices" :key="item.key" type="button" :data-filter="item.key"
        :aria-pressed="filter === item.key" :aria-label="item.title" :title="item.title"
        @click="filter = item.key">
        {{ item.label }}<span v-if="item.count" class="count">{{ item.count > 99 ? '99+' : item.count }}</span>
      </button>
    </div>
    <div v-if="!conversations.length" class="placeholder">
      <PantryIcon :name="filter === 'drafts' ? 'edit' : filter === 'unread' ? 'check' : 'chat'" :size="24" />
      <p role="status">{{ filter === 'all' ? tr('还没有会话') : filter === 'unread' ? tr('没有未读会话') : tr('还没有草稿') }}</p>
      <button v-if="filter !== 'all'" type="button" @click="showAll">{{ tr('显示全部会话') }}</button>
    </div>
    <ul v-else ref="list" class="conv-list" :aria-label="tr('最近会话')">
      <li v-for="({ conv, draft }, index) in conversations" :key="conv.id"
        :class="{ 'after-pinned': !conv.pinned && conversations[index - 1]?.conv.pinned }"
        @vue:before-unmount="retainListFocus($event, index)">
        <NwtPeerRow
          v-if="conv.type === 'compat'"
          :peer="conv.peer"
          :identity="identityOf(conv)"
          :active="nwt.activeKey === nwtKey(conv.peer)"
          :draft="draft"
          :pinned="conv.pinned"
          :muted="conv.muted"
          :notice="conv.last?.notice"
          :summary="nwtSummary(conv.last)"
          :last-at="conv.last?.at"
          :unread="conv.unread"
          @contextmenu.prevent.stop="openMenu($event, conv)"
          @open="ip => emit('compat', ip)"
        />
        <ConversationRow
          v-else
          class="conv"
          :name="convName(conv)"
          :identity="identityOf(conv)"
          :active="conv.id === chatStore.activeConvId"
          :draft="draft"
          :pinned="conv.pinned"
          :muted="conv.muted"
          :mentioned="conv.mentioned"
          :last-at="conv.lastTs"
          :unread="conv.unread"
          :aria-expanded="conv.id === chatStore.activeConvId"
          :title="conv.id === chatStore.activeConvId ? tr('再次点击隐藏聊天内容') : undefined"
          @click="emit('native'); chatStore.toggleConv(conv.id)"
          @contextmenu.prevent.stop="openMenu($event, conv)"
        >
          <template #avatar>
            <GroupAvatar
              v-if="conv.type === 'group'"
              class="conv-avatar"
              :icon-size="24"
              :avatar-hash="groupsStore.byId[conv.peerId]?.avatarHash"
            />
            <AvatarMark
              v-else
              class="conv-avatar"
              :avatar="peersStore.byId(conv.peerId)?.avatar ?? -1"
              :avatar-hash="peersStore.byId(conv.peerId)?.avatarHash"
              :name="nickOf(conv.peerId)"
              :presence="peersStore.byId(conv.peerId)?.online ? 'online' : 'offline'"
            />
          </template>
          <template v-for="(part, index) in splitEmojiText(conv.previewMessage ? messageText(conv.previewMessage) : conv.preview)" :key="index">
            <CompatEmoji v-if="part.emoji" :emoji="part.text" />
            <span v-else>{{ part.text }}</span>
          </template>
        </ConversationRow>
      </li>
    </ul>
    <div
      v-if="menu"
      ref="menuEl"
      class="conv-menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <button @click="togglePin">{{ menu.conv.pinned ? tr('取消置顶') : tr('置顶') }}</button>
      <button @click="toggleMute">{{ menu.conv.muted ? tr('取消免打扰') : tr('免打扰') }}</button>
      <button :class="{ danger: menu.conv.type !== 'compat' }" @click="askRemoveConv">{{ menu.conv.type === 'compat' ? tr('从最近会话移除') : tr('移除会话') }}</button>
    </div>

    <p v-if="actionError" role="alert" class="menu-error">{{ tr('会话设置未保存，请重试。') }}</p>

    <!-- 移除聊天二次确认（决议 #125）：确认后删除聊天记录，仍有 10 秒撤回窗口 -->
    <div v-if="confirmConv" class="confirm-mask" @click.self="confirmConv = null">
      <div class="confirm-card" role="dialog" aria-modal="true" :aria-label="tr('移除聊天')">
        <h3>{{ tr('移除聊天') }}</h3>
        <p>{{ tr('移除后，与「{0}」的聊天记录将被删除。删除后 10 秒内可撤回。', { 0: confirmName }) }}</p>
        <div class="confirm-actions">
          <button class="cancel" @click="confirmConv = null">{{ tr('取消') }}</button>
          <button class="danger-btn" @click="confirmRemove">{{ tr('移除') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  position: relative;
  padding-bottom: 8px;
}
.menu-error { padding: 6px 12px; color: var(--danger); }
.conversation-filters { grid-template-columns: repeat(3, 1fr); margin: 0 14px 7px; }
.placeholder button {
  border: 0;
  border-radius: 6px;
  color: var(--primary-hover);
  background: transparent;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  min-height: 32px;
}
.placeholder button:hover { background: var(--surface-hover); }
.count { font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.placeholder {
  display: grid;
  justify-items: center;
  gap: 6px;
  color: var(--text-2);
  font-size: 13px;
  text-align: center;
  margin-top: 48px;
  line-height: 1.8;
}
.placeholder button { padding: 0 10px; }
.conv-list {
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding: 0 8px 10px;
}
.after-pinned::before {
  content: '';
  display: block;
  margin: 7px 10px;
  border-top: 1px solid var(--line);
}
.conv-menu {
  position: fixed;
  min-width: 110px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  padding: 5px;

  z-index: 20;
}
.conv-menu button {
  display: block;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
}
.conv-menu button:hover {
  background: var(--surface-hover);
}
.conv-menu button.danger {
  color: var(--danger);
}

/* 移除聊天二次确认弹窗（决议 #125）：沿用设计语言——8px 圆角、蓝色取消 hover、危险红主按钮 */
.confirm-mask {
  position: fixed;
  inset: 0;
  background: var(--scrim);

  display: grid;
  place-items: center;
  z-index: 40;
}
.confirm-card {
  width: 320px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);
  padding: 20px 20px 16px;
}
.confirm-card h3 {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
  margin-bottom: 8px;
}
.confirm-card p {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-2);
  margin-bottom: 18px;
}
.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
.confirm-actions button {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--radius-panel);
  font-size: 13px;
  cursor: pointer;
  transition:
    color 150ms ease,
    background 150ms ease,
    border-color 150ms ease,
    transform 90ms ease-out;
}
.confirm-actions button:active {
  transform: scale(0.97);
}
.confirm-actions .cancel {
  border: 1px solid var(--line);
  background: var(--bg-window);
  color: var(--text-2);
}
.confirm-actions .cancel:hover {
  border-color: var(--primary);
  color: var(--primary);
}
.confirm-actions .danger-btn {
  border: none;
  background: var(--danger);
  color: #fff;
}
.confirm-actions .danger-btn:hover {
  filter: brightness(0.96);
}
@media (prefers-reduced-motion: reduce) {
  .confirm-actions button {
    transition: none;
  }
  .confirm-actions button:active {
    transform: none;
  }
}
</style>
