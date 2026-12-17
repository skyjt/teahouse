import { defineStore } from 'pinia'
import { markRaw, shallowReactive } from 'vue'
import { patchConversations, subscribeConversations } from '../utils/conversation-updates'
import type {
  ConversationView,
  ForwardResult,
  ForwardTarget,
  MessageView,
  NudgeEvent,
  NudgeResult,
  SettingsView,
  TableTextMeta
} from '../../../shared/ipc'
import type { PkGame } from '../../../shared/pk'
import { flushWindowResume, isWindowAttended } from '../utils/window-attention'
import { createConversationDrafts } from '../utils/conversation-drafts'

// 主进程聊天数据的投影 + 乐观更新（tech-design §7 状态流）
let nudgeClearTimer: ReturnType<typeof setTimeout> | null = null
let nudgeOpenRun = 0
let navigationRun = 0
// 移除聊天的 10 秒撤回窗口（决议 #125）：commit 定时器 + 每秒倒计时
let removalCommitTimer: ReturnType<typeof setTimeout> | null = null
let removalTickTimer: ReturnType<typeof setInterval> | null = null

interface MessageCache {
  list: MessageView[]
  ids: Set<string>
  byId: Map<string, MessageView>
  lastUsed: number
}

let cacheUse = 0
const messageCaches = shallowReactive(new Map<string, MessageCache>())
const messageRequests = new Map<string, Promise<MessageView | null>>()

// 读取最新页期间，暂存同一会话的回显与事件，避免把最新消息直接拼到搜索片段后。
interface LatestRead {
  convId: string
  run: number
  page: Promise<MessageView[] | null>
  arrivals: Map<string, MessageView>
  updates: Map<string, Partial<MessageView>>
}
let latestRead: LatestRead | undefined

function readingLatest(convId: string): LatestRead | undefined {
  return latestRead?.convId === convId && latestRead.run === navigationRun ? latestRead : undefined
}

function rebuildMessageCache(convId: string, list: MessageView[]): MessageCache {
  const cache: MessageCache = {
    list,
    ids: new Set<string>(),
    byId: shallowReactive(new Map<string, MessageView>()),
    lastUsed: ++cacheUse
  }
  for (const msg of list) {
    cache.ids.add(msg.id)
    cache.byId.set(msg.id, msg)
  }
  messageCaches.set(convId, cache)
  return cache
}

function messageCacheFor(convId: string, list: MessageView[]): MessageCache {
  const cache = messageCaches.get(convId)
  return cache && cache.list === list ? cache : rebuildMessageCache(convId, list)
}

function dropMessageCache(convId: string): void {
  messageCaches.delete(convId)
}

interface PendingRemoval {
  convId: string
  name: string
  secondsLeft: number
}

type ConversationOpenScrollMode = 'restore' | 'latest' | 'target'

interface OpenConversationOptions {
  scroll?: ConversationOpenScrollMode
}

interface ConversationScrollPosition {
  top: number
  atBottom: boolean
}

/** 只保存定位信息。跨页返回时重新读取原窗口，避免复活已撤回的消息。 */
export interface QuoteOrigin {
  id: string
  seq: number
  offset: number
  historyId?: string
}

interface MessageTarget {
  id: string
  historyId?: string
  offset?: number
  origin?: QuoteOrigin
}

