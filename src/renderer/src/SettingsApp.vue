<script setup lang="ts">
import './styles/choices.css'
import { tr, language, applyLanguage } from './utils/i18n'
import { chatEnterHint } from './utils/chat-enter'
import { shortcutLabel } from './utils/shortcut-label'
import { computed, defineAsyncComponent, h, nextTick, onMounted, onUnmounted, ref, watch, type ShallowRef } from 'vue'
import {
  darkTheme,
  dateZhCN,
  dateEnUS,
  enUS,
  NButton,
  NConfigProvider,
  NInput,
  NSelect,
  NSwitch,
  zhCN
} from 'naive-ui'
import {
  DEFAULT_CAPTURE_SHORTCUT,
  DEFAULT_SHOWHIDE_SHORTCUT,
  type AppInfo,
  type AppSettingsPatch,
  type AvatarSourcePick,
  type ConversationView,
  type DataExportOptions,
  type ScanRangeItemView,
  type SettingsView,
  type TransferView
} from '../../shared/ipc'
import { LANGUAGE_OPTIONS } from '../../shared/i18n'
import { DEFAULT_TCP_PORT, DEFAULT_UDP_PORT } from '../../shared/protocol'
import { applyAppearance } from './utils/appearance'
import { adapterLabelParts, adapterOptions } from './utils/adapter-options'
import { DEFAULT_APPEARANCE } from '../../shared/appearance'
import { isImeCompositionKey } from './utils/ime'
import { formatBytes } from './utils/format'
import { filterPersonOption } from './utils/person-filter'
import { useSettingsStorage } from './utils/use-settings-storage'
import { applyPerformanceProfile } from './utils/performance-profile'
import { afterSettingsPaint } from './utils/settings-paint'
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  avatarColorIndex,
  avatarEmojiIndex,
  avatarStyle,
  avatarValue,
  initialAvatarValue,
  isInitialAvatar
} from './utils/avatar'
import AvatarGlyph from './components/AvatarGlyph.vue'
import AvatarCropDialog from './components/AvatarCropDialog.vue'
import AvatarMark from './components/AvatarMark.vue'
import PantryBrandLogo from './components/PantryBrandLogo.vue'
import PantryIcon from './components/PantryIcon.vue'
import DiagnosticsPanel from './components/DiagnosticsPanel.vue'
import SettingsNavIcon from './components/SettingsNavIcon.vue'
import ScanRangeImport from './components/ScanRangeImport.vue'
import WindowControls from './components/WindowControls.vue'
import WindowDragStrip from './components/WindowDragStrip.vue'

import { themeOverrides } from './ui/naive-theme'

const NwtCompatibilitySwitch = defineAsyncComponent(() => import('./components/NwtCompatibilitySwitch.vue'))
const AppearanceSettings = defineAsyncComponent(() => import('./components/AppearanceSettings.vue'))
const AssistantSettings = defineAsyncComponent(() => import('./components/AssistantSettings.vue'))

type Section =
  | 'profile'
  | 'general'
  | 'appearance'
  | 'notify'
  | 'storage'
  | 'assistant'
  | 'network'
  | 'shortcuts'
  | 'about'

const sections = computed<Array<{ id: Section; icon: string; label: string }>>(() => ([
  {
    id: 'profile',
    icon: 'settings-profile',
    label: tr('账号资料')
  },
  {
    id: 'general',
    icon: 'settings-general',
    label: tr('通用')
  },
  {
    id: 'appearance',
    icon: 'settings-appearance',
    label: tr('外观')
  },
  {
    id: 'notify',
    icon: 'settings-notify',
    label: tr('通知')
  },
  {
    id: 'storage',
    icon: 'settings-storage',
    label: tr('聊天与文件')
  },
  {
    id: 'assistant',
    icon: 'settings-assistant',
    label: tr('个人助手')
  },
  {
    id: 'network',
    icon: 'settings-network',
    label: tr('网络')
  },
  {
    id: 'shortcuts',
    icon: 'settings-shortcuts',
    label: tr('快捷键')
  },
  {
    id: 'about',
    icon: 'settings-about',
    label: tr('关于')
  }
]))

const props = defineProps<{ snapshot: ShallowRef<SettingsView> }>()
const section = ref<Section>(location.hash === '#/settings/network' ? 'network'
  : location.hash === '#/settings/assistant' ? 'assistant' : 'profile')
const body = ref<HTMLElement | null>(null)
watch(section, () => {
  if (body.value) body.value.scrollTop = 0
}, { flush: 'post' })

function navigateSection(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
      isImeCompositionKey(event, false) || !(event.currentTarget instanceof HTMLElement)) return
  const items = sections.value
  const index = items.findIndex(item => item.id === section.value)
  let next: number
  switch (event.key) {
    case 'ArrowDown': next = (index + 1) % items.length; break
    case 'ArrowUp': next = (index + items.length - 1) % items.length; break
    case 'Home': next = 0; break
    case 'End': next = items.length - 1; break
    default: return
  }
  event.preventDefault()
  section.value = items[next].id
  event.currentTarget.querySelectorAll('button')[next]?.focus()
}

const compatHeading = ref<HTMLElement | null>(null)
const settings = ref<SettingsView | null>(null)
const info = ref<AppInfo | null>(null)
// 关于页「更多信息」折叠（决议 #90）：默认收起开发者向运行时信息
const showAboutDetails = ref(false)

// 检测内网更新（决议 #167/#168/#170/#171/#172/#173）：主动查同平台更高版本在线源，并可发起索包请求。
type UpdateCheckKind = 'idle' | 'checking' | 'found' | 'requesting' | 'requested' | 'none' | 'error'
const checkingUpdate = ref(false)
const requestingUpdate = ref(false)
const updateCheckKind = ref<UpdateCheckKind>('idle')
const updateCheckMsg = ref('')
const updateHelpText = computed(() => (tr('只从已发现的在线同事中查找同平台更新源，不访问外网；同步更新只发起内网索包，不会静默安装。')))
const updateActionBusy = computed(() => checkingUpdate.value || requestingUpdate.value)
const updateCheckSummary = computed(() => {
  if (updateCheckKind.value === 'checking') return tr('正在检测')
  if (updateCheckKind.value === 'found') return tr('有新版')
  if (updateCheckKind.value === 'requesting') return tr('正在请求')
  if (updateCheckKind.value === 'requested') return tr('请求已发出')
  if (updateCheckKind.value === 'none') return tr('未发现可用的内网更新源')
  if (updateCheckKind.value === 'error') return tr('检测失败')
  return tr('未检查')
})
async function checkForUpdate(): Promise<void> {
  if (updateActionBusy.value) return
  checkingUpdate.value = true
  updateCheckKind.value = 'checking'
  updateCheckMsg.value = ''
  try {
    const result = await window.pantry.checkUpdate()
    if (result) {
      updateCheckKind.value = 'found'
      updateCheckMsg.value = tr('v{0}，来自 {1}。', { 0: result.version, 1: result.fromName })
    } else {
      updateCheckKind.value = 'none'
      updateCheckMsg.value = ''
    }
  } catch {
    updateCheckKind.value = 'error'
    updateCheckMsg.value = tr('检测失败，请稍后重试。')
  } finally {
    checkingUpdate.value = false
  }
}
async function requestDetectedUpdate(): Promise<void> {
  if (updateActionBusy.value) return
  requestingUpdate.value = true
  updateCheckKind.value = 'requesting'
  updateCheckMsg.value = ''
  try {
    const ok = await window.pantry.requestUpdate()
    if (ok) {
      updateCheckKind.value = 'requested'
      updateCheckMsg.value = ''
    } else {
      updateCheckKind.value = 'error'
      updateCheckMsg.value = tr('请求未送达，请稍后重试。')
    }
  } catch {
    updateCheckKind.value = 'error'
    updateCheckMsg.value = tr('请求更新失败，请稍后重试。')
  } finally {
    requestingUpdate.value = false
  }
}
const updateActionIcon = computed(() => {
  if (updateActionBusy.value) return 'loader'
  return updateCheckKind.value === 'found' ? 'check' : 'refresh'
})
const updateActionLabel = computed(() => {
  if (checkingUpdate.value) return tr('检测中')
  if (requestingUpdate.value) return tr('请求中')
  if (updateCheckKind.value === 'found') return tr('同步更新')
  return tr('检测内网更新')
})
function runUpdateAction(): void {
  if (updateCheckKind.value === 'found') {
    void requestDetectedUpdate()
    return
  }
  void checkForUpdate()
}

// 我的资料表单
const nick = ref('')
const company = ref('')
const dept = ref('')
const team = ref('')
const avatar = ref(-1)
const avatarHash = ref('')
type AvatarMode = 'animal' | 'initial' | 'custom'
const avatarMode = ref<AvatarMode>('initial')
const avatarSource = ref<Extract<AvatarSourcePick, { ok: true }> | null>(null)
const avatarSaving = ref(false)
const avatarError = ref('')
const fileDir = ref('')
// 网络表单
const adapters = computed(() => settings.value && adapterOptions(settings.value))
const adapterBusy = ref(false)
function AdapterLabel({ label }: { label: string }) {
  const [start, end] = adapterLabelParts(label)
  return h('span', { class: 'adapter-label', title: label }, [
    h('span', { class: 'truncate' }, start), h('span', end)
  ])
}
const newPeer = ref('')
const newCidr = ref('')
const scanTip = ref('')
const confirmingCidr = ref<string | null>(null)
const { storageState, loadStorage, transfers, conversations, contactNames, groupNames } =
  useSettingsStorage(() => section.value === 'storage')
