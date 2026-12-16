<script setup lang="ts">
import PresenceDot from './PresenceDot.vue'
import { tr } from '../utils/i18n'
import { computed, onUnmounted, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import type { PeerView } from '../../../shared/ipc'
import PantryIcon from './PantryIcon.vue'
import AvatarMark from './AvatarMark.vue'
import { separatorTime } from '../utils/time'

// 联系人资料页（ui-design §4 / 决议 #40）：单击联系人展示，双击联系人由 PeerList 直达单聊。

const props = defineProps<{ peer: PeerView; previousNwtChat?: string; fallbackNwtChat?: string }>()
const emit = defineEmits<{ chat: [nodeId: string]; compat: [key: string] }>()

const remark = ref(props.peer.remark)
const lastSavedRemark = ref(props.peer.remark)
const saved = ref(false)
const saving = ref(false)
const error = ref('')
const editing = ref(false)
let savedTimer: ReturnType<typeof setTimeout> | null = null

const displayName = computed(() => props.peer.remark || props.peer.nick)
const remarkChanged = computed(() => remark.value.trim() !== lastSavedRemark.value)
const remarkHint = computed(() => tr('保存后，会话列表、通讯录和搜索都会优先显示备注。'))

watch(
  () => props.peer.nodeId,
  () => {
    remark.value = props.peer.remark
    lastSavedRemark.value = props.peer.remark
    saved.value = false
    saving.value = false
    error.value = ''
    editing.value = false
    clearSavedTimer()
  }
)

watch(
  () => props.peer.remark,
  (next) => {
    lastSavedRemark.value = next
    if (!editing.value) remark.value = next
  }
)

onUnmounted(() => {
  clearSavedTimer()
})

function clearSavedTimer(): void {
  if (savedTimer) {
    clearTimeout(savedTimer)
    savedTimer = null
  }
}

function onRemarkInput(): void {
  editing.value = true
  saved.value = false
  error.value = ''
}

async function saveRemark(): Promise<void> {
  if (saving.value || !remarkChanged.value) return
  saving.value = true
  saved.value = false
  error.value = ''
  clearSavedTimer()
  try {
    const next = remark.value.trim()
    await window.pantry.setPeerRemark(props.peer.nodeId, next)
    remark.value = next
    lastSavedRemark.value = next
    editing.value = false
    saved.value = true
    savedTimer = setTimeout(() => {
      saved.value = false
      savedTimer = null
    }, 1500)
  } catch {
    error.value = tr('保存失败，请稍后重试')
  } finally {
    saving.value = false
  }
}

function orgPath(p: PeerView): string {
  return [p.company, p.dept, p.team].filter(Boolean).join(' / ') || tr('未分组')
}

function platformLabel(platform: PeerView['platform']): string {
  if (platform === 'win') return 'Windows'
  if (platform === 'mac') return 'macOS'
  return 'Linux'
}

</script>

<template>
  <div class="profile-page">
    <article class="profile-sheet">
      <header class="profile-hero">
        <AvatarMark
          class="avatar"
          :avatar="peer.avatar"
          :avatar-hash="peer.avatarHash"
          :name="displayName"
          :offline="!peer.online"
        />
        <div class="identity">
          <div class="identity-row">
            <h2>{{ displayName }}</h2>
            <span class="status-pill" :class="{ on: peer.online }">
              <PresenceDot :online="peer.online" decorative />
              {{ peer.online ? tr('在线') : tr('离线') }}
            </span>
          </div>
          <p v-if="peer.remark" class="raw-nick">{{ tr('昵称：{0}', { 0: peer.nick }) }}</p>
          <p class="org">{{ orgPath(peer) }}</p>
        </div>
      </header>

      <section class="profile-section">
        <div class="section-head">
          <label for="peer-remark">{{ tr('备注') }}</label>
          <small id="peer-remark-privacy">{{ tr('仅自己可见') }}</small>
        </div>
        <div class="remark-line tool-wrap" :data-tip="remarkHint">
          <NInput
            v-model:value="remark"
            maxlength="32"
            placeholder=""
            :input-props="{ id: 'peer-remark', 'aria-describedby': 'peer-remark-privacy peer-remark-hint' }"
            @update:value="onRemarkInput"
            @keydown.enter.prevent="saveRemark"
          />
          <span id="peer-remark-hint" hidden>{{ remarkHint }}</span>
        </div>
      </section>

      <section class="profile-section">
        <div class="section-head">
          <span>{{ tr('详细信息') }}</span>
          <NButton v-if="previousNwtChat" text type="primary" size="small" @click="emit('compat', previousNwtChat)">
            {{ tr('打开内网通会话') }}
          </NButton>
        </div>
        <div class="info-list">
          <div class="info-row">
            <span>IP</span>
            <strong>{{ peer.ip }}</strong>
          </div>
          <div v-if="peer.mac" class="info-row">
            <span>MAC</span>
            <strong>{{ peer.mac }}</strong>
          </div>
          <div class="info-row">
            <span>{{ tr('主机') }}</span>
            <strong>{{ peer.host }}</strong>
          </div>
          <div class="info-row">
            <span>{{ tr('平台') }}</span>
            <strong>{{ platformLabel(peer.platform) }}</strong>
          </div>
          <div v-if="!peer.online && peer.lastSeen" class="info-row">
            <span>{{ tr('最近') }}</span>
            <strong>{{ separatorTime(peer.lastSeen) }}</strong>
          </div>
        </div>
      </section>

      <footer class="profile-actions">
        <span class="save-state" role="status" :class="{ error: error }">{{ error || (saved ? tr('已保存') : '') }}</span>
        <NButton
          secondary
          :disabled="saving || !remarkChanged"
          :loading="saving"
          @click="saveRemark"
        >
          <template #icon><PantryIcon name="check" :size="14" /></template>
          {{ saving ? tr('保存中') : tr('保存备注') }}
        </NButton>
        <NButton type="primary" @click="fallbackNwtChat ? emit('compat', fallbackNwtChat) : emit('chat', peer.nodeId)">
          <template #icon><PantryIcon name="chat" :size="15" /></template>
          {{ fallbackNwtChat ? tr('用内网通发消息') : tr('发消息') }}
        </NButton>
      </footer>
    </article>
  </div>
</template>

<style scoped>
.profile-page {
  container-type: inline-size;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--bg-chat);
  display: flex;
  justify-content: center;
}
.profile-sheet {
  width: min(600px, calc(100% - 48px));
  margin: var(--window-bar, 50px) auto 24px;
  align-self: flex-start;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--bg-window);
}
.profile-hero {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 22px 24px;
  border-bottom: 1px solid var(--primary-border);
  border-radius: var(--radius-panel) var(--radius-panel) 0 0;
  background: var(--primary-weak);
}
.avatar {
  width: 68px;
  height: 68px;
  font-size: 24px;
  flex-shrink: 0;
}
.identity {
  min-width: 0;
  flex: 1;
}
.identity-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
h2 {
  font-size: 20px;
  line-height: 1.25;
  font-weight: 600;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}
