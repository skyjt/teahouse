import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const groupCreatorSource = readFileSync(
  new URL('../components/GroupCreator.vue', import.meta.url),
  'utf8'
)
const memberPickerSource = readFileSync(
  new URL('../components/RecipientPicker.vue', import.meta.url),
  'utf8'
)
const profileCardSource = readFileSync(
  new URL('../components/ProfileCard.vue', import.meta.url),
  'utf8'
)

describe('主窗口 Naive UI 标准控件复用', () => {
  it('讨论组普通输入与页脚操作复用现有 Input 和 Button', () => {
    expect(groupCreatorSource).toMatch(/import \{ NButton, NInput \} from 'naive-ui'/)
    expect(groupCreatorSource.match(/<NInput\b/g)).toHaveLength(4)
    expect(memberPickerSource).toMatch(/import \{ NInput \} from 'naive-ui'/)
    expect(memberPickerSource.match(/<NInput\b/g)).toHaveLength(1)
    expect(groupCreatorSource.match(/<NButton\b/g)).toHaveLength(3)
    expect(memberPickerSource).toContain('v-model:value="query"')
    expect(groupCreatorSource).toContain('v-model:value="name"')
    expect(groupCreatorSource).toContain('v-model:value="adminPassword"')
    expect(groupCreatorSource).toContain('v-model:value="adminPasswordConfirm"')
    expect(groupCreatorSource).toContain('v-model:value="adminHint"')
    expect(groupCreatorSource).toContain(':loading="creating"')
  })

  it('讨论组密集成员选择与已选标签保持原生轻量节点', () => {
    expect(groupCreatorSource).toContain('<RecipientPicker')
    expect(memberPickerSource.match(/<input\b/g)).toHaveLength(1)
    expect(memberPickerSource).toMatch(/<input[\s\S]*?type="checkbox"/)
    expect(memberPickerSource.match(/<button\b/g)).toHaveLength(1)
    expect(memberPickerSource).toMatch(/<button[\s\S]*?class="chip"/)
    expect(memberPickerSource).not.toContain('NCheckbox')
  })

  it('人员和讨论组共用单行布局，组织信息和首字母命中保留在行内', () => {
    expect(memberPickerSource).toContain('in visible"')
    expect(memberPickerSource).toContain('v-if="alias || detail"')
    expect(memberPickerSource).toContain("'on-demand': !identity && !keyword")
    expect(memberPickerSource).toContain(':has(input:focus-visible)')
    expect(memberPickerSource).toContain(':title="full"')
    const pickRule = memberPickerSource.match(/\.pick \{([^}]*)\}/)?.[1] ?? ''
    const personRule = memberPickerSource.match(/\.person \{([^}]*)\}/)?.[1] ?? ''
    expect(pickRule).toContain('min-height: 44px')
    expect(personRule).toContain('align-items: baseline')
    expect(personRule).not.toContain('flex-direction: column')
  })

  it('建群、内网通、邀请与转发沿用同一选择器和键盘规则', () => {
    for (const name of ['GroupCreator', 'NwtGroupCreator', 'GroupInviteDialog', 'ForwardDialog']) {
      const dialog = readFileSync(new URL('../components/' + name + '.vue', import.meta.url), 'utf8')
      expect(dialog).toContain('<RecipientPicker')
      expect(dialog).toContain('recipient-panel')
      expect(dialog).toContain('<header class="head">')
      expect(dialog).toContain('@keydown.tab="containTab"')
      expect(dialog).not.toContain('type="checkbox"')
    }
    expect(memberPickerSource).toContain('isImeCompositionKey(event, false)')
    expect(memberPickerSource).toContain("event.key === 'Enter' && event.target instanceof HTMLInputElement")
    expect(memberPickerSource).toContain('useContactBatch(')
    expect(memberPickerSource).toContain('<SearchMatch')
    expect(memberPickerSource).toContain('row.identity')
  })

  it('联系人备注与资料页操作复用现有 Input 和 Button', () => {
    expect(profileCardSource).toMatch(/import \{ NButton, NInput \} from 'naive-ui'/)
    expect(profileCardSource.match(/<NInput\b/g)).toHaveLength(1)
    expect(profileCardSource.match(/<NButton\b/g)).toHaveLength(3)
    expect(profileCardSource).toContain('v-if="previousNwtChat"')
    expect(profileCardSource).toContain("emit('compat', previousNwtChat)")
    expect(profileCardSource).toContain('v-model:value="remark"')
    expect(profileCardSource).toContain("id: 'peer-remark'")
    expect(profileCardSource).toContain('@keydown.enter.prevent="saveRemark"')
    expect(profileCardSource).toContain(':loading="saving"')
    expect(profileCardSource).not.toMatch(/<(?:input|button)\b/)
  })

  it('备注只保留一处隐私说明，补充说明支持聚焦和读屏', () => {
    expect(profileCardSource).toContain('<label for="peer-remark">')
    expect(profileCardSource.match(/仅自己可见/g)).toHaveLength(1)
    expect(profileCardSource).toContain("'aria-describedby': 'peer-remark-privacy peer-remark-hint'")
    expect(profileCardSource).toContain('class="remark-line tool-wrap" :data-tip="remarkHint"')
    expect(profileCardSource).toContain('<span id="peer-remark-hint" hidden>{{ remarkHint }}</span>')
  })

  it('在线状态只在页头显示，离线且有记录时展示最近时间', () => {
    expect(profileCardSource).toContain('v-if="!peer.online && peer.lastSeen"')
    expect(profileCardSource).toContain('separatorTime(peer.lastSeen)')
    expect(profileCardSource).not.toContain('当前在线')
  })

  it('两个子组件继续继承主窗口无布局 Provider', () => {
    expect(appSource).toMatch(/<NConfigProvider\s+abstract\b/)
    expect(groupCreatorSource).not.toContain('NConfigProvider')
    expect(memberPickerSource).not.toContain('NConfigProvider')
    expect(profileCardSource).not.toContain('NConfigProvider')
  })
})
