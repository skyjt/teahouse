import { COMPAT_EMOJIS, createEmojiTextSplitter } from '../../../shared/compat-emoji'
import stockFaces from '../../../../native/nwt/stock-faces.json'

export const splitNwtEmojiText = createEmojiTextSplitter([
  ...COMPAT_EMOJIS.map(item => item.char),
  ...Object.values(stockFaces).filter(value => !value.startsWith('['))
])