const backupNotice = ref('')
const backupError = ref(false)
const backupBusy = ref(false)
const exportDisabled = computed(() => backupBusy.value || storageState.value !== 'ready')
const importDisabled = computed(() => backupBusy.value || storageState.value === 'loading')
const resetDialog = ref<HTMLDialogElement | null>(null)
const exportConvId = ref('')
const exportFrom = ref('')
const exportTo = ref('')
// 高级表单
const udpPortInput = ref('')
const tcpPortInput = ref('')
type PortField = 'udp' | 'tcp'
const pendingPortEdit = ref<PortField | null>(null)
const unlockedPort = ref<PortField | null>(null)
const udpPortElement = ref<HTMLInputElement | null>(null)
const tcpPortElement = ref<HTMLInputElement | null>(null)
const portWarningDialog = ref<HTMLElement | null>(null)
const pendingPortLabel = computed(() => (pendingPortEdit.value === 'udp' ? 'UDP' : 'TCP'))
// 快捷键表单
const captureShortcut = ref('')
const showHideShortcut = ref('')
let cancelReady: (() => void) | undefined
let stopOpenNetworkSettings: (() => void) | null = null
const selectedAvatarEmoji = computed(() => avatarEmojiIndex(avatar.value))
const selectedAvatarColor = computed(() => avatarColorIndex(avatar.value, nick.value || tr('茶')))
const avatarSummary = computed(() => {
  if (avatarHash.value) return tr('自定义头像')
  const colorName = tr(AVATAR_COLORS[selectedAvatarColor.value]?.name ?? '')
  return isInitialAvatar(avatar.value)
    ? tr('昵称首字 · {0}', { 0: colorName })
    : tr('动物表情 · {0}', { 0: colorName })
})
const currentSection = computed(() => sections.value.find((item) => item.id === section.value) ?? sections.value[0])
const isMacPlatform = computed(() => info.value?.platform === 'darwin')
const modifiedSendKeyLabel = computed(() =>
  isMacPlatform.value ? tr('Command + Enter 发送') : tr('Control + Enter 发送')
)
const activeNotice = computed(() => (section.value === 'network' ? scanTip.value : ''))
const hasManualPeers = computed(() => (settings.value?.manualPeers.length ?? 0) > 0)
const hasScanRanges = computed(() => (settings.value?.scanRangeItems.length ?? 0) > 0)
const hasTransfers = computed(() => transfers.value.length > 0)
const naiveTheme = computed(() => (settings.value?.theme === 'dark' ? darkTheme : null))
const naiveThemeOverrides = computed(() => themeOverrides(settings.value?.theme, settings.value?.accentColor))
const languageOptions = [...LANGUAGE_OPTIONS]
const soundOptions = computed(() => ([
  { label: tr('关闭提示音'), value: 'none' },
  { label: tr('水滴'), value: 'drop' },
  { label: tr('木鱼'), value: 'wood' },
  { label: tr('叮咚'), value: 'ding' }
]))
const conversationOptions = computed(() => [
  { label: tr('全部会话'), value: '' },
  ...conversations.value.map((conv) => ({
    label: convLabel(conv),
    value: conv.id,
    personNames: conv.type === 'single' ? contactNames.value[conv.peerId] : undefined
  }))
])

async function navigateNetworkSettings(): Promise<void> {
  section.value = 'network'
  await nextTick()
  compatHeading.value?.focus({ preventScroll: true })
  compatHeading.value?.scrollIntoView({ block: 'nearest' })
}

// 首次渲染前同步表单和外观。之后切换语言时保留未提交的输入。
watch(props.snapshot, (s) => {
  if (settings.value && settings.value.language !== s.language) {
    settings.value = s
    applyAppearance(s)
  } else syncForm(s)
}, { immediate: true })

onMounted(async () => {
  stopOpenNetworkSettings = window.pantry.onOpenNetworkSettings(() => void navigateNetworkSettings())
  info.value = await window.pantry.getAppInfo()
  applyPerformanceProfile(info.value)
  if (location.hash === '#/settings/network') await navigateNetworkSettings()
  await nextTick()
  cancelReady = afterSettingsPaint(() => window.pantry.settingsReady())
})

onUnmounted(() => {
  cancelReady?.()
  stopOpenNetworkSettings?.()
  if (toastTimer) clearTimeout(toastTimer)
})

async function reload(): Promise<void> {
  const s = await window.pantry.getSettings()
  syncForm(s)
}

function syncForm(s: SettingsView): void {
  const keepPendingCustomMode =
    avatarMode.value === 'custom' &&
    !avatarHash.value &&
    avatar.value === s.avatar &&
    !s.avatarHash
  settings.value = s
  nick.value = s.nick
  company.value = s.company
  dept.value = s.dept
  team.value = s.team
  avatar.value = s.avatar
  avatarHash.value = s.avatarHash
  if (!keepPendingCustomMode) {
    avatarMode.value = s.avatarHash ? 'custom' : isInitialAvatar(s.avatar) ? 'initial' : 'animal'
  }
  fileDir.value = s.fileDir
  udpPortInput.value = String(s.udpPort)
  tcpPortInput.value = String(s.tcpPort)
  captureShortcut.value = s.captureShortcut
  showHideShortcut.value = s.showHideShortcut
  applyAppearance(s)
}

// 「设置已保存」浮层 toast（决议 #151）：失焦 / 调整即时保存后，底部居中胶囊淡入，停留约 1.8s 后淡出
type FeedbackTarget = 'window' | 'adapter' | 'adapter-error'
const toast = ref<{ text: string; target: FeedbackTarget }>()
let toastTimer: ReturnType<typeof setTimeout> | null = null
function flashSaved(text = tr('设置已保存'), target: FeedbackTarget = 'window'): void {
  toast.value = { text, target }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = undefined), 1800)
}

// 关于页源码链接（决议 #90）：交系统浏览器打开，非 app 内加载远程内容，不违反纯内网红线
async function openUrl(url: string): Promise<void> {
  await window.pantry.openUrl(url)
}

async function changeLanguage(value: SettingsView['language']): Promise<void> {
  try {
    const next = await window.pantry.saveAppSettings({ language: value })
    await applyLanguage(next.language)
    settings.value = next
    flashSaved()
  } catch {
    flashSaved(tr('切换语言失败，请重试'))
  }
}

async function saveApp(patch: AppSettingsPatch, tip = tr('已保存')): Promise<void> {
  const next = await window.pantry.saveAppSettings(patch)
  syncForm(next)
  flashSaved(tip)
}

function profileDirty(): boolean {
  const s = settings.value
  if (!s) return false
  return (
    nick.value.trim() !== s.nick ||
    company.value.trim() !== s.company ||
    dept.value.trim() !== s.dept ||
    team.value.trim() !== s.team ||
    avatar.value !== s.avatar ||
    avatarHash.value !== s.avatarHash ||
    fileDir.value !== s.fileDir
  )
}

// 资料失焦 / 头像点击 / 改目录后即时保存（决议 #151）：昵称必填，空则复原并提示；无改动则跳过、不弹窗
async function autoSaveProfile(): Promise<void> {
  if (!nick.value.trim()) {
    if (settings.value) nick.value = settings.value.nick
    flashSaved(tr('昵称不能为空'))
    return
  }
  if (!profileDirty()) return
  settings.value = await window.pantry.saveProfile({
    nick: nick.value.trim(),
    company: company.value.trim(),
    dept: dept.value.trim(),
    team: team.value.trim(),
    avatar: avatar.value,
    avatarHash: avatarHash.value,
    fileDir: fileDir.value
  })
  if (settings.value) syncForm(settings.value)
  flashSaved(tr('设置已保存'))
}

function chooseInitialAvatar(): void {
  avatarMode.value = 'initial'
  avatarHash.value = ''
  avatar.value = initialAvatarValue(selectedAvatarColor.value)
  void autoSaveProfile()
}

function chooseAvatarEmoji(index: number): void {
  avatarMode.value = 'animal'
  avatarHash.value = ''
  avatar.value = avatarValue(index, selectedAvatarColor.value)
  void autoSaveProfile()
}

function chooseAvatarColor(index: number): void {
  avatarHash.value = ''
  avatar.value =
    avatarMode.value === 'initial'
      ? initialAvatarValue(index)
      : avatarValue(selectedAvatarEmoji.value >= 0 ? selectedAvatarEmoji.value : 0, index)
  void autoSaveProfile()
}

function selectCustomAvatarMode(): void {
  avatarMode.value = 'custom'
  avatarError.value = ''
}

async function pickCustomAvatar(): Promise<void> {
  if (avatarSaving.value) return
  const source = await window.pantry.pickAvatarSource()
  if (!source) return
  if (!source.ok) {
    flashSaved(source.error)
    return
  }
  avatarError.value = ''
  avatarSource.value = source
}

async function applyCustomAvatar(bytes: ArrayBuffer): Promise<void> {
  if (avatarSaving.value) return
  avatarSaving.value = true
  avatarError.value = ''
  try {
    const next = await window.pantry.setProfileAvatar({ kind: 'custom', bytes })
    syncForm(next)
    avatarSource.value = null
    flashSaved(tr('头像已更新'))
  } catch {
    avatarError.value = tr('保存头像失败，请稍后重试')
  } finally {
    avatarSaving.value = false
  }
}

function avatarOptionStyle(index: number): { backgroundColor: string; color: string } {
  return avatarStyle(avatarValue(index, selectedAvatarColor.value), nick.value || tr('茶'))
}

async function pickFileDir(): Promise<void> {
  const dir = await window.pantry.pickDirectory()
  if (dir) {
    fileDir.value = dir
    await autoSaveProfile()
  }
}

async function toggleNotifications(value: boolean): Promise<void> {
  await saveApp({ notifications: value })
}

async function toggleHideOnCapture(value: boolean): Promise<void> {
  await saveApp({ hideOnCapture: value })
}

async function toggleAutoLaunch(value: boolean): Promise<void> {
  await saveApp({ autoLaunch: value })
}

async function toggleCloseToTray(value: boolean): Promise<void> {
  await saveApp({ closeToTray: value })
}

async function toggleMessagePreview(value: boolean): Promise<void> {
  await saveApp({ showMessagePreview: value })
}

async function toggleDirectFileReceive(value: boolean): Promise<void> {
  await saveApp({ allowDirectFileSend: value })
}

function openCabinet(): void {
  void window.pantry.openCabinet()
}

async function changeSound(value: string | number | null): Promise<void> {
  if (value === 'none' || value === 'drop' || value === 'wood' || value === 'ding') {
    await saveApp({ sound: value })
  }
}

async function changeSendKey(value: 'enter' | 'ctrlEnter'): Promise<void> {
  await saveApp({ sendKey: value })
}

async function changeAdapter(value: string): Promise<void> {
  const selected = adapters.value?.options.find(option => option.value === value)
  if (!selected || selected.disabled) return
  const { preferredAdapter, preferredLocalIp } = selected
  await updateNetwork({ preferredAdapter, preferredLocalIp })
}

