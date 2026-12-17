<script setup lang="ts">
import { nwtKey, type NwtMode } from '../../shared/nwt'
import './styles/dialog.css'
import './styles/choices.css'
import './styles/main-list.css'
import './styles/message-surface.css'
import { tr, language } from './utils/i18n'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch, type ShallowRef } from 'vue'
import { darkTheme, dateZhCN, dateEnUS, enUS, NButton, NConfigProvider, NInput, zhCN } from 'naive-ui'
import type {
  AppInfo,
  CaptureFailureNotice,
  ConversationSearchKind,
  ScanProgressView,
  SettingsView
} from '../../shared/ipc'
import { nwtDraftKey, useNwtStore } from './stores/nwt'
import { nwtErrors } from './utils/nwt-feedback'
import { usePeersStore } from './stores/peers'
import { useDirectoryStore } from './stores/directory'
import { useChatStore } from './stores/chat'
import { useAssistantStore } from './stores/assistant'
import { useUpdateStore } from './stores/update'
import ListHeading from './components/ListHeading.vue'
import ConvList from './components/ConvList.vue'
import ConversationFilterMenu from './components/ConversationFilterMenu.vue'
import ChatPane from './components/ChatPane.vue'
import HistoryPosition from './components/HistoryPosition.vue'
import SetupWizard from './components/SetupWizard.vue'
import SearchPanel from './components/SearchPanel.vue'
import PantryBrandLogo from './components/PantryBrandLogo.vue'
import { isImeCompositionKey } from './utils/ime'
// 群发功能已停用（决议 #62）：建讨论组即可满足同样诉求，群发无实际意义；保留代码留痕。
// import MassSender from './components/MassSender.vue'
import PantryIcon from './components/PantryIcon.vue'
import ChatRailButton from './components/ChatRailButton.vue'
import RailNavIcon from './components/RailNavIcon.vue'
import type { NetState, PeerView } from '../../shared/ipc'
import { isPlainEscape } from './utils/escape'
import AvatarMark from './components/AvatarMark.vue'
import { useCabinetStore } from './stores/cabinet'
import { randomQuote } from './utils/quotes'
import { themeOverrides } from './ui/naive-theme'
import type { ConversationFilter } from './utils/conversation-list'

const props = defineProps<{ snapshot: ShallowRef<SettingsView>; info: AppInfo }>()
const settings = props.snapshot
const info = props.info
const GroupCreator = defineAsyncComponent(() => import('./components/GroupCreator.vue'))
const ProfileCard = defineAsyncComponent(() => import('./components/ProfileCard.vue'))
const loadPeers = () => import('./components/PeerList.vue')
const loadCabinetList = () => import('./components/CabinetList.vue')
const loadCabinetPane = () => import('./components/CabinetPane.vue')
const AssistantPane = defineAsyncComponent(() => import('./components/AssistantPane.vue'))
const AssistantSettings = defineAsyncComponent(() => import('./components/AssistantSettings.vue'))
const PeerList = defineAsyncComponent(loadPeers)
const CabinetList = defineAsyncComponent(loadCabinetList)
const CabinetPane = defineAsyncComponent(loadCabinetPane)
const HistorySearch = defineAsyncComponent(() => import('./components/HistorySearch.vue'))
const NwtGroupMenu = defineAsyncComponent(() => import('./components/NwtGroupMenu.vue'))
const NwtGroupCreator = defineAsyncComponent(() => import('./components/NwtGroupCreator.vue'))
const NwtCompatPanel = defineAsyncComponent(() => import('./components/NwtCompatPanel.vue'))
const NwtChatPane = defineAsyncComponent(() => import('./components/NwtChatPane.vue'))
const nwt = useNwtStore()
const nwtSelected = ref(false)
const showNwtCreator = ref(false)
const nativeGroupsEnabled = computed(() => nwt.view.running && nwt.view.mode === 'native')
function openCreatedNwtGroup(id: string): void {
  showNwtCreator.value = false
  nwt.openCreatedGroup(id)
  openNwtChat('group:' + id)
}
const ContactDiscovery = defineAsyncComponent(() => import('./components/ContactDiscovery.vue'))

type Tab = 'chat' | 'contacts' | 'cabinet' | 'assistant'

// 鼠标移入或键盘聚焦时预取模块，不提前挂载视图或读取文件柜内容。
function prepareTab(next: 'contacts' | 'cabinet'): void {
  const load = next === 'contacts' ? loadPeers() : Promise.all([loadCabinetList(), loadCabinetPane()])
  void load.catch(() => { /* 点击时由异步组件重试并报告加载错误 */ })
}

const tab = ref<Tab>('chat')
const conversationFilter = ref<ConversationFilter>('all')
const conversationList = ref<InstanceType<typeof ConvList> | null>(null)
const filterMenu = ref<InstanceType<typeof ConversationFilterMenu> | null>(null)
const searchQuery = ref('')
type FindRequest = { convId: string | null; query: string; kind: ConversationSearchKind; nwtMode?: NwtMode }
const history = ref<(FindRequest & { originConvId: string | null }) | null>(null)
const historyPane = ref<InstanceType<typeof HistorySearch> | null>(null)
const historyPosition = computed(() => {
  const hit = historyPane.value?.navigation
  const active = history.value?.nwtMode ? nwt.activeKey : chatStore.activeConvId
  return history.value && hit?.convId === active ? hit : null
})
const chatPane = ref<InstanceType<typeof ChatPane> | null>(null)
const nwtChatPane = ref<InstanceType<typeof NwtChatPane> | null>(null)
const globalInput = ref<InstanceType<typeof NInput> | null>(null)
const queryFocused = ref(false)
const resultsPanel = ref<InstanceType<typeof SearchPanel> | null>(null)
let returnToGlobal = false

function openHistory(request: FindRequest, global = true): void {
  returnToGlobal = global
  history.value = { ...request, originConvId: chatPane.value ? chatStore.activeConvId : null }
  chatPane.value?.revealMessages()
}
function findEverywhere(): void {
  openHistory({ convId: null, query: searchQuery.value.trim(), kind: 'all' })
}
async function onGlobalEnter(event: KeyboardEvent): Promise<void> {
  if (isImeCompositionKey(event, composing) || event.defaultPrevented ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (event.repeat) return
  // 让最后一次输入同步到联系人列表，不等待聊天记录的防抖查询。
  const query = searchQuery.value.trim()
  await nextTick()
  if (query !== searchQuery.value.trim() || history.value || tab.value === 'cabinet' || tab.value === 'assistant') return
  if (!query || !resultsPanel.value?.openFirstContact()) findEverywhere()
}
function focusFirstResult(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, composing) || event.defaultPrevented ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  if (resultsPanel.value?.focusFirst(true) || filterMenu.value?.focusFilter()) event.preventDefault()
}
function findInChat(): void {
  if (nwtChat.value && nwt.view.mode) {
    if (history.value?.nwtMode) historyPane.value?.focusQuery()
    else openHistory({ convId: nwt.activeKey, nwtMode: nwt.view.mode, query: '', kind: 'all' }, false)
    return
  }
  if (history.value) {
    historyPane.value?.findInConversation(chatPane.value ? chatStore.activeConvId : history.value.convId)
    return
  }
  openHistory({ convId: chatPane.value ? chatStore.activeConvId : null, query: chatPane.value ? '' : searchQuery.value.trim(), kind: 'all' }, !chatPane.value)
}
function closeHistory(keepFocus = false): void {
  const compat = history.value?.nwtMode
  history.value = null
  if (keepFocus) return
  void nextTick(() => {
    if (compat) nwtChatPane.value?.focusFind()
    else if (returnToGlobal || !chatPane.value) globalInput.value?.focus()
    else chatPane.value.focusFind()
  })
}
function showLocatedChat(): void {
  nwt.activeKey = ''
  tab.value = 'chat'
  selectedPeerId.value = null
  chatPane.value?.revealMessages()
}

