import { ref, shallowRef, watch } from 'vue'
import type { ConversationView, PantryApi, TransferView } from '../../../shared/ipc'

type StorageApi = Pick<PantryApi, 'listConversations' | 'getPeers' | 'listGroups' | 'listTransfers'>

export function useSettingsStorage(visible: () => boolean, api: StorageApi = window.pantry) {
  const storageState = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const conversations = shallowRef<ConversationView[]>([])
  const contactNames = shallowRef<Record<string, string[]>>({})
  const groupNames = shallowRef<Record<string, string>>({})
  const transfers = shallowRef<TransferView[]>([])

  async function loadStorage(): Promise<void> {
    if (storageState.value === 'loading') return
    storageState.value = 'loading'
    try {
      const [convs, peers, groups, recent] = await Promise.all([
        api.listConversations(), api.getPeers(), api.listGroups(), api.listTransfers(30)
      ])
      conversations.value = convs
      contactNames.value = Object.fromEntries(peers.map(p => [p.nodeId, [p.remark, p.nick].filter(Boolean)]))
      groupNames.value = Object.fromEntries(groups.map(g => [g.groupId, g.name]))
      transfers.value = recent
      storageState.value = 'ready'
    } catch {
      storageState.value = 'failed'
    }
  }

  watch(visible, open => {
    if (open && storageState.value === 'idle') void loadStorage()
  }, { immediate: true })

  return { storageState, loadStorage, conversations, contactNames, groupNames, transfers }
}
