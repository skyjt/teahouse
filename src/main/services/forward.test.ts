import { describe, expect, it, vi } from 'vitest'
import type { FileRefView, ForwardTarget, MessageView, TableTextMeta } from '../../shared/ipc'
import type { MsgRepo, MsgRow } from '../store/msg-repo'
import type { FilesService } from './files'
import type { ChatService } from './chat'
import type { GroupsService } from './groups'
import { ForwardService } from './forward'

function row(overrides: Partial<MsgRow>): MsgRow {
  return {
    id: 'msg-1',
    conv_id: 'single:node-a',
    sender_id: 'node-a',
    is_mine: 0,
    kind: 'image',
    content: '[图片]',
    file_ref: null,
    ts: 1,
    seq: 1,
    status: 'sent',
    ...overrides
  }
}

function fileRef(overrides: Partial<FileRefView> = {}): string {
  return JSON.stringify({
    transferId: 'transfer-1',
    name: '表格.png',
    size: 10,
    count: 1,
    dir: false,
    ...overrides
  } satisfies FileRefView)
}

describe('ForwardService', () => {
  const targets: ForwardTarget[] = [{ type: 'single', id: 'peer' }, { type: 'group', id: 'team' }]

  it.each(['legacy', 'oversize', 'invalid'])('多目标长文本预检失败 %s 时，没有任何目标收到部分转发', async reason => {
    const sendText = vi.fn()
    const checkText = vi.fn(() => reason)
    const content = '茶'.repeat(1400)
    const service = new ForwardService({
      msgRepo: { get: () => row({ kind: 'text', content, file_ref: '{"format":"markdown"}' }) } as unknown as MsgRepo,
      chat: { checkText: () => 'ok', sendText } as unknown as ChatService,
      groups: { checkText, sendText } as unknown as GroupsService,
      files: {} as FilesService
    })
    expect(await service.forward('msg-1', targets)).toEqual({ ok: 0, total: 2, messages: [], reason })
    expect(checkText).toHaveBeenCalledWith('team', content, [], undefined, 'markdown')
    expect(sendText).not.toHaveBeenCalled()
  })

  it('转发保留格式和原文，不携带原会话的 @ 或引用', async () => {
    const sendText = vi.fn(() => ({ id: 'forwarded' }))
    const content = '@同事 **进展**'
    const service = new ForwardService({
      msgRepo: { get: () => row({
        kind: 'text', content, reply_to: 'source',
        file_ref: '{"format":"markdown","mentionLinks":[{"memberId":"a","start":0,"end":3}]}'
      }) } as unknown as MsgRepo,
      chat: { sendText } as unknown as ChatService,
      groups: { sendText } as unknown as GroupsService,
      files: {} as FilesService
    })
    expect((await service.forward('msg-1', targets)).ok).toBe(2)
    expect(sendText.mock.calls).toEqual([['peer', content, undefined, 'markdown'], ['team', content, [], undefined, 'markdown']])
  })

  it('转发表格图片时保留图片文字视图元数据', async () => {
    const calls: Array<{
      groupId: string
      paths: string[]
      want: string
      tableText?: TableTextMeta
    }> = []
    const files = {
      transferView: (transferId: string) =>
        transferId === 'transfer-1' ? { transferId, savedPath: '/tmp/table.png' } : null,
      offerGroupPaths: async (
        groupId: string,
        paths: string[],
        want: string,
        tableText?: TableTextMeta
      ): Promise<MessageView | null> => {
        calls.push({ groupId, paths, want, tableText })
        return {
          id: 'forwarded',
          convId: `group:${groupId}`,
          senderId: 'self',
          isMine: true,
          kind: 'image',
          text: '[图片]',
          ts: 2,
          seq: 2,
          status: 'sending'
        }
      }
    } as unknown as FilesService
    const msgRepo = {
      get: () =>
        row({
          file_ref: fileRef({
            tableText: '姓名\t分数\n张三\t100',
            tableTextTruncated: true
          })
        })
    } as unknown as MsgRepo
    const forward = new ForwardService({
      msgRepo,
      files,
      chat: {} as ChatService,
      groups: {} as GroupsService
    })

    const result = await forward.forward('msg-1', [{ type: 'group', id: 'group-1' }] satisfies ForwardTarget[])

    expect(result.ok).toBe(1)
    expect(calls).toEqual([
      {
        groupId: 'group-1',
        paths: ['/tmp/table.png'],
        want: 'image',
        tableText: {
          tableText: '姓名\t分数\n张三\t100',
          tableTextTruncated: true
        }
      }
    ])
  })

  it('转发时把未通过像素门禁的图片降级为普通文件', async () => {
    const calls: Array<{ want: string; tableText?: TableTextMeta }> = []
    const files = {
      transferView: () => ({ transferId: 'transfer-1', savedPath: '/tmp/oversized.png' }),
      offerGroupPaths: async (
        _groupId: string,
        _paths: string[],
        want: string,
        tableText?: TableTextMeta
      ): Promise<MessageView | null> => {
        calls.push({ want, tableText })
        return {} as MessageView
      }
    } as unknown as FilesService
    const msgRepo = {
      get: () => row({ file_ref: fileRef({ tableText: '姓名\t分数' }) })
    } as unknown as MsgRepo
    const forward = new ForwardService({
      msgRepo,
      files,
      chat: {} as ChatService,
      groups: {} as GroupsService,
      canInlineImage: async () => false
    })

    const result = await forward.forward('msg-1', [{ type: 'group', id: 'group-1' }])

    expect(result.ok).toBe(1)
    expect(calls).toEqual([{ want: 'file', tableText: undefined }])
  })
})