const directory = useDirectoryStore()
const directoryCount = computed(() => tr('{0} / {1} 在线', { 0: directory.online, 1: directory.total }))
async function findColleague(): Promise<void> {
  selectedPeerId.value = null
  nwtSelected.value = false
  tab.value = 'contacts'
  await nextTick()
  globalInput.value?.focus()
}

const selectedPeerId = ref<string | null>(null)
const showGroupCreator = ref(false)
// const showMassSender = ref(false) // 群发已停用（决议 #62）
const cabinetStore = useCabinetStore()

/** 设置窗「打开文件柜」与私聊面板「在文件柜里打开」都走这里（决议 #284） */
function showCabinet(peerId: string): void {
  history.value = null
  tab.value = 'cabinet'
  if (peerId) cabinetStore.selectPeer(peerId)
  else cabinetStore.selectMine('access')
}

const selectedPeer = computed<PeerView | null>(() =>
  selectedPeerId.value ? (peersStore.byId(selectedPeerId.value) ?? null) : null
)
// 查看资料、编辑备注期间可能切换在线协议。保留编辑中的内容，只更新发消息的入口。
const fallbackNwtChat = computed(() => {
  const target = selectedPeer.value && directory.preferred(selectedPeer.value)
  return target && !('nodeId' in target) ? nwtKey(target) : undefined
})
const previousNwtChat = computed(() => {
  const alias = selectedPeer.value && directory.aliases.get(selectedPeer.value)
  if (!alias || 'nodeId' in alias) return
  const key = nwtKey(alias)
  return nwt.hasConversation(key) ? key : undefined
})

function onSelectPeer(peer: PeerView): void {
  nwtSelected.value = false
  selectedPeerId.value = peer.nodeId
}

function openNwtChat(ip: string): void {
  if (searchQuery.value.trim() || tab.value !== 'chat') conversationFilter.value = 'all'
  history.value = null
  searchQuery.value = ''
  selectedPeerId.value = null
  nwtSelected.value = false
  if (chatStore.activeConvId) void chatStore.toggleConv(chatStore.activeConvId)
  tab.value = 'chat'
  nwt.open(ip)
}

defineExpose({ showChat })

function showChat(): void {
  conversationFilter.value = 'all'
  nwt.activeKey = ''
  history.value = null
  selectedPeerId.value = null
  searchQuery.value = ''
  tab.value = 'chat'
}

async function chatWith(nodeId: string): Promise<void> {
  const query = searchQuery.value
  await chatStore.openPeer(nodeId)
  if (chatStore.activeConvId !== 'single:' + nodeId || searchQuery.value !== query) return
  showChat()
  await nextTick()
  chatPane.value?.focusInput()
}

async function chatWithNwtMember(uid: string, source?: {id: string; name: string}): Promise<void> {
  nwt.openMember(uid, source)
  if (nwt.activeKey !== 'nwt:' + uid) return
  await nextTick()
  nwtChatPane.value?.focusInput()
}

function openSettings(event?: Event): void {
  releaseRailFocus(event)
  void window.pantry.openSettings()
}

// 文件柜（决议 #283，形态改为主窗页签见 #284）：切到文件柜页签；
// 未设共享目录也可点——进去就是引导设置的空态
function openCabinet(event?: Event): void {
  history.value = null
  hideRailHint()
  releaseRailFocus(event)
  tab.value = 'cabinet'
}

// 局域网自更新提示（决议 #166/#172）：发现同平台更高版本的在线源时，导航栏出现升级入口；机制说明收进问号提示。
const updateStore = useUpdateStore()
const showUpdatePanel = ref(false)
const updateRequesting = ref(false)
const updateRequestMsg = ref('')
const updateHelpText = computed(() => (tr('将从内网同平台节点请求安装包，不访问外网；同步更新只发起索包，不会静默安装。')))
const updateHintLabel = computed(() =>
  updateStore.available
    ? tr('内网有新版 v{0}（来自 {1}）', { 0: updateStore.available.version, 1: updateStore.available.fromName })
    : ''
)
function toggleUpdatePanel(event?: Event): void {
  releaseRailFocus(event)
  showUpdatePanel.value = !showUpdatePanel.value
}
async function requestUpdatePackage(): Promise<void> {
  if (updateRequesting.value) return
  updateRequesting.value = true
  updateRequestMsg.value = ''
  try {
    const ok = await window.pantry.requestUpdate()
    updateRequestMsg.value = ok ? tr('请求已发出。') : tr('请求未送达，请稍后重试。')
  } catch {
    updateRequestMsg.value = tr('请求更新失败，请稍后重试。')
  } finally {
    updateRequesting.value = false
  }
}
const inlineTitleBar = info.platform === 'win32' || info.platform === 'linux'
// 主界面空态随机名言（决议 #82）：组件创建（每次打开软件）时随机一条，纯本地内置
const quote = ref(randomQuote())
const naiveTheme = computed(() => (settings.value?.theme === 'dark' ? darkTheme : null))
const naiveThemeOverrides = computed(() => themeOverrides(settings.value?.theme, settings.value?.accentColor))
const showWizard = ref(!settings.value.setupDone || settings.value.nwtChoicePending === true)
const settingsWindowOpen = ref(false)
const peersStore = usePeersStore()
const chatStore = useChatStore()
const assistant = useAssistantStore()
const assistantReady = assistant.init()
const assistantLabel = computed(() => tr('个人助手 · {0}', { 0: assistant.settings.name }))
const assistantScope = ref<string>()
const assistantDialog = ref<HTMLDialogElement>()
const assistantPage = ref<'setup' | 'rename' | 'settings' | 'replyStyle'>()
let previousTab: Tab = 'chat'
let restoreRun: number | undefined

function openAssistantSettings(page: 'setup' | 'rename' | 'settings' | 'replyStyle'): void {
  assistantPage.value = page
  void nextTick(() => assistantDialog.value?.showModal())
}

async function openAssistant(convId?: string): Promise<void> {
  await assistantReady
  if (tab.value === 'assistant') return
  hideRailHint()
  assistantScope.value = convId
  if (!assistant.settings.enabled) {
    openAssistantSettings(assistant.settings.chat ? 'settings' : 'setup')
    return
  }
  previousTab = tab.value
  restoreRun = chatPane.value ? chatStore.openScrollRun : undefined
  history.value = null
  tab.value = 'assistant'
}

function closeAssistantSettings(enabled = assistant.settings.enabled): void {
  const entering = tab.value !== 'assistant'
  assistantDialog.value?.close()
  assistantPage.value = undefined
  if (entering && enabled) void openAssistant(assistantScope.value)
  else if (!enabled && tab.value === 'assistant') tab.value = previousTab
}

watch(() => assistant.settings.enabled, enabled => {
  if (enabled && assistantPage.value === 'settings' && tab.value !== 'assistant') closeAssistantSettings(true)
  if (!enabled && tab.value === 'assistant' && !assistantPage.value) tab.value = previousTab
})
watch(tab, (_, from) => {
  // 仅恢复离开时的那次阅读。来源跳转、通知等已经指定了新的位置。
  if (from === 'assistant' && restoreRun === chatStore.openScrollRun && chatStore.openScrollMode !== 'target') {
    chatStore.requestConversationScroll('restore')
  }
})
let stopSettingsWindowState: (() => void) | null = null
let stopCabinetOpen: (() => void) | null = null
let stopScanProgress: (() => void) | null = null
let stopCaptureFailed: (() => void) | null = null
let stopTransferBlocked: (() => void) | null = null
let stopNetState: (() => void) | null = null
const temporaryStorageWarning = ref(false)
const temporaryStorage = ref(false)
const blockedTransfer = ref<NetState['transfer']>(undefined)
const transferWarning = computed(() => {
  const state = blockedTransfer.value
  if (!state) return ''
  if (state.reason === 'database-unavailable') {
    return tr('本地数据库未能打开，聊天和文件传输不可用。请在设置中导出诊断包。')
  }
  if (settings.value?.adapterUnavailable) return tr('当前网卡不可用，局域网通信已暂停。')
  return tr('文件传输端口 {0} 不可用，无法发送文件、图片或文件夹。请检查端口占用或在设置中更换端口后重启。文字消息仍可使用。', { 0: state.port })
})
let scanProgressHideTimer: ReturnType<typeof setTimeout> | null = null
let captureNoticeTimer: ReturnType<typeof setTimeout> | null = null
let railHintTimer: ReturnType<typeof setTimeout> | null = null
let railFocusReleaseTimer: ReturnType<typeof setTimeout> | null = null
let pendingRailHint: string | null = null

