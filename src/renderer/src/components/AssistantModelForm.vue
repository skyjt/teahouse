<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { assistantBaseUrl, type AssistantPatch, type AssistantSettings } from '../../../shared/assistant'
import { tr } from '../utils/i18n'
import { isPlainEscape } from '../utils/escape'
import AssistantOptions from './AssistantOptions.vue'
import PantryIcon from './PantryIcon.vue'
import { protocols, thinkingChoices, thinkingDepth, useAssistantModel, withThinking, type Thinking } from './assistant-model'

const props = defineProps<{
  kind: 'chat' | 'embedding'
  settings: AssistantSettings
  enable: boolean
  saving: boolean
  embedded: boolean
}>()
const emit = defineEmits<{ save: [patch: Partial<AssistantPatch>]; cancel: [] }>()
const embedding = props.kind === 'embedding'
const { draft, secret, keepKey, missingKey, url, verified, activeTest, stop, test, prepare, error, invalidField, clearKey } =
  useAssistantModel(props.kind, props.settings)
const baseInput = ref<InstanceType<typeof NInput>>()
const modelInput = ref<InstanceType<typeof NInput>>()
const help = ref<'service' | 'thinking'>()
const removing = ref(false)
const removeButton = ref<InstanceType<typeof NButton>>()
const keepButton = ref<InstanceType<typeof NButton>>()
const inputSize = computed(() => props.embedded ? 'small' : 'medium')
const path = computed(() => protocols.find(item => item.value === draft.protocol)?.hint ?? '/v1/embeddings')
const chatBase = computed(() => props.settings.chat && assistantBaseUrl(props.settings.chat))
const sharedAddress = computed(() => Boolean(chatBase.value && draft.baseUrl.trim() === chatBase.value))
const claude = computed(() => draft.protocol === 'claude')
const options = computed(() => thinkingChoices(claude.value))
const thinking = computed(() => draft.adaptive ? 'adaptive' : draft.effort)
const thinkingLabel = computed(() => claude.value ? tr('思考模式') : tr('思考程度'))
const showPrivacy = computed(() => props.enable || draft.protocol !== props.settings.chat?.protocol ||
  props.settings.chat.baseUrl !== assistantBaseUrl(draft))
const embeddingState = computed(() => {
  if (!props.settings.embedding) return tr('当前使用关键词查找')
  return props.settings.embeddingOffline || props.settings.missingEmbeddingKey
    ? tr('向量服务不可用，暂用关键词查找') : tr('关键词 + 语义查找')
})
const placeholder = computed(() => {
  if (missingKey.value) return tr('请重新填写密钥')
  return keepKey.value ? tr('已保存，留空不更改') : tr('无需认证时可留空')
})

function changeSource(shared: boolean): void {
  if (shared !== sharedAddress.value) draft.baseUrl = shared ? chatBase.value || '' : ''
  if (!shared) baseInput.value?.focus()
}
function changeThinking(value: Thinking): void {
  Object.assign(draft, withThinking(draft, value))
}

function save(): void {
  if (props.saving || activeTest.value) return
  const prepared = prepare()
  if (!prepared) return
  const { endpoint, key } = prepared
  if (embedding) emit('save', { embedding: endpoint, embeddingKey: key })
  else emit('save', { chat: endpoint, chatKey: key, ...(props.enable && { enabled: true }) })
}

function onKey(event: KeyboardEvent): void {
  if (!isPlainEscape(event)) return
  if (help.value) help.value = undefined
  else if (activeTest.value) stop()
  else if (removing.value) removing.value = false
  else return
  event.preventDefault()
}

watch(invalidField, field => {
  if (field) void nextTick(() => (field === 'baseUrl' ? baseInput : modelInput).value?.focus())
})
watch(removing, active => {
  if (active) stop()
  void nextTick(() => (active ? keepButton : removeButton).value?.$el.focus())
})
</script>

