import { tr } from '../utils/i18n'
import { cancelWindowResume, scheduleWindowResume } from '../utils/window-attention'
import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import type { PeerView } from '../../../shared/ipc'

function samePeer(a: PeerView, b: PeerView): boolean {
  return a.nodeId === b.nodeId && a.nick === b.nick && a.remark === b.remark &&
    a.company === b.company && a.dept === b.dept && a.team === b.team &&
    a.host === b.host && a.avatar === b.avatar && a.avatarHash === b.avatarHash &&
    a.platform === b.platform && a.ip === b.ip && a.mac === b.mac && a.online === b.online &&
    a.lastSeen === b.lastSeen && a.ver === b.ver &&
    a.caps.length === b.caps.length && a.caps.every((cap, i) => cap === b.caps[i])
}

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
      let received = false
      let deferred: PeerView[] | undefined
      const replace = (peers: PeerView[]) => {
        const previous = this.byId
        const next = peers.map(peer => {
          const old = previous(peer.nodeId)
          return old && samePeer(old, peer) ? old : peer
        })
        if (next.length !== this.peers.length || next.some((peer, i) => this.peers[i] !== peer)) {
          this.peers = markRaw(next)
        }
      }
      // 各窗口独立订阅。隐藏主窗时保留最新一份，不阻塞其他窗口的在线状态。
      window.pantry.onPeersUpdated(peers => {
        received = true
        if (document.hidden) deferred = peers
        else {
          deferred = undefined
          replace(peers)
        }
      })
      const resume = () => {
        if (!deferred) return
        replace(deferred)
        deferred = undefined
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) cancelWindowResume(resume)
        else if (deferred) scheduleWindowResume(resume)
      })
      const initial = await window.pantry.getPeers()
      if (!received) replace(initial)
    }
  }
})
