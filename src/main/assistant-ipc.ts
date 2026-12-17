import { ipcMain, safeStorage, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { IpcChannels, IpcEvents } from '../shared/ipc'
import { emptyAssistantSettings, type AssistantPatch } from '../shared/assistant'
import { AssistantConfig } from './store/assistant-config'
import { AssistantService, assistantFailure } from './services/assistant'
import type { AppDatabase } from './store/db'
import { nwtInboxContacts } from './store/nwt-history'

interface Windows {
  main(): WebContents | undefined
  settings(): WebContents | undefined
  closing(): boolean
}

interface AssistantOptions extends Windows {
  dataRoot(): string
  database(): AppDatabase | null
  temporaryStorage(): boolean
  nameOf(id: string): string
  selfId(): string
  selfName(): string
  adapterAddress(): string | undefined
}

function systemCipher() {
  // Electron 22 无法辨认 Linux 的 basic_text 后端，改由 AssistantConfig 使用当前用户的本地密钥。
  try {
    return process.platform !== 'linux' && safeStorage.isEncryptionAvailable() ? safeStorage : undefined
  } catch {
    return undefined
  }
}

export function registerAssistant(options: AssistantOptions): () => AssistantService | undefined {
  let service: AssistantService | undefined
  const observed = new WeakSet<WebContents>()
  function allowed(event: IpcMainInvokeEvent, mainOnly = false): boolean {
    const sender = event.sender
    if (options.closing() || sender.isDestroyed() || event.senderFrame !== sender.mainFrame ||
        (sender !== options.main() && (mainOnly || sender !== options.settings()))) return false
    if (!observed.has(sender)) {
      observed.add(sender)
      const owner = sender.id
      sender.once('destroyed', () => service?.cancelAll(owner))
      sender.on('did-start-loading', () => service?.cancelAll(owner))
      sender.on('render-process-gone', () => service?.cancelAll(owner))
    }
    return true
  }

  function current(): AssistantService {
    service ??= new AssistantService({
      config: new AssistantConfig(options.dataRoot(), systemCipher()),
      nameOf: options.nameOf, database: options.database, adapterAddress: options.adapterAddress,
      temporaryStorage: options.temporaryStorage,
      selfId: options.selfId, selfName: options.selfName,
      habitsChanged: () => options.main()?.send(IpcEvents.assistantHabitsChanged),
      updated: view => {
        for (const target of [options.main(), options.settings()]) {
          if (target && !target.isDestroyed()) target.send(IpcEvents.assistantSettings, view)
        }
      },
      unread: batch => options.main()?.send(IpcEvents.assistantUnread, batch)
    })
    return service
  }

  const denied = { ok: false, error: 'unavailable' }
  ipcMain.handle(IpcChannels.assistantSettings, event => allowed(event) ? current().view() : emptyAssistantSettings())
  ipcMain.handle(IpcChannels.assistantCompatChats, event => {
    const db = allowed(event) && options.database()
    return db ? nwtInboxContacts(db) : []
  })
  ipcMain.handle(IpcChannels.assistantSave, (event, patch: AssistantPatch) => {
    if (!allowed(event)) return denied
    try {
      return { ok: true, value: current().save(patch) }
    } catch (error) {
      return assistantFailure(error)
    }
  })
  ipcMain.handle(IpcChannels.assistantTest, (event, id, endpoint, key) =>
    allowed(event) ? current().test(event.sender.id, id, endpoint, key) : denied)
  ipcMain.handle(IpcChannels.assistantModels, (event, id, endpoint, key) =>
    allowed(event) ? current().listModels(event.sender.id, id, endpoint, key) : denied)
  ipcMain.handle(IpcChannels.assistantRun, (event, request) => {
    if (!allowed(event, true)) return denied
    // 设置窗口可能刚切换服务，主窗口尚未收到更新。旧窗口携带的历史不能交给新服务。
    const assistant = current()
    if (request?.revision !== assistant.view().revision) return { ok: false, error: 'stale' }
    return assistant.run(event.sender.id, request, text => {
      if (allowed(event, true)) event.sender.send(IpcEvents.assistantDelta, { id: request.id, text })
    })
  })
  ipcMain.handle(IpcChannels.assistantTodos, (event, request) => {
    if (!allowed(event, true)) return denied
    try {
      return { ok: true, value: current().todos(request) }
    } catch (error) {
      return assistantFailure(error)
    }
  })
  ipcMain.handle(IpcChannels.assistantFollowUp, (event, request) => {
    if (!allowed(event, true)) return denied
    try {
      return { ok: true, value: current().followUp(request) }
    } catch (error) {
      return assistantFailure(error)
    }
  })
  ipcMain.handle(IpcChannels.assistantMemories, (event, request) => {
    if (!allowed(event, true)) return denied
    try {
      return { ok: true, value: current().memories(request) }
    } catch (error) {
      return assistantFailure(error)
    }
  })
  ipcMain.handle(IpcChannels.assistantHabits, (event, request) => {
    if (!allowed(event, true)) return denied
    try {
      return { ok: true, value: current().habits(request) }
    } catch (error) {
      return assistantFailure(error)
    }
  })
  ipcMain.handle(IpcChannels.assistantCancel, (event, id) => {
    if (allowed(event)) service?.cancel(event.sender.id, id)
  })
  return () => service
}
