import type { NwtNotice } from '../../../shared/nwt'

// Exact 3.4.3055 compatibility notices, including both of the vendor's IP Messenger/FeiQ variants.
// Quoted text, partial matches and notices from other IP Messenger clients stay ordinary text.
const vendorNotices = new Map<string, NwtNotice>()
for (const [client, page] of [['飞鸽', 'feige'], ['飞秋', 'feiq']]) {
  const prefix = '您的好友正在使用升级版' + client
  const upgrade = `，建议您点击 www.51nwt.com/${page}.htm 升级到【内网通】`
  for (const [word, kind] of [['图片', 'image'], ['表情', 'face'], ['振屏', 'nudge']] as const) {
    vendorNotices.set(`${prefix}发送${word}，您暂时无法接收${upgrade}接收此${word}。`, kind)
  }
  vendorNotices.set(`${prefix}传输文件夹，您暂时无法接收${upgrade}接收此文件夹。`, 'folder')
  vendorNotices.set(`${prefix}远程协助，您暂时无法接收${upgrade}进行远程协助。`, 'remote-help')
  for (const [action, kind] of [['与您建立群组', 'group-invite'], ['查看您的文件共享', 'shared-files'],
    ['与您开启密聊模式', 'private-mode'], ['发送截图', 'screenshot']] as const) {
    vendorNotices.set(`${prefix}${action}，您暂时无法支持${upgrade}使用此功能。`, kind)
  }
}

export function vendorNotice(text: string): NwtNotice | undefined { return vendorNotices.get(text) }

// Plain GBK text, readable in the sender's own chat. AUTORETOPT prevents auto-reply loops.
export const senderFeedback: Record<NwtNotice, string> = {
  'outgoing-nudge': '已发送窗口震动。',
  'native-image-unavailable': '图片未能显示，请用发送文件重发原图。',
  'native-media': '请改用普通文字或发送图片文件。',
  'native-recall-request': '对方暂不支持撤回消息。',
  image: '对方没有收到图片内容，请点“发送文件”选择原图重发。',
  face: '对方没有收到图形表情，请改发文字表情，或点“发送文件”发送表情图片。',
  nudge: '对方已收到你的振屏提示。',
  folder: '对方没有收到文件夹，请先压缩，再点“发送文件”发送压缩包。',
  attachment: '本次附件包含无法接收的类型，已拒收。请按普通文件发送，文件夹可以先压缩。',
  protected: '对方无法读取加密或加锁的消息，请改用普通消息发送。',
  'group-invite': '对方当前无法加入这个内网通群。请在单聊中发送消息或文件。',
  'remote-help': '对方当前无法接受远程协助。',
  'shared-files': '对方当前无法通过共享文件列表传输文件。请在单聊中使用“发送文件”。',
  'private-mode': '本次密聊未建立。普通消息仍可在当前会话中发送。',
  screenshot: '对方没有收到截图内容，请将截图保存为图片，再用“发送文件”重发。'
}
