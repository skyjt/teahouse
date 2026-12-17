import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assistantBaseUrl, assistantEfforts, assistantName, assistantNeedsTrust, assistantTrustTarget, emptyAssistantSettings, replyStyles,
  type AssistantEndpoint, type AssistantPatch, type AssistantServiceAddress, type AssistantSettings
} from '../../shared/assistant'
import { atomicWriteJson } from '../util/atomic-write'
import { openCredential, sealCredential, type SystemCipher } from './assistant-credential'

type Preferences = Pick<AssistantSettings, 'revision' | 'enabled' | 'name' | 'hints' | 'followUps' | 'replyStyle' | 'learnStyle' | 'excluded' | 'chat' | 'embedding'>

// sealed 为 null 表示免密，空串是旧版未落盘的密钥，其余为系统或本机加密后的凭据。
interface Credential {
  key: string
  sealed: string | null
}

const noKey: Credential = { key: '', sealed: null }
const controls = /[\x00-\x1f\x7f-\x9f]/

function checkFields(value: unknown, allowed: string[]): void {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error('parameters')
  }
}

const serviceFields = ['protocol', 'baseUrl', 'trustedBaseUrl']

export function normalizeServiceAddress(value: unknown): AssistantServiceAddress {
  checkFields(value, serviceFields)
  const { protocol, baseUrl, trustedBaseUrl } = value as AssistantServiceAddress
  if (!['responses', 'chat', 'claude', 'embedding'].includes(protocol)) throw new Error('parameters')
  const normalized = assistantBaseUrl({ protocol, baseUrl })
  if (!normalized) throw new Error('address')
  if (trustedBaseUrl === undefined) return { protocol, baseUrl: normalized }
  if (trustedBaseUrl !== normalized || !assistantTrustTarget({ protocol, baseUrl })) throw new Error('trust')
  return { protocol, baseUrl: normalized, trustedBaseUrl }
}

export function normalizeEndpoint(value: unknown): AssistantEndpoint {
  checkFields(value, [...serviceFields, 'model', 'effort', 'adaptive'])
  const { protocol, baseUrl, trustedBaseUrl, model: rawModel, effort, adaptive } = value as AssistantEndpoint
  if (typeof rawModel !== 'string' || rawModel.length > 256 || controls.test(rawModel)) throw new Error('parameters')
  const model = rawModel.trim()
  if (
    !model || /\s/.test(model) || !assistantEfforts.includes(effort) || typeof adaptive !== 'boolean' ||
    (protocol !== 'claude' && adaptive) || (protocol === 'embedding' && effort !== 'default') ||
    (protocol === 'claude' && (adaptive ? effort === 'off' : effort !== 'off' && effort !== 'default'))
  ) throw new Error('parameters')
  return { ...normalizeServiceAddress({ protocol, baseUrl, trustedBaseUrl }), model, effort, adaptive }
}

export function validateKey(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096 || /[^\x21-\x7e]/.test(value)) throw new Error('auth')
  return value
}

function preferences(value: Preferences): Preferences {
  const { revision, enabled, hints, followUps, replyStyle, learnStyle, excluded, name } = value
  if (
    !Number.isSafeInteger(revision) || revision < 0 ||
    typeof enabled !== 'boolean' || typeof hints !== 'boolean' || typeof followUps !== 'boolean' || typeof name !== 'string' ||
    !replyStyles.includes(replyStyle) || typeof learnStyle !== 'boolean' || !Array.isArray(excluded) || excluded.length > 10000
  ) throw new Error('parameters')
  for (const id of excluded) {
    if (typeof id !== 'string' || id.length > 128 || !id.trim() || controls.test(id)) throw new Error('parameters')
  }
  const chat = value.chat === null ? null : normalizeEndpoint(value.chat)
  const embedding = value.embedding === null ? null : normalizeEndpoint(value.embedding)
  if (chat?.protocol === 'embedding' || (embedding && embedding.protocol !== 'embedding')) throw new Error('parameters')
  if (enabled && !chat) throw new Error('unavailable')
  const cleanName = assistantName(name)
  if (!cleanName) throw new Error('parameters')
  return { revision, enabled, name: cleanName, hints, followUps, replyStyle, learnStyle, excluded: [...new Set(excluded)], chat, embedding }
}

