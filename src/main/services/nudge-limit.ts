import { NUDGE_MAX_PER_WINDOW, NUDGE_MIN_INTERVAL_MS, NUDGE_RATE_WINDOW_MS } from '../../shared/protocol'
import type { NudgeResult } from '../../shared/ipc'

export function consumeNudgeLimit(
  bucket: Map<string, number[]>,
  peerId: string,
  now: number
): NudgeResult {
  const windowStart = now - NUDGE_RATE_WINDOW_MS
  const recent = (bucket.get(peerId) ?? []).filter((ts) => ts > windowStart)
  const last = recent[recent.length - 1]
  let retryAfterMs = 0

  if (last !== undefined && now - last < NUDGE_MIN_INTERVAL_MS) {
    retryAfterMs = Math.max(retryAfterMs, NUDGE_MIN_INTERVAL_MS - (now - last))
  }
  if (recent.length >= NUDGE_MAX_PER_WINDOW) {
    retryAfterMs = Math.max(retryAfterMs, NUDGE_RATE_WINDOW_MS - (now - recent[0]))
  }
  if (retryAfterMs > 0) {
    bucket.set(peerId, recent)
    return { ok: false, reason: 'rate-limited', retryAfterMs }
  }

  recent.push(now)
  bucket.set(peerId, recent)
  return { ok: true }
}
