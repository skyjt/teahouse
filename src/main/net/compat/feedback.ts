import type { NwtNotice } from '../../../shared/nwt'

// These are the complete GBK strings emitted by the classic-client toolbar actions.
// Quoted text, partial matches and notices from other IP Messenger clients stay ordinary text.
const vendorNotices = new Map<string, NwtNotice>()
for (const [word, kind] of [['图片', 'image'], ['表情', 'face'], ['振屏', 'nudge']] as const) {
  vendorNotices.set(`您的好友正在使用升级版飞鸽发送${word}，您暂时无法接收，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】接收此${word}。`, kind)
}
vendorNotices.set('您的好友正在使用升级版飞鸽传输文件夹，您暂时无法接收，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】接收此文件夹。', 'folder')

export function vendorNotice(text: string): NwtNotice | undefined { return vendorNotices.get(text) }

// Plain GBK text, readable in the sender's own chat. AUTORETOPT prevents auto-reply loops.
export const senderFeedback: Record<NwtNotice, string> = {
  image: '对方没有收到图片内容，请点“发送文件”选择原图重发。',
  face: '对方没有收到图形表情，请改发文字表情，或点“发送文件”发送表情图片。',
  nudge: '对方已收到你的振屏提示。',
  folder: '对方没有收到文件夹，请先压缩，再点“发送文件”发送压缩包。',
  attachment: '本次附件包含无法接收的类型，已拒收。请按普通文件发送，文件夹可以先压缩。',
  protected: '对方无法读取加密或加锁的消息，请改用普通消息发送。'
}
