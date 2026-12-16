import { describe, expect, it } from 'vitest'
import { AVATAR_EMOJIS, avatarEmojiIndex, avatarText } from './avatar'
import { COMPAT_EMOJIS, compatEmojiItem, emojiSafePlainText, splitEmojiText } from './compat-emoji'
import { nwtEmojiSections, nwtFace, splitNwtEmojiText } from './nwt-emoji'
import { emojiToTwemojiCode, twemojiUrl } from './twemoji-assets'

describe('compat emoji rendering helpers', () => {
  it('超过图片数量预算保留完整草稿文本，普通短消息继续逐一渲染', () => {
    const value = '😀正文'.repeat(513)
    expect(splitEmojiText(value, 512)).toEqual([{ text: value, emoji: false }])
    expect(splitEmojiText(value.slice(0, -4), 512).filter(item => item.emoji)).toHaveLength(512)
    expect(splitEmojiText(value).filter(item => item.emoji)).toHaveLength(513)
  })

  it('识别多码点 emoji，并保留普通文本顺序', () => {
    expect(splitEmojiText('收到👍，安排❤️ OK')).toEqual([
      { text: '收到', emoji: false },
      { text: '👍', emoji: true },
      { text: '，安排', emoji: false },
      { text: '❤️', emoji: true },
      { text: ' OK', emoji: false }
    ])
    expect(splitEmojiText('✌️完成')[0]).toEqual({ text: '✌️', emoji: true })
  })

  it('支持输入框草稿中的换行和多个 emoji 镜像渲染', () => {
    expect(splitEmojiText('第一行😀\n第二行👍 OK')).toEqual([
      { text: '第一行', emoji: false },
      { text: '😀', emoji: true },
      { text: '\n第二行', emoji: false },
      { text: '👍', emoji: true },
      { text: ' OK', emoji: false }
    ])
  })

  it('内置 emoji 有本地渲染元数据', () => {
    expect(compatEmojiItem('👍')).toMatchObject({ label: '赞', mark: '赞' })
    expect(compatEmojiItem('不存在')).toBeUndefined()
  })

  it('通知等系统文本可把 emoji 降级为占位文案', () => {
    expect(emojiSafePlainText('收到👍，安排❤️ OK')).toBe('收到[表情]，安排[表情] OK')
    expect(emojiSafePlainText('👍👍')).toBe('[表情]')
  })

  it('映射到本地 Twemoji SVG 资源', () => {
    expect(emojiToTwemojiCode('❤️')).toBe('2764')
    expect(emojiToTwemojiCode('✌️')).toBe('270c')
    expect(twemojiUrl('1f436')).toContain('1f436.svg')
  })

  it('内置头像与表情面板都能找到本地 Twemoji 资源', () => {
    const missing = [...AVATAR_EMOJIS, ...COMPAT_EMOJIS.map((item) => item.char)].filter(
      (emoji) => !twemojiUrl(emojiToTwemojiCode(emoji))
    )

    expect(missing).toEqual([])
  })

  it('内网通两个原厂面板的每个选项可独立插入、识别和离线显示', () => {
    expect(nwtEmojiSections.map(s => s.items.length)).toEqual([84, 15])
    const faces = nwtEmojiSections.flatMap(section => section.items)
    expect(new Set(faces.map(f => f.text)).size).toBe(99)
    for (const face of faces) {
      expect(nwtFace(face.text)).toBe(face)
      expect(splitNwtEmojiText(face.text)).toEqual([{ text: face.text, emoji: true }])
      expect(twemojiUrl(emojiToTwemojiCode(face.symbol))).toBeTruthy()
    }
    expect(splitNwtEmojiText('甲🤭[偷笑][抠鼻子]🏀乙')).toEqual([
      { text: '甲', emoji: false }, { text: '🤭[偷笑]', emoji: true },
      { text: '[抠鼻子]', emoji: true }, { text: '🏀', emoji: true }, { text: '乙', emoji: false }
    ])
  })

  it('头像文本兜底不再返回系统 emoji 字符', () => {
    expect(avatarText(0, '张三')).toBe('张')
    expect(avatarText(-1, '')).toBe('茶')
    expect(avatarEmojiIndex(199)).toBe(19)
  })
})