<template>
  <div class="model-page" @keydown="onKey">
    <div class="assistant-page form" :inert="removing || undefined">
      <div class="row">
        <div class="label">
          {{ embedding ? tr('服务来源') : tr('接口类型') }}
          <button type="button" class="icon-control help" :aria-label="tr('服务接入说明')" :aria-expanded="help === 'service'"
            @click="help = help === 'service' ? undefined : 'service'"><PantryIcon name="info" :size="16" /></button>
        </div>
        <div v-if="embedding" class="choice-group" role="group" :aria-label="tr('服务来源')">
          <button type="button" :aria-pressed="sharedAddress" :disabled="saving || !chatBase"
            @click="changeSource(true)">{{ tr('沿用对话地址') }}</button>
          <button type="button" :aria-pressed="!sharedAddress" :disabled="saving"
            @click="changeSource(false)">{{ tr('单独配置') }}</button>
        </div>
        <AssistantOptions v-else :value="draft.protocol" :label="tr('接口类型')" :options="protocols" :disabled="saving"
          @select="draft.protocol = $event" />
        <p v-if="help === 'service'" class="hint" role="note">
          {{ embedding ? tr('只复制地址，密钥和模型 ID 分开保存。') : tr('按服务提供的路径选择接口。测试只发送固定样例，不含聊天内容。') }}
        </p>
      </div>
      <div class="row">
        <label for="assistant-url">{{ tr('服务地址') }}</label>
        <NInput ref="baseInput" v-model:value="draft.baseUrl" placeholder="https://…/v1" :size="inputSize"
          :disabled="saving" :status="invalidField === 'baseUrl' ? 'error' : undefined"
          :input-props="{ id: 'assistant-url', spellcheck: false, autocomplete: 'off', 'aria-describedby': 'assistant-preview' }" />
        <p id="assistant-preview" class="hint preview" :class="{ invalid: draft.baseUrl.trim() && !url }">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M3 2v6q0 2 2 2h8m-3-3 3 3-3 3" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>
          </svg>
          {{ !draft.baseUrl.trim() ? path : url || tr('请核对服务地址和接口路径') }}
        </p>
      </div>
      <div class="row">
        <label for="assistant-key">{{ tr('API 密钥') }}</label>
        <NInput v-model:value="secret" type="password" :placeholder="placeholder" :size="inputSize" :disabled="saving"
          :input-props="{ id: 'assistant-key', autocomplete: 'new-password', spellcheck: false }">
          <template #suffix>
            <button v-if="secret || keepKey || missingKey" type="button" class="icon-control compact-icon"
              :disabled="saving" :aria-label="tr('清除密钥')" :title="tr('清除密钥')" @click="clearKey">
              <PantryIcon name="x" :size="16" />
            </button>
          </template>
        </NInput>
        <p v-if="settings.sessionOnly && (secret || keepKey || missingKey)" class="hint">
          {{ tr('密钥仅本次运行有效，重启应用后请重新填写。') }}
        </p>
      </div>
      <div class="row">
        <label for="assistant-model">{{ tr('模型 ID') }}</label>
        <NInput ref="modelInput" v-model:value="draft.model" :placeholder="tr('输入服务提供的模型 ID')" :size="inputSize"
          :disabled="saving" :status="invalidField === 'model' ? 'error' : undefined"
          :input-props="{ id: 'assistant-model', autocomplete: 'off', spellcheck: false }" />
      </div>
      <div v-if="embedding" class="details">
        <div class="status">
          <strong><PantryIcon name="search" :size="16" />{{ embeddingState }}</strong>
          <NButton v-if="settings.embedding && !removing" ref="removeButton" size="small" text type="error" :disabled="saving"
            @click="removing = true">{{ tr('移除模型') }}</NButton>
        </div>
        <p>{{ tr('查「外部同事能登录吗」，也能找到「访客账号还在审批」。') }}</p>
        <p class="privacy"><PantryIcon name="shield" :size="16" />{{ tr('向量服务会处理问题和参与查找的消息片段。留存期限请向服务方确认。') }}</p>
      </div>
      <div v-else class="details">
        <div class="row">
          <div class="label">{{ thinkingLabel }}
            <button type="button" class="icon-control help" :aria-label="tr('思考选项说明')" :aria-expanded="help === 'thinking'"
              @click="help = help === 'thinking' ? undefined : 'thinking'"><PantryIcon name="info" :size="16" /></button>
          </div>
          <div class="choice-group" role="group" :aria-label="thinkingLabel">
            <button v-for="item in options" :key="item.value" type="button" :disabled="saving"
              :aria-pressed="thinking === item.value" :title="item.hint" @click="changeThinking(item.value)">
              <span v-if="'bars' in item" class="bars" aria-hidden="true"><i v-for="n in 3" :key="n" :class="{ dim: n > item.bars }" /></span>
              {{ item.label }}
            </button>
          </div>
          <p class="hint" aria-live="polite">{{ options.find(o => o.value === thinking)?.hint }}<br />{{ tr('以模型支持为准。') }}</p>
          <p v-if="help === 'thinking'" class="hint" role="note">{{ tr('跟随模型时不发送思考参数。其他选项需要服务支持，保存前可测试连接。') }}</p>
        </div>
        <div v-if="claude && draft.adaptive" class="row">
          <span>{{ tr('思考程度') }}</span>
          <div class="choice-group" role="group" :aria-label="tr('思考程度')">
            <button v-for="item in thinkingDepth()" :key="item.value" type="button" :title="item.hint"
              :aria-pressed="draft.effort === item.value" :disabled="saving" @click="draft.effort = item.value">
              {{ item.label }}
            </button>
          </div>
        </div>
      </div>
    </div>
    <p v-if="!embedding && showPrivacy" class="privacy notice">
      <PantryIcon name="shield" :size="16" />
      <span>{{ tr('启用后可查本机聊天，提问和整理时相关片段会交给上方服务。留存期限请向服务方确认。') }}
        <template v-if="enable && settings.embedding">{{ tr('向量服务 {0} 也会处理参与查找的文字。', { 0: settings.embedding.baseUrl }) }}</template>
      </span>
    </p>
    <p v-if="error" role="alert" class="assistant-error">{{ error }}</p>
    <footer v-if="removing" class="assistant-actions">
      <span class="result">{{ tr('移除后仅用关键词查找。') }}</span>
      <NButton ref="keepButton" quaternary :disabled="saving" @click="removing = false">{{ tr('取消') }}</NButton>
      <NButton type="error" :loading="saving" @click="emit('save', { embedding: null })">{{ tr('确认移除') }}</NButton>
    </footer>
    <footer v-else class="assistant-actions">
      <NButton :size="inputSize" secondary type="primary" :disabled="saving"
        :title="tr('只发送固定样例，不含聊天内容')" @click="test">{{ activeTest ? tr('停止测试') : tr('测试连接') }}</NButton>
      <span class="result" role="status">
        <template v-if="activeTest">{{ tr('正在连接…') }}</template>
        <template v-else-if="verified"><PantryIcon name="check" :size="15" />{{ tr('连接成功') }}</template>
      </span>
      <NButton :size="inputSize" quaternary :disabled="saving" @click="emit('cancel')">{{ tr('取消') }}</NButton>
      <NButton :size="inputSize" type="primary" :loading="saving" :disabled="!!activeTest || saving" @click="save">
        {{ enable ? tr('保存并启用') : tr('保存') }}
      </NButton>
    </footer>
  </div>