.status-pill.on {
  color: var(--online);
  background: var(--online-weak);
  border-color: transparent;
}
.raw-nick,
.org {
  margin: 6px 0 0;
  color: var(--text-3);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-section {
  margin: 0 24px;
  padding: 18px 0;
  border-bottom: 1px solid var(--line);
}
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
}
.section-head small {
  color: var(--text-3);
  font-size: 12px;
  font-weight: 400;
}
.remark-line {
  display: block;
}
.info-row span {
  color: var(--text-3);
  font-size: 13px;
}
.info-list {
  display: grid;
  gap: 12px;
}
.info-row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.info-row strong {
  min-width: 0;
  user-select: text;
  color: var(--text-1);
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-actions {
  min-height: 54px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 24px;
}
.save-state {
  flex: 1;
  min-width: 0;
  color: var(--online);
  font-size: 12px;
}
.save-state.error {
  color: var(--danger);
}
@container (max-width: 480px) {
  .profile-sheet { width: calc(100% - 32px); }
  .profile-hero { padding: 16px; }
  .profile-section { margin-inline: 16px; }
  .profile-actions { padding-inline: 16px; }
}
/* 缩放后高度更紧张，保留标签和值并排，避免把发消息按钮挤出首屏。 */
@media (max-height: 600px) {
  .profile-sheet { margin-bottom: 12px; }
  .profile-hero { padding-block: 12px; }
  .profile-section { padding-block: 12px; }
  .section-head { margin-bottom: 8px; }
  .info-list { gap: 8px; }
}
@container (max-width: 380px) {
  .profile-hero { align-items: flex-start; }
  .identity-row h2 { max-width: 100%; }
  .identity-row {
    flex-direction: column;
    align-items: flex-start;
  }
  .info-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .profile-actions {
    flex-wrap: wrap;
  }
  .save-state:not(:empty) {
    flex-basis: 100%;
  }
}
</style>
