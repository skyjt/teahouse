import type { GlobalThemeOverrides } from 'naive-ui'
import { DEFAULT_APPEARANCE, type AccentColor } from '../../../shared/appearance'
import type { SettingsView } from '../../../shared/ipc'

const fontFamily =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif"

const componentOverrides: GlobalThemeOverrides = {
  Button: {
    heightSmall: '30px',
    heightMedium: '34px',
    borderRadiusSmall: '8px',
    borderRadiusMedium: '8px',
    fontSizeSmall: '13px',
    fontSizeMedium: '13px'
  },
  Input: {
    heightSmall: '30px',
    heightMedium: '34px',
    borderRadius: '8px',
    fontSizeSmall: '13px',
    fontSizeMedium: '13px',
    paddingSmall: '0 10px',
    paddingMedium: '0 10px'
  },
  Radio: {
    buttonHeightSmall: '30px',
    buttonHeightMedium: '32px',
    buttonBorderRadius: '8px',
    fontSizeSmall: '13px',
    fontSizeMedium: '13px'
  },
  Select: {
    menuBoxShadow: 'var(--shadow-float)',
    peers: {
      InternalSelection: {
        textColor: 'var(--text-1)',
        fontSizeMedium: '13px'
      }
    }
  },
  Switch: {
    railHeightMedium: '20px',
    railWidthMedium: '38px',
    buttonHeightMedium: '16px',
    buttonWidthMedium: '16px'
  }
}

// Naive UI 将颜色解析成具体值。与样式表的对应关系由 naive-theme.test.ts 校验。
const colors = {
  light: {
    tea: ['#08745e', '#075c4c', '#064c3f'],
    blue: ['#416d9f', '#355d8a', '#2e5279'],
    graphite: ['#495768', '#334053', '#293543']
  },
  dark: {
    tea: ['#71d7b5', '#99e8cb', '#5abc9c'],
    blue: ['#86ade0', '#a1c3ed', '#6f9bd2'],
    graphite: ['#c2cddd', '#e0e5eb', '#a9b7ce']
  }
} as const

// 雾蓝和石墨灰共用文字、边线和背景，茶青有自己的中性色。
const neutrals = {
  light: {
    cool: {
      text: ['#253449', '#495e74', '#596b80', '#596b80'],
      borderColor: '#c6d3e0', dividerColor: '#dce3eb', bodyColor: '#ffffff', panel: '#ffffff', inputColor: '#ffffff'
    },
    tea: {
      text: ['#1d2e2b', '#526561', '#60706c', '#62736e'],
      borderColor: '#c7d5d0', dividerColor: '#dee7e3', bodyColor: '#ffffff', panel: '#ffffff', inputColor: '#ffffff'
    }
  },
  dark: {
    cool: {
      text: ['#e6edf6', '#b2bfd0', '#9ba9bc', '#91a0b5'],
      borderColor: '#465a72', dividerColor: '#334154', bodyColor: '#171e29', panel: '#202a38', inputColor: '#212c3a'
    },
    tea: {
      text: ['#e3eeea', '#b3c6c0', '#9aafa8', '#9aafa8'],
      borderColor: '#415c55', dividerColor: '#30443e', bodyColor: '#15211f', panel: '#202f2c', inputColor: '#202f2c'
    }
  }
} as const

const surfaces = {
  light: { tea: ['#edf3f0', '#c9e6db'], blue: ['#e8eef4', '#cfdeef'], graphite: ['#eff1f4', '#d0d5df'] },
  dark: { tea: ['#263b36', '#30584c'], blue: ['#293647', '#365378'], graphite: ['#293647', '#455465'] }
} as const

export function themeOverrides(
  mode: SettingsView['theme'] = DEFAULT_APPEARANCE.theme,
  accent: AccentColor = DEFAULT_APPEARANCE.accentColor
): GlobalThemeOverrides {
  const { text, panel, ...base } = neutrals[mode][accent === 'tea' ? 'tea' : 'cool']
  const [textColor1, textColor2, textColor3, placeholderColor] = text
  const [primary, hover, pressed] = colors[mode][accent]
  const [hoverColor, pressedColor] = surfaces[mode][accent]
  return {
    ...componentOverrides,
    common: {
      primaryColor: primary,
      primaryColorHover: hover,
      primaryColorPressed: pressed,
      primaryColorSuppl: primary,
      infoColor: primary,
      infoColorHover: hover,
      infoColorPressed: pressed,
      infoColorSuppl: primary,
      textColorBase: textColor1,
      textColor1,
      textColor2,
      textColor3,
      placeholderColor,
      ...base,
      cardColor: panel,
      modalColor: panel,
      popoverColor: panel,
      hoverColor,
      pressedColor,
      fontFamily,
      borderRadius: '12px',
      borderRadiusSmall: '8px',
      fontSize: '13px',
      heightSmall: '30px',
      heightMedium: '34px'
    }
  }
}
