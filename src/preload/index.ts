import { contextBridge, ipcRenderer } from 'electron'
import {
  IpcChannels,
  IpcEvents,
  type AppInfo,
  type AppSettingsPatch,
  type AvatarSourcePick,
  type ConversationMessageHit,
  type ConversationSearchOptions,
  type ConversationUpdate,
  type ConversationView,
  type CaptureFailureNotice,
  type CaptureInit,
  type CaptureSaveResult,
  type DataExportOptions,
  type DataImportResult,
  type ExportFormat,
  type ForwardResult,
  type ForwardTarget,
  type GroupPatch,
  type GroupView,
  type ImageOcrResult,
  type ImageOcrSource,
  type ImageSourceBytes,
  type ImageViewerNavigation,
  type MessageView,
  type MsgStatusEvent,
  type NetState,
  type NudgeEvent,
  type NudgeResult,
  type PantryApi,
  type OwnShareListing,
  type PeerView,
  type ProfileSubmit,
  type ProfileAvatarChoice,
  type SearchResult,
  type ScanProgressView,
  type ScanRangeImportResult,
  type SettingsView,
  type ShareBrowseResult,
  type ShareDownloadResult,
  type ShareGrantView,
  type ShareRecentUploadView,
  type ShareRootPickResult,
  type ShareUploadResult,
  type StickerView,
  type TableTextMeta,
  type TransferView,
  type UpdateAvailability
} from '../shared/ipc'
import type { ShareMode } from '../shared/protocol'
import type { ShareSort } from '../shared/share-sort'
import { createCaptureInitReplay } from './capture-init-replay'

