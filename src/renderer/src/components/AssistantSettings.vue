<script setup lang="ts">
import '../styles/choices.css'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { NButton, NInput, NSwitch } from 'naive-ui'
import { assistantName, replyStyles, type AssistantPatch, type ReplyStyle } from '../../../shared/assistant'
import { useAssistantStore } from '../stores/assistant'
import { assistantError } from '../utils/assistant'
import { isPlainEscape } from '../utils/escape'
import { tr } from '../utils/i18n'
import { isImeCompositionKey } from '../utils/ime'
import AssistantExclusions from './AssistantExclusions.vue'
import AssistantMark from './AssistantMark.vue'
import AssistantModelForm from './AssistantModelForm.vue'
import AssistantOptions from './AssistantOptions.vue'
import PantryIcon from './PantryIcon.vue'
import { thinkingChoices, thinkingDepth, withThinking, type Thinking } from './assistant-model'

const props = defineProps<{ embedded?: boolean; initialPage?: 'setup' | 'rename' | 'replyStyle' }>()
const emit = defineEmits<{ close: [enabled: boolean] }>()
type Page = 'home' | 'setup' | 'rename' | 'chat' | 'embedding' | 'replyStyle' | 'exclude'
const store = useAssistantStore()
const settings = computed(() => store.settings)
const page = ref<Page>(props.initialPage ?? 'home')
const naming = computed(() => page.value === 'setup' || page.value === 'rename')
const ready = ref(false)
const saving = ref(false)
const error = ref('')
const name = ref('')
const replyStyle = ref<ReplyStyle>('auto')
const learnStyle = ref(false)
const inlineName = ref(false)
const nameInput = ref<InstanceType<typeof NInput>>()
const heading = ref<HTMLElement>()
const root = ref<HTMLElement>()
let previous = ''
const title = computed(() => ({
  home: props.embedded ? tr('个人助手') : tr('助手设置'),
  setup: tr('给助手取个名字'), rename: tr('修改助手名字'),
  chat: tr('对话模型'), embedding: tr('Embedding 模型'), replyStyle: tr('回复习惯'), exclude: tr('排除的会话')
})[page.value])
const examples = computed(() => ({
  auto: { label: tr('贴合对话'), sample: tr('资料收到了，谢谢。') },
  concise: { label: tr('简短直接'), sample: tr('收到，谢谢。') },
  polite: { label: tr('礼貌周到'), sample: tr('资料已收到，谢谢您特意发来。') },
  casual: { label: tr('轻松自然'), sample: tr('收到了，谢啦！') }
}))
const claude = computed(() => settings.value.chat?.protocol === 'claude')
const options = computed(() => thinkingChoices(claude.value))
const current = computed(() => settings.value.chat?.adaptive ? 'adaptive' : settings.value.chat?.effort ?? 'default')
const thinkingLabel = computed(() => claude.value ? tr('思考模式') : tr('思考程度'))
const effortLabel = computed(() => {
  const label = options.value.find(item => item.value === current.value)?.label
  const chat = settings.value.chat
  if (!chat?.adaptive || chat.effort === 'default') return label
  return label + ' · ' + thinkingDepth().find(item => item.value === chat.effort)?.label
})
const embeddingLabel = computed(() => {
  if (!settings.value.embedding) return tr('关键词查找')
  return settings.value.embeddingOffline || settings.value.missingEmbeddingKey ? tr('暂用关键词') : tr('关键词 + 语义')
})
const followUpHelp = computed(() => settings.value.hints
  ? tr('只在当前会话提醒待回复的问题、已答应的事和审批进展。本机判断，不调用模型。')
  : tr('先打开「在输入框旁提示」。'))

function focusName(): void {
  void nextTick(() => {
    nameInput.value?.focus()
    nameInput.value?.select()
  })
}
onMounted(async () => {
  await store.init()
  name.value = settings.value.name
  ready.value = true
  if (page.value === 'replyStyle') readStyle()
  if (naming.value) focusName()
  else if (!props.embedded) heading.value?.focus()
})

function readStyle(): void {
  replyStyle.value = settings.value.replyStyle
  learnStyle.value = settings.value.learnStyle
}