async function updateNetwork(patch?: Pick<AppSettingsPatch, 'preferredAdapter' | 'preferredLocalIp' | 'shareMac'>): Promise<void> {
  if (adapterBusy.value) return
  adapterBusy.value = true
  try {
    const next = patch ? await window.pantry.saveAppSettings(patch) : await window.pantry.getSettings()
    settings.value = next
    if (!patch) return
    if (patch.preferredAdapter !== undefined &&
        (patch.preferredAdapter !== next.preferredAdapter || patch.preferredLocalIp !== next.preferredLocalIp)) {
      flashSaved(tr('网卡已变化，请重新选择。'), 'adapter-error')
    } else if (patch.shareMac !== undefined && patch.shareMac !== next.shareMac) {
      flashSaved(tr('设置保存失败，请重试。'), 'adapter-error')
    } else {
      flashSaved(tr('设置已保存'), 'adapter')
    }
  } catch {
    flashSaved(tr('网络设置更新失败，请重试。'), 'adapter-error')
  } finally {
    adapterBusy.value = false
  }
}

async function resetAppSettings(): Promise<void> {
  resetDialog.value?.close()
  await saveApp(
    {
      notifications: true,
      preferredAdapter: '',
      preferredLocalIp: '',
      shareMac: false,
      manualPeers: [],
      scanRanges: [],
      udpPort: DEFAULT_UDP_PORT,
      tcpPort: DEFAULT_TCP_PORT,
      hideOnCapture: true,
      autoLaunch: true,
      closeToTray: true,
      ...DEFAULT_APPEARANCE,
      showMessagePreview: true,
      allowDirectFileSend: true,
      sound: 'none',
      sendKey: 'enter',
      captureShortcut: DEFAULT_CAPTURE_SHORTCUT,
      showHideShortcut: DEFAULT_SHOWHIDE_SHORTCUT
    },
    tr('应用设置已重置')
  )
}

async function saveShortcuts(): Promise<void> {
  await saveApp(
    {
      captureShortcut: captureShortcut.value.trim(),
      showHideShortcut: showHideShortcut.value.trim()
    },
    tr('快捷键已保存')
  )
}

// 快捷键录制框失焦即保存（决议 #151）：清录制态，组合键有变才写入
async function onShortcutBlur(): Promise<void> {
  recordingShortcut.value = null
  const s = settings.value
  if (!s) return
  if (
    captureShortcut.value.trim() === s.captureShortcut &&
    showHideShortcut.value.trim() === s.showHideShortcut
  ) {
    return
  }
  await saveShortcuts()
}

async function resetShortcuts(): Promise<void> {
  captureShortcut.value = DEFAULT_CAPTURE_SHORTCUT
  showHideShortcut.value = DEFAULT_SHOWHIDE_SHORTCUT
  await saveApp(
    {
      captureShortcut: DEFAULT_CAPTURE_SHORTCUT,
      showHideShortcut: DEFAULT_SHOWHIDE_SHORTCUT
    },
    tr('已恢复默认快捷键')
  )
}

// ---- 录制式快捷键输入（决议 #57）：聚焦后直接按组合键，Esc/退格清空 = 禁用 ----

const recordingShortcut = ref<'capture' | 'showHide' | null>(null)

/** e.code → Electron accelerator 主键名；仅收常用且 normalizeShortcut 白名单内的键 */
function mainKeyOf(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const map: Record<string, string> = {
    Space: 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Minus: '-'
  }
  return map[code] ?? null
}

function onShortcutKeydown(event: KeyboardEvent, target: 'capture' | 'showHide'): void {
  event.preventDefault()
  event.stopPropagation()
  const model = target === 'capture' ? captureShortcut : showHideShortcut
  if (event.key === 'Escape' || event.key === 'Backspace' || event.key === 'Delete') {
    model.value = ''
    return
  }
  const mods: string[] = []
  if (event.ctrlKey || event.metaKey) mods.push('CommandOrControl')
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  const key = mainKeyOf(event.code)
  // 全局快捷键必须带修饰键，避免吞掉普通按键
  if (!key || mods.length === 0) return
  model.value = [...mods, key].join('+')
}

// 端口框失焦即保存（决议 #151）：无改动跳过；无效值复原并提示
async function autoSavePorts(): Promise<void> {
  const s = settings.value
  if (!s) return
  if (udpPortInput.value === String(s.udpPort) && tcpPortInput.value === String(s.tcpPort)) return
  const udpPort = parsePort(udpPortInput.value)
  const tcpPort = parsePort(tcpPortInput.value)
  if (!udpPort || !tcpPort) {
    udpPortInput.value = String(s.udpPort)
    tcpPortInput.value = String(s.tcpPort)
    flashSaved(tr('端口需为 1-65535'))
    return
  }
  await saveApp({ udpPort, tcpPort }, tr('端口已保存，重启后生效'))
}

function parsePort(value: string): number | null {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
}

function requestPortEdit(field: PortField, event: FocusEvent): void {
  if (unlockedPort.value === field || pendingPortEdit.value === field) return
  if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.blur()
  pendingPortEdit.value = field
  void nextTick(() => {
    const cancelButton = portWarningDialog.value?.querySelector<HTMLButtonElement>(
      '.port-warning-actions button'
    )
    cancelButton?.focus()
  })
}

function cancelPortEdit(): void {
  pendingPortEdit.value = null
}

function confirmPortEdit(): void {
  const field = pendingPortEdit.value
  if (!field) return
  pendingPortEdit.value = null
  unlockedPort.value = field
  void nextTick(() => {
    const target = field === 'udp' ? udpPortElement.value : tcpPortElement.value
    target?.focus()
    target?.select()
  })
}

async function finishPortEdit(field: PortField): Promise<void> {
  if (unlockedPort.value !== field) return
  unlockedPort.value = null
  await autoSavePorts()
}

async function exportData(format: 'backup' | 'html' | 'txt'): Promise<void> {
  if (exportDisabled.value) return
  backupNotice.value = ''
  backupError.value = false
  if (exportFrom.value && exportTo.value && exportFrom.value > exportTo.value) {
    backupError.value = true
    backupNotice.value = tr('结束日期应在开始日期当天或之后。')
    return
  }
  backupBusy.value = true
  try {
    const path = await window.pantry.exportData(format, exportOptions())
    backupNotice.value = path ? tr('已导出') : tr('导出已取消')
  } catch (error) {
    backupError.value = true
    const reason = String(error)
    if (reason.includes('backup-storage-unavailable')) backupNotice.value = tr('本机聊天数据库不可用，请检查存储状态。')
    else if (reason.includes('backup-source-changed')) backupNotice.value = tr('备份中的媒体文件已变化或无法读取，请检查后重新导出。')
    else if (reason.includes('backup-target-conflict')) backupNotice.value = tr('不能覆盖源文件或数据库，请选择其他保存位置。')
    else if (reason.includes('zip-too-large') || reason.includes('zip-too-many-entries')) {
      backupNotice.value = tr('备份超出大小或文件数量限制，请按日期或会话分批导出。')
    } else backupNotice.value = tr('导出失败，请选择可写入的位置后重试。')
  } finally {
    backupBusy.value = false
  }
}

function exportOptions(): DataExportOptions | undefined {
  const out: DataExportOptions = {}
  if (exportConvId.value) out.convId = exportConvId.value
  const from = dateStart(exportFrom.value)
  const to = dateEnd(exportTo.value)
  if (from !== null) out.fromTs = from
  if (to !== null) out.toTs = to
  return Object.keys(out).length > 0 ? out : undefined
}

function dateStart(value: string): number | null {
  if (!value) return null
  const ts = new Date(`${value}T00:00:00`).getTime()
  return Number.isFinite(ts) ? ts : null
}

function dateEnd(value: string): number | null {
  if (!value) return null
  const ts = new Date(`${value}T23:59:59.999`).getTime()
  return Number.isFinite(ts) ? ts : null
}

function convLabel(conv: ConversationView): string {
  const prefix = conv.type === 'group' ? tr('讨论组') : tr('单聊')
  const name = conv.type === 'group' ? groupNames.value[conv.peerId] : contactNames.value[conv.peerId]?.[0]
  return `${name || prefix + ' ' + conv.peerId.slice(0, 8)}${conv.preview ? ` · ${conv.preview.slice(0, 18)}` : ''}`
}

async function importData(): Promise<void> {
  if (importDisabled.value) return
  backupBusy.value = true
  backupError.value = false
  backupNotice.value = ''
  try {
    const result = await window.pantry.importData()
    backupNotice.value = result ? tr('已导入 {0} 条，跳过 {1} 条', { 0: result.imported, 1: result.skipped }) : tr('导入已取消')
    if (result) await Promise.all([reload(), loadStorage()])
  } catch (error) {
    backupError.value = true
    const reason = String(error)
    if (reason.includes('backup-storage-unavailable')) backupNotice.value = tr('本机聊天数据库不可用，请检查存储状态。')
    else if (reason.includes('backup-corrupt')) backupNotice.value = tr('备份校验失败，未导入任何内容。请重新复制或导出备份。')
    else if (reason.includes('backup-storage-full')) backupNotice.value = tr('本机存储空间不足，请腾出空间后重试。')
    else if (reason.includes('backup-permission-denied')) backupNotice.value = tr('权限不足，请检查备份文件及本机存储目录的访问权限。')
    else backupNotice.value = tr('备份文件无法读取，请重新选择或重新导出。')
  } finally {
    backupBusy.value = false
  }
}

async function revealTransfer(transferId: string): Promise<void> {
  await window.pantry.revealTransfer(transferId)
}

function transferStatusLabel(view: TransferView): string {
  const map: Record<TransferView['status'], string> = {
    offering: tr('等待'),
    accepted: tr('传输中'),
    done: tr('完成'),
    declined: tr('已拒收'),
    canceled: tr('已取消'),
    failed: tr('失败'),
    expired: view.direction === 'out' ? tr('发送已到期') : tr('文件已过期')
  }
  return map[view.status]
}

function transferMeta(view: TransferView): string {
  const size = formatBytes(view.totalSize)
  const done = formatBytes(view.bytesDone)
  return view.status === 'accepted' ? `${done} / ${size}` : size
}

function scanRangeSourceLabel(item: ScanRangeItemView): string {
  if (item.source === 'self') return tr('本机')
  const name = item.sourceName?.trim() || tr('同事')
  return tr('来自 {0}', { 0: name })
}

async function addPeer(): Promise<void> {
  const addr = newPeer.value.trim()
  if (!addr) return
  const ok = await window.pantry.addManualPeer(addr)
  if (ok) {
    newPeer.value = ''
    await reload()
    flashSaved(tr('已添加并探测'))
  } else {
    flashSaved(tr('地址格式不对（ip 或 ip:端口）'))
  }
}

async function removePeer(addr: string): Promise<void> {
  if (!settings.value) return
  await saveApp({
    manualPeers: settings.value.manualPeers.filter((p) => p !== addr)
  })
}

