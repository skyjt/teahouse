import { tr } from '../utils/i18n'
import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import type { PeerView } from '../../../shared/ipc'

// 主进程数据的只读投影（tech-design §7 状态流）
export const usePeersStore = defineStore('peers', {
  state: () => ({
    peers: [] as PeerView[],
    initialized: false
  }),
  getters: {
    onlineCount: (state) => {
      let count = 0
      for (const peer of state.peers) {
        if (peer.online) count += 1
      }
      return count
    },
    /** 统一显示名：备注优先于昵称（F-DISC-9） */
    nameOf(): (nodeId: string) => string {
      const lookup = this.byId
      return nodeId => {
        const peer = lookup(nodeId)
        return peer ? peer.remark || peer.nick : tr('未知节点')
      }
    },
    byId: (state) => {
      const map = new Map<string, PeerView>()
      for (const p of state.peers) map.set(p.nodeId, p)
      return (nodeId: string) => map.get(nodeId)
    }
  },
  actions: {
    async init(): Promise<void> {
      if (this.initialized) return
      this.initialized = true
      // IPC 每次替换整份只读快照，不为每个人的每个字段创建响应式依赖。
      const initial = this.peers
      window.pantry.onPeersUpdated((peers) => {
        this.peers = markRaw(peers)
      })
      const peers = await window.pantry.getPeers()
      if (this.peers === initial) this.peers = markRaw(peers)
    }
  }
})