const scanProgress = ref<ScanProgressView>({
  scanId: 0,
  status: 'idle',
  running: false,
  done: 0,
  total: 0,
  rangeCount: 0,
  startedAt: 0,
  finishedAt: 0
})
const scanProgressVisible = ref(false)
const captureNotice = ref<CaptureFailureNotice | null>(null)
// 环形进度显示值：刷新前归零（环隐藏时瞬间）、扫描中随 scanPercent 平滑增长（决议 #163）
const scanRingPct = ref(0)
const hasScanRanges = computed(() => (settings.value?.scanRanges.length ?? 0) > 0)
const canScanAllRanges = computed(() => hasScanRanges.value && !scanProgress.value.running)
const scanPercent = computed(() => {
  const total = scanProgress.value.total
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((scanProgress.value.done / total) * 100)))
})
const scanButtonTitle = computed(() => {
  if (scanProgress.value.running) {
    return tr('扫描中 {0}/{1}', { 0: scanProgress.value.done, 1: scanProgress.value.total })
  }
  if (!hasScanRanges.value) return tr('没有已保存扫描网段')
  return tr('刷新全局用户')
})
const scanProgressTitle = computed(() => tr('扫描进度 {0}%', { 0: scanPercent.value }))

// 全量刷新二次确认（决议 #197）：只展示 CIDR 摘要，最多 4 条，超出折叠；不堆说明文案
const SCAN_CONFIRM_PREVIEW_LIMIT = 4
const showScanConfirm = ref(false)

const scanConfirmCidrs = computed(() => {
  const items = settings.value?.scanRangeItems
  if (items && items.length > 0) return items.map((item) => item.cidr)
  return settings.value?.scanRanges ?? []
})
const scanConfirmTotal = computed(() => scanConfirmCidrs.value.length)
const scanConfirmPreview = computed(() =>
  scanConfirmCidrs.value.slice(0, SCAN_CONFIRM_PREVIEW_LIMIT)
)
const scanConfirmExtra = computed(() =>
  Math.max(0, scanConfirmTotal.value - SCAN_CONFIRM_PREVIEW_LIMIT)
)
const scanConfirmSub = computed(() => {
  const n = scanConfirmTotal.value
  if (n <= 0) return ''
  return n === 1 ? tr('将探测 1 个网段') : tr('将探测 {0} 个网段', { 0: n })
})
const selfName = computed(() => settings.value?.nick.trim() || tr('未设置昵称'))
const selfOrgPath = computed(() => {
  const parts = [settings.value?.company, settings.value?.dept, settings.value?.team]
    .map((item) => item?.trim())
    .filter((item): item is string => Boolean(item))
  return parts.length > 0 ? parts.join(' / ') : tr('未设置组织信息')
})
const selfIpText = computed(() => (settings.value.localIp ?? info.localIp) || tr('不可用'))
const selfMac = computed(() => settings.value.localMac ?? info.localMac)
const selfHostText = computed(() => settings.value?.host.trim() || tr('主机名未加载'))
const selfNodeShort = info.nodeId.slice(0, 8)
const activeRailHint = ref<string | null>(null)

watch([settings, language], () => applyWindowTitle(settings.value), { immediate: true })

function applyWindowTitle(next: SettingsView | null): void {
  const nick = next?.setupDone ? next.nick.trim() : ''
  document.title = nick ? `${nick}-🍵Teahouse` : tr('茶话间')
}

const nwtChat = computed(() => tab.value === 'chat' && (!history.value || history.value.nwtMode)
  ? nwt.byKey.get(nwt.activeKey) : undefined)
// 兼容聊天面板第一次打开时异步加载，等对应输入框挂载后再移交焦点。
const focusNwtResult = ref('')
function openNwtResult(key: string): void {
  openNwtChat(key)
  focusNwtResult.value = key
}
watch([focusNwtResult, nwtChatPane, nwtChat], ([key, pane, peer]) => {
  if (!key) return
  if (peer && nwtKey(peer) === key && !searchQuery.value && !history.value) {
    if (!pane) return
    pane.focusInput()
  }
  focusNwtResult.value = ''
}, { flush: 'post' })
watch([() => nwt.activeKey, () => nwt.view.mode], ([key, mode]) => {
  const request = history.value
  if (request?.nwtMode && (request.convId !== key || request.nwtMode !== mode)) history.value = null
})
const showNwt = computed(() => tab.value === 'contacts' && nwtSelected.value && !history.value && !searchQuery.value.trim())
const showContactDiscovery = computed(() =>
  tab.value === 'contacts' && !peersStore.peers.length && !nwt.contacts.length && !history.value && !searchQuery.value.trim()
)
const displayedConversation = computed(() =>
  tab.value === 'cabinet' || tab.value === 'assistant' || assistantPage.value ||
  nwtChat.value || showNwt.value || showContactDiscovery.value || (tab.value === 'contacts' && selectedPeer.value) ||
  showWizard.value || settingsWindowOpen.value || showGroupCreator.value || showScanConfirm.value
    ? null : chatStore.activeConv?.id ?? null
)
watch([displayedConversation, () => chatPane.value?.visibleTail, () => chatStore.activeConv?.unread], ([id, tail]) => {
  chatStore.reportVisibleTail(id, tail?.convId === id ? tail.seq : null)
}, { immediate: true, flush: 'post' })

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') chatStore.forgetConversationScrolls()
  else chatStore.readVisibleConversation()
}

function clearScanProgressHideTimer(): void {
  if (scanProgressHideTimer) clearTimeout(scanProgressHideTimer)
  scanProgressHideTimer = null
}

function showCaptureFailure(notice: CaptureFailureNotice): void {
  captureNotice.value = notice
  if (captureNoticeTimer) clearTimeout(captureNoticeTimer)
  captureNoticeTimer = setTimeout(() => {
    captureNotice.value = null
    captureNoticeTimer = null
  }, 7000)
}

function dismissCaptureFailure(): void {
  captureNotice.value = null
  if (captureNoticeTimer) clearTimeout(captureNoticeTimer)
  captureNoticeTimer = null
}

const dismissedStartupIssue = ref('')
const nwtStartupNotice = computed(() => {
  const issue = nwt.view.startupIssue
  return issue && issue !== dismissedStartupIssue.value ? tr(nwtErrors[issue]) : ''
})
function dismissNwtStartupNotice(): void {
  dismissedStartupIssue.value = nwt.view.startupIssue ?? ''
}

