import { describe, expect, it } from 'vitest'
import { matchesPerson, personMatchRank } from './person-search'

describe('人员姓名搜索', () => {
  it.each([
    ['张三', 'zs'], ['李小明', ' L X m '], ['赵钱孙李', 'ＺＱＳＬ'],
    ['王晓芳', 'wx'], ['销售部·陈伟', 'cw'], ['阿布', 'a'], ['欧阳雪', 'oyx'],
    ['曾小乐', 'zxl'], ['曾小乐', 'zxy'], ['单晓明', 'sxm'], ['仇静', 'qj'],
    ['解雨', 'xy'], ['张 Alice', 'za'], ['Lin Mei', 'lm'], ['刘德華', 'ldh']
  ])('%s 可用 %s 查找', (name, query) => {
    expect(matchesPerson(query, [name])).toBe(true)
  })

  it('首字母覆盖各拼音分组', () => {
    expect(matchesPerson('abcdefghjklmnopqrstwxyz', ['安白曹邓鄂方郭黄蒋孔李马倪欧潘钱任孙唐吴徐杨赵'])).toBe(true)
  })

  it('昵称和备注独立匹配，部门与 IP 保留原文匹配', () => {
    const find = (q: string) => matchesPerson(q, ['张晓明', '老王'], ['工程部', '10.0.2.5'])
    for (const q of ['', '晓明', '老王', 'zxm', 'LW', '工程', '2.5']) expect(find(q)).toBe(true)
    for (const q of ['gcb', 'zm', 'ml', 'wx', '%', '1z']) expect(find(q)).toBe(false)
  })

  it('完整姓名、整名首字母和首字母前缀依次优先，保留英文原文查询', () => {
    const rank = (name: string) => personMatchRank('zs', [name])
    expect(rank('ZS')).toBeGreaterThan(rank('张三'))
    expect(rank('张三')).toBeGreaterThan(rank('张三丰'))
    expect(rank('张三丰')).toBeGreaterThan(rank('老张三'))
    expect(matchesPerson('iCE', ['Alice'])).toBe(true)
  })
})