function open(next: Page): void {
  if (saving.value) return
  error.value = ''
  inlineName.value = false
  if (page.value === 'home') previous = next
  if (next === 'replyStyle') readStyle()
  page.value = next
  if (naming.value) focusName()
  else void nextTick(() => {
    const target = next === 'home' && root.value?.querySelector<HTMLElement>('[data-open="' + previous + '"]')
    if (target) target.focus()
    else heading.value?.focus()
  })
}

function close(): void {
  if (!saving.value) emit('close', settings.value.enabled)
}

function cancel(): void {
  if (saving.value) return
  if (inlineName.value) return open('home')
  if (props.initialPage || page.value === 'home') return close()
  open('home')
}

function back(): void {
  if (page.value === 'chat' && props.initialPage === 'setup') open('setup')
  else cancel()
}

function onKey(event: KeyboardEvent): void {
  if (!isPlainEscape(event) || (props.embedded && page.value === 'home' && !inlineName.value)) return
  event.preventDefault()
  back()
}

// 另一个窗口保存后结束旧编辑，避免拿新修订号提交旧地址、密钥或排除范围。
function discardStaleEdit(): void {
  if (!ready.value || saving.value || (page.value === 'home' && !inlineName.value)) return
  name.value = settings.value.name
  open(props.initialPage ?? 'home')
  error.value = assistantError('stale')
}
watch(() => settings.value.revision, discardStaleEdit, { flush: 'sync' })

async function save(patch: Partial<AssistantPatch>): Promise<void> {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const revision = settings.value.revision
  try {
    const result = await window.pantry.saveAssistantSettings({ ...patch, revision })
    if (!result.ok) {
      error.value = assistantError(result.error)
      return
    }
    store.apply(result.value)
  } catch {
    error.value = assistantError('storage')
    return
  } finally {
    saving.value = false
    if (error.value && settings.value.revision !== revision) discardStaleEdit()
  }
  if (props.initialPage) close()
  else if (page.value !== 'home' || inlineName.value) open('home')
}

function editName(): void {
  previous = 'rename'
  name.value = settings.value.name
  inlineName.value = true
  focusName()
}

function confirmName(event?: KeyboardEvent): void {
  if (event && (isImeCompositionKey(event, false) || event.repeat)) return
  event?.preventDefault()
  const cleaned = assistantName(name.value)
  if (!cleaned) {
    error.value = tr('名字可以写 1 至 12 个字。')
    nameInput.value?.focus()
    return
  }
  name.value = cleaned
  // 完成启用前不写盘，返回取名页或取消时都保留原设置。
  if (page.value === 'setup') open('chat')
  else void save({ name: cleaned })
}
function saveModel(patch: Partial<AssistantPatch>): void {
  if (props.initialPage === 'setup') patch.name = name.value
  void save(patch)
}
function toggle(enabled: boolean): void {
  if (enabled && (!settings.value.chat || settings.value.missingChatKey)) open('chat')
  else void save({ enabled })
}
function quickThinking(value: Thinking): void {
  const chat = settings.value.chat
  if (chat && value !== current.value) void save({ chat: withThinking(chat, value) })
}
</script>