type VisibleNotice = 'storage' | 'transfer' | 'capture' | 'nwt' | null
const visibleNotice = computed<VisibleNotice>(() => {
  if (temporaryStorageWarning.value) return 'storage'
  if (transferWarning.value) return 'transfer'
  if (captureNotice.value) return 'capture'
  if (nwtStartupNotice.value) return 'nwt'
  return null
})
const visibleNoticeText = computed(() => {
  if (visibleNotice.value === 'storage') return tr('无法打开本机聊天数据库。本次聊天记录将在退出时丢失，请先在设置中导出备份。')
  if (visibleNotice.value === 'transfer') return transferWarning.value
  if (visibleNotice.value === 'capture') return captureNotice.value?.message ?? ''
  return nwtStartupNotice.value
})
function dismissVisibleNotice(): void {
  if (visibleNotice.value === 'storage') temporaryStorageWarning.value = false
  else if (visibleNotice.value === 'transfer') blockedTransfer.value = undefined
  else if (visibleNotice.value === 'capture') dismissCaptureFailure()
  else if (visibleNotice.value === 'nwt') dismissNwtStartupNotice()
}

function clearRailHintTimer(): void {
  if (railHintTimer) clearTimeout(railHintTimer)
  railHintTimer = null
  pendingRailHint = null
}

function scheduleRailHint(key: string): void {
  if (activeRailHint.value === key || pendingRailHint === key) return
  clearRailHintTimer()
  pendingRailHint = key
  railHintTimer = setTimeout(() => {
    activeRailHint.value = key
    clearRailHintTimer()
  }, 520)
}

function hideRailHint(key?: string): void {
  clearRailHintTimer()
  if (!key || activeRailHint.value === key) activeRailHint.value = null
}

function clearRailFocusReleaseTimer(): void {
  if (railFocusReleaseTimer) clearTimeout(railFocusReleaseTimer)
  railFocusReleaseTimer = null
}

function releaseRailFocus(event?: Event): void {
  const eventTarget = event?.currentTarget
  if (eventTarget instanceof HTMLElement) eventTarget.blur()

  const active = document.activeElement
  if (active instanceof HTMLElement && active.classList.contains('rail-btn')) active.blur()
}

function releaseInitialRailFocus(): void {
  clearRailFocusReleaseTimer()
  void nextTick(() => {
    requestAnimationFrame(() => {
      releaseRailFocus()
      railFocusReleaseTimer = setTimeout(() => {
        releaseRailFocus()
        railFocusReleaseTimer = null
      }, 0)
    })
  })
}

function applyScanProgress(next: ScanProgressView): void {
  scanProgress.value = next
  scanRingPct.value = scanPercent.value
  clearScanProgressHideTimer()
  if (next.running) {
    scanProgressVisible.value = true
    return
  }
  if (next.status === 'done' && next.total > 0) {
    scanProgressVisible.value = true
    scanProgressHideTimer = setTimeout(() => {
      scanProgressVisible.value = false
      scanProgressHideTimer = null
    }, 2200)
    return
  }
  scanProgressVisible.value = false
}

function activateTab(next: Tab, event: Event): void {
  history.value = null
  tab.value = next
  hideRailHint()
  releaseRailFocus(event)
}

/** 点击刷新：先弹二次确认（决议 #197），确认后才扫 */
function askRefreshAllUsers(event?: Event): void {
  releaseRailFocus(event)
  hideRailHint()
  if (!canScanAllRanges.value) return
  showScanConfirm.value = true
}

function cancelScanConfirm(): void {
  showScanConfirm.value = false
}

async function confirmRefreshAllUsers(): Promise<void> {
  if (!canScanAllRanges.value) {
    showScanConfirm.value = false
    return
  }
  showScanConfirm.value = false
  scanRingPct.value = 0 // 新扫描前归零（此刻环隐藏、无过渡），避免从上次满环倒退
  applyScanProgress(await window.pantry.scanAllRanges())
}

let composing = false
function onCompositionStart(): void { composing = true }
function onCompositionEnd(): void { composing = false }

function onMainKeydown(event: KeyboardEvent): void {
  if (showWizard.value || settingsWindowOpen.value || isImeCompositionKey(event, composing)) return
  const find = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f'
  if (find && tab.value !== 'cabinet' && tab.value !== 'assistant' && !event.defaultPrevented) {
    if (showGroupCreator.value || document.querySelector('[aria-modal="true"], [role="menu"]')) return
    event.preventDefault()
    if (history.value && event.target instanceof Element && event.target.closest('.history')) historyPane.value?.focusQuery()
    else findInChat()
    return
  }
  if (!isPlainEscape(event, composing)) return
  if (showScanConfirm.value) {
    event.preventDefault()
    cancelScanConfirm()
    return
  }
  // document / 控件先消费按键；window 上的弹窗处理器可能后注册，因此先保留弹窗优先权。
  const hasPopup = [...document.querySelectorAll<HTMLElement>(
    'dialog[open], [role="dialog"]:not(.update-pop), [role="menu"], .n-base-select-menu'
  )].some((element) => element.getClientRects().length > 0)
  if (showGroupCreator.value || hasPopup) return
  event.preventDefault()
  if (history.value) closeHistory()
  else if (tab.value !== 'cabinet' && searchQuery.value && event.target instanceof Element && event.target.closest('.list-home')) {
    searchQuery.value = ''
    globalInput.value?.focus()
  } else if (event.target instanceof HTMLElement && event.target.closest('.search-box')) event.target.blur()
  else if (showUpdatePanel.value) showUpdatePanel.value = false
  else if (tab.value === 'assistant') tab.value = previousTab
  else void window.pantry.hideMainWindow()
}

onMounted(() => {
  stopTransferBlocked = window.pantry.onTransferSendBlocked((state) => { blockedTransfer.value = state })
  const showNetState = ({ transfer, temporaryStorage: temporary }: NetState) => {
    if (temporary) temporaryStorage.value = temporaryStorageWarning.value = true
    if (transfer) blockedTransfer.value = transfer.available ? undefined : transfer
  }
  stopNetState = window.pantry.onNetState(showNetState)
  void window.pantry.getNetState().then(showNetState)
  // 先订阅再等待初始化 IPC，避免用户启动后立即点设置时错过遮罩状态。
  stopSettingsWindowState = window.pantry.onSettingsWindowState((open) => {
    settingsWindowOpen.value = open
  })
  stopCabinetOpen = window.pantry.onCabinetFocusPeer((peerId) => showCabinet(peerId))
  nwt.start(key => {
    if (nwt.activeKey === key) nwtChatPane.value?.jumpToLatest()
    conversationFilter.value = 'all'
    openNwtChat(key)
  })
  void updateStore.init()
  document.addEventListener('visibilitychange', onVisibilityChange)
  stopScanProgress = window.pantry.onScanProgress(applyScanProgress)
  stopCaptureFailed = window.pantry.onCaptureFailed(showCaptureFailure)
  window.addEventListener('keydown', onMainKeydown)
  document.addEventListener('compositionstart', onCompositionStart)
  document.addEventListener('compositionend', onCompositionEnd)
  window.addEventListener('blur', onCompositionEnd)
  releaseInitialRailFocus()
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('keydown', onMainKeydown)
  document.removeEventListener('compositionstart', onCompositionStart)
  document.removeEventListener('compositionend', onCompositionEnd)
  window.removeEventListener('blur', onCompositionEnd)
  nwt.stop()
  stopSettingsWindowState?.()
  stopCabinetOpen?.()
  stopScanProgress?.()
  stopCaptureFailed?.()
  stopTransferBlocked?.()
  stopNetState?.()
  dismissCaptureFailure()
  clearScanProgressHideTimer()
  hideRailHint()
  clearRailFocusReleaseTimer()
})
</script>

