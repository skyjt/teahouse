import { tr } from '../i18n'
import { posix, win32 } from 'node:path'
import type { MessageView } from '../shared/ipc'
import { nwtMessageKey, nwtNoticeText, type NwtMessage } from '../shared/nwt'
import { emojiSafePlainText } from '../shared/compat-emoji'
import { pkLabel } from '../shared/pk'
import { textPreview } from './util/text-preview'

export interface NotificationIconPathInput {
  platform: NodeJS.Platform
  isPackaged: boolean
  resourcesPath: string
  appPath: string
}

export interface IncomingNotificationInput {
  msg: MessageView
  senderNick: string
  groupName?: string
  hidePreview: boolean
  silent: boolean
}

export interface IncomingNotificationOptions {
  title: string
  body: string
  silent: boolean
}

const MAX_NOTIFICATION_BODY_CHARS = 60

export function notificationIconPath(input: NotificationIconPathInput): string | undefined {
  if (input.platform === 'darwin') return undefined
  const path = input.platform === 'win32' ? win32 : posix
  return input.isPackaged
    ? path.join(input.resourcesPath, 'icons', 'pantry.png')
    : path.join(input.appPath, 'build', 'icons', 'window-icon.png')
}

export function messageNotificationPreview(msg: MessageView, hidePreview: boolean): string {
  if (hidePreview) return tr('收到一条新消息')
  return preview(mediaPreviewText(msg) ?? msg.text)
}

function preview(raw: string): string {
  // 表情会合并为占位符，多读一小段原文即可，不必遍历整条长消息。
  const prefix = textPreview(raw.trim(), MAX_NOTIFICATION_BODY_CHARS * 4)
  const clean = emojiSafePlainText(prefix, tr('[表情]')).trim() || tr('收到一条新消息')
  return textPreview(clean, MAX_NOTIFICATION_BODY_CHARS)
}

function nwtPreview(msg: NwtMessage): string {
  if (msg.file) return tr('[文件] {0}', { 0: msg.file.name })
  if (msg.notice) return tr(nwtNoticeText[msg.notice])
  if (!msg.parts?.length) return msg.text
  return msg.parts.map(part => {
    if (part.kind === 'text') return part.text
    return part.kind === 'image' || part.image ? tr('[图片]') : tr('[不支持的内容]')
  }).join('')
}

export function nwtNotificationOptions(input: {
  msg: NwtMessage
  contactName?: string
  hidePreview: boolean
  silent: boolean
}): IncomingNotificationOptions {
  const { msg, contactName, hidePreview, silent } = input
  const group = nwtMessageKey(msg).startsWith('group:')
  const sender = msg.sender?.trim() || msg.ip || tr('新成员')
  const title = contactName?.trim() || (group ? tr('讨论组') : sender)
  const content = hidePreview ? tr('收到一条新消息') : preview(nwtPreview(msg))
  return { title, body: group && !hidePreview ? `${sender}：${content}` : content, silent }
}

export function incomingNotificationOptions(input: IncomingNotificationInput): IncomingNotificationOptions {
  const previewText = messageNotificationPreview(input.msg, input.hidePreview)
  const isGroup = input.msg.convId.startsWith('group:')
  if (!isGroup) {
    return {
      title: input.senderNick,
      body: previewText,
      silent: input.silent
    }
  }

  const groupName = input.groupName?.trim() || tr('讨论组')
  return {
    title: input.msg.mentioned ? tr('{0}（有人@你）', { 0: groupName }) : groupName,
    body: input.hidePreview ? previewText : `${input.senderNick}：${previewText}`,
    silent: input.silent
  }
}

function mediaPreviewText(msg: MessageView): string | null {
  if (msg.kind === 'image') return tr('[图片]')
  if (msg.kind === 'sticker') return tr('[表情]')
  if (msg.kind === 'pk') return msg.pkRef ? `[PK] ${tr(pkLabel(msg.pkRef.game))}` : msg.text
  if (msg.kind === 'file') {
    const name = msg.fileRef?.name?.trim()
    if (name) return msg.fileRef?.dir ? tr('[文件夹] {0}', { 0: name }) : tr('[文件] {0}', { 0: name })
  }
  return null
}
