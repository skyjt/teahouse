import { storedMentionLinks } from './group-mentions'
import type { MessageView } from './ipc'

import { assistantTextLimit } from './assistant'
export { assistantTextLimit }

type Incoming = Pick<MessageView, 'convId' | 'senderId' | 'isMine' | 'kind' | 'text' | 'status' | 'mentionLinks' | 'replyTo' | 'mentioned'>
type Quoted = Pick<MessageView, 'convId' | 'senderId' | 'isMine' | 'status' | 'kind' | 'id'>

/** 只取有唯一身份绑定的本人称呼，保留原文用于展示和回跳。 */
export function withoutSelfMention(text: string, links: Incoming['mentionLinks'], selfId: string): string | undefined {
  if (!selfId || links?.length !== 1 || !storedMentionLinks(text, links) || links[0].memberId !== selfId) return
  const { start, end } = links[0]
  if (/^[\p{L}\p{N}\p{M}_]/u.test(text.slice(end)) || /[@＠\r\n]/.test(text.slice(start + 1, end))) return
  return text.slice(0, start) + ' ' + text.slice(end)
}

/** 在消息提示和回顾中共用，判定对方是否明确问我或请我处理。是否已答复另行核对。 */
export function offersReply(
  message: Incoming | undefined, group: boolean, selfId: string, quoted?: Quoted
): boolean {
  if (!message || message.kind !== 'text' || message.status !== 'sent' || message.isMine ||
      !selfId || !message.senderId || message.senderId === selfId) return false
  // 主进程只取每条前 1400 字。长文末尾的问题可能不在模型看到的范围里。
  if (message.text.length > assistantTextLimit ||
      /(?:^|[^\p{L}\p{N}\p{M}_@])[@＠](?:所有人|全体|Everyone|All)(?![\p{L}\p{N}\p{M}_])/iu.test(message.text)) return false
  let text = message.text
  if (group) {
    const links = message.mentionLinks
    if (links?.length) {
      // 用已绑定的 UTF-16 范围去掉称呼，再识别“@我 转发：…”和“@我 麻烦核对一下”。
      const body = withoutSelfMention(text, links, selfId)
      if (body === undefined) return false
      text = body
    } else if (!quoted?.isMine || quoted.kind !== 'text' || quoted.status !== 'sent' || quoted.senderId !== selfId ||
               quoted.convId !== message.convId || quoted.id !== message.replyTo) {
      return false
    }
    // 引用了我，但另点了人或在向全群征询。未绑定的手打称呼也不猜测身份。
    if (/(?:^|[^\w.])[@＠]|大家|各位|你们|哪位|谁能|谁可以|有没有人/u.test(text)) return false
  }

  text = text.replace(/^[，,：:\s]+/u, '').trimEnd()
  if (!/[\p{L}\p{N}]/u.test(text) || /^(?:>|「|“|"|`|https?:\/\/\S+$)/iu.test(text)) return false
  if (/\[转发\]|(?:转发|转述|问道|说道?|\bFwd)\s*[:：]|(?:客户|同事|领导|[他她]们?)问|(?<!请)问(?:我|[:：])/iu.test(text)) return false
  if (/难道|这还用|谁不知道|我怎么知道|怎么可能|(?:这不是|不是说|不就是)[^。！？\n]*吗/u.test(text)) return false

  if (/[?？]$|(?:吗|(?:可以|方便|收到|[行能在有好])[么嘛]|(?:你们?|您|几点|什么时候|怎么样)呢)[。！!]?$/u.test(text)) return true
  // 即时消息经常省略问号。只认直接问法和具体请求，避免“我还不知道几点开会”也弹提示。
  if (/(?:不用了|算了|无需回复|不用回了|我自己来|已取消|还没定|还不确定|都行|都可以|再说)[。！!]?$/u.test(text)) return false
  if (/(?:收到|看完|发了|确认了)没(?:有)?[。！!]?$/u.test(text)) return true
  const prompt = text.replace(/^(?:请问[，,：:\s]*)?(?:你|您)?(?:这边)?(?:今天|明天)?(?:上午|下午|晚上)?/u, '')
  if (/^(?:在不在|能否|能不能|可不可以|方不方便|有没有|需不需要|要不要|行不行|什么时候|几点|几号|哪天)/u.test(prompt)) return true
  return /^(?:(?:请|麻烦)(?:你|您)?(?:帮我?)?|(?:能|方便)?帮我)(?:看下|看一下|确认|核对|检查|处理|回复|反馈|发我|发一下|发下|把[^，。！？\n]+发给?我)/u.test(prompt)
}
