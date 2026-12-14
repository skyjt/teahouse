import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const tokensSource = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const palettesSource = readFileSync(new URL('../styles/appearance.css', import.meta.url), 'utf8')
const imageViewerAppSource = readFileSync(new URL('../ImageViewerApp.vue', import.meta.url), 'utf8')
const imageViewerSource = readFileSync(new URL('../components/ImageViewer.vue', import.meta.url), 'utf8')
const imageTextSource = readFileSync(new URL('../components/ImageTextLayer.vue', import.meta.url), 'utf8')
const mainSource = readFileSync(new URL('../../../main/index.ts', import.meta.url), 'utf8')

describe('Win7 与 Linux 软渲染画像', () => {
  it('不携带对 Win7 无效的 TSF 输入法开关（决议 #254）', () => {
    // Chromium 108 在 Win7 上恒走 IMM32（工厂条件为「启用 TSFImeSupport 且系统 > Win7」），
    // 关闭 TSFImeSupport 对 Win7 是空操作——不许再以该开关名义修输入法问题。
    expect(mainSource).not.toContain('TSFImeSupport')
    expect(mainSource).toContain('isWindows7()')
  })

  it('主进程复用禁用硬件加速条件并通过 AppInfo 下发', () => {
    expect(mainSource).toContain('const SOFTWARE_RENDERING =')
    expect(mainSource).toContain('if (SOFTWARE_RENDERING)')
    expect(mainSource).toContain('softwareRendering: SOFTWARE_RENDERING')
  })

  it('纯色浮层无需磨砂，软件渲染缩短阴影', () => {
    expect(tokensSource).toContain("html[data-rendering='software']")
    expect(imageViewerSource).not.toContain('backdrop-filter')
    expect(tokensSource).toContain('--material-strong: #ffffff')
    expect(tokensSource).toContain('--material-strong: #202a38')
    expect(palettesSource).toContain('--material-strong: #202f2c')
    expect(tokensSource).toContain('--shadow-float: 0 4px 14px')
    expect(tokensSource).toContain('--media-toolbar: #202a38')
    expect(imageViewerSource).toContain('background: var(--media-toolbar)')
  })

  it('图片查看窗口加载画像后再挂载，所有平台仅手动触发 OCR', () => {
    expect(imageViewerAppSource).toContain('runtimeReady')
    expect(imageViewerAppSource).toContain('applyPerformanceProfile(info)')
    expect(imageViewerSource).not.toContain('maybeStartAutoOcr')
    expect(imageViewerSource).toContain('void startOcr()')
    expect(imageViewerSource).toContain('cancelImageTextRecognition()')
  })

  it('只将 OCR 文字层半透明叠加在原图上，原生选区保留底下的像素', () => {
    const opacity = imageTextSource.match(/\.image-text-layer\s*\{[^}]*\bopacity:\s*([\d.]+)/)?.[1]
    expect(Number(opacity)).toBeGreaterThan(0)
    expect(Number(opacity)).toBeLessThan(1)
    expect(imageTextSource).toMatch(/\.image-text-line::selection\s*\{[^}]*color:\s*transparent;/)
  })
})