async function addRange(): Promise<void> {
  const cidr = newCidr.value.trim()
  if (!cidr || !settings.value) return
  const count = await window.pantry.scanRange(cidr)
  if (count < 0) {
    scanTip.value = tr('网段不合法（如 10.1.2.0/24，最大 /22）')
    return
  }
  scanTip.value = tr('已向 {0} 个地址发出探测，在线的会出现在通讯录', { 0: count })
  if (!settings.value.scanRanges.includes(cidr)) {
    await saveApp({
      scanRanges: [...settings.value.scanRanges, cidr]
    })
  }
  newCidr.value = ''
}

async function rescan(cidr: string): Promise<void> {
  const count = await window.pantry.scanRange(cidr)
  scanTip.value =
    count >= 0 ? tr('已向 {0} 个地址发出探测，新上线的同事稍后计入在线数', { 0: count }) : tr('网段不合法')
  // 探测/应答异步滞后，延迟重拉设置以更新在线数（决议 #160）
  if (count >= 0) setTimeout(() => void reload(), 2500)
}

async function removeRange(cidr: string): Promise<void> {
  if (!settings.value) return
  await saveApp({
    scanRanges: settings.value.scanRanges.filter((r) => r !== cidr)
  })
}

// 删除二次确认（决议 #160）：点 ✕ 进确认态，点「删除」才真正移除
async function confirmRemove(cidr: string): Promise<void> {
  confirmingCidr.value = null
  await removeRange(cidr)
}
</script>