function subscribe<T>(channel: string, listener: (data: T) => void): () => void {
  const wrapped = (_event: unknown, data: T): void => listener(data)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

// preload 早于 renderer 动态入口执行，先缓存截图初始化，避免 CaptureApp 晚订阅丢事件（决议 #218）。
const captureInitReplay = createCaptureInitReplay()
ipcRenderer.on(IpcEvents.captureInit, (_event, init: CaptureInit) => {
  captureInitReplay.publish(init)
})

// 标题栏、拖拽带和页面同时挂载时共用一次请求。完成后不缓存，避免沿用旧 IP。
let pendingAppInfo: Promise<AppInfo> | undefined
function getAppInfo(): Promise<AppInfo> {
  pendingAppInfo ??= ipcRenderer.invoke(IpcChannels.appInfo).finally(() => { pendingAppInfo = undefined })
  return pendingAppInfo
}

// 渲染进程一切能力的唯一入口（tech-design §2 安全基线：sandbox + contextBridge）
const api: PantryApi = {
  getAssistantSettings: () => ipcRenderer.invoke(IpcChannels.assistantSettings),
  listAssistantCompatChats: () => ipcRenderer.invoke(IpcChannels.assistantCompatChats),
  saveAssistantSettings: patch => ipcRenderer.invoke(IpcChannels.assistantSave, patch),
  testAssistant: (id, endpoint, key) => ipcRenderer.invoke(IpcChannels.assistantTest, id, endpoint, key),
  listAssistantModels: (id, endpoint, key) => ipcRenderer.invoke(IpcChannels.assistantModels, id, endpoint, key),
  runAssistant: request => ipcRenderer.invoke(IpcChannels.assistantRun, request),
  assistantTodos: request => ipcRenderer.invoke(IpcChannels.assistantTodos, request),
  assistantFollowUp: request => ipcRenderer.invoke(IpcChannels.assistantFollowUp, request),
  assistantMemories: request => ipcRenderer.invoke(IpcChannels.assistantMemories, request),
  assistantHabits: request => ipcRenderer.invoke(IpcChannels.assistantHabits, request),
  onAssistantHabitsChanged: listener => subscribe(IpcEvents.assistantHabitsChanged, listener),
  cancelAssistant: id => ipcRenderer.invoke(IpcChannels.assistantCancel, id),
  onAssistantSettings: listener => subscribe(IpcEvents.assistantSettings, listener),
  onAssistantUnread: listener => subscribe(IpcEvents.assistantUnread, listener),
  onAssistantDelta: listener => subscribe(IpcEvents.assistantDelta, listener),
  offerNwtFile: (ip, kind, grantedPath) => ipcRenderer.invoke(IpcChannels.nwtOfferFile, ip, kind, grantedPath),
  hasNwtClipboardFiles: () => ipcRenderer.sendSync(IpcChannels.nwtHasClipboardFiles) === true,
  readNwtClipboardFiles: () => ipcRenderer.invoke(IpcChannels.nwtClipboardFiles),
  getNwtStickerSource: (target, id) => ipcRenderer.invoke(IpcChannels.nwtStickerSource, target, id),
  sendNwtImageBytes: (target, bytes) => ipcRenderer.invoke(IpcChannels.nwtSendImageBytes, target, bytes),
  cancelNwtFile: id => ipcRenderer.invoke(IpcChannels.nwtCancelFile, id),
  directNwtFile: id => ipcRenderer.invoke(IpcChannels.nwtDirectFile, id),
  declineNwtFile: id => ipcRenderer.invoke(IpcChannels.nwtDeclineFile, id),
  saveNwtFile: (id, useDefaultLocation) => ipcRenderer.invoke(IpcChannels.nwtSaveFile, id, useDefaultLocation),
  setNwtMode: mode => ipcRenderer.invoke(IpcChannels.nwtMode, mode),
  readNwt: (target, lastId) => ipcRenderer.invoke(IpcChannels.nwtRead, target, lastId),
  retryNwtImage: key => ipcRenderer.invoke(IpcChannels.nwtRetryImage, key),
  readNwtImage: key => ipcRenderer.invoke(IpcChannels.nwtImage, key),
  nudgeNwt: target => ipcRenderer.invoke(IpcChannels.nwtNudge, target),
  respondNwtGroup: (gid, accept) => ipcRenderer.invoke(IpcChannels.nwtGroupAnswer, gid, accept),
  createNwtGroup: (name, invitees, groupId) => ipcRenderer.invoke(IpcChannels.nwtGroupCreate, name, invitees, groupId),
  getNwtHistory: (mode, key, before) => ipcRenderer.invoke(IpcChannels.nwtHistory, mode, key, before),
  searchNwtHistory: (mode, options) => ipcRenderer.invoke(IpcChannels.nwtHistorySearch, mode, options),
  getNwtMessageContext: (mode, key, msgId) => ipcRenderer.invoke(IpcChannels.nwtMessageContext, mode, key, msgId),
  setNwtChatSetting: (mode, key, setting, enabled) => ipcRenderer.invoke(IpcChannels.nwtChatSetting, mode, key, setting, enabled),
  openNwtChat: (mode, key, fromGroup, messageId) => ipcRenderer.invoke(IpcChannels.nwtOpenChat, mode, key, fromGroup, messageId),
  getNwt: (known) => ipcRenderer.invoke(IpcChannels.nwtView, known),
  getNwtControl: () => ipcRenderer.invoke(IpcChannels.nwtControl),
  checkNwtAvailability: () => ipcRenderer.invoke(IpcChannels.nwtAvailability),
  completeNwtGuide: () => ipcRenderer.invoke(IpcChannels.nwtGuideComplete),
  setNwtEnabled: enabled => ipcRenderer.invoke(IpcChannels.nwtEnable, enabled),
  setNwtTarget: (ip, add) => ipcRenderer.invoke(IpcChannels.nwtTarget, ip, add),
  refreshNwt: () => ipcRenderer.invoke(IpcChannels.nwtRefresh),
  sendNwt: (ip, text) => ipcRenderer.invoke(IpcChannels.nwtSend, ip, text),
  onNwtChanged: listener => subscribe<void>(IpcEvents.nwtChanged, listener),
  onOpenNwtConv: listener => subscribe(IpcEvents.openNwtConv, listener),
  onNwtControlChanged: listener => subscribe<void>(IpcEvents.nwtControlChanged, listener),
  requestScreen: (peerId, focusOnly = false) => ipcRenderer.invoke(IpcChannels.screenRequest, peerId, focusOnly),
  getScreenSources: id => ipcRenderer.invoke(IpcChannels.screenSources, id),
  respondScreen: (id, accepted, source) => ipcRenderer.invoke(IpcChannels.screenRespond, id, accepted, source),
  screenReady: id => ipcRenderer.invoke(IpcChannels.screenReady, id),
  failScreen: (id, reason) => ipcRenderer.invoke(IpcChannels.screenFail, id, reason),
  stopScreen: id => ipcRenderer.invoke(IpcChannels.screenStop, id),
  getScreenState: () => ipcRenderer.invoke(IpcChannels.screenState),
  getScreenAvailability: () => ipcRenderer.invoke(IpcChannels.screenAvailability),
  sendScreenFrame: (id, seq, bytes) => ipcRenderer.invoke(IpcChannels.screenFrame, id, seq, bytes),
  consumeScreenFrame: (id, seq) => ipcRenderer.invoke(IpcChannels.screenConsumed, id, seq),
  setScreenMode: (id, mode) => ipcRenderer.invoke(IpcChannels.screenMode, id, mode),
  onScreenState: listener => subscribe(IpcEvents.screenState, listener),
  onScreenSample: listener => subscribe(IpcEvents.screenSample, listener),
  onScreenImage: listener => subscribe(IpcEvents.screenImage, listener),
  exportDiagnostics: includeNetwork => ipcRenderer.invoke(IpcChannels.diagnosticsExport, includeNetwork),
  copyDiagnosticEnvironment: () => ipcRenderer.invoke(IpcChannels.diagnosticsCopy),
  revealDiagnostics: () => ipcRenderer.invoke(IpcChannels.diagnosticsReveal),
  reportDiagnosticError: (kind, name, line, column) => ipcRenderer.send(IpcChannels.diagnosticsError, kind, name, line, column),
  getAppInfo,
  openUrl: (url: string): Promise<boolean> => ipcRenderer.invoke(IpcChannels.appOpenUrl, url),
  getNetState: (): Promise<NetState> => ipcRenderer.invoke(IpcChannels.netState),
  reportImageDecodeFailure: (transferId) => ipcRenderer.invoke(IpcChannels.transferImageFailed, transferId),
  getPeers: (): Promise<PeerView[]> => ipcRenderer.invoke(IpcChannels.peersList),
  checkUpdate: (): Promise<UpdateAvailability | null> => ipcRenderer.invoke(IpcChannels.updateCheck),
  requestUpdate: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.updateRequest),
  probePeer: (nodeId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.peersProbe, nodeId),
  conversationSnapshot: () => ipcRenderer.invoke(IpcChannels.convSnapshot),
  listConversations: (): Promise<ConversationView[]> => ipcRenderer.invoke(IpcChannels.convList),
  openConversation: (targetId: string, type?: ConversationView['type']): Promise<ConversationView | null> =>
    ipcRenderer.invoke(IpcChannels.convOpen, targetId, type),
  markRead: (convId: string, lastSeq?: number): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convMarkRead, convId, lastSeq),
  pinConversation: (convId: string, pinned: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convPin, convId, pinned),
  muteConversation: (convId: string, muted: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convMute, convId, muted),
  removeConversation: (convId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convRemove, convId),
  pageMessages: (convId: string, beforeSeq: number | null, limit?: number): Promise<MessageView[]> =>
    ipcRenderer.invoke(IpcChannels.msgPage, convId, beforeSeq, limit),
  sendText: (peerNodeId, text, replyTo, format, revision) =>
    ipcRenderer.invoke(IpcChannels.msgSend, peerNodeId, text, replyTo, format, revision),
  checkText: (convId, text, mentions, replyTo, format) =>
    ipcRenderer.invoke(IpcChannels.msgCheckText, convId, text, mentions ? [...mentions] : undefined, replyTo, format),
  sendTextFile: (convId, text) => ipcRenderer.invoke(IpcChannels.msgTextFile, convId, text),
  resendMessage: (msgId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.msgResend, msgId),
  recallMessage: (msgId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.msgRecall, msgId),
  sendNudge: (peerNodeId: string): Promise<NudgeResult> =>
    ipcRenderer.invoke(IpcChannels.msgNudge, peerNodeId),
  sendPk: (convId, game) => ipcRenderer.invoke(IpcChannels.msgPk, convId, game),
  forwardMessage: (msgId: string, targets: ForwardTarget[]): Promise<ForwardResult> =>
    ipcRenderer.invoke(IpcChannels.msgForward, msgId, targets),
  getSettings: (): Promise<SettingsView> => ipcRenderer.invoke(IpcChannels.settingsGet),
  saveProfile: (submit: ProfileSubmit): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.settingsSaveProfile, submit),
  pickAvatarSource: (): Promise<AvatarSourcePick | null> =>
    ipcRenderer.invoke(IpcChannels.avatarPickSource),
  setProfileAvatar: (choice: ProfileAvatarChoice): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.profileSetAvatar, choice),
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.settingsPickDir),
  pickFiles: (directory: boolean, recipient: string): Promise<string[] | null> =>
    ipcRenderer.invoke(IpcChannels.filePick, directory, recipient),
  pickImages: (recipient: string): Promise<string[] | null> => ipcRenderer.invoke(IpcChannels.imgPick, undefined, recipient),
  pickStickerImages: (): Promise<string[] | null> =>
    ipcRenderer.invoke(IpcChannels.imgPick, 'sticker'),
  grantFilePaths: (paths: string[]): Promise<string[]> =>
    ipcRenderer.invoke(IpcChannels.fileGrantPaths, paths),
  offerFiles: (peerNodeId: string, paths: string[]): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.fileOffer, peerNodeId, paths),
  directTransfer: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fileDirect, transferId),
  offerGroupFiles: (groupId: string, paths: string[]): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupFileOffer, groupId, paths),
  acceptTransfer: (transferId: string, saveAs: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fileAccept, transferId, saveAs),
  declineTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileDecline, transferId),
  cancelTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileCancel, transferId),
  revealTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileReveal, transferId),
  receivedFileAction: (source, id, action) => ipcRenderer.invoke(IpcChannels.receivedFileAction, source, id, action),
  getTransfer: (transferId: string): Promise<TransferView | null> =>
    ipcRenderer.invoke(IpcChannels.transferGet, transferId),
  listTransfers: (limit?: number): Promise<TransferView[]> =>
    ipcRenderer.invoke(IpcChannels.transferList, limit),
  exportData: (format: ExportFormat, options?: DataExportOptions): Promise<string | null> =>
    ipcRenderer.invoke(IpcChannels.dataExport, format, options),
  importData: (): Promise<DataImportResult | null> => ipcRenderer.invoke(IpcChannels.dataImport),
  sendImageBytes: (
    peerNodeId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.imgSendBytes, peerNodeId, name, bytes, tableText),
  offerImagePath: (peerNodeId: string, path: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.imgOfferPath, peerNodeId, path),
  sendGroupImageBytes: (
    groupId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupImgSendBytes, groupId, name, bytes, tableText),
  offerGroupImagePath: (groupId: string, path: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupImgOfferPath, groupId, path),
  openImageViewer: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgOpenViewer, transferId),
  getImageViewerNavigation: (transferId: string): Promise<ImageViewerNavigation | null> =>
    ipcRenderer.invoke(IpcChannels.imgViewerNavigation, transferId),
  fitImageViewerWindow: (width: number, height: number): Promise<number> =>
    ipcRenderer.invoke(IpcChannels.imgFitViewerWindow, width, height),
  getImageOcrSource: (transferId: string): Promise<ImageOcrSource | null> =>
    ipcRenderer.invoke(IpcChannels.imgOcrSource, transferId),
  getImageOcrResult: (transferId: string, cacheKey: string): Promise<ImageOcrResult | null> =>
    ipcRenderer.invoke(IpcChannels.imgOcrResultGet, transferId, cacheKey),
  saveImageOcrResult: (
    transferId: string,
    cacheKey: string,
    result: ImageOcrResult
  ): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgOcrResultSet, transferId, cacheKey, result),
  saveImageAs: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgSaveAs, transferId),
  hasImageThumbnail: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgThumbnailHas, transferId),
  cacheImageThumbnail: (transferId: string, bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgThumbnailCache, transferId, bytes),
  search: (query, scope): Promise<SearchResult> =>
    ipcRenderer.invoke(IpcChannels.searchQuery, query, scope),
  searchSenders: (convId: string | null): Promise<string[]> =>
    ipcRenderer.invoke(IpcChannels.msgSearchSenders, convId),
  searchMessages: (options: ConversationSearchOptions): Promise<ConversationMessageHit[]> =>
    ipcRenderer.invoke(IpcChannels.msgSearch, options),
  getMessageContext: (convId: string, seq: number): Promise<MessageView[]> =>
    ipcRenderer.invoke(IpcChannels.msgContext, convId, seq),
  getMessageById: (msgId: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.msgGet, msgId),
  saveAppSettings: (patch: AppSettingsPatch): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.settingsSaveApp, patch),
  setShareRoot: (clear?: boolean): Promise<ShareRootPickResult> =>
    ipcRenderer.invoke(IpcChannels.shareMySetRoot, clear === true),
  setShareMode: (mode: ShareMode): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.shareMySetMode, mode),
  listOwnShareFolder: (path: string): Promise<OwnShareListing | null> =>
    ipcRenderer.invoke(IpcChannels.shareMyList, path),
  revealShareRoot: (path = ''): Promise<boolean> => ipcRenderer.invoke(IpcChannels.shareMyReveal, path),
  listShareGrants: (): Promise<ShareGrantView[]> =>
    ipcRenderer.invoke(IpcChannels.shareGrantList),
  setShareGrant: (nodeId: string, mode: ShareMode | null): Promise<ShareGrantView[]> =>
    ipcRenderer.invoke(IpcChannels.shareGrantSet, nodeId, mode),
  browseShare: (
    peerId: string,
    path: string,
    offset: number,
    snapshotId?: string,
    sort?: ShareSort
  ): Promise<ShareBrowseResult> =>
    ipcRenderer.invoke(IpcChannels.shareBrowse, peerId, path, offset, snapshotId, sort),
  downloadShare: (
    peerId: string,
    paths: string[],
    saveAs?: boolean
  ): Promise<ShareDownloadResult> =>
    ipcRenderer.invoke(IpcChannels.shareDownload, peerId, paths, saveAs === true),
  uploadShare: (
    peerId: string,
    localPaths?: string[],
    directory?: boolean
  ): Promise<ShareUploadResult> =>
    ipcRenderer.invoke(IpcChannels.shareUpload, peerId, localPaths ?? null, directory === true),
  listRecentShareUploads: (limit?: number): Promise<ShareRecentUploadView[]> =>
    ipcRenderer.invoke(IpcChannels.shareRecentUploads, limit ?? 10),
  addManualPeer: (addr: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.netAddPeer, addr),
  scanRange: (cidr: string): Promise<number> => ipcRenderer.invoke(IpcChannels.netScan, cidr),
  importScanRanges: (input: string): Promise<ScanRangeImportResult> =>
    ipcRenderer.invoke(IpcChannels.netImportRanges, input),
  scanAllRanges: (): Promise<ScanProgressView> =>
    ipcRenderer.invoke(IpcChannels.netScanAllRanges),
  setPeerRemark: (nodeId: string, remark: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.peersSetRemark, nodeId, remark),
  openSettings: (target?: 'network'): Promise<void> => ipcRenderer.invoke(IpcChannels.uiOpenSettings, target === 'network' ? 'network' : null),
  mainReady: (): void => ipcRenderer.send(IpcChannels.uiMainReady),
  settingsReady: (): void => ipcRenderer.send(IpcChannels.uiSettingsReady),
  openCabinet: (peerId?: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.uiOpenCabinet, peerId ?? null),
  createGroup: (
    name: string,
    memberIds: string[],
    adminPassword?: string,
    adminHint?: string
  ): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupCreate, name, memberIds, adminPassword, adminHint),
  updateGroup: (groupId: string, patch: GroupPatch): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupUpdate, groupId, patch),
  setGroupAvatar: (
    groupId: string,
    bytes: ArrayBuffer | null,
    adminPassword?: string
  ): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupSetAvatar, groupId, bytes, adminPassword),
  leaveGroup: (groupId: string): Promise<void> => ipcRenderer.invoke(IpcChannels.groupLeave, groupId),
  getGroup: (groupId: string): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupGet, groupId),
  listGroups: (): Promise<GroupView[]> => ipcRenderer.invoke(IpcChannels.groupList),
  sendGroupText: (groupId, text, mentions, replyTo, format, revision) =>
    // 只传成员 ID 的普通数组，不跨进程传递 Vue 响应式代理。
    ipcRenderer.invoke(IpcChannels.groupSend, groupId, text, mentions ? [...mentions] : undefined, replyTo, format, revision),
  startCapture: (convId?: string): Promise<void> => ipcRenderer.invoke(IpcChannels.captureStart, convId),
  captureReady: (): Promise<void> => ipcRenderer.invoke(IpcChannels.captureReady),
  captureDone: (bytes: ArrayBuffer, convId?: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.captureDone, bytes, convId),
  captureSave: (bytes: ArrayBuffer): Promise<CaptureSaveResult> =>
    ipcRenderer.invoke(IpcChannels.captureSave, bytes),
  writeImageToClipboard: (bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.clipboardWriteImage, bytes),
  readImageFromClipboard: (): Promise<ArrayBuffer | null> =>
    ipcRenderer.invoke(IpcChannels.clipboardReadImage),
  fetchStickerSource: (transferId: string): Promise<ImageSourceBytes | null> =>
    ipcRenderer.invoke(IpcChannels.stickerFetchSource, transferId),
  fetchStickerImportSource: (path: string): Promise<ImageSourceBytes | null> =>
    ipcRenderer.invoke(IpcChannels.stickerImportSource, path),
  addSticker: (bytes: ArrayBuffer, ext: string, w: number, h: number): Promise<StickerView | null> =>
    ipcRenderer.invoke(IpcChannels.stickerAdd, bytes, ext, w, h),
  listStickers: (): Promise<StickerView[]> => ipcRenderer.invoke(IpcChannels.stickerList),
  removeSticker: (id: string): Promise<void> => ipcRenderer.invoke(IpcChannels.stickerRemove, id),
  reorderStickers: (ids: string[]): Promise<StickerView[]> =>
    ipcRenderer.invoke(IpcChannels.stickerReorder, ids),
  sendSticker: (targetId: string, stickerId: string, isGroup: boolean): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.stickerSend, targetId, stickerId, isGroup),
  onPeersUpdated: (listener) => subscribe<PeerView[]>(IpcEvents.peersUpdated, listener),
  onUpdateAvailable: (listener) =>
    subscribe<UpdateAvailability | null>(IpcEvents.updateAvailable, listener),
  onMsgNew: (listener) => subscribe<MessageView>(IpcEvents.msgNew, listener),
  onMsgUpdated: (listener) => subscribe<MessageView>(IpcEvents.msgUpdated, listener),
  onMsgStatus: (listener) => subscribe<MsgStatusEvent>(IpcEvents.msgStatus, listener),
  onNudgeReceived: (listener) => subscribe<NudgeEvent>(IpcEvents.nudgeReceived, listener),
  onConvsUpdated: (listener) => subscribe<ConversationUpdate>(IpcEvents.convsUpdated, listener),
  onTransferUpdated: (listener) => subscribe<TransferView>(IpcEvents.transferUpdated, listener),
  onTransferSendBlocked: (listener) => subscribe(IpcEvents.transferSendBlocked, listener),
  onNetState: (listener) => subscribe<NetState>(IpcEvents.netState, listener),
  onGroupUpdated: (listener) => subscribe<GroupView>(IpcEvents.groupUpdated, listener),
  onCaptureInit: (listener) => captureInitReplay.subscribe(listener),
  onCaptured: (listener) => subscribe<MessageView>(IpcEvents.captured, listener),
  onCaptureFailed: (listener) =>
    subscribe<CaptureFailureNotice>(IpcEvents.captureFailed, listener),
  onOpenConv: (listener) => subscribe<string>(IpcEvents.openConv, listener),
  onSettingsUpdated: (listener) => subscribe<SettingsView>(IpcEvents.settingsUpdated, listener),
  onAvatarReady: (listener) => subscribe<string>(IpcEvents.avatarReady, listener),
  onSettingsWindowState: (listener) =>
    subscribe<boolean>(IpcEvents.settingsWindowState, listener),
  onCabinetFocusPeer: (listener) => subscribe<string>(IpcEvents.cabinetFocusPeer, listener),
  onOpenNetworkSettings: (listener) => subscribe<void>(IpcEvents.openNetworkSettings, listener),
  onScanProgress: (listener) => subscribe<ScanProgressView>(IpcEvents.netScanProgress, listener),
  onClipboardPasteImage: (listener): (() => void) =>
    subscribe<void>(IpcEvents.clipboardPasteImage, listener),
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winMinimize),
  toggleMaximizeWindow: (): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.winToggleMaximize),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.winIsMaximized),
  onWinMaximizeChanged: (listener) => subscribe<boolean>(IpcEvents.winMaximizeChanged, listener),
  beginWindowDrag: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winBeginDrag),
  endWindowDrag: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winEndDrag),
  closeWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winClose),
  hideMainWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winHideMain)
}

contextBridge.exposeInMainWorld('pantry', api)
