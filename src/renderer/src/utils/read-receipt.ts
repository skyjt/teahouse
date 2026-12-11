import { tr } from './i18n'

/**
 * 已读回执展示口径（决议 #322 / #323）。
 * 线上只传"谁读了哪条消息"，三态与文案全部在本机计算：
 * 群聊以「除我以外的成员数」为分母——零人已读=未读标记，部分已读=普通数字（可点开看板），
 * 全员已读=圆圈勾；单聊只有对端一个读者，直接用文字「未读 / 已读」。
 * 决议 #323：人数用普通数字，不用 ①②③ 这类成段码位——Win7 / UOS / 麒麟的中文字体不保证
 * 收录取号字符，缺字会显示方框；"圈起来"的语义改由 .read-state.partial 的胶囊底承担。
 */

export type ReadReceiptTone = 'unread' | 'partial' | 'all'

export interface ReadReceiptView {
  /** 三态：全部未读 / 部分已读 / 全部已读 */
  tone: ReadReceiptTone
  /** 标记文本：群聊部分已读是普通数字，单聊是「未读 / 已读」；全部已读用图标不占文字 */
  label: string
  /** 悬浮与无障碍标题 */
  title: string
  /** 部分已读且读者多于一个时才能点开看板 */
  clickable: boolean
  /** 已读人数，供看板标题复用 */
  count: number
}

export function readReceiptView(
  readBy: readonly string[] | undefined,
  audience: number,
  isGroup: boolean
): ReadReceiptView {
  const readers = new Set(readBy ?? [])
  const count = readers.size
  // 分母至少要有一个人才有"已读"可言：群成员全部退场时不显示标记。
  if (audience <= 0) {
    return { tone: 'unread', label: '', title: tr('未读'), clickable: false, count }
  }
  if (!isGroup) {
    return count > 0
      ? { tone: 'all', label: tr('已读'), title: tr('已读'), clickable: false, count }
      : { tone: 'unread', label: tr('未读'), title: tr('未读'), clickable: false, count }
  }
  if (count === 0) {
    return { tone: 'unread', label: tr('未读'), title: tr('未读'), clickable: false, count }
  }
  if (count >= audience) {
    return { tone: 'all', label: '', title: tr('全部已读'), clickable: false, count }
  }
  return {
    tone: 'partial',
    // 决议 #323：普通数字，胶囊底负责"圈起来"的视觉语义，不依赖取号字符的字形覆盖。
    label: String(count),
    title: tr('{0}人已读', { 0: String(count) }),
    clickable: true,
    count
  }
}
