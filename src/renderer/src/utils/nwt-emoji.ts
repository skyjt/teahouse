import { COMPAT_EMOJIS, createEmojiTextSplitter } from '../../../shared/compat-emoji'
import catalog from '../../../../native/nwt/stock-faces.json'

export const nwtEmojiSections = [
  { label: '原创', items: catalog.original },
  { label: '班车小子', items: catalog.bus }
]
const faces = [...catalog.original, ...catalog.bus]
const byText = new Map(faces.map(face => [face.text, face]))
export const nwtFace = (text: string) => byText.get(text)
export const splitNwtEmojiText = createEmojiTextSplitter([
  ...COMPAT_EMOJIS.map(item => item.char), ...byText.keys()
])
