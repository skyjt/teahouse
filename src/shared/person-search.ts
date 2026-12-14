// Electron 自带 ICU。中文拼音排序的 U+FDD0 + 大写字母是每组的起点，
// 用同一组边界在主进程和渲染进程查首字母，不用加载整本拼音词典。
const letters = 'abcdefghjklmnopqrstwxyz'
const starts = [...letters].map(letter => '\ufdd0' + letter.toUpperCase())
const { compare } = new Intl.Collator('zh-CN-u-co-pinyin')

// 拼音排序只保留一个读音，姓名中的常见多音字同时接受其他读法。
const initials = new Map(Object.entries({
  曾: 'zc', 单: 'sd', 單: 'sd', 仇: 'qc', 解: 'xj', 查: 'zc', 区: 'oq', 區: 'oq',
  翟: 'zd', 乐: 'yl', 樂: 'yl', 繁: 'pf', 尉: 'yw', 覃: 'qt', 谌: 'cs', 諶: 'cs',
  长: 'cz', 長: 'cz', 重: 'cz', 行: 'xh', 厦: 'xs', 种: 'cz', 折: 'sz', 隗: 'wk'
}))

function hanInitial(char: string): string {
  const cached = initials.get(char)
  if (cached) return cached
  // 未收录读音的汉字排在最后一个 zuo 字之后，不归入 Z。
  if (compare(char, starts[0]) < 0 || compare(char, '咗') > 0) return ''
  let low = 0, high = starts.length
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (compare(char, starts[mid]) < 0) high = mid
    else low = mid
  }
  initials.set(char, letters[low])
  return letters[low]
}

const initialWords = /\p{Script=Han}|[a-z]+/gu

// 直接复用分词数组存放首字母。排序与可见行高亮共用同一轮连续匹配规则。
function initialStart(words: string[], query: string): number {
  if (words.length < query.length) return -1
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    words[i] = word[0] <= 'z' ? word[0] : hanInitial(word)
  }
  // 按连续位置匹配，避免枚举多个多音字的所有读音组合。
  for (let start = 0; start <= words.length - query.length; start++) {
    let i = 0
    while (i < query.length && words[start + i].includes(query[i])) i++
    if (i === query.length) return start
  }
  return -1
}

function initialRank(name: string, query: string): number {
  const words = name.match(initialWords)
  if (!words) return 0
  const start = initialStart(words, query)
  if (start < 0) return 0
  return words.length === query.length ? 5 : start === 0 ? 3 : 2
}

// 同一轮筛选的所有候选共用一次规范化结果，只保留最近一个关键词。
let lastQuery = { raw: '', needle: '', short: '' }
function prepareQuery(raw: string) {
  if (lastQuery.raw !== raw) {
    const needle = raw.trim().toLowerCase()
    const short = needle.normalize('NFKC').replace(/\s/g, '')
    lastQuery = { raw, needle, short: /^[a-z]+$/.test(short) ? short : '' }
  }
  return lastQuery
}

/** 仅为需要显示的姓名求原文范围。汉字取完整码点，英文单词只取词首。 */
export function personInitialRanges(name: string, query: string): [number, number][] {
  const { short } = prepareQuery(query)
  if (!short) return []
  const lower = name.toLowerCase()
  if (lower.length !== name.length) return []
  const words = [...lower.matchAll(initialWords)]
  const start = initialStart(words.map(word => word[0]), short)
  if (start < 0) return []
  return words.slice(start, start + short.length).map(word => {
    const index = word.index!
    return [index, index + (word[0].codePointAt(0)! > 0xffff ? 2 : 1)]
  })
}

/** 姓名、昵称和备注可按首字母匹配。部门、IP 等字段保留原文匹配。 */
export function personMatchRank(query: string, names: readonly string[], otherFields: readonly string[] = []): number {
  const { needle, short } = prepareQuery(query)
  if (!needle) return 1
  let rank = 0
  for (const name of names) {
    if (!name) continue
    const lower = name.toLowerCase()
    if (lower === needle) return 6
    if (lower.includes(needle)) rank = Math.max(rank, 4)
    if (short) rank = Math.max(rank, initialRank(lower, short))
  }
  return rank || Number(otherFields.some(field => field.toLowerCase().includes(needle)))
}

export function matchesPerson(query: string, names: readonly string[], otherFields?: readonly string[]): boolean {
  return personMatchRank(query, names, otherFields) > 0
}

/** 主窗的只读快照与主进程的全局查询使用相同字段，隐藏的主机名不参与匹配。 */
export function peerMatchRank(query: string, profile: { nick: string; company: string; dept: string; team: string },
  remark: string, ip: string): number {
  return personMatchRank(query, [profile.nick, remark], [profile.company, profile.dept, profile.team, ip])
}