<template>
  <NConfigProvider
    abstract
    :theme="naiveTheme"
    :theme-overrides="naiveThemeOverrides"
    :locale="language === 'en' ? enUS : zhCN"
    :date-locale="language === 'en' ? dateEnUS : dateZhCN"
  >
  <SetupWizard v-if="showWizard && settings" :settings="settings" @done="showWizard = false" />
  <Transition name="settings-scrim">
    <div v-if="settingsWindowOpen" class="settings-scrim" aria-hidden="true"></div>
  </Transition>
  <div class="shell">
    <nav class="rail" :class="{ mac: info?.platform === 'darwin' }">
      <div class="avatar-wrap" :aria-label="tr('我的信息')">
        <AvatarMark
          class="avatar"
          :avatar="settings?.avatar ?? -1"
          :avatar-hash="settings?.avatarHash"
          :name="settings?.nick ?? tr('茶')"
        />
        <div class="self-card" aria-hidden="true">
          <div class="self-card-head">
            <AvatarMark
              class="self-card-avatar"
              :avatar="settings?.avatar ?? -1"
              :avatar-hash="settings?.avatarHash"
              :name="settings?.nick ?? tr('茶')"
            />
            <div class="self-card-title">
              <div class="self-card-name">{{ selfName }}</div>
              <div class="self-card-subtitle">{{ tr('本机账户') }}</div>
            </div>
          </div>
          <div class="self-card-body">
            <div class="self-card-network">
              <span class="self-card-network-label">{{ tr('本机 IP') }}</span>
              <span class="self-card-ip">{{ selfIpText }}</span>
            </div>
            <dl class="self-card-details">
              <div v-if="selfMac" class="self-card-detail">
                <dt>MAC</dt>
                <dd>{{ selfMac }}</dd>
              </div>
              <div class="self-card-detail">
                <dt>{{ tr('组织') }}</dt>
                <dd>{{ selfOrgPath }}</dd>
              </div>
              <div class="self-card-detail">
                <dt>{{ tr('设备') }}</dt>
                <dd>{{ selfHostText }}</dd>
              </div>
            </dl>
            <div class="self-card-node">
              <span>{{ tr('节点 ID') }}</span>
              <strong>{{ selfNodeShort }}</strong>
            </div>
          </div>
        </div>
      </div>
      <ChatRailButton
        class="rail-btn rail-hint rail-destination"
        :aria-current="tab === 'chat' ? 'page' : undefined"
        :class="{ active: tab === 'chat', 'show-hint': activeRailHint === 'chat' }"
        @pointermove="scheduleRailHint('chat')"
        @pointerleave="hideRailHint('chat')"
        @click="activateTab('chat', $event)"
      />
      <button
        type="button"
        class="rail-btn rail-hint rail-destination"
        :aria-current="tab === 'contacts' ? 'page' : undefined"
        :class="{ active: tab === 'contacts', 'show-hint': activeRailHint === 'contacts' }"
        :data-label="tr('通讯录')"
        :aria-label="tr('通讯录')"
        @pointerenter="prepareTab('contacts')"
        @focus="prepareTab('contacts')"
        @pointermove="scheduleRailHint('contacts')"
        @pointerleave="hideRailHint('contacts')"
        @click="activateTab('contacts', $event)"
      >
        <RailNavIcon name="contacts" />
      </button>
      <button
        type="button"
        class="rail-btn rail-hint rail-destination"
        :aria-current="tab === 'cabinet' ? 'page' : undefined"
        :class="{ active: tab === 'cabinet', 'show-hint': activeRailHint === 'cabinet' }"
        :data-label="tr('文件柜')"
        :aria-label="tr('文件柜')"
        @pointerenter="prepareTab('cabinet')"
        @focus="prepareTab('cabinet')"
        @pointermove="scheduleRailHint('cabinet')"
        @pointerleave="hideRailHint('cabinet')"
        @click="openCabinet($event)"
      >
        <RailNavIcon name="cabinet" />
      </button>
      <button
        type="button"
        class="rail-btn rail-hint rail-destination"
        :aria-current="tab === 'assistant' ? 'page' : undefined"
        :class="{ active: tab === 'assistant', 'show-hint': activeRailHint === 'assistant' }"
        :data-label="assistantLabel"
        :aria-label="assistantLabel"
        @pointermove="scheduleRailHint('assistant')"
        @pointerleave="hideRailHint('assistant')"
        @blur="hideRailHint('assistant')"
        @click="openAssistant()"
      >
        <RailNavIcon name="assistant" />
      </button>
      <div class="spacer"></div>
      <button
        v-if="updateStore.available"
        type="button"
        class="rail-btn rail-update"
        :class="{ active: showUpdatePanel }"
        :title="updateHintLabel"
        :aria-label="updateHintLabel"
        @click="toggleUpdatePanel($event)"
      >
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 19V7M7 12l5-5 5 5"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="rail-dot" aria-hidden="true"></span>
      </button>
      <button
        v-if="tab === 'contacts' || hasScanRanges || scanProgressVisible"
        type="button"
        class="rail-btn rail-hint"
        :class="{
          scanning: scanProgress.running,
          'is-disabled': !canScanAllRanges,
          'show-hint': activeRailHint === 'scan'
        }"
        :aria-disabled="!canScanAllRanges"
        :data-label="scanButtonTitle"
        :aria-label="scanProgress.running ? scanProgressTitle : scanButtonTitle"
        @pointermove="scheduleRailHint('scan')"
        @pointerleave="hideRailHint('scan')"
        @click="askRefreshAllUsers($event)"
      >
        <span
          class="scan-ring"
          :class="{ visible: scanProgressVisible }"
          :style="{ '--scan-p': scanRingPct }"
          aria-hidden="true"
        ></span>
        <RailNavIcon name="refresh" />
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ 'show-hint': activeRailHint === 'settings' }"
        :data-label="tr('设置')"
        :aria-label="tr('设置')"
        @pointermove="scheduleRailHint('settings')"
        @pointerleave="hideRailHint('settings')"
        @click="openSettings($event)"
      >
        <RailNavIcon name="settings" />
      </button>
    </nav>

    <div v-if="showUpdatePanel && updateStore.available" class="update-pop" role="dialog">
      <div class="update-pop-head">
        <span>{{ tr('内网有新版') }}</span>
        <span class="update-pop-help">
          <button type="button" class="update-help-trigger" :aria-label="tr('内网更新说明')" aria-describedby="main-update-help">
            ?
          </button>
          <span id="main-update-help" class="update-help-pop" role="tooltip">
            {{ updateHelpText }}
          </span>
        </span>
      </div>
      <div class="update-pop-ver">v{{ updateStore.available.version }}</div>
      <div class="update-pop-from">{{ tr('来自 {0}', { 0: updateStore.available.fromName }) }}</div>
      <div class="update-pop-cur">{{ tr('当前版本 v{0}', { 0: updateStore.available.currentVersion }) }}</div>
      <p v-if="updateRequestMsg" class="update-pop-hint">{{ updateRequestMsg }}</p>
      <NButton
        type="primary"
        size="small"
        :loading="updateRequesting"
        class="update-pop-ok"
        :disabled="updateRequesting"
        :aria-busy="updateRequesting"
        @click="requestUpdatePackage"
      >
        {{ updateRequesting ? tr('请求中') : tr('同步更新') }}
      </NButton>
    </div>

    <KeepAlive>
      <AssistantPane v-if="tab === 'assistant'" :conv-id="assistantScope" :settings="settings"
        @settings="openAssistantSettings" @located="showChat" />
    </KeepAlive>

    <aside v-if="tab !== 'assistant'" class="list" :class="{ finding: history && !history.nwtMode }">
      <HistorySearch v-if="history" ref="historyPane" v-bind="history"
        :nwt-name="nwtChat?.name" :locate-nwt="nwtChatPane?.locate"
        @close="closeHistory" @located="showLocatedChat" />
      <div v-show="!history" class="list-home">
      <ListHeading v-if="tab !== 'cabinet'" :compact="tab === 'chat'"
        :title="tab === 'contacts' ? tr('通讯录') : tr('聊天')">
        <template #summary>
          <span v-if="!searchQuery.trim()" class="online-count" :title="directoryCount" data-window-drag>
            {{ directory.online }}/{{ directory.total }} <span data-window-drag>{{ tr('在线') }}</span>
          </span>
        </template>
        <template #default>
          <NInput
            ref="globalInput"
            v-model:value="searchQuery"
            :maxlength="128"
            @focus="queryFocused = true"
            @blur="queryFocused = false"
            @keydown.enter="onGlobalEnter"
            @keydown.down="focusFirstResult"
            class="search"
            size="small"
            :bordered="false"
            :clearable="Boolean(searchQuery)"
            :aria-label="tr('搜索联系人、讨论组和聊天记录')"
            :input-props="{ title: tr('搜索，支持首字母'), 'aria-label': tr('搜索联系人、讨论组和聊天记录'), 'aria-describedby': 'search-hint' }"
            :placeholder="tr('搜索')"
          >
            <template #prefix><PantryIcon name="search" size="compact" /></template>
            <template #suffix>
              <button type="button" class="history-shortcut icon-control compact-icon tool-wrap"
                :data-tip="tr('在全部聊天中查找')" :aria-label="tr('在全部聊天中查找')"
                @mousedown.prevent @keydown.enter.stop @click.stop="findEverywhere">
                <PantryIcon name="clock" :size="16" />
              </button>
            </template>
          </NInput>
          <span id="search-hint" hidden>{{ tr('搜索，支持首字母') }}</span>
        </template>
        <template #actions>
          <NwtGroupMenu v-if="nativeGroupsEnabled" @native="showGroupCreator = true" @compat="showNwtCreator = true" />
          <NButton v-else-if="!nwtChat"
            class="new-group"
            size="small" quaternary
            :title="tr('发起讨论组')"
            :aria-label="tr('发起讨论组')"
            @click="showGroupCreator = true"
          >
            <PantryIcon name="plus" :size="22" />
          </NButton>
          <ConversationFilterMenu v-if="tab === 'chat' && !searchQuery.trim()"
            ref="filterMenu" v-model="conversationFilter" :counts="conversationList?.counts"
            @focus-query="globalInput?.focus()" @focus-list="conversationList?.focusFirst()" />
        </template>
      </ListHeading>
      <NwtGroupCreator v-if="showNwtCreator && nativeGroupsEnabled" :peers="nwt.directoryPeers"
        @created="openCreatedNwtGroup" @close="showNwtCreator = false" />
      <GroupCreator v-if="showGroupCreator" @created="showChat" @close="showGroupCreator = false" />
      <!-- <MassSender v-if="showMassSender" @close="showMassSender = false" /> 群发已停用（决议 #62） -->
      <SearchPanel
        v-if="searchQuery.trim() && tab !== 'cabinet'"
        ref="resultsPanel" @focus-query="globalInput?.focus()"
        :query="searchQuery.trim()" :visible="!history" :query-focused="queryFocused"
        @chat="chatWith" @compat="openNwtResult"
        @navigate="showChat"
        @history="openHistory"
        @located="showLocatedChat"
      />
      <CabinetList v-else-if="tab === 'cabinet'" />
      <ConvList v-else-if="tab === 'chat'" ref="conversationList" v-model:filter="conversationFilter"
        @focus-filter="filterMenu?.focusFilter()" @compat="openNwtChat" @native="nwt.activeKey = ''" />
      <PeerList v-else :selected-id="selectedPeerId" :show-compat="Boolean(nwt.view.running || nwtSelected || nwt.contacts.length)"
        :managing-compat="showNwt" @create-compat="showNwtCreator = true" @manage-compat="nwtSelected = true; selectedPeerId = null"
        @compat="openNwtChat" @select="onSelectPeer" @chat="chatWith" />
      </div>
    </aside>

    <main v-if="tab !== 'assistant'" class="content">
      <CabinetPane v-if="tab === 'cabinet'" @chat="chatWith" />
      <NwtChatPane v-else-if="nwtChat" ref="nwtChatPane" :key="nwtDraftKey(nwt.view.mode, nwtKey(nwtChat))" :peer="nwtChat" :view="nwt.view"
        :history-open="!!history?.nwtMode" @find="findInChat" @close-find="closeHistory"
        @read="!assistantPage && nwt.markRead($event)" @chat="chatWithNwtMember" :settings="settings">
        <template #history-status="{ messageId }">
          <HistoryPosition :position="historyPosition?.msgId === messageId ? historyPosition : null" />
        </template>
      </NwtChatPane>
      <NwtCompatPanel v-else-if="showNwt" :view="nwt.view" :peers="directory.compatPeers" :online="directory.compatOnline"
        @create="showNwtCreator = true" @changed="nwt.reload" :can-scan-ranges="hasScanRanges" @find-new="askRefreshAllUsers()" />
      <ContactDiscovery v-else-if="showContactDiscovery" :local-ip="settings?.localIp ?? info?.localIp" />
      <ProfileCard
        v-else-if="tab === 'contacts' && selectedPeer"
        :peer="selectedPeer"
        :previous-nwt-chat="previousNwtChat"
        :fallback-nwt-chat="fallbackNwtChat"
        @compat="openNwtChat"
        @chat="chatWith"
      />
      <ChatPane
        :temporary-storage="temporaryStorage"
        v-else-if="chatStore.activeConv"
        ref="chatPane"
        :history-open="!!history"
        @ask-assistant="openAssistant"
        @find="findInChat"
        @chat="chatWith"
        :win7-ime-compat="info?.windows7 === true"
      >
        <template #history-status>
          <HistoryPosition :position="historyPosition?.msgId === chatStore.scrollTarget?.historyId ? historyPosition : null" />
        </template>
      </ChatPane>
      <section v-else-if="tab === 'chat' && settings?.setupDone && !chatStore.visibleConvs.length && !nwt.recent.length && !history && !searchQuery.trim()" class="pane-empty" aria-labelledby="first-chat-title">
        <span class="pane-empty-icon"><PantryIcon name="chat" :size="30" /></span>
        <h2 id="first-chat-title">{{ tr('开始第一段对话') }}</h2>
        <p>{{ tr('从通讯录选择一位同事，就能发送消息和文件。') }}</p>
        <NButton type="primary" @click="findColleague">{{ tr('找同事') }}</NButton>
      </section>
      <div v-else class="empty">
        <PantryBrandLogo :size="60" />
        <p class="quote">{{ tr(quote.text) }}</p>
        <p class="quote-author">{{ tr(quote.author) }}</p>
        <div v-if="tab === 'chat' && !history && !searchQuery.trim()" class="empty-actions">
          <NButton secondary @click="findColleague">
            <template #icon><PantryIcon name="contacts" :size="17" /></template>{{ tr('找同事') }}
          </NButton>
          <NButton secondary @click="findEverywhere">
            <template #icon><PantryIcon name="clock" :size="17" /></template>{{ tr('聊天记录') }}
            <kbd>{{ info?.platform === 'darwin' ? '⌘F' : 'Ctrl+F' }}</kbd>
          </NButton>
        </div>
      </div>
      <div v-if="inlineTitleBar" class="content-drag" data-window-drag></div>
    </main>
  </div>

  <dialog v-if="assistantPage" ref="assistantDialog" class="dialog-panel assistant-dialog"
    aria-modal="true" :aria-label="tr('助手设置')" @cancel.prevent="closeAssistantSettings()">
    <AssistantSettings :initial-page="assistantPage === 'settings' ? undefined : assistantPage"
      @close="closeAssistantSettings" />
  </dialog>

  <!-- 全量刷新二次确认（决议 #197）：标题 + 一句摘要 + CIDR 列表，确认后才扫 -->
  <div
    v-if="showScanConfirm"
    class="scan-confirm-mask"
    @click.self="cancelScanConfirm"
  >
    <div
      class="scan-confirm-card"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-confirm-title"
      aria-describedby="scan-confirm-sub"
    >
      <div class="scan-confirm-mark" aria-hidden="true">
        <PantryIcon name="warning" :size="22" />
      </div>
      <h3 id="scan-confirm-title">{{ tr('刷新全局用户') }}</h3>
      <p id="scan-confirm-sub" class="scan-confirm-sub">{{ scanConfirmSub }}</p>
      <ul class="scan-confirm-list" :aria-label="tr('将扫描的网段')">
        <li v-for="cidr in scanConfirmPreview" :key="cidr">
          <code>{{ cidr }}</code>
        </li>
        <li v-if="scanConfirmExtra > 0" class="scan-confirm-more">{{ tr('另 {0} 个', { 0: scanConfirmExtra }) }}</li>
      </ul>
      <div class="scan-confirm-actions">
        <NButton size="small" secondary @click="cancelScanConfirm">{{ tr('取消') }}</NButton>
        <NButton type="primary" size="small" @click="confirmRefreshAllUsers">{{ tr('开始扫描') }}</NButton>
      </div>
    </div>
  </div>

  <!-- 移除聊天后的 10 秒撤回提示（决议 #125）：倒计时结束才真正删除聊天记录 -->
  <div v-if="chatStore.pendingRemoval" class="undo-toast" role="status">
    <span class="undo-text">{{ tr('已删除与「{0}」的聊天记录', { 0: chatStore.pendingRemoval.name }) }}</span>
    <button type="button" class="undo-btn" @click="chatStore.undoRemoveConversation()">{{ tr('撤回 {0}s', { 0: chatStore.pendingRemoval.secondsLeft }) }}</button>
  </div>
  <Transition name="notice">
    <div
      v-if="visibleNotice"
      class="capture-toast"
      role="status"
      aria-live="assertive"
    >
      <PantryIcon name="warning" :size="18" />
      <span>{{ visibleNoticeText }}</span>
      <button type="button" class="icon-control compact-icon" :aria-label="visibleNotice === 'capture' ? tr('关闭截图提示') : tr('关闭')"
        @click="dismissVisibleNotice"><PantryIcon name="x" size="inline" /></button>
    </div>
  </Transition>
  </NConfigProvider>
