import { nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { useSettingsStorage } from './use-settings-storage'

function storageApi() {
  return {
    listConversations: vi.fn().mockResolvedValue([{ id: 'single:p1' }]),
    getPeers: vi.fn().mockResolvedValue([{ nodeId: 'p1', nick: '林敏', remark: '小林' }]),
    listGroups: vi.fn().mockResolvedValue([{ groupId: 'g1', name: '设计组' }]),
    listTransfers: vi.fn().mockResolvedValue([{ transferId: 't1' }])
  }
}

it('资料页和网络页不读取记录，切换页面不会重复发起进行中或已完成的请求', async () => {
  const api = storageApi()
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  api.listTransfers.mockReturnValueOnce(pending.then(() => []))
  const section = ref('profile')
  const page = useSettingsStorage(() => section.value === 'storage', api)
  async function visit(name: string) {
    section.value = name
    await nextTick()
  }
  await visit('network')
  for (const read of Object.values(api)) expect(read).not.toHaveBeenCalled()
  await visit('storage')
  await visit('profile')
  await visit('storage')
  expect(page.storageState.value).toBe('loading')
  expect(page.conversations.value).toEqual([])
  finish()
  await vi.waitFor(() => expect(page.storageState.value).toBe('ready'))
  await visit('network')
  await visit('storage')
  for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1)
  expect(api.listTransfers).toHaveBeenCalledWith(30)
  expect(page.contactNames.value.p1).toEqual(['小林', '林敏'])
  expect(page.groupNames.value.g1).toBe('设计组')
})

it('部分查询失败时允许重试，导入后显式刷新会话和传输记录', async () => {
  const api = storageApi()
  api.getPeers.mockRejectedValueOnce(new Error('offline'))
  const page = useSettingsStorage(() => true, api)
  await vi.waitFor(() => expect(page.storageState.value).toBe('failed'))
  expect(page.conversations.value).toEqual([])
  await page.loadStorage()
  expect(page.storageState.value).toBe('ready')
  expect(page.conversations.value[0].id).toBe('single:p1')
  api.listConversations.mockResolvedValueOnce([{ id: 'group:g1' }])
  api.listTransfers.mockResolvedValueOnce([{ transferId: 't2' }])
  const refresh = page.loadStorage()
  expect(page.storageState.value).toBe('loading')
  await refresh
  expect(page.storageState.value).toBe('ready')
  expect(page.conversations.value[0].id).toBe('group:g1')
  expect(page.transfers.value[0].transferId).toBe('t2')
  for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(3)
})
