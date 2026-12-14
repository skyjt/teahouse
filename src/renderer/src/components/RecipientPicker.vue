<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NInput } from 'naive-ui'
import type { GroupView } from '../../../shared/ipc'
import { nwtAvatarUrl } from '../../../shared/nwt'
import { useDirectoryStore } from '../stores/directory'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import {
  matchingRecipients, recipientDetail, recipientOptions, toggleRecipient, validRecipients,
  type PickerPerson, type Recipient
} from '../utils/recipient-picker'
import { createSearchHighlight } from '../utils/search-highlight'
import { useContactBatch } from '../utils/use-contact-batch'
import AvatarMark from './AvatarMark.vue'
import GroupAvatar from './GroupAvatar.vue'
import MoreContacts from './MoreContacts.vue'
import PantryIcon from './PantryIcon.vue'
import SearchMatch from './SearchMatch.vue'

const props = withDefaults(defineProps<{
  people: readonly PickerPerson[]
  forwardGroups?: readonly GroupView[]
  selectedIds: string[]
  excludedIds?: string[]
  maxPick: number
  searchAriaLabel: string
  searchId?: string
  searchHint?: string
  emptyText?: string
  disabled?: boolean
  showList?: boolean
}>(), { showList: true })
const emit = defineEmits<{ 'update:selectedIds': [ids: string[]]; pruned: [] }>()

const query = ref('')
const hintId = useId()
const searchInput = ref<InstanceType<typeof NInput> | null>(null)
const chips = ref<HTMLElement | null>(null)
const keyword = computed(() => query.value.trim())
const highlight = computed(() => createSearchHighlight(keyword.value))
const directory = useDirectoryStore()
const options = computed(() =>
  recipientOptions(props.people, props.excludedIds, props.forwardGroups, directory.identities)
)
const byId = computed(() => new Map(options.value.map(row => [row.id, row])))
const { list, rows, remaining, showMore } = useContactBatch(
  () => matchingRecipients(options.value, keyword.value),
  () => keyword.value
)
const visible = computed(() => rows.value.map(row => ({
  ...row, ...recipientDetail(row, keyword.value)
})))
const picked = computed(() => new Set(props.selectedIds))
const selected = computed(() => props.selectedIds.map(id => byId.value.get(id)).filter((p): p is Recipient => !!p))
const atPickCap = computed(() => props.selectedIds.length >= props.maxPick)
const includesGroups = computed(() => props.forwardGroups?.some(group => group.amMember) ?? false)
const hint = computed(() => props.searchHint || (includesGroups.value
  ? tr('搜索昵称、备注、首字母或讨论组') : tr('搜索联系人、首字母、部门、团队或 IP')))

// 名单更新可能使已选人加入当前群、离线或退出讨论组。搜索仅改变可见行。
watch([byId, () => props.selectedIds, () => props.maxPick, () => props.disabled], () => {
  if (props.disabled) return
  const keep = validRecipients(props.selectedIds, byId.value, props.maxPick)
  if (keep.length === props.selectedIds.length) return
  emit('update:selectedIds', keep)
  emit('pruned')
}, { immediate: true })

function focusSearch(): void {
  searchInput.value?.focus()
}

// 名单实时刷新时，当前行可能离开本批结果。不要在用户已经移到其他控件后抢回焦点。
watch(byId, async () => {
  const active = document.activeElement
  if (!active || (!list.value?.contains(active) && !chips.value?.contains(active))) return
  await nextTick()
  if (!active.isConnected && document.activeElement === document.body && !props.disabled) focusSearch()
})

function toggle(id: string): void {
  if (props.disabled || !byId.value.has(id)) return
  const adding = !picked.value.has(id)
  emit('update:selectedIds', toggleRecipient(props.selectedIds, id, props.maxPick))
  if (adding) void nextTick(() => {
    if (chips.value) chips.value.scrollTop = chips.value.scrollHeight
  })
}

function remove(id: string, event: MouseEvent): void {
  const index = props.selectedIds.indexOf(id)
  toggle(id)
  void nextTick(() => {
    if (event.detail !== 0 && props.showList) return focusSearch()
    const buttons = chips.value?.querySelectorAll('button')
    if (buttons?.length) buttons[Math.min(index, buttons.length - 1)].focus()
    else focusSearch()
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, false)) return
  // 搜索框或复选框的回车不能触发外层建群表单的默认提交。
  if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault()
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (!list.value || (event.key === 'ArrowUp' && !list.value.contains(event.target as Node))) return
  const controls = Array.from(list.value.querySelectorAll<HTMLElement>('input:enabled, button:enabled'))
  const index = controls.indexOf(event.target as HTMLElement)
  const next = index + (event.key === 'ArrowDown' ? 1 : -1)
  event.preventDefault()
  if (next < 0) focusSearch()
  else controls[next]?.focus()
}

function chipName(row: Recipient): string {
  return [row.name, row.identity].filter(Boolean).join(' · ')
}

defineExpose({ focusSearch })
</script>