</template>

<style scoped>

.settings-scrim {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(22, 34, 52, 0.24);
  pointer-events: auto;
  opacity: 1;
  transition: opacity 140ms ease-out;
}

html[data-theme='dark'] .settings-scrim {
  background: rgba(0, 0, 0, 0.38);
}

.settings-scrim-enter-from,
.settings-scrim-leave-to {
  opacity: 0;
}

.shell {
  display: flex;
  height: 100%;
  min-height: 0;
  isolation: isolate;
  background: var(--bg-chat);
}

.assistant-dialog {
  margin: auto;
  width: min(478px, 100vw - 32px);
  height: min(514px, 100vh - 32px);
  overflow: hidden;
  color: var(--text-1);
  background: var(--material-strong);
}
.assistant-dialog:has(.assistant-naming) {
  width: min(372px, 100vw - 32px);
  height: min(306px, 100vh - 32px);
}
.assistant-dialog::backdrop { background: var(--scrim); }

/* 欢迎页、通讯录资料页等没有标题行，保留原本的 32px 拖动区。 */
.content-drag { position: absolute; inset: 0 var(--window-buttons) auto 0; height: 32px; }
:is(.chat, .cabinet-pane) + .content-drag { display: none; }

/* 栏① 导航 */
.rail {
  flex: 0 0 62px;
  background: var(--rail-bg);
  border-right: 1px solid var(--rail-end);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 34px 0 22px;
  gap: 14px;
  position: relative;
  z-index: 3;
}
.rail.mac { flex-basis: 68px; } /* 给左上角系统窗口按钮留足横向空间。 */
.avatar-wrap {
  position: relative;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  margin-bottom: 9px;
  outline: none;
}
.avatar-wrap::after {
  /* 只在头像已悬停后接通到资料卡的 12px 间隙，避免横向移动时提前收起（决议 #238）。 */
  content: '';
  position: absolute;
  top: -8px;
  left: 38px;
  width: 18px;
  height: 56px;
  pointer-events: none;
}
.avatar-wrap:hover::after {
  pointer-events: auto;
}
.avatar {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  font-weight: 600;
  font-size: 18px;
}
.self-card {
  position: absolute;
  left: 52px;
  top: -8px;
  z-index: 30;
  width: 304px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  color: var(--text-1);
  box-shadow: var(--shadow-float);

  display: flex;
  flex-direction: column;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transform: translateX(-6px) scale(0.985);
  transform-origin: left 28px;
  transition:
    opacity 160ms ease,
    transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
    visibility 0s linear 180ms;
}
.avatar-wrap:hover .self-card {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transform: translateX(0) scale(1);
  transition-delay: 120ms, 120ms, 0s;
}
.self-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 16px 16px 14px;
  border-bottom: 1px solid var(--line);
}
.self-card-avatar {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
}
.self-card-title {
  min-width: 0;
  flex: 1;
}
.self-card-name {
  color: var(--text-1);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-subtitle {
  margin-top: 4px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.3;
}
.self-card-body {
  display: grid;
  gap: 12px;
  padding: 12px 16px 14px;
}
.self-card-network {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--primary-weak);
}
.self-card-network-label {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1;
}
.self-card-ip {
  min-width: 0;
  overflow: hidden;
  color: var(--primary);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-details {
  display: grid;
  gap: 9px;
}
.self-card-detail {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 10px;
  align-items: baseline;
  min-width: 0;
}
.self-card-detail dt {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.35;
}
.self-card-detail dd {
  min-width: 0;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-node {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.2;
}
.self-card-node strong {
  min-width: 0;
  overflow: hidden;
  color: var(--text-2);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-btn {
  position: relative;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 10px;
  appearance: none;
  -webkit-appearance: none;
  outline: none;
  background: transparent;
  color: var(--rail-text);
  cursor: pointer;
  display: grid;
  place-items: center;
  transition: color var(--motion-feedback) ease, background-color var(--motion-feedback) ease;
}
@media (max-height: 500px) {
  .rail { padding-bottom: 10px; gap: 6px; }
  .rail-btn { height: 38px; }
  .avatar-wrap { margin-bottom: 4px; }
}
.rail-btn:focus {
  outline: none;
}
.rail-btn:focus-visible {
  outline: 2px solid var(--rail-focus);
  outline-offset: 2px;
  box-shadow: none;
}
.rail-hint::after {
  content: attr(data-label);
  position: absolute;
  top: 50%;
  left: calc(100% + 10px);
  z-index: 25;
  min-width: max-content;
  max-width: 160px;
  padding: 6px 9px;
  border-radius: 8px;
  background: rgba(32, 43, 59, 0.96);
  color: #fff;
  font-size: 12px;
  line-height: 1.2;
  letter-spacing: 0;
  white-space: nowrap;
  box-shadow: var(--shadow-soft);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    opacity 90ms ease,
    visibility 0s linear 90ms;
}
.rail-hint.show-hint::after, .rail-hint:focus-visible::after {
  opacity: 1;
  visibility: visible;
  transition-delay: 0s;
}
.rail-btn:hover {
  background: var(--rail-hover);
  color: var(--rail-focus);
}
.rail-btn.active,
.rail-btn.active:hover {
  color: var(--rail-active);
}
.rail-btn:active:not(.is-disabled) {
  background: var(--surface-pressed);
}
.rail-btn.is-disabled:not(.scanning) {
  cursor: default;
  opacity: 0.45;
}
.rail-btn.is-disabled:not(.scanning):hover {
  background: transparent;
  color: var(--rail-text);
}
.rail-btn.scanning,
.rail-btn.scanning:hover {
  /* 扫描态不再用方块底/图标旋转，进度改由图标外圈环形表达（决议 #162） */
  background: transparent;
  color: var(--rail-focus);
  opacity: 1;
}
/* 局域网自更新提示入口（决议 #166 第一步） */
.rail-update {
  color: var(--rail-focus);
}
.rail-update.active,
.rail-update:hover {
  background: var(--rail-hover);
}
.rail-dot {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--danger);
  border: 1.5px solid var(--rail-bg);
}
.update-pop {
  position: fixed;
  left: 76px;
  bottom: 16px;
  z-index: 60;
  width: 192px;
  padding: 16px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-float);

  display: flex;
  flex-direction: column;
  gap: 2px;
}
.update-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-3);
}
.update-pop-help {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
}
.update-help-trigger {
  width: 17px;
  height: 17px;
  display: inline-grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: help;
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}
.update-help-trigger:hover,
.update-help-trigger:focus-visible {
  border-color: rgba(var(--primary-rgb), 0.42);
  background: var(--primary-weak);
  color: var(--primary);
  outline: none;
  box-shadow: 0 0 0 2px rgba(var(--primary-rgb), 0.1);
}
.update-help-pop {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 70;
  width: 238px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--text-1);
  color: var(--bg-window);
  box-shadow: 0 8px 24px rgba(29, 45, 68, 0.22);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  text-align: left;
  white-space: normal;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(3px);
  transition:
    opacity 0.14s ease,
    transform 0.14s ease,
    visibility 0.14s ease;
}
.update-pop-help:hover .update-help-pop,
.update-pop-help:focus-within .update-help-pop {
  opacity: 1;
  visibility: visible;
  transform: none;
}
.update-pop-ver {
  font-size: 20px;
  font-weight: 600;
  color: var(--primary);
  line-height: 1.2;
}
.update-pop-from {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-1);
}
.update-pop-cur {
  font-size: 12px;
  color: var(--text-3);
}
.update-pop-hint {
  margin: 8px 0 10px;
  font-size: 12px;
  color: var(--text-2);
  line-height: 1.5;
}
.update-pop-ok {
  width: 100%;
  margin-top: 8px;
}

