import {
  CAPS, LEGACY_TEXT_LIMIT, LIMITS, TEXT_TCP_LIMIT,
  type Envelope, type MsgPayload, type TextCheckResult
} from '../../shared/protocol'
import { decodeTcpEnvelopeObject } from './codec'
import { fitsTcpFrame } from './frame'

export type TextPayload = Extract<MsgPayload, { kind: 'text' | 'group-text' }>
export type TextEnvelope = Envelope<TextPayload>
export type PeerCaps = (peerId: string) => readonly string[] | undefined
type TextDelivery = {
  result: 'ok'
  deliveries: Array<{ peerId: string; env: TextEnvelope }>
} | { result: Exclude<TextCheckResult, 'ok'> }

/**
 * 入库前为所有收件人一次性检查。新旧端共用消息 ID 与原文，最多产生两种信封，
 * 只测其中较大的一种，并给离线补发的 resend 字段预留实际序列化空间。
 */
export function planTextDelivery(
  env: TextEnvelope, recipients: readonly string[], peerCaps?: PeerCaps
): TextDelivery {
  const { text, format } = env.payload
  if (typeof text !== 'string' || !text.trim()) return { result: 'invalid' }
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > TEXT_TCP_LIMIT) return { result: 'oversize' }
  if (!decodeTcpEnvelopeObject(env).ok) return { result: 'invalid' }

  const deliveries: Array<{ peerId: string; env: TextEnvelope }> = []
  let plain: TextEnvelope | undefined
  let needsFormat = false
  let legacy = false
  for (const peerId of recipients) {
    if (!peerId || peerId.length > LIMITS.from) return { result: 'invalid' }
    const caps = peerCaps?.(peerId)
    if (bytes > LEGACY_TEXT_LIMIT && !caps?.includes(CAPS.longText)) legacy = true
    if (format && !caps?.includes(CAPS.markdown)) {
      if (!plain) {
        const { format: _format, ...payload } = env.payload
        plain = { ...env, payload }
      }
      deliveries.push({ peerId, env: plain })
    } else {
      needsFormat = true
      deliveries.push({ peerId, env })
    }
  }
  const largest = needsFormat || !plain ? env : plain
  const resend = { ...largest, payload: { ...largest.payload, resend: true } }
  if (!fitsTcpFrame({ type: 'msg', envelope: resend })) return { result: 'oversize' }
  if (legacy) return { result: 'legacy' }
  return { result: 'ok', deliveries }
}