<template>
  <NConfigProvider
    :theme="naiveTheme"
    :theme-overrides="naiveThemeOverrides"
    :locale="language === 'en' ? enUS : zhCN"
    :date-locale="language === 'en' ? dateEnUS : dateZhCN"
  >
    <div class="settings">
    <!-- 沉浸式无标题栏（决议 #49/#52）：顶部拖拽带；设置窗 Win/Linux 仅自绘关闭按钮 -->
    <WindowDragStrip />
    <WindowControls buttons="close" />
    <aside class="sidebar">
      <header class="sidebar-heading">
        <h2 class="pane-title">{{ tr('设置') }}</h2>
      </header>
      <nav class="nav" :aria-label="tr('设置分组')" @keydown="navigateSection">
        <button
          v-for="item in sections"
          :key="item.id"
          :title="item.label"
          :aria-label="item.label"
          :tabindex="section === item.id ? 0 : -1"
          :aria-current="section === item.id ? 'page' : undefined"
          :class="{ on: section === item.id }"
          @click="section = item.id"
        >
          <SettingsNavIcon class="nav-icon" :name="item.icon" :size="20" />
          <span>{{ item.label }}</span>
        </button>
      </nav>
    </aside>

    <main ref="body" class="body">
      <header v-if="section !== 'assistant'" class="page-head">
        <h1 class="pane-title">{{ currentSection.label }}</h1>
        <span v-if="section === 'profile'" id="profile-hint">{{ tr('同事可在通讯录中查看') }}</span>
        <span v-else-if="activeNotice" class="notice">{{ activeNotice }}</span>
      </header>

      <div v-if="!settings" class="empty-panel">{{ tr('正在读取设置...') }}</div>

      <template v-else>
        <section v-if="section === 'profile'" class="page-section">
          <div class="panel">
            <!-- 头像编辑器（决议 #50/#245）：三种模式按需展示动物、色板或上传入口 -->
            <div class="avatar-editor">
              <AvatarMark
                class="avatar-preview"
                role="img"
                :aria-label="avatarSummary"
                :title="avatarSummary"
                :avatar="avatar"
                :avatar-hash="avatarHash"
                :name="nick || tr('茶')"
              />
              <div
                class="choice-group avatar-mode"
                role="radiogroup"
                :aria-label="tr('头像样式')"
              >
                <button
                  type="button"
                  role="radio"
                  :aria-checked="avatarMode === 'animal'"
                  @click="chooseAvatarEmoji(selectedAvatarEmoji >= 0 ? selectedAvatarEmoji : 0)"
                >{{ tr('动物表情') }}</button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="avatarMode === 'initial'"
                  @click="chooseInitialAvatar"
                >{{ tr('昵称首字') }}</button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="avatarMode === 'custom'"
                  @click="selectCustomAvatarMode"
                >{{ tr('自定义头像') }}</button>
              </div>
              <template v-if="avatarMode !== 'custom'">
                <div v-if="avatarMode === 'animal'" class="avatar-grid" role="group" :aria-label="tr('精选动物表情')">
                  <button
                    v-for="(_, idx) in AVATAR_EMOJIS"
                    :key="idx"
                    type="button"
                    class="avatar-choice"
                    :aria-pressed="selectedAvatarEmoji === idx"
                    :style="avatarOptionStyle(idx)"
                    :aria-label="tr('动物表情 {0}', { 0: idx + 1 })"
                    @click="chooseAvatarEmoji(idx)"
                  >
                    <AvatarGlyph :index="idx" />
                  </button>
                </div>
                <div class="avatar-colors" role="group" :aria-label="tr('头像背景颜色')">
                  <button
                    v-for="(color, idx) in AVATAR_COLORS"
                    :key="color.name"
                    type="button"
                    class="color-choice"
                    :aria-pressed="selectedAvatarColor === idx"
                    :style="{ backgroundColor: color.bg, color: color.fg }"
                    :title="tr(color.name)"
                    :aria-label="tr('头像背景颜色：{0}', { 0: tr(color.name) })"
                    @click="chooseAvatarColor(idx)"
                  >
                    <PantryIcon v-if="selectedAvatarColor === idx" name="check" :size="16" />
                  </button>
                </div>
              </template>
              <div v-else class="avatar-picture-actions">
                <button type="button" :disabled="avatarSaving" @click="pickCustomAvatar">{{ tr('上传图片') }}</button>
                <p>{{ tr('图片仅在局域网内按需同步。') }}</p>
              </div>
            </div>
            <div class="field-grid profile-fields">
              <label class="field">
                <span>{{ tr('昵称') }} <b aria-hidden="true">*</b></span>
                <NInput
                  v-model:value="nick"
                  size="small"
                  :input-props="{ 'aria-required': true, 'aria-describedby': 'profile-hint' }"
                  maxlength="32"
                  :placeholder="tr('请输入昵称')"
                  @blur="autoSaveProfile"
                />
              </label>
              <label class="field">
                <span>{{ tr('公司') }}</span>
                <NInput
                  v-model:value="company"
                  size="small"
                  maxlength="32"
                  :placeholder="tr('选填')"
                  @blur="autoSaveProfile"
                />
              </label>
              <label class="field">
                <span>{{ tr('部门') }}</span>
                <NInput
                  v-model:value="dept"
                  size="small"
                  maxlength="32"
                  :placeholder="tr('选填')"
                  @blur="autoSaveProfile"
                />
              </label>
              <label class="field">
                <span>{{ tr('团队') }}</span>
                <NInput
                  v-model:value="team"
                  size="small"
                  maxlength="32"
                  :placeholder="tr('选填')"
                  @blur="autoSaveProfile"
                />
              </label>
            </div>
          </div>
        </section>

        <section v-else-if="section === 'general'" class="page-section">
          <div class="panel">
            <div class="setting-line">
              <strong>{{ tr('开机自启') }}</strong>
              <NSwitch :aria-label="tr('开机自启')" :value="settings.autoLaunch" @update:value="toggleAutoLaunch" />
            </div>
            <div class="setting-line has-help">
              <strong>{{ tr('关闭到托盘') }}</strong>
              <NSwitch
                :aria-label="tr('关闭到托盘')"
                aria-describedby="tray-help"
                :value="settings.closeToTray"
                @update:value="toggleCloseToTray"
              />
              <span id="tray-help" class="help-pop" role="tooltip">{{ tr('点关闭按钮时保持在线，仍可接收消息。') }}</span>
            </div>
            <div class="setting-line">
              <strong>语言 / Language</strong>
              <NSelect class="language-select" size="small" :value="settings.language" :options="languageOptions"
                aria-label="语言 / Language" @update:value="changeLanguage" />
            </div>
          </div>
          <div class="button-row">
            <NButton secondary @click="resetDialog?.showModal()">{{ tr('恢复默认设置…') }}</NButton>
            <dialog ref="resetDialog" class="reset-dialog" :aria-label="tr('重置应用设置')">
              <h2>{{ tr('重置应用设置') }}</h2>
              <p>{{ tr('将清除 {0} 个手动节点和 {1} 个扫描网段，恢复自动选择网卡和默认端口，关闭 MAC 公开，并重新允许同事直接发送文件。', { 0: settings.manualPeers.length, 1: settings.scanRangeItems.length }) }}</p>
              <p>{{ tr('外观、通知、启动与关闭行为、发送键和快捷键也会恢复默认。') }}</p>
              <div class="button-row">
                <button type="button" autofocus @click="resetDialog?.close()">{{ tr('取消') }}</button>
                <button type="button" @click="resetAppSettings">{{ tr('确认重置') }}</button>
              </div>
            </dialog>
          </div>
        </section>

        <AppearanceSettings v-else-if="section === 'appearance'" :settings="settings" @save="saveApp" />

        <section v-else-if="section === 'notify'" class="page-section">
          <div class="panel">
            <div class="setting-line has-help">
              <strong>{{ tr('系统通知') }}</strong>
              <NSwitch
                :aria-label="tr('系统通知')"
                aria-describedby="notification-help"
                :value="settings.notifications"
                @update:value="toggleNotifications"
              />
              <span id="notification-help" class="help-pop" role="tooltip">{{ tr('通知开关只影响桌面提醒，不影响消息接收。') }}</span>
            </div>
            <div class="setting-line">
              <div>
                <strong>{{ tr('通知内容预览') }}</strong>
                <small id="preview-info">{{ tr('关闭后通知只显示会话名称。') }}</small>
              </div>
              <NSwitch
                :aria-label="tr('通知内容预览')"
                aria-describedby="preview-info"
                :value="settings.showMessagePreview"
                @update:value="toggleMessagePreview"
              />
            </div>
            <label class="setting-line">
              <strong>{{ tr('提示音') }}</strong>
              <NSelect
                class="control-select"
                size="small"
                :aria-label="tr('提示音')"
                :value="settings.sound"
                :options="soundOptions"
                @update:value="changeSound"
              />
            </label>
          </div>
        </section>

        <section v-else-if="section === 'storage'" class="page-section">
          <div class="panel">
            <div class="setting-line has-help">
              <div>
                <strong>{{ tr('保存位置') }}</strong>
                <small class="path">{{ fileDir || settings.defaultFileDir }}</small>
              </div>
              <NButton secondary size="small" aria-describedby="file-dir-help" @click="pickFileDir">{{ tr('更改') }}</NButton>
              <span id="file-dir-help" class="help-pop" role="tooltip">{{ tr('茶话间联系人发来的文件默认按联系人名称分目录保存。') }}</span>
            </div>
            <div class="setting-line">
              <div>
                <strong>{{ tr('允许同事直接发送文件') }}</strong>
                <small id="direct-file-info">{{ tr('开启后，私聊文件可免确认接收。内网通同事主动发送的文件保存在上方目录，同名文件自动更名。') }}</small>
              </div>
              <NSwitch
                :aria-label="tr('允许同事直接发送文件')"
                aria-describedby="direct-file-info"
                :value="settings.allowDirectFileSend"
                @update:value="toggleDirectFileReceive"
              />
            </div>
            <!-- 我的文件柜已迁到文件柜窗口（决议 #283）：此处只留指路，不摆重复控件 -->
            <div class="setting-line has-help">
              <strong>{{ tr('我的文件柜') }}</strong>
              <NButton secondary size="small" aria-describedby="cabinet-help" @click="openCabinet">{{ tr('管理共享') }}</NButton>
              <span id="cabinet-help" class="help-pop" role="tooltip">{{ tr('选择本机文件夹，并设置哪些同事可以下载或上传。') }}</span>
            </div>
            <div class="setting-line has-help">
              <strong>{{ tr('发送键') }}</strong>
              <span id="send-key-help" class="help-pop" role="tooltip">{{ chatEnterHint(settings.sendKey, isMacPlatform) }}</span>
              <div
                class="choice-group send-key-segment"
                role="radiogroup"
                :aria-label="tr('发送键')"
                aria-describedby="send-key-help"
              >
                <button
                  type="button"
                  role="radio"
                  :aria-label="tr('Enter 发送')"
                  :aria-checked="settings.sendKey === 'enter'"
                  @click="changeSendKey('enter')"
                >
                  <PantryIcon name="key-enter" :size="22" />
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-label="modifiedSendKeyLabel"
                  :aria-checked="settings.sendKey === 'ctrlEnter'"
                  @click="changeSendKey('ctrlEnter')"
                >
                  <PantryIcon :name="isMacPlatform ? 'key-command' : 'key-control'" :size="20" />
                  <span aria-hidden="true">+</span>
                  <PantryIcon name="key-enter" :size="22" />
                </button>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h2>{{ tr('聊天记录') }}</h2>
              <p>{{ tr('备份包含聊天记录和图片。普通文件仅保留传输记录，换机时请另行复制文件。') }}</p>
            </div>
            <div v-if="storageState === 'failed'" class="button-row export-actions">
              <span role="alert" class="backup-error">{{ tr('会话和传输记录加载失败。') }}</span>
              <NButton secondary size="small" :disabled="backupBusy" @click="loadStorage">{{ tr('重试') }}</NButton>
            </div>
            <label v-else class="field">
              <span>{{ tr('导出会话') }}</span>
              <NSelect
                v-model:value="exportConvId"
                :options="conversationOptions"
                :disabled="exportDisabled"
                :loading="storageState === 'loading'"
                filterable
                :filter="filterPersonOption"
              />
            </label>
            <div class="field">
              <span>{{ tr('时间范围') }}</span>
              <div class="date-range">
                <input v-model="exportFrom" type="date" />
                <span>{{ tr('至') }}</span>
                <input v-model="exportTo" type="date" />
              </div>
            </div>
            <div class="button-row export-actions">
              <NButton secondary :disabled="exportDisabled" @click="exportData('backup')">{{ exportOptions() ? tr('导出所选记录') : tr('完整迁移备份') }}</NButton>
              <NButton secondary :disabled="exportDisabled" @click="exportData('html')">HTML</NButton>
              <NButton secondary :disabled="exportDisabled" @click="exportData('txt')">TXT</NButton>
              <NButton type="primary" secondary :disabled="importDisabled" @click="importData">{{ tr('导入') }}</NButton>
            </div>
            <p v-if="backupNotice" role="status" :class="{ 'backup-error': backupError }">{{ backupNotice }}</p>
          </div>

          <div v-if="storageState === 'ready'" class="panel">
            <div class="panel-head">
              <h2>{{ tr('传输记录') }}</h2>
              <p v-if="transfers.length === 30">{{ tr('显示最近 30 条文件传输。') }}</p>
            </div>
            <div v-if="!hasTransfers" class="empty-state">{{ tr('暂无传输记录') }}</div>
            <ul v-else class="transfer-list">
              <li v-for="t in transfers" :key="t.transferId">
                <div>
                  <strong>{{ t.name }}</strong>
                  <small>{{ transferStatusLabel(t) }} · {{ transferMeta(t) }}</small>
                </div>
                <NButton
                  secondary
                  size="small"
                  :disabled="!t.savedPath"
                  @click="revealTransfer(t.transferId)"
                >{{ tr('打开') }}</NButton>
              </li>
            </ul>
          </div>
        </section>

        <AssistantSettings v-else-if="section === 'assistant'" embedded />

        <section v-else-if="section === 'network'" class="page-section">
          <section class="panel compat-panel" aria-labelledby="compat-settings-title">
            <div class="panel-head">
              <h2 id="compat-settings-title" ref="compatHeading" tabindex="-1">{{ tr('客户端互通') }}</h2>
            </div>
            <NwtCompatibilitySwitch surface="settings" />
          </section>

          <section v-if="adapters" class="panel adapter-panel" aria-labelledby="adapter-title">
            <div class="panel-head button-row">
              <h2 id="adapter-title">{{ tr('本机网卡') }}</h2>
              <span v-if="toast?.target === 'adapter'" class="adapter-pending" role="status">{{ toast.text }}</span>
              <NButton quaternary circle size="small" :disabled="adapterBusy" :aria-label="tr('刷新网卡列表')" :title="tr('刷新网卡列表')"
                @click="updateNetwork()"><PantryIcon name="refresh" size="compact" /></NButton>
            </div>
            <NSelect size="small" :value="adapters.selected.value" :options="adapters.options" :disabled="adapterBusy"
              :render-label="AdapterLabel" :title="adapters.selected.label"
              :menu-props="{ class: 'adapter-menu', style: { '--n-height': 'min(212px, calc(50vh - 24px))' } }"
              :virtual-scroll="false" :aria-label="tr('本机网卡')" aria-describedby="adapter-status" @update:value="changeAdapter" />
            <div id="adapter-status" class="adapter-status" role="status">
              <p v-if="settings.activeAdapter" class="adapter-detail">
                <span>{{ tr('当前网卡') }}</span>
                <AdapterLabel :label="settings.localIp + ' · ' + settings.activeAdapter" />
              </p>
              <p v-if="settings.localMac" class="adapter-detail"><span>MAC</span>{{ settings.localMac }}</p>
              <p v-else-if="settings.activeAdapter">{{ tr('当前网卡没有可用的 MAC 地址。') }}</p>
              <p v-if="toast?.target === 'adapter-error'" class="adapter-warning">{{ toast.text }}</p>
              <p v-else-if="adapters.selected.disabled" class="adapter-warning">
                {{ settings.adapterUnavailable ? tr('局域网通信已暂停，请重选网卡并重启。') : tr('所选网卡不可用，请选择其他网卡或自动选择。') }}
              </p>
              <template v-else>
                <p v-if="settings.adapterUnavailable" class="adapter-warning">{{ tr('当前网卡不可用，局域网通信已暂停。') }}</p>
                <p v-else-if="!settings.activeAdapter">{{ tr('未检测到可用的 IPv4 网卡。') }}</p>
                <p v-if="settings.adapterRestartRequired || settings.adapterUnavailable" class="adapter-pending">
                  {{ tr('重启茶话间后启用所选网卡。') }}
                </p>
              </template>
            </div>
            <div class="setting-line">
              <strong>{{ tr('向同事公开本机 MAC 地址') }}</strong>
              <NSwitch :aria-label="tr('向同事公开本机 MAC 地址')" :value="settings.shareMac"
                :disabled="adapterBusy || (!settings.localMac && !settings.shareMac)"
                @update:value="value => updateNetwork({ shareMac: value })" />
            </div>
          </section>

          <div class="panel">
            <div class="panel-head">
              <h2>{{ tr('手动节点') }}</h2>
              <p>{{ tr('跨网段发现失败时，可手动添加对方 IP 或 IP:端口。') }}</p>
            </div>
            <div class="inline-form">
              <NInput
                v-model:value="newPeer"
                :placeholder="tr('如 10.2.0.8 或 10.2.0.8:17878')"
                @keydown.enter="addPeer"
              />
              <NButton type="primary" @click="addPeer">{{ tr('添加') }}</NButton>
            </div>
            <div v-if="!hasManualPeers" class="empty-state">{{ tr('尚未添加手动节点') }}</div>
            <ul v-else class="chips">
              <li v-for="p in settings.manualPeers" :key="p">
                <span>{{ p }}</span>
                <button class="icon-control compact-icon icon-button" :title="tr('移除')" @click="removePeer(p)">
                  <PantryIcon name="x" size="compact" />
                </button>
              </li>
            </ul>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h2>{{ tr('网段扫描') }}</h2>
              <p>{{ tr('用于发现同内网不同网段的同事，最大支持 /22。') }}</p>
            </div>
            <div class="inline-form">
              <NInput
                v-model:value="newCidr"
                :placeholder="tr('如 10.1.2.0/24')"
                @keydown.enter="addRange"
              />
              <NButton type="primary" @click="addRange">{{ tr('扫描') }}</NButton>
            </div>
            <ScanRangeImport :ranges="settings.scanRanges" @updated="settings = $event" />
            <div v-if="!hasScanRanges" class="empty-state">{{ tr('尚未保存扫描网段') }}</div>
            <div v-else class="range-table">
              <div class="range-row range-head">
                <span>{{ tr('网段') }}</span>
                <span>{{ tr('在线') }}</span>
                <span>{{ tr('操作') }}</span>
              </div>
              <div v-for="r in settings.scanRangeItems" :key="r.cidr" class="range-row">
                <div class="range-cidr">
                  <span class="cidr-text">{{ r.cidr }}</span>
                  <span class="cidr-source">（{{ scanRangeSourceLabel(r) }}）</span>
                </div>
                <span class="range-count">
                  <span class="count-badge" :class="{ zero: r.nodeCount === 0 }">{{ r.nodeCount }}</span>
                </span>
                <span class="range-ops">
                  <button class="icon-control compact-icon icon-button accent" :title="tr('刷新该网段（重新探测）')" @click="rescan(r.cidr)">
                    <PantryIcon name="refresh" size="compact" />
                  </button>
                  <button class="icon-control compact-icon icon-button danger" :title="tr('删除该网段')" @click="confirmingCidr = r.cidr">
                    <PantryIcon name="x" size="compact" />
                  </button>
                </span>
                <div v-if="confirmingCidr === r.cidr" class="range-confirm">
                  <span class="confirm-q">{{ tr('删除该网段？') }}</span>
                  <button class="confirm-del" @click="confirmRemove(r.cidr)">{{ tr('删除') }}</button>
                  <button class="confirm-cancel" @click="confirmingCidr = null">{{ tr('取消') }}</button>
                </div>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-head">
              <h2>{{ tr('端口') }}</h2>
              <p>{{ tr('全员端口需一致，修改后重启应用生效。') }}</p>
            </div>
            <div class="field-grid">
              <label class="field">
                <span>{{ tr('UDP 端口') }}</span>
                <input
                  ref="udpPortElement"
                  v-model="udpPortInput"
                  class="port-input"
                  type="number"
                  min="1"
                  max="65535"
                  :readonly="unlockedPort !== 'udp'"
                  aria-haspopup="dialog"
                  @focus="requestPortEdit('udp', $event)"
                  @blur="finishPortEdit('udp')"
                />
              </label>
              <label class="field">
                <span>{{ tr('TCP 端口') }}</span>
                <input
                  ref="tcpPortElement"
                  v-model="tcpPortInput"
                  class="port-input"
                  type="number"
                  min="1"
                  max="65535"
                  :readonly="unlockedPort !== 'tcp'"
                  aria-haspopup="dialog"
                  @focus="requestPortEdit('tcp', $event)"
                  @blur="finishPortEdit('tcp')"
                />
              </label>
            </div>
          </div>
        </section>

        <section v-else-if="section === 'shortcuts'" class="page-section">
          <div class="panel">
            <div class="panel-head">
              <h2>{{ tr('全局快捷键') }}</h2>
            </div>
            <div class="has-help">
              <p id="shortcut-help" class="help-pop" role="tooltip">{{ tr('点击输入框后直接按下组合键（需包含 Ctrl/Alt 等修饰键）；Esc 或退格清空表示禁用。') }}</p>
              <label class="field">
                <span>{{ tr('截图') }}</span>
                <input
                  class="shortcut-input"
                  aria-describedby="shortcut-help"
                  :class="{ recording: recordingShortcut === 'capture' }"
                  :value="
                    recordingShortcut === 'capture' && !captureShortcut
                      ? ''
                      : shortcutLabel(captureShortcut, isMacPlatform)
                  "
                  :placeholder="recordingShortcut === 'capture' ? tr('按下新组合键…') : tr('未设置（已禁用）')"
                  readonly
                  @focus="recordingShortcut = 'capture'"
                  @blur="onShortcutBlur"
                  @keydown="onShortcutKeydown($event, 'capture')"
                />
                <small v-if="settings.shortcutStatus && !settings.shortcutStatus.capture" class="shortcut-warn">{{ tr('注册失败：组合键可能已被系统或其他程序占用（如 UOS 系统截图），请换一个组合后保存。') }}</small>
              </label>
              <label class="field">
                <span>{{ tr('显示/隐藏主窗') }}</span>
                <input
                  class="shortcut-input"
                  aria-describedby="shortcut-help"
                  :class="{ recording: recordingShortcut === 'showHide' }"
                  :value="
                    recordingShortcut === 'showHide' && !showHideShortcut
                      ? ''
                      : shortcutLabel(showHideShortcut, isMacPlatform)
                  "
                  :placeholder="recordingShortcut === 'showHide' ? tr('按下新组合键…') : tr('未设置（已禁用）')"
                  readonly
                  @focus="recordingShortcut = 'showHide'"
                  @blur="onShortcutBlur"
                  @keydown="onShortcutKeydown($event, 'showHide')"
                />
                <small v-if="settings.shortcutStatus && !settings.shortcutStatus.showHide" class="shortcut-warn">{{ tr('注册失败：组合键可能已被系统或其他程序占用，请换一个组合后保存。') }}</small>
              </label>
            </div>
            <div class="setting-line">
              <strong>{{ tr('截图时隐藏窗口') }}</strong>
              <NSwitch :aria-label="tr('截图时隐藏窗口')" :value="settings.hideOnCapture" @update:value="toggleHideOnCapture" />
            </div>
            <div class="panel-actions">
              <NButton secondary @click="resetShortcuts">{{ tr('恢复默认') }}</NButton>
            </div>
          </div>
        </section>

        <section v-else class="page-section">
          <div class="about-panel">
            <!-- 品牌标识区（决议 #90 重设计）：居中圆标 + 中英文名 + 定位 + 纯内网信任徽条 -->
            <div class="about-hero">
              <PantryBrandLogo variant="color" :size="60" class="about-logo" />
              <h2>{{ tr('茶话间') }}<span v-if="language === 'zh-CN'" class="about-latin">Teahouse</span></h2>
              <p class="about-tagline">{{ tr('纯内网即时通讯与文件传输') }}</p>
              <div class="about-trust">
                <PantryIcon name="shield" :size="13" />
                <span>{{ tr('无服务器 · 无遥测 · 数据不出局域网') }}</span>
              </div>
            </div>

            <!-- 默认只露版本 / 许可 / 源码 / 内网更新（决议 #90/#171/#225）：面向普通用户的核心信息 -->
            <dl class="about-rows">
              <div class="about-row">
                <dt>{{ tr('版本') }}</dt>
                <dd class="mono">{{ info?.version ?? '-' }}</dd>
              </div>
              <div class="about-row">
                <dt>{{ tr('许可') }}</dt>
                <dd>GPL-3.0-only</dd>
              </div>
              <div class="about-row">
                <dt>{{ tr('源码') }}</dt>
                <dd>
                  <button type="button" class="about-link" @click="openUrl('https://github.com/skyjt/teahouse')">
                    github.com/skyjt/teahouse
                    <PantryIcon name="external" :size="13" />
                  </button>
                </dd>
              </div>
              <div class="about-row about-update-row" :class="'is-' + updateCheckKind">
                <dt>{{ tr('内网更新') }}</dt>
                <dd aria-live="polite">
                  <div class="about-update-main">
                    <span class="about-update-status">
                      <strong>{{ updateCheckSummary }}</strong>
                      <span class="about-update-help has-help">
                        <button
                          type="button"
                          class="about-help-trigger"
                          :aria-label="tr('内网更新说明')"
                          aria-describedby="about-update-help"
                        >
                          ?
                        </button>
                        <span id="about-update-help" class="help-pop" role="tooltip">
                          {{ updateHelpText }}
                        </span>
                      </span>
                    </span>
                    <button
                      class="ghost compact about-update-action"
                      :class="{ 'is-primary': updateCheckKind === 'found' }"
                      :disabled="updateActionBusy"
                      :aria-busy="updateActionBusy"
                      @click="runUpdateAction"
                    >
                      <PantryIcon :name="updateActionIcon" :size="13" />
                      <span>{{ updateActionLabel }}</span>
                    </button>
                  </div>
                  <small v-if="updateCheckMsg">{{ updateCheckMsg }}</small>
                </dd>
              </div>
            </dl>

            <!-- 开发者向运行时信息收进折叠区（决议 #90）：就地展开，Chrome 108 无原生 popover -->
            <button
              class="about-more"
              :aria-expanded="showAboutDetails"
              @click="showAboutDetails = !showAboutDetails"
            >
              <span>{{ showAboutDetails ? tr('收起详细信息') : tr('更多信息') }}</span>
              <PantryIcon :name="showAboutDetails ? 'chevron-up' : 'chevron-down'" :size="15" />
            </button>

            <dl v-if="showAboutDetails" class="about-rows about-detail">
              <div class="about-row">
                <dt>Electron</dt>
                <dd class="mono">{{ info?.electron ?? '-' }}</dd>
              </div>
              <div class="about-row">
                <dt>Chromium</dt>
                <dd class="mono">{{ info?.chrome ?? '-' }}</dd>
              </div>
              <div class="about-row">
                <dt>Node</dt>
                <dd class="mono">{{ info?.node ?? '-' }}</dd>
              </div>
              <div class="about-row">
                <dt>{{ tr('本机节点') }}</dt>
                <dd class="mono nodeid">{{ info?.nodeId ?? '-' }}</dd>
              </div>
              <div class="about-row">
                <dt>{{ tr('Emoji 图形') }}</dt>
                <dd class="muted">{{ tr('Twemoji（本地打包 · CC-BY 4.0）') }}</dd>
              </div>
            </dl>
          </div>
          <DiagnosticsPanel />
        </section>
      </template>
    </main>
    <Transition name="port-warning">
      <div
        v-if="pendingPortEdit"
        class="port-warning-mask"
        @mousedown.self="cancelPortEdit"
      >
        <section
          ref="portWarningDialog"
          class="port-warning-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="port-warning-title"
          aria-describedby="port-warning-description port-warning-emphasis"
          tabindex="-1"
          @keydown.esc.prevent.stop="cancelPortEdit"
        >
          <div class="port-warning-icon">
            <PantryIcon name="warning" :size="22" />
          </div>
          <h2 id="port-warning-title">{{ tr('确认修改 {0} 端口？', { 0: pendingPortLabel }) }}</h2>
          <p id="port-warning-description">{{ tr('UDP/TCP 端口共同用于局域网发现、消息和文件传输。修改后需要重启应用，并确保相关客户端、防火墙及网络策略使用匹配配置；配置不一致可能导致联系人无法发现、消息或文件无法送达。') }}</p>
          <p id="port-warning-emphasis" class="port-warning-emphasis">{{ tr('只有在你明确了解当前网络部署，并已准备同步调整相关配置时，才建议继续。') }}</p>
          <div class="port-warning-actions">
            <NButton secondary @click="cancelPortEdit">{{ tr('取消') }}</NButton>
            <NButton type="error" @click="confirmPortEdit">{{ tr('确认修改') }}</NButton>
          </div>
        </section>
      </div>
    </Transition>
    <Transition name="notice">
      <div v-if="toast?.target === 'window'" class="toast" role="status" aria-live="polite">
        <PantryIcon name="check" :size="15" />
        <span>{{ toast.text }}</span>
      </div>
    </Transition>
    <AvatarCropDialog
      v-if="avatarSource"
      :source="avatarSource"
      :title="tr('调整个人头像')"
      :busy="avatarSaving"
      :error="avatarError"
      @close="avatarSource = null"
      @apply="applyCustomAvatar"
    />
    </div>
  </NConfigProvider>
