import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { markdownNodes, markdownPlainText } from './markdown-message'
import { markdownEdit } from './markdown-edit'
import { messagePreviewEnd } from './long-message'

const render = (text: string) => renderToString(h('div', markdownNodes(text, emoji => h('i', emoji))))

describe('格式化消息', () => {
  it('只渲染受支持的格式，表格与代码保留文本', async () => {
    const source = [
      '## 进度', '> 已完成', '', '- **开会**', '- 待定', '',
      '| 项目 | 负责人 |', '| --- | --- |', '| 设计 | 李明 |', '',
      '```js', 'if (x < 2) a()', '```'
    ].join('\n')
    const html = await render(source)
    for (const tag of ['h2', 'blockquote', 'ul', 'strong', 'table', 'th', 'td', 'pre', 'code']) {
      expect(html).toContain('<' + tag + '>')
    }
    expect(html).toContain('x &lt; 2')
    expect(markdownPlainText(source)).toBe('进度\n已完成\n开会\n待定\n项目\t负责人\n设计\t李明\nif (x < 2) a()')
  })

  it('不解析 HTML 或远程图片，只允许合法的 HTTP(S) 地址成为按钮', async () => {
    const html = await render([
      '<img src="http://test.local/1.png">', '![截图](https://test.local/2.png)',
      '[本机](file:///x)', '[无协议](//test.local/)', '[脚本](javascript:noop)',
      '[地址](http://10.0.0.1/a)', '还有 https://test.local/b，详情见上。'
    ].join('\n'))
    expect(html).not.toMatch(/<(?:a|img|script|iframe)\b/i)
    expect(html).toContain('&lt;img')
    expect(html).toContain('截图')
    expect(html).not.toContain('2.png')
    expect(html.match(/<button\b/g)).toHaveLength(2)
    expect(html).toContain('title="http://10.0.0.1/a"')
    expect(html).toContain('title="https://test.local/b"')
    expect(markdownPlainText('[地址](http://10.0.0.1/a)')).toBe('地址 (http://10.0.0.1/a)')
  })

  it('金额、命令、表情及段落换行正常显示，代码中的链接不自动打开', async () => {
    const text = '原价 $100，现价 $80 😀\n`$HOME/$USER https://test.local`'
    const html = await render(text)
    expect(html).toContain('$100，现价 $80')
    expect(html).toContain('<i>😀</i>')
    expect(html).not.toContain('<button')
    expect(markdownPlainText(text)).toBe(text.replaceAll('`', ''))
  })

  it('保留所选内容，代码围栏避开原内容，格式化工具可直接插入空草稿', () => {
    expect(markdownEdit('甲乙丙', 1, 2, 'bold')).toEqual({ from: 1, to: 2, replacement: '**乙**', start: 3, end: 4 })
    expect(markdownEdit('甲**乙**丙', 3, 4, 'bold')).toEqual({ from: 1, to: 6, replacement: '乙', start: 1, end: 2 })
    expect(markdownEdit('甲**乙**丙', 1, 6, 'bold').replacement).toBe('乙')
    expect(markdownEdit('甲\n乙', 0, 3, 'list').replacement).toBe('- 甲\n- 乙')
    expect(markdownEdit('```', 0, 3, 'code').replacement).toBe('````\n```\n````')
    const edit = markdownEdit('', 0, 0, 'table')
    expect(edit.replacement.slice(edit.start, edit.end)).toBe('第一列')
    expect(markdownPlainText(edit.replacement)).toBe('第一列\t第二列\n1\t2')
  })

  it('选中电子表格后点击表格，保留含竖线、路径和空格子的完整多行数据', async () => {
    const tsv = '日期\t活动\t地点\n周一\tA|B\t\n周二\t**评审**\tC:\\Work'
    const edit = markdownEdit(tsv + '\n', 0, tsv.length + 1, 'table')
    expect(markdownPlainText(edit.replacement)).toBe(tsv)
    expect(await render(edit.replacement)).toContain('<table>')
    const long = '事项\t进度\n' + '项目\t完成\n'.repeat(400) + '验收\t通过'
    expect(markdownPlainText(markdownEdit(long, 0, long.length, 'table').replacement)).toBe(long)
  })
})

describe('长消息收起范围', () => {
  it('单个超长网址被截断时只显示文字，展开才可点击完整链接', async () => {
    const url = 'https://example.org/' + 'a'.repeat(500)
    const preview = url.slice(0, messagePreviewEnd(url))
    const collapsed = await renderToString(h('div', markdownNodes(preview, emoji => emoji, true)))
    expect(collapsed).not.toContain('<button')
    expect(await render(url)).toContain('title="' + url + '"')
  })

  it('长草稿及复杂消息按原文预览，不反复构造超量节点', () => {
    const text = '😀'.repeat(30000)
    expect(markdownNodes(text, emoji => emoji)).toHaveLength(1)
    expect(markdownPlainText('**加粗** '.repeat(3000))).toBe('**加粗** '.repeat(3000))
  })

  it('短消息不折叠，限定换行和正文长度，避免切开代理对', () => {
    expect(messagePreviewEnd('你好')).toBe(2)
    expect(messagePreviewEnd('A\n'.repeat(12))).toBe(19)
    expect(messagePreviewEnd('字'.repeat(250))).toBe(240)
    expect(messagePreviewEnd('x'.repeat(479) + '😀后续')).toBe(479)
    expect(messagePreviewEnd('x'.repeat(56000))).toBe(480)
  })

  it('保留完整的 @ 人名，不把网址截成另一条可点的链接', () => {
    const prefix = '字'.repeat(239)
    expect(messagePreviewEnd(prefix + '@小李 早', [{ start: 239, end: 242, memberId: 'lee' }])).toBe(242)
    expect(messagePreviewEnd('字'.repeat(235) + ' https://example.org/test')).toBe(236)
  })

  it('折叠边界保留完整字素、已结束的链接和整行 Markdown 表格', () => {
    for (const symbol of ['👩‍💻', '👍🏽', '❤️', '🇨🇳']) {
      const lead = '字'.repeat(239)
      expect(messagePreviewEnd(lead + symbol + '后文')).toBe(lead.length)
    }
    const url = 'https://example.org'
    const line = 'A'.repeat(479 - url.length) + ' ' + url
    expect(messagePreviewEnd(line + '，这是说明')).toBe(line.length)
    const rows = '| 项目 | 事项 |\n| --- | --- |\n| 现场 | ' + '任务'.repeat(82) + ' |'
    expect(messagePreviewEnd(rows + '\n| 线上 | ' + '后续'.repeat(80) + ' |', [], true)).toBe(rows.length)
  })

  it('展开大段重复表情时保留全部文字，避免创建上万张图片', async () => {
    const text = '😀'.repeat(8192)
    const html = await render(text)
    expect(html).not.toContain('<i>')
    expect(html).toContain(text)
  })

  it('刚好截在代码围栏时隐藏空块，展开后仍显示代码', async () => {
    const text = '## 操作说明\n\n```js'
    const html = await renderToString(h('div', markdownNodes(text, emoji => emoji, true)))
    expect(html).not.toContain('<pre>')
    expect(await render(text + '\nfn()\n```')).toContain('<pre><code>fn()')
  })
})