<template>
  <div class="recipient-picker" :class="{ 'selection-only': !showList }">
    <template v-if="showList">
      <span :id="hintId" hidden>{{ hint }}</span>
      <NInput ref="searchInput" v-model:value="query" clearable class="search"
        :disabled="disabled" :title="hint" :placeholder="includesGroups ? tr('搜索联系人或讨论组') : tr('搜索联系人')"
        :input-props="{ id: searchId, 'aria-label': searchAriaLabel, 'aria-describedby': hintId }"
        @keydown="onKeydown">
        <template #prefix><PantryIcon name="search" :size="16" /></template>
      </NInput>
      <div ref="list" class="pick-list recipient-list" role="group" :aria-label="searchAriaLabel" @keydown="onKeydown">
        <label v-for="{ id, source: p, name, identity, alias, detail, full } in visible" :key="id"
          class="pick recipient-option" :title="full"
          :class="{ disabled: disabled || (atPickCap && !picked.has(id)) }">
          <GroupAvatar v-if="'groupId' in p" class="portrait" :avatar-hash="p.avatarHash" aria-hidden="true" />
          <AvatarMark v-else class="portrait" :name="name" :avatar="'nodeId' in p ? p.avatar : -1"
            :avatar-hash="'nodeId' in p ? p.avatarHash : undefined"
            :compat-photo="'uid' in p ? nwtAvatarUrl(p) : undefined"
            :compat-ready="'uid' in p && p.chatConnected"
            :presence="p.online ? 'online' : 'offline'" :offline="!p.online" aria-hidden="true" />
          <span class="person">
            <span class="nm"><SearchMatch :text="name" :highlight="highlight" :field="'groupId' in p ? undefined : 'name'" /></span>
            <span v-if="alias || detail" class="meta" :class="{ 'on-demand': !identity && !keyword }">
              <span v-if="alias" class="alias"><SearchMatch :text="alias" :highlight="highlight" field="name" /></span>
              <span v-if="detail" class="detail" :class="{ distinct: identity && alias }">
                <SearchMatch :text="detail" :highlight="highlight" />
              </span>
            </span>
          </span>
          <span v-if="!('groupId' in p) && !p.online" class="off-tag">{{ tr('离线') }}</span>
          <input type="checkbox" :checked="picked.has(id)" :disabled="disabled || (atPickCap && !picked.has(id))"
            :aria-label="!('groupId' in p) && !p.online ? full + ' · ' + tr('离线') : full"
            @change="toggle(id)" />
        </label>
        <MoreContacts v-if="remaining" :remaining="remaining" :mixed="includesGroups" :disabled="disabled" @click="showMore" />
        <p v-if="!visible.length" class="empty" role="status">
          {{ options.length ? (includesGroups ? tr('没有匹配的转发目标') : tr('没有匹配的联系人'))
            : emptyText || tr('还没有发现任何节点') }}
        </p>
      </div>
    </template>

    <div v-if="selected.length" class="picked-bar">
      <span class="count" role="status">{{ tr('已选 {0} / {1}', { 0: selected.length, 1: maxPick }) }}</span>
      <div ref="chips" class="chips">
        <button v-for="row in selected" :key="row.id" class="chip" type="button" :disabled="disabled"
          :title="tr('移除 {0}', { 0: chipName(row) })" :aria-label="tr('移除 {0}', { 0: chipName(row) })"
          @click="remove(row.id, $event)">
          <span>{{ row.name }}</span>
          <small v-if="row.identity">{{ row.identity }}</small>
          <PantryIcon name="x" :size="12" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.recipient-picker { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: 10px; }
.selection-only, .search { flex: none; }
.pick-list { flex: 1; min-height: 0; }
.pick {
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 44px;
  margin-block-end: 2px;
  padding: 6px 10px;
  border-radius: var(--radius-control);
  cursor: pointer;
}
.pick.disabled { opacity: .55; cursor: default; }
.pick input { width: 16px; height: 16px; flex: none; cursor: inherit; }
.portrait { width: 32px; height: 32px; flex: none; font-size: 14px; }
.person { display: flex; flex: 1; min-width: 0; align-items: baseline; gap: 9px; }
.nm, .alias, .detail, .chip span, .chip small { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nm { font-size: 14px; font-weight: 500; }
.meta, .off-tag, .empty, .count { font-size: 12px; color: var(--text-2); }
.meta, .chip small { flex: none; max-width: 55%; font-variant-numeric: tabular-nums; }
.meta { display: inline-flex; min-width: 0; align-items: baseline; gap: 7px; }
.detail.distinct { flex: none; max-width: max(104px, 60%); }
.pick:not(:hover, :has(input:focus-visible)) .on-demand { display: none; }
.off-tag { color: var(--text-3); }
.empty { padding: 30px 8px; text-align: center; }
.picked-bar { display: flex; gap: 12px; border-top: 1px solid var(--line); padding-top: 12px; }
.count { flex: none; line-height: 26px; font-variant-numeric: tabular-nums; }
.chips { display: flex; gap: 5px; flex-wrap: wrap; max-height: 57px; overflow-y: auto; overscroll-behavior: contain; }
.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 26px;
  padding: 0 7px;
  border: none;
  border-radius: 6px;
  background: var(--primary-weak);
  color: var(--primary-hover);
  font-size: 12px;
  cursor: pointer;
}
.chip small { font-size: 11px; color: var(--text-2); }
.chip :deep(svg) { flex: none; }
.chip:hover { background: var(--surface-selected); }
.chip:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
@media (max-height: 550px) {
  .chips { max-height: 26px; }
}
</style>
