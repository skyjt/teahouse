import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeCaptureWindow, openCaptureWindow, saveCaptureImage } from './capture-window'

const electronMock = vi.hoisted(() => {
  const instances: Array<Record<string, any>> = []
  const BrowserWindow = vi.fn(function (this: Record<string, any>, options: Record<string, any>) {
    const handlers = new Map<string, (...args: any[]) => void>()
    this.options = options
    this.webContents = {
      handlers,
      setWindowOpenHandler: vi.fn(),
      on: vi.fn((event: string, handler: (...args: any[]) => void) => handlers.set(event, handler)),
      send: vi.fn()
    }
    this.setAlwaysOnTop = vi.fn()
    this.on = vi.fn()
    this.loadURL = vi.fn().mockResolvedValue(undefined)
    this.loadFile = vi.fn().mockResolvedValue(undefined)
    this.show = vi.fn()
    this.focus = vi.fn()
    this.close = vi.fn()
    this.isDestroyed = vi.fn().mockReturnValue(false)
    instances.push(this)
  })
  return { instances, BrowserWindow, app: { isPackaged: true, getPath: vi.fn() }, showSaveDialog: vi.fn() }
})

vi.mock('electron', () => ({
  app: electronMock.app,
  BrowserWindow: electronMock.BrowserWindow,
  dialog: { showSaveDialog: electronMock.showSaveDialog }
}))

const globalCapture = { pngBytes: new ArrayBuffer(8), pinnedConvId: null, recipients: [] }

describe('截图直接保存到本地', () => {
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqV8AAAAASUVORK5CYII=',
    'base64'
  )).buffer
  const bounds = { x: 0, y: 0, width: 800, height: 600 }
  let directory: string
  let owner: Record<string, any>

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'teahouse-capture-'))
    electronMock.showSaveDialog.mockReset()
    electronMock.app.getPath.mockReturnValue(directory)
    openCaptureWindow(bounds, globalCapture, vi.fn())
    owner = electronMock.instances[electronMock.instances.length - 1]
  })
  afterEach(async () => {
    closeCaptureWindow()
    await rm(directory, { recursive: true, force: true })
  })

  it('取消后保留截图，重试成功后原样写入 PNG 并关闭窗口', async () => {
    const filePath = join(directory, '选区.png')
    await writeFile(filePath, 'existing')
    electronMock.showSaveDialog.mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ canceled: false, filePath })
    expect(await saveCaptureImage(owner.webContents, png)).toBe('canceled')
    expect(owner.close).not.toHaveBeenCalled()
    expect(owner.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'screen-saver')
    expect(await readFile(filePath, 'utf8')).toBe('existing')
    expect(await saveCaptureImage(owner.webContents, png)).toBe('saved')
    expect(electronMock.showSaveDialog).toHaveBeenCalledWith(owner, expect.objectContaining({
      defaultPath: expect.stringMatching(/\.png$/), filters: [{ name: 'PNG', extensions: ['png'] }]
    }))
    expect(await readFile(filePath)).toEqual(Buffer.from(png))
    expect(await readdir(directory)).toEqual(['选区.png'])
    expect(owner.close).toHaveBeenCalledOnce()
  })

  it('保存失败后可以重新选择位置', async () => {
    electronMock.showSaveDialog.mockResolvedValueOnce({ filePath: directory })
      .mockResolvedValueOnce({ filePath: join(directory, 'retry.png') })
    expect(await saveCaptureImage(owner.webContents, png)).toBe('failed')
    expect(owner.close).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual([])
    expect(await saveCaptureImage(owner.webContents, png)).toBe('saved')
  })

  it('无效图片或其他窗口不能打开文件对话框', async () => {
    expect(await saveCaptureImage(owner.webContents, new ArrayBuffer(0))).toBe('failed')
    expect(await saveCaptureImage(owner.webContents, new Uint8Array([1, 2, 3]).buffer)).toBe('failed')
    expect(await saveCaptureImage(owner.webContents, new ArrayBuffer(30 * 1024 * 1024 + 1))).toBe('failed')
    openCaptureWindow(bounds, globalCapture, vi.fn())
    expect(await saveCaptureImage(owner.webContents, png)).toBe('failed')
    expect(electronMock.showSaveDialog).not.toHaveBeenCalled()
  })

  it('一次只打开一个对话框，过期的结果不写盘也不关闭下一次截图', async () => {
    let finish!: (value: { filePath: string }) => void
    electronMock.showSaveDialog.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const pending = saveCaptureImage(owner.webContents, png)
    expect(await saveCaptureImage(owner.webContents, png)).toBe('failed')
    expect(electronMock.showSaveDialog).toHaveBeenCalledTimes(1)
    openCaptureWindow(bounds, globalCapture, vi.fn())
    const next = electronMock.instances[electronMock.instances.length - 1]
    finish({ filePath: join(directory, 'stale.png') })
    expect(await pending).toBe('canceled')
    expect(await readdir(directory)).toEqual([])
    expect(next.close).not.toHaveBeenCalled()
  })
})

describe('capture window 导航安全', () => {
  beforeEach(() => {
    electronMock.instances.length = 0
    electronMock.BrowserWindow.mockClear()
  })

  it('拦截截图窗口内的所有 will-navigate', async () => {
    const { openCaptureWindow } = await import('./capture-window')
    openCaptureWindow({ x: 0, y: 0, width: 800, height: 600 }, globalCapture, vi.fn())

    const instance = electronMock.instances[0]
    const handler = instance.webContents.handlers.get('will-navigate')
    const event = { preventDefault: vi.fn() }

    expect(handler).toBeTypeOf('function')
    handler(event, 'https://example.invalid/')
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('动态入口挂载前使用黑色加载底，避免透出应用背景', async () => {
    const { openCaptureWindow } = await import('./capture-window')
    openCaptureWindow({ x: 0, y: 0, width: 800, height: 600 }, globalCapture, vi.fn())

    expect(electronMock.instances[0].options.backgroundColor).toBe('#000000')
  })

  it('隐藏窗口完成位图首帧后才显示，并关闭后台节流', async () => {
    const { openCaptureWindow, showCaptureWindow } = await import('./capture-window')
    const init = { pngBytes: new ArrayBuffer(3), pinnedConvId: 'single:a', recipients: [{ convId: 'single:a', name: 'Alice' }] }
    openCaptureWindow({ x: 0, y: 0, width: 800, height: 600 }, init, vi.fn())

    const instance = electronMock.instances[0]
    const loaded = instance.webContents.handlers.get('did-finish-load')
    loaded()

    expect(instance.options.show).toBe(false)
    expect(instance.options.webPreferences.backgroundThrottling).toBe(false)
    expect(instance.webContents.send).toHaveBeenCalledWith('capture:init', init)
    expect(instance.show).not.toHaveBeenCalled()

    showCaptureWindow(instance.webContents)
    expect(instance.show).toHaveBeenCalledTimes(1)
    expect(instance.focus).toHaveBeenCalledTimes(1)
  })
})
