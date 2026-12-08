<script setup lang="ts">
import { nwtKey, type NwtChatSetting, type NwtMessage } from '../../../shared/nwt'
import { messageText } from '../utils/message-text'
import { tr } from '../utils/i18n'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ConversationView } from '../../../shared/ipc'
import { useNwtStore } from '../stores/nwt'
import { usePeersStore } from '../stores/peers'
import { useChatStore } from '../stores/chat'
import { useGroupsStore } from '../stores/groups'
import { listTime } from '../utils/time'
import { splitEmojiText } from '../utils/compat-emoji'
import AvatarMark from './AvatarMark.vue'
import CompatEmoji from './CompatEmoji.vue'
import GroupAvatar from './GroupAvatar.vue'
import PantryIcon from './PantryIcon.vue'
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
const emit = defineEmits<{ compat: [ip: string]; native: [] }>()
const peersStore = usePeersStore()
const chatStore = useChatStore()
const conversations = computed(() => [...chatStore.visibleConvs, ...nwt.recent].sort((a, b) =>
  Number(b.pinned) - Number(a.pinned) || b.lastTs - a.lastTs))
const groupsStore = useGroupsStore()
type RecentConversation = ConversationView | (typeof nwt.recent)[number]
const menu = ref<{ x: number; y: number; conv: RecentConversation } | null>(null)
const actionError = ref(false)
const menuEl = ref<HTMLDivElement | null>(null)

const nickOf = computed(() => peersStore.nameOf) // 备注优先（F-DISC-9）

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
  <div class="pane" @click="menu = null">
    <div v-if="conversations.length === 0" class="placeholder">
      <p>{{ tr('还没有会话') }}</p>
    </div>
    <ul v-else class="conv-list" :aria-label="tr('最近会话')">
      <li v-for="conv in conversations" :key="conv.id">
        <NwtPeerRow v-if="conv.type === 'compat'" :peer="conv.peer" :active="nwt.activeKey === nwtKey(conv.peer)"
          :pinned="conv.pinned" :muted="conv.muted" @contextmenu.prevent.stop="openMenu($event, conv)"
          :notice="conv.last?.notice" :summary="nwtSummary(conv.last)" :last-at="conv.last?.at" :unread="conv.unread" @open="ip => emit('compat', ip)" />
        <button v-else
          type="button"
          class="conv"
          :class="{ active: conv.id === chatStore.activeConvId, pinned: conv.pinned }"
          @click="emit('native'); chatStore.toggleConv(conv.id)"
          @contextmenu.prevent.stop="openMenu($event, conv)"
          :aria-current="conv.id === chatStore.activeConvId ? 'true' : undefined"
          :aria-expanded="conv.id === chatStore.activeConvId"
          :title="conv.id === chatStore.activeConvId ? tr('再次点击隐藏聊天内容') : undefined"
        >
          <GroupAvatar
            v-if="conv.type === 'group'"
            class="conv-avatar grp"
            :icon-size="24"
            :avatar-hash="groupsStore.byId[conv.peerId]?.avatarHash"
          />
          <AvatarMark
            v-else
            class="conv-avatar"
            :avatar="peersStore.byId(conv.peerId)?.avatar ?? -1"
            :avatar-hash="peersStore.byId(conv.peerId)?.avatarHash"
            :name="nickOf(conv.peerId)"
            :presence="(peersStore.byId(conv.peerId)?.online ?? false) ? 'online' : 'offline'"
          />
          <span class="conv-main">
            <span class="row1">
              <span class="conv-name" :title="convName(conv)">{{ convName(conv) }}</span>
              <span v-if="conv.pinned" class="flag" role="img" :aria-label="tr('置顶')" :title="tr('置顶')"><PantryIcon name="pin" :size="14" /></span>
              <span v-if="conv.muted" class="flag" role="img" :aria-label="tr('静音')" :title="tr('静音')"><PantryIcon name="bell-off" :size="14" /></span>
              <span class="conv-time">{{ listTime(conv.lastTs) }}</span>
            </span>
            <span class="row2">
              <span v-if="conv.mentioned" class="mention">{{ tr('[有人@我]') }}</span>
              <span class="conv-preview">
                <template v-for="(part, index) in splitEmojiText(conv.previewMessage ? messageText(conv.previewMessage) : conv.preview)" :key="index">
                  <CompatEmoji v-if="part.emoji" :emoji="part.text" />
                  <span v-else>{{ part.text }}</span>
                </template>
              </span>
              <span v-if="conv.unread > 0" class="badge" :class="{ muted: conv.muted }" role="img" :aria-label="tr('{0} 条未读消息', { 0: conv.unread })">{{
                conv.unread > 99 ? '99+' : conv.unread
              }}</span>
            </span>
          </span>
        </button>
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
.placeholder {
  color: var(--text-2);
  font-size: 13px;
  text-align: center;
  margin-top: 24px;
  line-height: 1.8;
}
.conv-list {
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  padding: 0 8px 10px;
}
.conv {
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 62px;
  padding: 8px 11px;
  border-radius: var(--radius-control);
  cursor: pointer;
  transition: background-color var(--motion-feedback) ease;
}
/* 置顶会话淡灰底（决议 #126）：与普通会话区分；hover / 选中态在其后定义，仍能覆盖 */
.conv.pinned {
  background: var(--bg-pinned);
}
.conv:hover {
  background: var(--surface-hover);
}
/* 短边实线让低对比显示器也能辨认当前行。 */
.conv.active,
.conv.active:hover {
  background: var(--surface-selected);
  box-shadow: inset 3px 0 var(--primary);
}
.conv.active .conv-name {
  font-weight: 650;
}
.conv.active .conv-time,
.conv.active .conv-preview {
  color: var(--text-2);
}
.conv:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}
.conv:active, .conv.active:active {
  background: var(--surface-pressed);
}
.conv-avatar {
  width: var(--avatar-list);
  height: var(--avatar-list);
  border-radius: 50%;
  background: transparent;
  color: var(--on-primary);
  display: grid;
  place-items: center;
  font-size: 16px;
  flex-shrink: 0;
}
.conv-avatar.grp {
  background: var(--primary-weak);
  color: var(--primary);
  box-shadow: none;
}
.conv-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.row1,
.row2 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.row1 { gap: 4px; }
.conv-name {
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.flag {
  display: inline-flex;
  flex: none;
  color: var(--text-2);
}
.conv-list :deep(.conv-time) {
  margin-inline-start: auto;
  font-size: 12px;
  color: var(--text-3);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.conv-preview {
  flex: 1;
  font-size: 13px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mention {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--badge);
}
.conv-list :deep(.badge) {
  min-width: 18px;
  height: 18px;
  border-radius: var(--radius-panel);
  background: var(--badge);
  color: var(--on-badge);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  display: grid;
  place-items: center;
  padding: 0 5px;
  flex-shrink: 0;
}
.conv-list :deep(.badge.muted) {
  background: var(--surface-hover);
  color: var(--text-2);
}
.conv-menu {
  position: fixed;
  min-width: 110px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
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
  box-shadow: var(--highlight-edge), var(--shadow-float);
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
  .conv,
  .confirm-actions button {
    transition: none;
  }
  .confirm-actions button:active {
    transform: none;
  }
}
</style>
