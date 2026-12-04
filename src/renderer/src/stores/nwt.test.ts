import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NwtView } from '../../../shared/nwt'
import { useNwtStore } from './nwt'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllGlobals())

it('shows the detected client in contacts, search and recents with independent unread counts', async () => {
  const ip = '192.0.2.11'
  const view: NwtView = { running: true, error: '', targets: ['192.0.2.12'], peers: [
    { ip, client: 'nwt', name: '内勤 A', group: '办公室', seen: 1, online: true }
  ], messages: [{ id: 'first', ip, at: 2, state: 'received', text: '你好' }] }
  vi.stubGlobal('window', { pantry: { getNwt: async () => structuredClone(view) } })
  const store = useNwtStore()
  await store.reload()
  expect(store.contacts.map(p => p.client)).toEqual(['nwt', 'ipmsg'])
  expect(store.match('NWT').map(p => p.ip)).toEqual([ip])
  expect(store.match('办公室')).toHaveLength(1)
  expect(store.match('.12')[0]?.client).toBe('ipmsg')
  store.open(ip)
  expect(store.activeIp).toBe(ip)
  expect(store.totalUnread).toBe(1)
  store.markRead(ip)
  view.messages.push({ id: 'second', ip, at: 3, state: 'received', text: '文件', file: { name: '截图.png', size: 72, state: 'offered' } })
  await store.reload()
  expect(store.recent[0]).toMatchObject({ peer: { ip, client: 'nwt' }, last: { id: 'second' }, unread: 1 })
  store.open('203.0.113.1')
  expect(store.activeIp).toBe(ip)
})