function sameService(saved: AssistantEndpoint | null, next: AssistantServiceAddress | null): boolean {
  return !!saved && !!next && saved.protocol === next.protocol && saved.baseUrl === assistantBaseUrl(next)
}

function missing(credential: Credential): boolean {
  return credential.sealed !== null && !credential.key
}

export class AssistantConfig {
  private readonly file: string
  private settings = preferences(emptyAssistantSettings())
  private chatKey = noKey
  private embeddingKey = noKey

  constructor(readonly root: string, private readonly cipher?: SystemCipher) {
    this.file = join(root, 'assistant.json')
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8'))
      // 仅在读取旧版配置时补齐新选项，保存时仍须完整校验。
      const settings = preferences({ replyStyle: 'auto', learnStyle: false, followUps: false, ...data.settings })
      const chatKey = this.restore(settings.chat, data.chatKey)
      const embeddingKey = this.restore(settings.embedding, data.embeddingKey)
      this.settings = settings
      this.chatKey = chatKey
      this.embeddingKey = embeddingKey
    } catch {
      // 文件缺失或配置损坏时保持未启用，不能以空排除范围启动旧服务。
    }
  }

  view(): AssistantSettings {
    const { chat, embedding, excluded } = this.settings
    return {
      ...this.settings, chat: chat && { ...chat }, embedding: embedding && { ...embedding }, excluded: [...excluded],
      hasChatKey: !!this.chatKey.key, hasEmbeddingKey: !!this.embeddingKey.key,
      missingChatKey: missing(this.chatKey), missingEmbeddingKey: missing(this.embeddingKey),
      embeddingOffline: !!embedding && assistantNeedsTrust(embedding)
    }
  }

  keyFor(endpoint: AssistantServiceAddress): string {
    const embedding = endpoint.protocol === 'embedding'
    if (!sameService(embedding ? this.settings.embedding : this.settings.chat, endpoint)) return ''
    const credential = embedding ? this.embeddingKey : this.chatKey
    if (missing(credential)) throw new Error('auth')
    return credential.key
  }

  save(patch: AssistantPatch): AssistantSettings {
    checkFields(patch, ['revision', 'enabled', 'name', 'hints', 'followUps', 'replyStyle', 'learnStyle', 'excluded', 'chat', 'embedding', 'chatKey', 'embeddingKey'])
    if (!Number.isSafeInteger(patch.revision) || patch.revision < 0) throw new Error('parameters')
    if (patch.revision !== this.settings.revision) throw new Error('stale')
    const next = preferences({ ...this.settings, ...patch, revision: patch.revision + 1 })
    const chatKey = this.update(this.settings.chat, next.chat, this.chatKey, patch.chatKey)
    const embeddingKey = this.update(this.settings.embedding, next.embedding, this.embeddingKey, patch.embeddingKey)
    try {
      atomicWriteJson(this.file, { settings: next, chatKey: chatKey.sealed, embeddingKey: embeddingKey.sealed })
    } catch {
      throw new Error('storage')
    }
    this.settings = next
    this.chatKey = chatKey
    this.embeddingKey = embeddingKey
    return this.view()
  }

  private update(
    previous: AssistantEndpoint | null, endpoint: AssistantEndpoint | null, credential: Credential, input?: string
  ): Credential {
    if (input === undefined) return sameService(previous, endpoint) ? credential : noKey
    const key = validateKey(input)
    if (!key) return noKey
    if (!endpoint) throw new Error('parameters')
    try {
      // 把协议和规范地址一起加密，避免恢复时把一份密文交给另一服务。
      const bound = JSON.stringify([endpoint.protocol, endpoint.baseUrl, key])
      return { key, sealed: sealCredential(this.root, bound, this.cipher) }
    } catch {
      throw new Error('storage')
    }
  }

  private restore(endpoint: AssistantEndpoint | null, sealed: unknown): Credential {
    if (sealed === null) return noKey
    if (!endpoint || typeof sealed !== 'string') throw new Error('storage')
    if (sealed) {
      try {
        const [protocol, baseUrl, key] = JSON.parse(openCredential(this.root, sealed, this.cipher))
        if (protocol === endpoint.protocol && baseUrl === endpoint.baseUrl) return { key: validateKey(key), sealed }
      } catch {
        // 系统钥匙串暂不可用时保留密文，改名或切换提示开关不能把服务改成免密。
      }
    }
    return { key: '', sealed }
  }
}
