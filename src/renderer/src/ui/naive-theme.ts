import type { GlobalThemeOverrides } from 'naive-ui'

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

export const teahouseLightThemeOverrides: GlobalThemeOverrides = {
  ...componentOverrides,
  common: {
    primaryColor: '#416d9f',
    primaryColorHover: '#355d8a',
    primaryColorPressed: '#2e5279',
    primaryColorSuppl: '#416d9f',
    infoColor: '#416d9f',
    infoColorHover: '#355d8a',
    infoColorPressed: '#2e5279',
    infoColorSuppl: '#416d9f',
    textColorBase: '#253449',
    textColor1: '#253449',
    textColor2: '#495e74',
    textColor3: '#596b80',
    placeholderColor: '#596b80',
    borderColor: '#c6d3e0',
    dividerColor: '#dce3eb',
    bodyColor: '#ffffff',
    cardColor: '#ffffff',
    modalColor: '#ffffff',
    popoverColor: '#ffffff',
    inputColor: '#ffffff',
    hoverColor: '#e8eef4',
    pressedColor: '#cfdeef',
    fontFamily,
    borderRadius: '12px',
    borderRadiusSmall: '8px',
    fontSize: '13px',
    heightSmall: '30px',
    heightMedium: '34px'
  }
}

export const teahouseDarkThemeOverrides: GlobalThemeOverrides = {
  ...componentOverrides,
  common: {
    primaryColor: '#86ade0',
    primaryColorHover: '#a1c3ed',
    primaryColorPressed: '#6f9bd2',
    primaryColorSuppl: '#86ade0',
    infoColor: '#86ade0',
    infoColorHover: '#a1c3ed',
    infoColorPressed: '#6f9bd2',
    infoColorSuppl: '#86ade0',
    textColorBase: '#e6edf6',
    textColor1: '#e6edf6',
    textColor2: '#b2bfd0',
    textColor3: '#9ba9bc',
    placeholderColor: '#91a0b5',
    borderColor: '#465a72',
    dividerColor: '#334154',
    bodyColor: '#171e29',
    cardColor: '#202a38',
    modalColor: '#202a38',
    popoverColor: '#202a38',
    inputColor: '#212c3a',
    hoverColor: '#293647',
    pressedColor: '#2b4263',
    fontFamily,
    borderRadius: '12px',
    borderRadiusSmall: '8px',
    fontSize: '13px',
    heightSmall: '30px',
    heightMedium: '34px'
  }
}