</template>

<style scoped>
.model-page { min-height: 0; flex: 1; display: flex; flex-direction: column; }
.form { display: flex; flex-direction: column; gap: var(--form-gap); }
.row {
  display: grid; align-items: center; gap: 4px 10px;
  grid-template-columns: 80px minmax(0, 1fr);
}
.row:lang(en) { grid-template-columns: 94px minmax(0, 1fr); }
.label, .preview, .result, .status, .status strong, .privacy { display: flex; align-items: center; gap: 5px; }
.label { gap: 2px; }
.help { width: 21px; height: 24px; }
.hint, .details p, .notice, .result {
  font-size: var(--font-sm); color: var(--text-2); line-height: 1.5;
  overflow-wrap: anywhere;
}
.hint { grid-column: 2; }
.preview { user-select: text; align-items: start; }
.preview svg, .privacy svg { margin-top: 2px; flex: none; }
.invalid { color: var(--danger) !important; }
.details { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--line); padding-top: var(--form-gap); }
.status { justify-content: space-between; }
.status strong, .result { color: var(--primary-hover); }
.privacy { align-items: start; }
.notice { padding: 6px var(--inset); max-height: 28%; overflow-y: auto; }
.choice-group { flex-wrap: wrap; min-width: 0; }
.choice-group > button { flex: 1 0 auto; min-width: min-content; padding: 0 6px; }
.choice-group:lang(en) > button { padding-inline: 2px; gap: 2px; }
.choice-group > button:disabled { cursor: default; opacity: .55; }
.bars { display: flex; gap: 2px; align-items: end; }
.bars i { width: 3px; height: 5px; background: currentColor; border-radius: 1px; }
.bars i:nth-child(2) { height: 9px; }
.bars i:last-child { height: 13px; }
.dim { opacity: .25; }
.result { flex: 1; }
@media (max-width: 580px) {
  .row { column-gap: 4px; }
  .bars { display: none; }
  .choice-group > button { padding-inline: 3px; }
  .assistant-actions { flex-wrap: wrap; }
  .assistant-actions :deep(.n-button:first-child) { margin-right: auto; }
  .result:not(:empty) { flex-basis: 100%; order: -1; }
}
</style>
