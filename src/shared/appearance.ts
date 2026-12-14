export type AccentColor = 'tea' | 'blue' | 'graphite'
export type MessageDensity = 'compact' | 'standard' | 'relaxed'

/** 首次启动、缺失配置和恢复默认外观共用一份初始值。 */
export const DEFAULT_APPEARANCE = {
  theme: 'light',
  accentColor: 'blue',
  messageDensity: 'standard',
  fontScale: 100
} as const

export function isAccentColor(value: unknown): value is AccentColor {
  return value === 'tea' || value === 'blue' || value === 'graphite'
}

export function isMessageDensity(value: unknown): value is MessageDensity {
  return value === 'compact' || value === 'standard' || value === 'relaxed'
}