<template>
  <section ref="root" class="assistant-settings" :class="{ embedded, 'assistant-naming': naming }" @keydown="onKey">
    <header>
      <button v-if="page !== 'home' && !naming" type="button" class="icon-control back"
        :aria-label="tr('返回')" :disabled="saving" @click="back"><PantryIcon name="chevron-left" :size="20" /></button>
      <h1 ref="heading" class="pane-title" tabindex="-1">{{ title }}</h1>
      <button v-if="!embedded" type="button" class="icon-control close" :disabled="saving" :aria-label="tr('关闭')" @click="close">
        <PantryIcon name="x" :size="20" />
      </button>
    </header>
    <p v-if="error" role="alert" class="assistant-error">{{ error }}</p>
    <div v-if="!ready" class="assistant-page">{{ tr('正在读取设置...') }}</div>
    <template v-else-if="naming">
      <div class="assistant-page name-page">
        <AssistantMark class="mark" :size="48" />
        <label for="assistant-name">{{ tr('助手名字') }}</label>
        <NInput ref="nameInput" v-model:value="name" :disabled="saving" :placeholder="tr('助手名字')"
          :input-props="{ id: 'assistant-name', spellcheck: false, autocomplete: 'off' }"
          @keydown.enter="confirmName" @update:value="error = ''" />
        <p v-if="page === 'setup'">{{ tr('以后可以在「助手设置」里修改。') }}</p>
      </div>
      <footer class="assistant-actions">
        <NButton quaternary :disabled="saving" @click="cancel">{{ page === 'setup' ? tr('稍后再说') : tr('取消') }}</NButton>
        <NButton type="primary" :loading="saving" :disabled="saving" @click="confirmName()">
          {{ page === 'setup' ? tr('下一步') : tr('保存') }}
        </NButton>
      </footer>
    </template>
    <div v-else-if="page === 'home'" class="assistant-page home">
      <div class="person">
        <AssistantMark class="mark" :size="embedded ? 34 : 39" />
        <template v-if="inlineName">
          <NInput ref="nameInput" v-model:value="name" :disabled="saving" :placeholder="tr('助手名字')"
            :input-props="{ 'aria-label': tr('助手名字'), spellcheck: false, autocomplete: 'off' }"
            @keydown.enter="confirmName" @update:value="error = ''" />
          <button type="button" class="icon-control" :disabled="saving" :aria-label="tr('确认名字')" @click="confirmName()">
            <PantryIcon name="check" />
          </button>
          <button type="button" class="icon-control" :disabled="saving" :aria-label="tr('取消')" @click="cancel">
            <PantryIcon name="x" />
          </button>
        </template>
        <template v-else>
          <strong class="truncate" :title="settings.name">{{ settings.name }}</strong>
          <button type="button" data-open="rename" class="icon-control" :disabled="saving" :title="tr('修改助手名字')"
            :aria-label="tr('修改助手名字')" @click="editName"><PantryIcon name="edit" :size="20" /></button>
          <small>{{ settings.enabled ? tr('已启用') : tr('未启用') }}</small>
          <NSwitch :value="settings.enabled" :disabled="saving" :aria-label="tr('启用个人助手')" @update:value="toggle" />
        </template>
      </div>
      <div class="group models">
        <button class="line" data-open="chat" type="button" :disabled="saving" @click="open('chat')">
          <PantryIcon name="chat" :size="20" />{{ tr('对话模型') }}
          <span class="truncate detail" :title="settings.chat?.model" :class="{ accent: !settings.chat }">
            {{ settings.chat?.model || tr('去配置') }}
          </span>
          <PantryIcon name="chevron-right" :size="16" />
        </button>
        <AssistantOptions v-if="settings.chat" compact :value="current" :label="thinkingLabel"
          :options="options" :disabled="saving" @select="quickThinking">
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5a3.5 3.5 0 0 0-6.5 2 3.7 3.7 0 0 0-1.9 6A4 4 0 0 0 6 19a3.3 3.3 0 0 0 6-.5V5Zm0 0a3.5 3.5 0 0 1 6.5 2 3.7 3.7 0 0 1 1.9 6A4 4 0 0 1 18 19a3.3 3.3 0 0 1-6-.5M6 7l2 1m10-1-2 1M5.8 19Q5 15 8 14m10 5q1-4-2-5" />
          </svg>
          {{ thinkingLabel }}<span class="truncate detail">{{ effortLabel }}</span>
        </AssistantOptions>
        <button class="line" data-open="embedding" type="button" :disabled="saving" @click="open('embedding')">
          <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
            <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" />
            <path d="M4.5 5.5v13c0 3.8 15 3.8 15 0v-13M4.5 12c0 3.8 15 3.8 15 0" />
          </svg>
          {{ tr('Embedding 模型') }}
          <span class="truncate detail" :class="{ accent: settings.embedding && !settings.embeddingOffline }">{{ embeddingLabel }}</span>
          <PantryIcon name="chevron-right" :size="16" />
        </button>
      </div>
      <div class="group">
        <button class="line" data-open="replyStyle" type="button" :disabled="saving" @click="open('replyStyle')">
          {{ tr('回复习惯') }}
          <span class="detail">{{ examples[settings.replyStyle].label }}</span>
          <PantryIcon name="chevron-right" :size="16" />
        </button>
        <div class="line">
          {{ tr('在输入框旁提示') }}
          <NSwitch class="push" :value="settings.hints" :disabled="saving" :aria-label="tr('在输入框旁提示')"
            @update:value="save({ hints: $event })" />
        </div>
        <div class="line" :class="{ muted: !settings.hints }" :title="followUpHelp">
          {{ tr('跟进提醒') }}
          <NSwitch class="push" :value="settings.followUps" :disabled="saving || !settings.hints"
            :aria-label="tr('跟进提醒')" :aria-description="followUpHelp" @update:value="save({ followUps: $event })" />
        </div>
        <button class="line" data-open="exclude" type="button" :disabled="saving" @click="open('exclude')">
          {{ tr('排除的会话') }}
          <span class="detail">{{ settings.excluded.length ? tr('{0} 个', { 0: settings.excluded.length }) : tr('无') }}</span>
          <PantryIcon name="chevron-right" :size="16" />
        </button>
      </div>
      <p v-if="!settings.chat" class="note">
        <PantryIcon name="info" :size="16" />{{ tr('先配置对话模型，启用后即可查找本机聊天。') }}
      </p>
      <p v-else-if="settings.missingChatKey || settings.missingEmbeddingKey" class="note">
        <PantryIcon name="warning" :size="16" />{{ tr('密钥已失效，请在对应模型中重新填写。') }}
      </p>
      <p v-else-if="settings.sessionOnly && (settings.hasChatKey || settings.hasEmbeddingKey)" class="note">
        <PantryIcon name="shield" :size="16" />{{ tr('密钥仅本次运行有效，重启应用后请重新填写。') }}
      </p>
    </div>
    <template v-else-if="page === 'replyStyle'">
      <div class="assistant-page">
        <div role="radiogroup" :aria-label="title">
          <p class="note">{{ tr('「帮我回复」示例') }}</p>
          <label v-for="style in replyStyles" :key="style" class="line style-option" :class="{ selected: style === replyStyle }">
            <span>{{ examples[style].label }}<small>{{ examples[style].sample }}</small></span>
            <input v-model="replyStyle" class="push" type="radio" name="replyStyle" :value="style" :disabled="saving" />
          </label>
        </div>
        <div class="group">
          <div class="line">
            {{ tr('学习我的表达习惯') }}
            <NSwitch v-model:value="learnStyle" class="push learn-style" :disabled="saving"
              :aria-label="tr('学习我的表达习惯')" aria-describedby="learning-info" />
          </div>
          <p id="learning-info" class="note learning-info">
            {{ learnStyle && replyStyle !== 'auto'
              ? tr('手动设置的回复习惯优先。切回「贴合对话」后才会使用这里的习惯。')
              : tr('本机学习新发出的手打文字。在「个人记忆」按会话确认。') }}
          </p>
        </div>
      </div>
      <footer class="assistant-actions">
        <NButton quaternary :disabled="saving" @click="cancel">{{ tr('取消') }}</NButton>
        <NButton type="primary" :loading="saving" :disabled="saving || replyStyle === settings.replyStyle && learnStyle === settings.learnStyle"
          @click="save({ replyStyle, learnStyle })">{{ tr('保存') }}</NButton>
      </footer>
    </template>
    <AssistantExclusions v-else-if="page === 'exclude'" :excluded="settings.excluded" :saving="saving"
      @save="save({ excluded: $event })" @cancel="cancel" />
    <AssistantModelForm v-else-if="page === 'chat' || page === 'embedding'" :key="page" :kind="page"
      :embedded="!!embedded" :saving="saving" :settings="settings"
      :enable="page === 'chat' && (!settings.chat || initialPage === 'setup' || !!settings.missingChatKey && !settings.enabled)"
      @save="saveModel" @cancel="cancel" />
  </section>
