import { COMPAT_EMOJIS } from '../../../shared/compat-emoji'

export interface PickerSection {
  label: string
  items: { text: string; symbol: string; label: string }[]
}
const faces = new Set(Array.from('😀😄😁😂🤣😊😉😍😘😜🤔🤗😎🙄😤😭😱😴🤤😷🥳🤭😞😳😅😵😏😣🙁😔😠😡🥺🤐😒🤑🥶🤮'))
const gestures = new Set('🤝 👍 👎 👌 ✌️ 🤞 👏 🙏 💪 👀 🤦 🤷 🙋 ✋ 👋'.split(' '))
const sections: PickerSection[] = ['笑脸', '手势', '物品与符号'].map(label => ({ label, items: [] }))
for (const { char, label } of COMPAT_EMOJIS) {
  const section = faces.has(char) ? sections[0] : gestures.has(char) ? sections[1] : sections[2]
  section.items.push({ text: char, symbol: char, label })
}
export const defaultEmojiSections = sections