/* 进度数值注册为可过渡的 typed 属性，让环形进度平滑增长而非跳变（决议 #163） */
@property --scan-p {
  syntax: '<number>';
  inherits: false;
  initial-value: 0;
}
.scan-ring {
  position: absolute;
  inset: 2px;
  border-radius: 50%;
  background: conic-gradient(var(--primary) calc(var(--scan-p, 0) * 1%), var(--line) 0);
  -webkit-mask: radial-gradient(closest-side, transparent 72%, #000 76%);
  mask: radial-gradient(closest-side, transparent 72%, #000 76%);
  opacity: 0;
  transition: opacity 180ms ease; /* 非扫描态：进度值瞬间归零、不倒退 */
  pointer-events: none;
}
.scan-ring.visible {
  opacity: 1;
  transition:
    opacity 180ms ease,
    --scan-p 0.4s linear; /* 扫描中：进度平滑增长 */
}
.spacer {
  flex: 1;
}
@media (prefers-reduced-motion: reduce) {
  .settings-scrim {
    transition: none;
  }
  .rail-hint::after,
  .rail-btn,
  .self-card,
  .scan-ring,
  .scan-ring.visible,
  .new-group {
    transition: none;
  }
}

.capture-toast {
  --notice-offset: -4px;
  position: fixed;
  top: 46px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(620px, calc(100% - 48px));
  padding: 11px 12px 11px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  color: var(--text-1);
  box-shadow: var(--shadow-float);

  font-size: 13px;
  line-height: 1.45;
}
.capture-toast > svg {
  flex: 0 0 auto;
  color: var(--danger);
}
.capture-toast > span {
  min-width: 0;
  flex: 1;
}
/* 栏② 列表 */
.list {
  flex: 0 0 clamp(230px, 26.77vw, 280px);
  min-width: 0;
  background: var(--bg-list);
  border-right: 1px solid var(--line);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  position: relative;
  z-index: 2;
}
.list.finding { width: clamp(264px, 34vw, 352px); flex-basis: clamp(264px, 34vw, 352px); }
.list-home { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.search-box .search :deep(.n-input-wrapper) { min-width: 0; overflow: visible; padding-inline-end: 4px; }
.history-shortcut.tool-wrap { visibility: hidden; }
.search-box:is(:hover, :focus-within) .history-shortcut { visibility: visible; }
.history-shortcut.tool-wrap::after { left: auto; right: 0; transform: none; }
.online-count {
  margin-inline-end: auto;
  display: flex;
  flex-wrap: wrap;
  column-gap: 4px;
  line-height: 18px;
  height: 18px;
  font-size: var(--font-xs);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  white-space: nowrap;
}
.list-heading :deep(.new-group) {
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  padding: 0;
  color: var(--text-2);
}
.list-heading :deep(.new-group:hover) {
  color: var(--primary);
}

/* 栏③ 内容 */
.content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-chat);
  display: grid;
  position: relative;
  z-index: 1;
}
.empty {
  place-self: center;
  text-align: center;
  color: var(--text-3);
  max-width: 420px;
  padding: 32px;
}
.empty > img { margin: 0 auto 20px; }
.empty-actions { margin-top: 24px; display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }
.empty-actions kbd { font: inherit; font-size: 11px; margin-left: 8px; color: var(--text-2); }
.quote {
  font-size: 17px;
  color: var(--text-1);
  line-height: 1.75;
  max-width: 360px;
  margin: 0 auto 8px;
}
.quote-author {
  font-size: 12px;
  color: var(--text-3);
}

/* 全量刷新二次确认（决议 #197）：暖色警示标 + 精简文案（非删除红，提醒「留意代价」） */
.scan-confirm-mask {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--scrim);

  animation: scan-confirm-fade 0.14s ease;
}
.scan-confirm-card {
  width: min(300px, 100%);
  padding: 20px 18px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--shadow-float);
  text-align: center;
  animation: scan-confirm-rise 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}