</template>

<style scoped>
.assistant-settings {
  --inset: 22px; --form-gap: 13px; --model-height: 50px;
  height: 100%; min-width: 0; min-height: 0; display: flex; flex-direction: column;
  color: var(--text-1); font-size: var(--font-md); line-height: 1.5;
}
.assistant-settings.embedded { --inset: 14px; --form-gap: 10px; --model-height: 42px; }
header {
  display: flex; align-items: center; gap: 4px; height: 56px; flex: none;
  padding-inline: var(--inset) 16px; border-bottom: 1px solid var(--line);
}
.embedded header { height: 48px; padding: 0 0 4px; border-bottom: none; }
.back { margin-left: -8px; }
.close, .push, .detail, .person small { margin-left: auto; }
.pane-title:focus { outline: none; }
.assistant-settings :deep(.assistant-page) {
  min-height: 0; flex: 1; overflow-y: auto; overscroll-behavior: contain;
  padding: var(--form-gap) var(--inset);
}
.embedded :deep(.assistant-page) {
  border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--material-strong);
}
.assistant-settings :deep(.assistant-actions) {
  display: flex; align-items: center; justify-content: flex-end; flex: none;
  padding: 12px var(--inset); gap: 8px; border-top: 1px solid var(--line);
}
.embedded :deep(.assistant-actions) { border-top: none; padding: 10px 0 0; }
.assistant-settings :deep(.assistant-error) {
  color: var(--danger); font-size: var(--font-sm); padding: 5px var(--inset);
}
.name-page { display: grid; grid-template-columns: 1fr; gap: 6px; align-content: center; }
.name-page .mark { justify-self: center; }
.name-page p, .note, .person small { color: var(--text-2); font-size: var(--font-sm); }
.mark { flex: none; color: var(--primary); }
.assistant-settings .home { padding-block: 0 8px; }
.person, .line, .note { display: flex; align-items: center; gap: 10px; }
.person { min-height: 74px; }
.embedded .person { min-height: 60px; }
.person strong { font-size: 17px; }
.person small { white-space: nowrap; }
.person .icon-control { margin-left: -6px; }
.group { margin-inline: -8px; padding: 8px 0; position: relative; }
.group::before { content: ''; position: absolute; inset: 0 8px auto; border-top: 1px solid var(--line); }
.embedded .group { padding-block: 5px; }
.line {
  width: 100%; min-height: calc(var(--model-height) - 2px);
  border: 0; border-radius: var(--radius-control); background: transparent;
  padding: 0 8px; color: inherit; font: inherit; text-align: left;
}
button.line { cursor: pointer; }
.line.muted { color: var(--text-3); }
button.line:hover { background: var(--surface-hover); }
button.line:focus-visible { outline-offset: -2px; }
.style-option { cursor: pointer; padding-block: 7px; margin-block: 3px; }
.embedded .style-option { padding-block: 6px; margin-block: 2px; }
.style-option:hover { background: var(--surface-hover); }
.style-option.selected { color: var(--primary-hover); background: var(--surface-selected); font-weight: 600; }
.style-option small { display: block; color: var(--text-2); font-size: var(--font-sm); font-weight: 400; }
.style-option input { flex: none; width: 16px; height: 16px; accent-color: var(--primary); }
.style-option:has(input:focus-visible) { outline: 2px solid var(--primary); outline-offset: -2px; }
.style-option:has(input:focus-visible) input { outline: none; }
.models .line { min-height: var(--model-height); }
.glyph, .line svg { flex: none; color: var(--text-2); }
.glyph {
  width: 20px; height: 20px; fill: none; stroke: currentColor;
  stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round;
}
.detail { font-size: var(--font-sm); color: var(--text-2); }
.accent { color: var(--primary-hover); }
.note { padding: 6px 0; gap: 6px; }
.note.learning-info { padding: 0 8px; }
@media (max-height: 430px) {
  .embedded header { height: 40px; }
  .assistant-settings.embedded { --model-height: 38px; }
  .embedded .person { min-height: 54px; }
}
@media (max-width: 560px) {
  .assistant-settings { --inset: 12px; --form-gap: 10px; }
  .assistant-settings :deep(.assistant-actions) { gap: 4px; }
  .assistant-settings :deep(.assistant-actions .n-button) { padding-inline: 8px; }
}
</style>