</template>

<style scoped>
.settings {
  /* 设置页专属标尺，沿用主窗口的字号与圆角。 */
  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 16px;
  --sp-5: 20px;
  --sp-6: 24px;
  --r-card: var(--radius-panel);
  --r-control: var(--radius-control);
  --r-pill: var(--radius-pill);
  --fs-section: 16px;
  --fs-body: var(--font-sm);
  --fs-aux: var(--font-xs);
  display: flex;
  position: relative;
  isolation: isolate;
  height: 100vh;
  min-width: 620px;
  background: var(--bg-chat);
  color: var(--text-1);
}

.sidebar {
  width: 188px;
  flex: 0 0 188px;
  overflow-y: auto;
  scroll-padding-top: 32px;
  overscroll-behavior: contain;
  border-right: 1px solid var(--line);
  background: var(--material-panel);
  box-shadow: none;
  padding: 32px 8px 14px; /* 顶部让出拖拽带与 mac 红绿灯 */
  display: flex;
  flex-direction: column;
}

.sidebar-heading,
.page-head {
  display: flex;
  align-items: center;
  min-height: 48px;
  flex: none;
  padding-bottom: var(--sp-1);
}

.sidebar-heading {
  padding-inline: var(--sp-3);
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav button {
  height: 36px;
  border: none;
  border-radius: var(--r-control);
  background: transparent;
  color: var(--text-1);
  font-size: var(--font-md);
  line-height: 20px;
  text-align: left;
  padding: 0 12px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 9px;
  transition: color var(--motion-feedback) ease, background-color var(--motion-feedback) ease;
}

.nav button:not(.on) .nav-icon {
  color: var(--text-2);
}

.nav button span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav button:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.nav button.on {
  background: var(--surface-selected);
  color: var(--primary-hover);
  font-weight: 700;
}

.nav button:active {
  background: var(--surface-pressed);
}

.body {
  flex: 1;
  min-width: 0;
  /* 滚动视口从拖拽带下方开始，内容滚动时不会钻进顶部 32px 不可交互区 */
  margin-top: 32px;
  padding: 0 28px 24px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}

.page-head {
  justify-content: space-between;
  gap: var(--sp-4);
}

#profile-hint,
.panel-head p {
  color: var(--text-3);
  font-size: var(--fs-aux);
  line-height: 1.5;
}

.notice {
  max-width: 190px;
  border-radius: var(--r-control);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--fs-aux);
  line-height: 1.4;
  padding: var(--sp-1) var(--sp-2);
}

