import { computed } from 'vue'
import { defineStore } from 'pinia'
import { contactIdentities } from '../utils/contact-identity'
import { usePeersStore } from './peers'
import { useNwtStore } from './nwt'

// 先按完整通讯录区分同名，再由各入口决定哪些人可以选。
export const useDirectoryStore = defineStore('directory', () => {
  const peers = usePeersStore()
  const nwt = useNwtStore()
  const identities = computed(() => contactIdentities([...peers.peers, ...nwt.directoryPeers]))
  return { identities }
})