.scan-confirm-mark {
  width: 48px;
  height: 48px;
  margin: 0 auto 12px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #c48a12;
  background:
    radial-gradient(circle at 50% 42%, rgba(255, 214, 120, 0.35), transparent 62%),
    rgba(196, 138, 18, 0.12);
  box-shadow: inset 0 0 0 1px rgba(196, 138, 18, 0.18);
}
.scan-confirm-card h3 {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
  line-height: 1.3;
}
.scan-confirm-sub {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-2);
}
.scan-confirm-list {
  margin: 12px 0 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 132px;
  overflow-y: auto;
  text-align: left;
}
.scan-confirm-list li {
  display: flex;
  align-items: center;
  min-height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-panel);
  background: var(--bg-list);
}
.scan-confirm-list code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-1);
  letter-spacing: 0.01em;
  background: transparent;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scan-confirm-more {
  justify-content: center;
  background: transparent !important;
  color: var(--text-3);
  font-size: 12px;
  min-height: 22px !important;
  padding: 0 !important;
}
.scan-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
@keyframes scan-confirm-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes scan-confirm-rise {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .scan-confirm-mask,
  .scan-confirm-card {
    animation: none;
  }
}

/* 移除聊天撤回提示（决议 #125）：底部居中浮条，蓝色撤回按钮，尊重 reduced-motion */
.undo-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100% - 48px);
  padding: 10px 12px 10px 16px;
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-float);

  animation: undo-rise var(--motion-enter) var(--ease-out);
}
.undo-text {
  min-width: 0;
  font-size: 13px;
  color: var(--text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.undo-btn {
  flex-shrink: 0;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 150ms ease,
    background 150ms ease,
    transform 90ms ease-out;
}
.undo-btn:hover {
  background: var(--primary);
  color: var(--on-primary);
}
.undo-btn:active {
  transform: scale(0.97);
}
@keyframes undo-rise {
  from {
    opacity: 0;
    transform: translate(-50%, 4px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .undo-toast {
    animation: none;
  }
  .undo-btn {
    transition: none;
  }
  .undo-btn:active {
    transform: none;
  }
}
</style>