export const useChatStore = defineStore('chat', {
  state: () => ({
    convs: [] as ConversationView[],
    activeConvId: null as string | null,
    visibleConvId: null as string | null,
    visibleTail: null as number | null,
    /** 主动收起后保持空白，远端抖一抖不能代替用户重新打开。 */
    hiddenConvId: null as string | null,
    /** 仅驻留当前进程；收起/切换不丢草稿，不写入磁盘。 */
    drafts: createConversationDrafts(),
    /** 本次打开会话后消息区应如何定位（纯渲染层状态，决议 #111） */
    openScrollMode: 'latest' as ConversationOpenScrollMode,
    openScrollRun: 0,
    openScrollConvId: null as string | null,
    /** convId → 离开会话时的滚动位置 */
    scrollPositions: {} as Record<string, ConversationScrollPosition>,
    /** convId → 已加载消息（按 seq 升序） */
    messages: {} as Record<string, MessageView[]>,
    /** 搜索跳转后的高亮目标（短暂） */
    highlightId: null as string | null,
    scrollTarget: null as MessageTarget | null,
    /** 正在查看历史窗口（非最新页）——显示"回到最新"按钮 */
    viewingHistory: false,
    selfId: '',
    selfNick: '',
    selfAvatar: -1,
    selfAvatarHash: '',
    lastNudge: null as NudgeEvent | null,
    /** 移除聊天的待删除项（决议 #125）：非空时该会话在列表中隐藏，10 秒倒计时内可撤回 */
    pendingRemoval: null as PendingRemoval | null,
    initialized: false
  }),
  getters: {
    hasDraft: state => state.drafts.has,
    conversationsById: state => new Map(state.convs.map(row => [row.id, row])),
    activeConv(): ConversationView | null {
      return this.activeConvId ? this.conversationsById.get(this.activeConvId) ?? null : null
    },
    activeMessages(state): MessageView[] {
      return state.activeConvId ? (state.messages[state.activeConvId] ?? []) : []
    },
    /** 会话列表展示用：隐藏处于撤回窗口内的待删除会话（决议 #125） */
    visibleConvs(state): ConversationView[] {
      const hidden = state.pendingRemoval?.convId
      return hidden ? state.convs.filter((c) => c.id !== hidden) : state.convs
    },
    totalUnread(state): number {
      const hidden = state.pendingRemoval?.convId
      return state.convs.reduce((sum, c) => (c.id === hidden ? sum : sum + c.unread), 0)
    }
  },
  actions: {
    setSelfProfile(nodeId: string, settings: Pick<SettingsView, 'nick' | 'avatar' | 'avatarHash'>): void {
      this.selfId = nodeId
      this.selfNick = settings.nick
      this.selfAvatar = settings.avatar
      this.selfAvatarHash = settings.avatarHash
    },

    async init(showChat?: () => void): Promise<void> {
      if (this.initialized) return
      this.initialized = true
      const initial = subscribeConversations(window.pantry, update => {
        if ('rows' in update) this.convs = markRaw(update.rows.map(row => shallowReactive(row)))
        else this.convs = patchConversations(this.convs, this.conversationsById, update.changed, update.removed)
        flushWindowResume()
      })
      window.pantry.onMsgNew((msg) => {
        // 首次打开可能还没有缓存。此时也必须合并读取期间送达的消息。
        const pending = readingLatest(msg.convId)
        if (pending) {
          pending.arrivals.set(msg.id, msg)
          return
        }
        if (msg.convId === this.activeConvId && (this.viewingHistory || this.openScrollMode === 'target')) {
          if (msg.isMine || msg.systemRef?.key === 'nudge.sent') {
            void this.pushOwn(msg)
            return
          }
          if (this.viewingHistory) return
        }
        if (this.messages[msg.convId]) this.appendConversationMessage(msg.convId, msg)
        // 消息到达时尚未渲染。由聊天区报告实际可见的末行，避免上翻、加载和切换时提前置读。
      })
      window.pantry.onMsgUpdated((msg) => {
        readingLatest(msg.convId)?.updates.set(msg.id, msg)
        const list = this.messages[msg.convId]
        const target = list && messageCacheFor(msg.convId, list).byId.get(msg.id)
        if (target) Object.assign(target, msg)
      })
      // 回到窗口时补置读当前会话攒下的未读，托盘闪烁与角标同步停止（决议 #220）
      window.addEventListener('focus', () => this.readVisibleConversation())
      window.pantry.onMsgStatus((event) => {
        this.updateConversationMessageStatus(event.convId, event.id, event.status)
      })
      window.pantry.onNudgeReceived((event) => {
        if (this.hiddenConvId) return
        const run = ++nudgeOpenRun
        void this.openConv(event.convId, { scroll: 'latest' }).then(() => {
          if (run !== nudgeOpenRun) return
          this.lastNudge = event
          if (nudgeClearTimer) clearTimeout(nudgeClearTimer)
          nudgeClearTimer = setTimeout(() => {
            if (this.lastNudge?.ts === event.ts && this.lastNudge.peerId === event.peerId) {
              this.lastNudge = null
            }
          }, 3000)
        })
      })
      // 点系统通知/托盘 → 直达对应会话（F-SYS-2），单聊群聊通用
      window.pantry.onOpenConv((convId) => {
        void this.openConv(convId, { scroll: 'latest' }).then(() => {
          if (this.activeConvId === convId) showChat?.()
        })
      })
      window.pantry.onCaptured((message) => this.pushOwn(message))
      await initial
    },

    reportVisibleTail(id: string | null, seq: number | null): void {
      this.visibleConvId = id
      this.visibleTail = seq
      this.readVisibleConversation()
    },

    readVisibleConversation(): void {
      const id = this.visibleConvId
      const seq = this.visibleTail
      if (!id || seq === null || id !== this.activeConvId || this.viewingHistory || !isWindowAttended()) return
      const conv = this.activeConv
      if (!conv?.unread || seq !== this.messages[id]?.at(-1)?.seq || (conv.lastSeq !== undefined && seq < conv.lastSeq)) return
      void window.pantry.markRead(id, seq)
    },

    /** 仅会话列表具有再次点击收起语义；通知、搜索等入口始终打开。 */
    async toggleConv(convId: string): Promise<void> {
      if (this.activeConvId !== convId) {
        await this.openConv(convId)
        return
      }
      ++navigationRun
      ++nudgeOpenRun
      this.hiddenConvId = convId
      this.activeConvId = null
      this.highlightId = null
      this.scrollTarget = null
      this.viewingHistory = false
      this.lastNudge = null
      if (nudgeClearTimer) clearTimeout(nudgeClearTimer)
      nudgeClearTimer = null
    },

    /** 从通讯录或会话列表进入会话 */
    async openPeer(
      peerNodeId: string,
      options: OpenConversationOptions = { scroll: 'latest' },
      run = ++navigationRun
    ): Promise<void> {
      this.hiddenConvId = null
      const scroll = options.scroll ?? 'latest'
      const conv = await window.pantry.openConversation(peerNodeId)
      if (!conv || run !== navigationRun) return
      this.upsertConversation(conv)
      await this.openPage(conv.id, scroll)
    },

    /** 按会话 id 打开（会话列表 / 群会话 / 通知跳转通用）：用户主动进入默认看最新（决议 #192）。 */
    async openConv(convId: string, options: OpenConversationOptions = { scroll: 'latest' }): Promise<void> {
      const run = ++navigationRun
      this.hiddenConvId = null
      const scroll = options.scroll ?? 'latest'
      if (convId.startsWith('single:')) {
        await this.openPeer(convId.slice(7), { scroll }, run)
        return
      }
      await this.openPage(convId, scroll)
    },

    async openPage(convId: string, scroll: ConversationOpenScrollMode): Promise<void> {
      this.openScrollConvId = null
      this.activeConvId = convId
      this.highlightId = null
      this.scrollTarget = null
      this.viewingHistory = false
      // latest 入口（通知 / 托盘直达等）重载最新页，不复用可能过期 / 历史的缓存（决议 #133）
      if (scroll === 'latest' || !this.messages[convId]) await this.backToLatest(undefined, navigationRun)
      else this.requestConversationScroll(scroll)
    },

    /** 搜索结果跳转：载入目标前后窗口并短暂高亮（ui-design §6） */
    async jumpToMessage(
      convId: string, seq: number, msgId: string,
      current: () => boolean = () => true,
      target: MessageTarget = { id: msgId, historyId: msgId }
    ): Promise<boolean> {
      if (!current()) return false
      const run = ++navigationRun
      // 引用和返回优先沿用当前这段连续记录，不裁掉已经加载的页。
      const cached = (target.origin || target.offset !== undefined) && this.activeConvId === convId
        ? this.getCachedMessage(convId, msgId) : undefined
      const ctx = cached ? undefined : await window.pantry.getMessageContext(convId, seq)
      const match = cached ?? ctx?.find(m => m.id === msgId)
      if (run !== navigationRun || !current() || !match || match.convId !== convId || match.status === 'recalled') return false
      let conv = this.conversationsById.get(convId)
      const single = convId.startsWith('single:')
      if (!conv || (single && this.activeConvId !== convId)) {
        const restored = await window.pantry.openConversation(convId.slice(single ? 7 : 6), single ? 'single' : 'group')
        if (!restored || run !== navigationRun || !current()) return false
        this.upsertConversation(restored)
        conv = restored
      }
      if (this.pendingRemoval?.convId === convId) this.undoRemoveConversation()
      this.hiddenConvId = null
      this.activeConvId = convId
      if (ctx) {
        this.setConversationMessages(convId, ctx)
        const tail = ctx[ctx.length - 1]
        this.viewingHistory = conv.lastSeq === undefined ? tail.ts < conv.lastTs : tail.seq < conv.lastSeq
      }
      this.scrollTarget = target
      this.highlightId = msgId
      this.requestConversationScroll('target')
      const scrollRun = this.openScrollRun
      setTimeout(() => {
        if (scrollRun === this.openScrollRun && this.highlightId === msgId) this.highlightId = null
      }, 2600)
      return true
    },
    async getMessageById(msgId: string): Promise<MessageView | null> {
      let request = messageRequests.get(msgId)
      if (!request) {
        request = window.pantry.getMessageById(msgId)
          .catch(() => null) // 读取失败沿用不可用提示，下次读取仍可重试。
          .finally(() => messageRequests.delete(msgId))
        messageRequests.set(msgId, request)
      }
      return request
    },
    getCachedMessage(convId: string, msgId: string): MessageView | undefined {
      const list = this.messages[convId]
      return list ? messageCacheFor(convId, list).byId.get(msgId) : undefined
    },
    async getConversationMessage(convId: string, msgId: string): Promise<MessageView | null> {
      const source = this.getCachedMessage(convId, msgId) ?? await this.getMessageById(msgId)
      return source?.convId === convId ? source : null
    },
    async jumpToMessageById(convId: string, msgId: string, origin?: QuoteOrigin, current: () => boolean = () => true): Promise<boolean> {
      if (this.activeConvId !== convId || !current()) return false
      const run = ++navigationRun
      const source = await this.getConversationMessage(convId, msgId)
      if (!source || source.status === 'recalled' || run !== navigationRun || this.activeConvId !== convId) return false
      return this.jumpToMessage(convId, source.seq, msgId, current, { id: msgId, origin })
    },

    async returnFromQuote(current: () => boolean = () => true): Promise<boolean> {
      const origin = this.scrollTarget?.origin
      const id = this.activeConvId
      if (!origin || !id) return false
      return this.jumpToMessage(id, origin.seq, origin.id, current,
        { id: origin.id, offset: origin.offset, historyId: origin.historyId })
    },

    showLatest(): void {
      if (this.viewingHistory) return
      ++navigationRun
      this.requestConversationScroll('latest')
    },

    async backToLatest(sent?: MessageView, openingRun?: number): Promise<void> {
      const convId = this.activeConvId
      if (!convId) return
      const pending = readingLatest(convId)
      if (pending) {
        if (sent) pending.arrivals.set(sent.id, sent)
        await pending.page
        return
      }
      // 自动刷新沿用发言时的导航，不能取消用户随后发起的会话切换或搜索。
      const run = openingRun ?? (sent ? navigationRun : ++navigationRun)
      const read: LatestRead = {
        convId, run, arrivals: new Map(), updates: new Map(),
        page: window.pantry.pageMessages(convId, null, 50).catch(() => null)
      }
      if (sent) read.arrivals.set(sent.id, sent)
      latestRead = read
      const messages = await read.page
      if (latestRead === read) latestRead = undefined
      if (run !== navigationRun || this.activeConvId !== convId) return
      if (!messages) {
        // 发送已经成功。保留原页和“回到最新”，不要让输入框恢复草稿导致重复发送。
        this.viewingHistory = true
        return
      }
      const rows = new Map(messages.map(m => [m.id, m]))
      const tail = messages[messages.length - 1]?.seq ?? 0
      for (const m of read.arrivals.values()) {
        if (m.seq > tail && !rows.has(m.id)) rows.set(m.id, m)
      }
      for (const [id, changes] of read.updates) {
        const row = rows.get(id)
        if (row) Object.assign(row, changes)
      }
      this.setConversationMessages(convId, [...rows.values()].sort((a, b) => a.seq - b.seq))
      this.viewingHistory = false
      this.highlightId = null
      this.requestConversationScroll('latest')
    },

    requestConversationScroll(mode: ConversationOpenScrollMode): void {
      if (mode !== 'target') {
        this.highlightId = null
        this.scrollTarget = null
      }
      this.openScrollMode = mode
      this.openScrollRun += 1
      const id = this.activeConvId
      this.openScrollConvId = id
      if (id && this.messages[id]) messageCacheFor(id, this.messages[id]).lastUsed = ++cacheUse
      this.pruneInactiveMessages()
    },

    setConversationMessages(convId: string, messages: MessageView[]): void {
      this.messages[convId] = messages
      rebuildMessageCache(convId, this.messages[convId] ?? [])
      this.pruneInactiveMessages()
    },

    /** 只释放闲置投影；当前阅读与移除撤回窗口不参与预算（决议 #298）。 */
    pruneInactiveMessages(): void {
      const inactive = Object.entries(this.messages)
        .filter(([id]) => id !== this.activeConvId && id !== this.pendingRemoval?.convId)
        .map(([id, list]) => ({ id, cache: messageCacheFor(id, list) }))
        .sort((a, b) => a.cache.lastUsed - b.cache.lastUsed)
      let count = inactive.length
      let total = inactive.reduce((sum, item) => sum + item.cache.list.length, 0)
      for (const { id, cache } of inactive) {
        if (count <= 10 && total <= 3000) break
        delete this.messages[id]
        dropMessageCache(id)
        count -= 1
        total -= cache.list.length
      }
    },

    appendConversationMessage(convId: string, msg: MessageView): boolean {
      const pending = readingLatest(convId)
      if (pending) {
        if (pending.arrivals.has(msg.id)) return false
        pending.arrivals.set(msg.id, msg)
        return true
      }
      const list = (this.messages[convId] ??= [])
      const cache = messageCacheFor(convId, list)
      if (cache.ids.has(msg.id)) return false
      list.push(msg)
      const stored = list[list.length - 1]
      cache.ids.add(stored.id)
      cache.byId.set(stored.id, stored)
      if (convId !== this.activeConvId) this.pruneInactiveMessages()
      return true
    },

    prependEarlierMessages(convId: string, messages: MessageView[]): number {
      const list = (this.messages[convId] ??= [])
      const cache = messageCacheFor(convId, list)
      const fresh = messages.filter((msg) => !cache.ids.has(msg.id))
      if (fresh.length === 0) return 0
      this.setConversationMessages(convId, [...fresh, ...list])
      return fresh.length
    },

    trimConversationHead(convId: string, keep = 300): number {
      const list = this.messages[convId]
      const normalizedKeep = Math.max(0, Math.floor(keep))
      if (!list || list.length <= normalizedKeep) return 0
      const trimmed = list.length - normalizedKeep
      this.setConversationMessages(convId, normalizedKeep > 0 ? list.slice(-normalizedKeep) : [])
      return trimmed
    },

    updateConversationMessageStatus(convId: string, msgId: string, status: MessageView['status']): void {
      const pending = readingLatest(convId)
      if (pending) pending.updates.set(msgId, { ...pending.updates.get(msgId), status })
      const list = this.messages[convId]
      if (!list) return
      const target = messageCacheFor(convId, list).byId.get(msgId)
      if (target) target.status = status
    },

    rememberConversationScroll(convId: string, top: number, atBottom: boolean): void {
      this.scrollPositions[convId] = {
        top: Math.max(0, Math.round(top)),
        atBottom
      }
    },

    forgetConversationScrolls(): void {
      this.scrollPositions = {}
    },

    upsertConversation(conv: ConversationView): void {
      this.convs = patchConversations(this.convs, this.conversationsById, [conv], [])
    },

    async pinConversation(convId: string, pinned: boolean): Promise<void> {
      await window.pantry.pinConversation(convId, pinned)
    },

    async muteConversation(convId: string, muted: boolean): Promise<void> {
      await window.pantry.muteConversation(convId, muted)
    },

    /**
     * 移除聊天（决议 #125）：二次确认后调用——先本地隐藏会话并开 10 秒撤回窗口，期间不落库；
     * 10 秒内撤回则恢复，超时才真正删除聊天记录（消息 + 全文索引 + 会话条目）。
     */
    requestRemoveConversation(convId: string, name: string): void {
      // 一次只保留一个待删除项：已有未决删除先立即落库
      if (this.pendingRemoval) void this.commitRemoval()
      this.clearRemovalTimers()
      this.pendingRemoval = { convId, name, secondsLeft: 10 }
      if (this.activeConvId === convId) this.activeConvId = null
      removalTickTimer = setInterval(() => {
        if (this.pendingRemoval && this.pendingRemoval.secondsLeft > 0) {
          this.pendingRemoval.secondsLeft -= 1
        }
      }, 1000)
      removalCommitTimer = setTimeout(() => {
        void this.commitRemoval()
      }, 10000)
    },

    /** 撤回移除：取消倒计时并恢复会话（无任何落库删除） */
    undoRemoveConversation(): void {
      this.clearRemovalTimers()
      this.pendingRemoval = null
    },

    /** 倒计时结束或被新移除挤掉时落库：真正删除聊天记录 */
    async commitRemoval(): Promise<void> {
      const pending = this.pendingRemoval
      this.clearRemovalTimers()
      this.pendingRemoval = null
      if (!pending) return
      await window.pantry.removeConversation(pending.convId)
      delete this.messages[pending.convId]
      dropMessageCache(pending.convId)
      delete this.scrollPositions[pending.convId]
      this.drafts.remove(pending.convId)
    },

    clearRemovalTimers(): void {
      if (removalCommitTimer) {
        clearTimeout(removalCommitTimer)
        removalCommitTimer = null
      }
      if (removalTickTimer) {
        clearInterval(removalTickTimer)
        removalTickTimer = null
      }
    },

    async loadEarlier(): Promise<number> {
      const convId = this.activeConvId
      if (!convId) return 0
      const run = navigationRun
      const list = this.messages[convId]
      if (!list) return 0
      const before = list.length > 0 ? list[0].seq : null
      const earlier = await window.pantry.pageMessages(convId, before, 50)
      if (run !== navigationRun || this.activeConvId !== convId || this.messages[convId] !== list) return 0
      return this.prependEarlierMessages(convId, earlier)
    },

    async send(text: string, mentions: string[] = [], replyTo?: string, format?: 'markdown', learningRevision?: number): Promise<boolean> {
      const conv = this.activeConv
      if (!conv) return false
      const run = navigationRun
      const learning = learningRevision !== undefined && !mentions.length && !replyTo && !format ? [learningRevision] : []
      const view =
        conv.type === 'group'
          ? await window.pantry.sendGroupText(conv.peerId, text, mentions, replyTo, format, ...learning)
          : await window.pantry.sendText(conv.peerId, text, replyTo, format, ...learning)
      return this.pushOwn(view, run)
    },

    async sendTextFile(convId: string, text: string): Promise<boolean> {
      if (convId !== this.activeConvId) return false
      const run = navigationRun
      return this.pushOwn(await window.pantry.sendTextFile(convId, text), run)
    },

    async resend(msgId: string): Promise<void> {
      await window.pantry.resendMessage(msgId)
    },

    async recall(msgId: string): Promise<boolean> {
      return window.pantry.recallMessage(msgId)
    },

    async sendNudge(): Promise<NudgeResult> {
      const conv = this.activeConv
      if (!conv || conv.type !== 'single') return { ok: false, reason: 'invalid' }
      return window.pantry.sendNudge(conv.peerId)
    },

    async sendPk(game: PkGame): Promise<boolean> {
      const conv = this.activeConv
      if (!conv) return false
      const run = navigationRun
      return this.pushOwn(await window.pantry.sendPk(conv.id, game), run)
    },

    async forward(msgId: string, targets: ForwardTarget[]): Promise<ForwardResult> {
      const run = navigationRun
      const result = await window.pantry.forwardMessage(msgId, targets)
      for (const msg of result.messages) {
        await this.pushOwn(msg, run)
      }
      return result
    },

    /** 发文件（选择器或拖拽）；对方离线时主进程返回 null（决议 #4） */
    async sendFilePaths(paths: string[], target?: ConversationView): Promise<boolean> {
      const conv = target ?? this.activeConv
      if (!conv) return false
      const run = navigationRun
      const view =
        conv.type === 'group'
          ? await window.pantry.offerGroupFiles(conv.peerId, paths)
          : await window.pantry.offerFiles(conv.peerId, paths)
      return this.pushOwn(view, run)
    },

    /** 磁盘图片按图片消息发送（拖拽图片/选择器） */
    async sendImagePath(path: string, target?: ConversationView): Promise<boolean> {
      const conv = target ?? this.activeConv
      if (!conv) return false
      const run = navigationRun
      const view =
        conv.type === 'group'
          ? await window.pantry.offerGroupImagePath(conv.peerId, path)
          : await window.pantry.offerImagePath(conv.peerId, path)
      return this.pushOwn(view, run)
    },

    /** 粘贴的图片字节（截图 Ctrl+V） */
    async sendImageBytes(name: string, bytes: ArrayBuffer, tableText?: TableTextMeta): Promise<boolean> {
      const conv = this.activeConv
      if (!conv) return false
      const run = navigationRun
      const view =
        conv.type === 'group'
          ? await window.pantry.sendGroupImageBytes(conv.peerId, name, bytes, tableText)
          : await window.pantry.sendImageBytes(conv.peerId, name, bytes, tableText)
      return this.pushOwn(view, run)
    },

    /** 发送收藏的表情包（单聊 / 群聊均复用图片传输通道） */
    async sendSticker(stickerId: string): Promise<boolean> {
      const conv = this.activeConv
      if (!conv) return false
      const run = navigationRun
      const view = await window.pantry.sendSticker(conv.peerId, stickerId, conv.type === 'group')
      return this.pushOwn(view, run)
    },

    async pushOwn(view: MessageView | null, run = navigationRun): Promise<boolean> {
      if (!view) return false
      const pending = readingLatest(view.convId)
      if (pending) {
        pending.arrivals.set(view.id, view)
        await pending.page
        return true
      }
      if (view.convId === this.activeConvId && (this.viewingHistory || this.openScrollMode === 'target')) {
        if (run === navigationRun) await this.backToLatest(view)
        return true
      }
      if (this.messages[view.convId]) this.appendConversationMessage(view.convId, view)
      if (view.convId === this.activeConvId && run === navigationRun) {
        this.viewingHistory = false
        this.requestConversationScroll('latest')
      }
      return true
    }
  }
})
