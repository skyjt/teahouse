import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../components/PeerDirectoryBranch.vue', import.meta.url), 'utf8')

describe('通讯录联系人在线状态', () => {
  it('只用绿灰状态点与灰显表达状态，不重复显示离线文字（决议 #252）', () => {
    expect(source).toContain('<PresenceDot :online="peer.online" decorative />')
    expect(source).toContain("peer.online ? tr('在线') : tr('离线')")
    expect(source).toContain(':class="{ dim: !peer.online }"')
    expect(source).not.toContain('class="offline-tag"')
    expect(source).not.toContain('· 离线')
  })
})
