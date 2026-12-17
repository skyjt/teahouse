import type { PersonalStyle } from '../../shared/assistant'

// 只采用单行日常表达，跳过明显的链接、账号、路径、代码和引用。
const address = /[@/\\]|[a-z0-9-]+\.[a-z]{2,}\b|\d+\.\d+\.\d+\.\d+/
const account = /\d{7,}|账[号户]|帐号|用户名|密码|验证码|密钥|工号|手机号|微信号|\b(?:account|username|password|passcode|pwd|token|api key|id)\b/
const code = /[\r\n\t`{}\[\]<>=_|]|^["“「]|(?:^|\D):|\w\(|^(?:git|npm|sudo|const|var|function|import|select .+ from)\s/

function sample(text: string) {
  if (text.length > 280) return
  const body = text.normalize('NFKC').trim().toLowerCase()
  if (!body || address.test(body) || account.test(body) || code.test(body)) return
  if (/^[a-z0-9.-]*\d[a-z0-9.-]*$/.test(body)) return

  // 同一句换时间、序号、大小写、标点或表情不算新例子。比较键仅在内存中用。
  const key = body.replace(/(?:星期|周)[一二三四五六日天]/g, '周')
    .replace(/[零〇一二两三四五六七八九十百]+(?=点|时|分|年|月|日|号|份|次|个)/g, '')
    .replace(/\b[a-z]\d*\b/g, '')
    .replace(/[^\p{Script=Han}a-z]/gu, '')
  if (key) return { body, key }
}

export function styleSampleKey(text: string): string | undefined {
  return sample(text)?.key
}

const polite = /您|谢谢|感谢|辛苦了|辛苦你|麻烦(?:你|帮|再|了)|(?:^|[,。! ])请(?:问|帮|看|查|确认|稍等)|\b(?:please|thank you|thanks|kindly|much appreciated|could you|would you)\b/
const casual = /哈哈|嘿嘿|[呀啦哈哒嘞哦噢咯呗吧啊嘛哟](?![\p{L}\p{N}])|\b(?:haha+|lol|yep|yup|yeah|hey|cool|no worries|sure thing)\b/u
const question = /[吗么呢]$|什么|怎么|如何|哪[里个些天位]|几[点时号]|是否|能否|是不是|有没有|^(?:what|why|which|when|who|where|how|is|are|do|does|did|can|will|should)\b/

function expression(body: string): PersonalStyle | undefined {
  // “谢谢您”“收到啦”虽短，措辞比长度更能说明偏好。两种语气混用时不猜。
  const courteous = polite.test(body)
  const informal = casual.test(body)
  if (courteous && informal) return
  if (courteous) return 'polite'
  if (informal) return 'casual'

  // 一条短句最多六个汉字或三个英文单词。较长的陈述才单独判断省略句号。
  const han = body.match(/\p{Script=Han}/gu)?.length ?? 0
  const words = body.match(/[a-z]+(?:['’][a-z]+)*/g)?.length ?? 0
  if (han + words * 2 <= 6) return 'concise'
  if (!question.test(body) && !/[。.!?]/.test(body) && /[\p{Script=Han}a-z0-9]$/u.test(body)) return 'plain'
}

/** 同一会话的本人原话，由新到旧。无明确特征的日常表达也计入分母。 */
export function inferStyle(texts: readonly string[]): PersonalStyle | undefined {
  const seen = new Set<string>()
  const counts = new Map<PersonalStyle, number>()
  for (const text of texts.slice(0, 12)) {
    const item = sample(text)
    if (!item || seen.has(item.key)) continue
    seen.add(item.key)
    const style = expression(item.body)
    if (style) counts.set(style, (counts.get(style) ?? 0) + 1)
  }
  for (const [style, count] of counts) {
    if (count >= 3 && count >= seen.size * 0.75) return style
  }
}

const instructions: Record<PersonalStyle, string> = {
  concise: '简短直接，先说结论，省去客套。能用一句说清就不拆成两句。',
  polite: '礼貌周到，必要时用“请”或“谢谢”，避免公文套话和过度致歉。',
  casual: '轻松自然，像和熟悉的同事说话，避免过分亲昵、玩笑和堆砌语气词。',
  plain: '日常陈述句末尾省略句号，保留必要的问号等标点。'
}

export function styleInstruction(style: PersonalStyle): string {
  return instructions[style] + '只调整措辞，保留立场、事实和不确定性。不添加称呼，不代答承诺或保证期限。'
}
