import { COMPAT_EMOJIS, createEmojiTextSplitter } from '../../../shared/compat-emoji'
import stockFaces from '../../../../native/nwt/stock-faces.json'

export const nwtStockFaces = [
  ...Object.values(stockFaces.original).map(([, display]) => display),
  ...Object.values(stockFaces.bus)
]

export const splitNwtEmojiText = createEmojiTextSplitter([
  ...COMPAT_EMOJIS.map(item => item.char),
  ...nwtStockFaces.map(display => display.split('[', 1)[0]).filter(Boolean)
])