.page-section {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
}

.panel,
.empty-panel {
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.panel {
  padding: var(--sp-4);
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  background: var(--material-strong);
}

.panel-head {
  margin-bottom: var(--sp-2);
  padding-bottom: var(--sp-2);
  border-bottom: 1px solid var(--line);
}

.panel-head h2 {
  margin: 0 0 var(--sp-1);
  font-size: var(--fs-section);
  font-weight: 700;
  line-height: 1.35;
}

.compat-panel h2 {
  width: fit-content;
  max-width: 100%;
  border-radius: 3px;
}

.compat-panel h2:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

.adapter-panel h2 { margin: 0 auto 0 0; }
/* 125% 缩放时，向上展开的菜单首项可能落在窗口拖拽区。 */
:global(.adapter-menu) { -webkit-app-region: no-drag; }
/* 下拉菜单挂到 body；仅压缩长名称的前半段，保留末尾的网卡编号。 */
:global(.adapter-label) { display: flex; }
:global(.adapter-label span) { white-space: pre; }
.adapter-status {
  margin: var(--sp-2) 0;
  color: var(--text-2);
  font-size: var(--fs-body);
  line-height: 20px;
  user-select: text;
}
.adapter-warning { color: var(--danger); }
.adapter-pending { color: var(--primary); }
.adapter-detail { display: grid; grid-template-columns: 5em minmax(0, 1fr); }
.adapter-panel .setting-line { min-height: 38px; flex-wrap: nowrap; }

.setting-line {
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-4);
  padding: var(--sp-3) 0;
  border-top: 1px solid var(--line);
}

.setting-line:first-child,
.panel-head + .setting-line {
  border-top: none;
  padding-top: 0;
}

.setting-line:last-child {
  padding-bottom: 0;
}

.setting-line > div:first-child {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.setting-line strong,
.transfer-list strong {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.setting-line small,
.transfer-list small {
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.4;
}

.language-select,
.control-select {
  width: 156px;
  flex: 0 0 auto;
}

.settings :deep(.n-base-selection) {
  border-radius: var(--r-control);
}

/* Naive UI 深色默认边框透明。只补常态边线，保留悬停、焦点和错误态。 */
html[data-theme='dark'] .settings :deep(.n-input__border),
html[data-theme='dark'] .settings :deep(.n-base-selection__border) {
  border-color: var(--control-edge);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}

.field span {
  color: var(--text-2);
  font-size: 12px;
}

.field > .n-input,
.field > .n-select {
  width: 100%;
}

.inline-form > .n-input {
  flex: 1;
  min-width: 0;
}

.send-key-segment {
  width: 134px;
}

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-2) var(--sp-3);
}

.field-grid .field {
  margin-bottom: 0;
}

.profile-fields {
  padding-top: var(--sp-3);
  border-top: 1px solid var(--line);
}

.profile-fields .field > span {
  font-size: var(--font-sm);
  line-height: 18px;
}

.field input,
.inline-form input,
.date-range input {
  height: 32px;
  min-width: 0;
  border: 1px solid var(--control-edge);
  border-radius: var(--r-control);
  background: var(--material-strong);
  color: var(--text-1);
  font-size: 13px;
  outline: none;
  padding: 0 10px;
  user-select: text;
}

.field input,
.date-range input {
  width: 100%;
}

.field input:focus,
.inline-form input:focus,
.date-range input:focus {
  border-color: var(--primary);
}

.field input:disabled {
  background: var(--bg-list);
  color: var(--text-3);
}

.port-input[readonly] {
  background: var(--bg-list);
  color: var(--text-2);
  cursor: pointer;
}

.path {
  overflow-wrap: anywhere;
}

/* 录制式快捷键输入（决议 #57） */
.shortcut-input {
  cursor: pointer;
  caret-color: transparent;
}

.shortcut-input.recording {
  border-color: var(--primary);
  background: var(--primary-weak);
}

.shortcut-warn {
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

/* 头像、色板共用十列，两行动物与一行底色对齐。 */
.avatar-editor {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--sp-3) var(--sp-4);
  margin-bottom: var(--sp-3);
}

.avatar-preview {
  --avatar-radius: var(--avatar-corner);
  width: 56px;
  height: 56px;
  font-size: 26px;
}

.avatar-mode {
  max-width: 300px;
}

.avatar-grid,
.avatar-colors {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: var(--sp-2);
}

.avatar-choice,
.color-choice {
  display: grid;
  place-items: center;
  border: none;
  border-radius: var(--avatar-radius);
  padding: 0;
  cursor: pointer;
}

.avatar-choice {
  grid-template: 100% / 100%;
  width: 100%;
  aspect-ratio: 1;
  font-size: var(--font-lg);
}

.color-choice {
  height: 24px;
  border-radius: 6px;
}

.avatar-editor [aria-pressed="false"]:hover:not(:focus-visible) {
  outline: 1px solid var(--primary-border);
}

.avatar-editor [aria-pressed="true"] {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}

.avatar-editor [aria-pressed="true"]:focus-visible {
  outline-style: dashed;
}

.avatar-picture-actions {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  font-size: var(--fs-aux);
  line-height: 1.5;
  color: var(--text-3);
}

.avatar-picture-actions button {
  flex: none;
  height: var(--control-square);
  border: none;
  border-radius: var(--r-control);
  padding: 0 var(--sp-3);
  background: var(--primary);
  color: var(--on-primary);
  font-size: var(--fs-body);
  cursor: pointer;
}

.avatar-picture-actions button:disabled {
  cursor: default;
  opacity: 0.55;
}

.button-row,
.panel-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.panel-actions {
  justify-content: flex-end;
  margin-top: 14px;
}

.button-row {
  justify-content: flex-end;
  flex: 0 0 auto;
}

.primary,
.ghost {
  height: 32px;
  border-radius: 6px;
  font-size: 13px;
  padding: 0 14px;
  cursor: pointer;
}

.primary {
  border: none;
  background: var(--primary);
  color: var(--on-primary);
}

.primary.subtle {
  background: var(--primary-weak);
  color: var(--primary);
}

.ghost {
  border: 1px solid var(--line);
  background: var(--bg-window);
  color: var(--text-2);
}

.ghost:hover,
.primary.subtle:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.primary:disabled,
.ghost:disabled {
  opacity: 0.45;
  cursor: default;
}

.compact {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
}

.inline-form {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}

.inline-form input {
  flex: 1;
}

.chips,
.transfer-list {
  list-style: none;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chips li {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--bg-list);
  color: var(--text-2);
  font-size: 12px;
  padding: 4px 6px 4px 10px;
}

.chips li span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-panel,
.empty-state {
  color: var(--text-3);
  font-size: 12px;
  text-align: center;
}

.empty-panel {
  padding: 28px;
}

.empty-state {
  border: 1px dashed var(--line);
  border-radius: 8px;
  background: var(--bg-list);
  padding: 14px;
}

/* 网段扫描表格（决议 #160）：网段 / 在线节点数 / 操作 三列对齐，贴合设置页标尺 */
.range-table {
  border: 1px solid var(--line);
  border-radius: var(--r-control);
  overflow: hidden;
}

.range-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px 72px;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
}

.range-row + .range-row {
  border-top: 1px solid var(--line);
}

.range-head {
  background: var(--bg-list);
  border-bottom: 1px solid var(--line);
}

.range-head > span {
  font-size: var(--fs-aux);
  color: var(--text-3);
}

.range-head > span:nth-child(2) {
  text-align: center;
}

.range-head > span:nth-child(3) {
  text-align: right;
}

