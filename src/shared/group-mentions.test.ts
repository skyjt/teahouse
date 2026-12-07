import { describe, expect, it } from 'vitest'
import { groupMentionLinks, storedMentionLinks } from './group-mentions'

const names: Record<string, string[]> = {
  a: ['李', '产品小李'], b: ['李明'], c: ['Ada Li', '李'], me: ['小周'], all: ['所有人']
}
const members = Object.keys(names)
const links = (text: string, ids: string[]) => groupMentionLinks(text, ids, members, id => names[id])

describe('group mention addresses', () => {
  it('binds selected IDs to exact tokens, including remarks, names with spaces and full-width @', () => {
    const text = '🙂 请@李明，和 ＠Ada Li、@产品小李 一起看。'
    const result = links(text, ['a', 'b', 'c'])
    expect(result.map(r => [text.slice(r.start, r.end), r.memberId])).toEqual([
      ['@李明', 'b'], ['＠Ada Li', 'c'], ['@产品小李', 'a']
    ])
    expect(storedMentionLinks(text, JSON.parse(JSON.stringify(result)))).toEqual(result)
  })
  it('leaves ambiguous, longer, collective and unaddressed names, emails and URLs alone', () => {
    expect(links('@李 @李明 @产品小李甲 a@产品小李 https://x.test/?via=@产品小李 @所有人', ['a', 'all', '@all'])).toEqual([])
    expect(links('@everyone @全体 @陌生人', ['ignored'])).toEqual([])
    expect(links('@李明', [])).toEqual([])
  })
  it('ignores damaged or overlapping ranges in imported history', () => {
    const text = '@李明'
    const hit = links(text, ['b'])[0]
    for (const invalid of [null, {}, [null], [hit, hit], [{ ...hit, start: 1 }],
      [{ ...hit, end: 99 }], [{ ...hit, memberId: '@all' }]]) {
      expect(storedMentionLinks(text, invalid)).toBeUndefined()
    }
  })
})