.range-cidr {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
}

.cidr-text {
  flex-shrink: 0;
  font-family: var(--font-mono, ui-monospace, 'SF Mono', Menlo, monospace);
  font-size: var(--fs-body);
  color: var(--text-1);
  white-space: nowrap;
}

.cidr-source {
  min-width: 0;
  font-size: var(--fs-aux);
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.range-count {
  display: flex;
  justify-content: center;
}

.count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 2px 8px;
  border-radius: var(--r-pill);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--fs-aux);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.count-badge.zero {
  background: var(--bg-list);
  color: var(--text-3);
}

.range-ops {
  display: flex;
  justify-content: flex-end;
  gap: var(--sp-1);
}

/* 操作按钮平时即带淡淡意图色（决议 #160）：刷新淡蓝色、删除淡红，hover 加深 */
.icon-button.accent {
  color: var(--primary);
}

.icon-button.danger {
  color: var(--danger);
}

.icon-button.danger:hover {
  color: var(--danger);
}

/* 删除二次确认覆盖层（决议 #160）：盖住该行问「删除该网段？」 */
.range-confirm {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 0 var(--sp-3);
  background: var(--bg-window);
}

.confirm-q {
  margin-right: auto;
  font-size: var(--fs-aux);
  color: var(--text-1);
}

.confirm-del,
.confirm-cancel {
  border: none;
  background: transparent;
  cursor: pointer;
  font-size: var(--fs-aux);
  padding: 4px 10px;
  border-radius: var(--r-control);
}

.confirm-del {
  color: var(--danger);
  font-weight: 600;
}

.confirm-cancel {
  color: var(--text-2);
}

.confirm-del:hover,
.confirm-cancel:hover {
  background: var(--bg-list);
}

.transfer-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.transfer-list li {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-radius: 6px;
  background: var(--bg-list);
  padding: 9px 10px;
}

.transfer-list li > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.transfer-list strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.date-range {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
}

.date-range > span {
  color: var(--text-3);
  font-size: 12px;
}

.export-actions {
  justify-content: flex-start;
  margin-top: 4px;
}

/* 关于页（决议 #90 重设计）：单卡片承载——居中品牌标识 + 键值信息行 + 折叠开发者托盘 */
.about-panel {
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  background: var(--material-strong);
  overflow: hidden;
}

.about-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 24px 20px 20px;
  border-bottom: 1px solid var(--line);
}

.about-logo {
  margin-bottom: 14px;
}

.about-hero h2 {
  margin: 0;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 8px;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.2;
  color: var(--text-1);
}

.about-latin {
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.5px;
  color: var(--text-3);
}

.about-tagline {
  margin-top: 6px;
  color: var(--text-3);
  font-size: 12.5px;
  line-height: 1.5;
}

.about-trust {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 13px;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 12px;
  line-height: 1.4;
}

.about-rows {
  list-style: none;
  padding: 2px 20px;
}

.about-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 0;
}

.about-row + .about-row {
  border-top: 1px solid var(--line);
}

.about-row dt {
  flex: 0 0 auto;
  color: var(--text-3);
  font-size: 13px;
}

.about-row dd {
  min-width: 0;
  text-align: right;
  overflow-wrap: anywhere;
  color: var(--text-1);
  font-size: 13px;
  font-weight: 600;
}

.about-row dd.muted {
  color: var(--text-2);
  font-weight: 500;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  font-weight: 500;
  letter-spacing: 0.2px;
}

.nodeid {
  font-size: 12px;
}

.about-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--primary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.about-link:hover {
  text-decoration: underline;
}

.about-update-row dd {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}

.about-update-main {
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.about-update-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.about-update-main strong {
  color: var(--text-1);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.has-help {
  position: relative;
}

.about-update-help {
  display: inline-flex;
  flex: 0 0 auto;
}

.about-help-trigger {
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

.about-help-trigger:hover,
.about-help-trigger:focus-visible {
  border-color: rgba(var(--primary-rgb), 0.42);
  background: var(--primary-weak);
  color: var(--primary);
  outline: none;
  box-shadow: 0 0 0 2px rgba(var(--primary-rgb), 0.1);
}

.help-pop {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 80;
  width: 252px;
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

/* 端口修改风险确认（决议 #240）：纯色遮罩 + 静态卡片，兼顾 Win7 / UOS 软渲染。 */
.port-warning-mask {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(22, 34, 52, 0.28);
}

html[data-theme='dark'] .port-warning-mask {
  background: rgba(0, 0, 0, 0.48);
}

.reset-dialog {
  max-width: min(390px, 80vw);
  background: var(--bg-window);
  color: var(--text-1);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 20px;
}
.reset-dialog::backdrop { background: rgba(0, 0, 0, .4); }
.reset-dialog h2 { margin-top: 0; font-size: 16px; }
.reset-dialog button { padding: 5px 12px; cursor: pointer; }
.backup-error { color: var(--danger); }
.port-warning-dialog {
  width: min(392px, 100%);
  padding: 22px;
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  outline: none;
  background: var(--material-strong);
  box-shadow: var(--shadow-float);
}

.port-warning-icon {
  width: 44px;
  height: 44px;
  margin-bottom: 14px;
  border: 1px solid var(--danger);
  border-radius: 50%;
  color: var(--danger);
  display: grid;
  place-items: center;
}

.port-warning-dialog h2 {
  margin: 0 0 10px;
  color: var(--text-1);
  font-size: 17px;
  line-height: 1.35;
}

.port-warning-dialog p {
  margin: 0;
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.65;
}

.port-warning-dialog .port-warning-emphasis {
  margin-top: 10px;
  color: var(--text-1);
  font-weight: 600;
}

.port-warning-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.port-warning-enter-active,
.port-warning-leave-active {
  transition: opacity 140ms ease;
}

.port-warning-enter-active .port-warning-dialog,
.port-warning-leave-active .port-warning-dialog {
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.port-warning-enter-from,
.port-warning-leave-to {
  opacity: 0;
}

.port-warning-enter-from .port-warning-dialog,
.port-warning-leave-to .port-warning-dialog {
  transform: translateY(4px);
}

.panel .help-pop {
  left: 0;
  width: fit-content;
  max-width: 100%;
  bottom: 100%;
}

.setting-line > .help-pop {
  margin-inline: auto;
  padding: 4px 8px;
  bottom: calc(100% - 11px);
}

.setting-line:first-child > .help-pop {
  bottom: calc(100% - 4px);
}

.has-help:hover > .help-pop,
.has-help:focus-within > .help-pop {
  opacity: 1;
  visibility: visible;
  transform: none;
}

.has-help:hover:not(:focus-within) > .help-pop {
  transition-delay: .45s;
}

.about-update-row small {
  max-width: 360px;
  color: var(--text-3);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
}

.about-update-action {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.about-update-action.is-primary {
  border-color: transparent;
  background: var(--primary-weak);
  color: var(--primary);
}

.about-update-row.is-checking .about-update-action .pantry-icon,
.about-update-row.is-requesting .about-update-action .pantry-icon {
  animation: update-spin 0.9s linear infinite;
}

@keyframes update-spin {
  to {
    transform: rotate(360deg);
  }
}
.about-more {
  width: 100%;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: none;
  border-top: 1px solid var(--line);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  cursor: pointer;
  transition:
    color 0.15s ease,
    background 0.15s ease;
}

.about-more:hover {
  color: var(--primary);
  background: var(--primary-weak);
}

.about-detail {
  border-top: 1px solid var(--line);
  background: var(--bg-list);
  animation: about-reveal 0.18s ease;
}

@keyframes about-reveal {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .about-detail,
  .about-update-row.is-checking .pantry-icon,
  .about-update-row.is-requesting .pantry-icon {
    animation: none;
  }
}

@media (max-height: 430px) {
  .sidebar { padding-bottom: 8px; }
  .sidebar-heading, .page-head { min-height: 40px; }
  .nav button { height: 32px; }
  .panel-actions { margin-top: var(--sp-2); }
  .avatar-editor { row-gap: var(--sp-2); margin-bottom: var(--sp-2); }
  .avatar-preview { width: 48px; height: 48px; font-size: 22px; }
  .profile-fields { padding-top: var(--sp-2); row-gap: var(--sp-1); }
  .profile-fields .field { gap: var(--sp-1); }
}

@media (max-width: 660px) {
  .settings {
    min-width: 0;
  }

  .sidebar {
    width: 150px;
    flex-basis: 150px;
  }

  .body {
    padding: 0 4px 12px var(--sp-3);
  }

  .panel { padding: var(--sp-3); }

  .sidebar-heading { padding-inline: var(--sp-2); }
  /* 给加粗后的 Notifications 留出空间，保持图标与上方标题对齐。 */
  .nav button { padding-inline: var(--sp-2) var(--sp-1); }

  .setting-line { flex-wrap: wrap; }
  .page-head { flex-wrap: wrap; }

  .about-update-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }

  .about-update-row dd {
    width: 100%;
    align-items: flex-start;
    text-align: left;
  }

  .about-update-main {
    width: 100%;
    justify-content: space-between;
  }

  .about-update-help .help-pop {
    right: auto;
    left: 0;
  }
}

@media (max-width: 600px) {
  .avatar-mode button { height: 36px; white-space: normal; line-height: 1.25; }
  .avatar-grid, .avatar-colors { gap: 6px; }
}

@media (max-width: 500px) {
  .field-grid { grid-template-columns: 1fr; }
}

/* 「设置已保存」浮层 toast（决议 #152/#216/#218）：
   固定在设置窗口整体水平居中、底部上浮；
   深色胶囊对比当前主题、currentColor 对勾保证两主题对比、蓝色味柔影（非纯黑）；淡入 + 上移 / 淡出 + 下移，尊重 reduced-motion */
.toast {
  position: fixed;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 9px var(--sp-4);
  border-radius: var(--r-pill);
  background: var(--text-1);
  color: var(--bg-window);
  font-size: var(--fs-body);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  box-shadow: var(--shadow-float);
  z-index: 60;
  pointer-events: none;
}
.toast .pantry-icon {
  flex: none;
}
@media (prefers-reduced-motion: reduce) {
  .nav button {
    transition: none;
  }
  .port-warning-enter-active,
  .port-warning-leave-active,
  .port-warning-enter-active .port-warning-dialog,
  .port-warning-leave-active .port-warning-dialog {
    transition: none;
  }
  .port-warning-enter-from .port-warning-dialog,
  .port-warning-leave-to .port-warning-dialog {
    transform: none;
  }
}
</style>
