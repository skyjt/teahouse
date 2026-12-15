import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => {
  const instances: Array<Record<string, any>> = []
  const loadFile = vi.fn().mockResolvedValue(undefined)
  const BrowserWindow = vi.fn(function (this: Record<string, any>, options: Record<string, any>) {
    const handlers = new Map<string, (...args: any[]) => void>()
    const webHandlers = new Map<string, (...args: any[]) => void>()
    this.options = options
    this.handlers = handlers
    this.webContents = {
      handlers: webHandlers,
      isDestroyed: vi.fn().mockReturnValue(false),
      setZoomFactor: vi.fn(),
      setBackgroundThrottling: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: vi.fn((event: string, handler: (...args: any[]) => void) => webHandlers.set(event, handler)),
      send: vi.fn()
    }
    this.setMenuBarVisibility = vi.fn()
    this.once = vi.fn((event: string, handler: (...args: any[]) => void) => handlers.set(event, handler))
    this.on = vi.fn((event: string, handler: (...args: any[]) => void) => handlers.set(event, handler))
    this.loadURL = vi.fn().mockResolvedValue(undefined)
    this.loadFile = loadFile
    this.show = vi.fn()
    this.focus = vi.fn()
    this.isDestroyed = vi.fn().mockReturnValue(false)
    this.destroy = vi.fn(() => {
      this.isDestroyed.mockReturnValue(true)
      handlers.get('closed')?.()
    })
    instances.push(this)
  })
  return {
    instances,
    loadFile,
    BrowserWindow,
    app: { isPackaged: false, getAppPath: vi.fn().mockReturnValue('/tmp/pantry') },
    screen: {
      getDisplayMatching: vi.fn().mockReturnValue({
        workArea: { x: 0, y: 0, width: 1920, height: 1040 }
      })
    }
  }
})

vi.mock('electron', () => ({
  app: electronMock.app,
  BrowserWindow: electronMock.BrowserWindow,
  screen: electronMock.screen
}))

const originalPlatform = process.platform

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { configurable: true, value: platform })
}

function makeParent(): Record<string, any> {
  return {
    isDestroyed: vi.fn().mockReturnValue(false),
    getBounds: vi.fn().mockReturnValue({ x: 100, y: 80, width: 960, height: 640 }),
    webContents: {
      isDestroyed: vi.fn().mockReturnValue(false),
      send: vi.fn()
    }
  }
}

async function loadSettingsWindow(platform: NodeJS.Platform): Promise<typeof import('./settings-window')> {
  setPlatform(platform)
  vi.resetModules()
  return import('./settings-window')
}

describe('设置窗口模态层级', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    electronMock.instances.length = 0
    electronMock.BrowserWindow.mockClear()
    electronMock.loadFile.mockClear()
  })

  afterEach(() => vi.useRealTimers())
  afterAll(() => setPlatform(originalPlatform))

  it('Windows 使用 modal 子窗、显式阴影并通知主窗显示遮罩', async () => {
    const parent = makeParent()
    const { openSettingsWindow } = await loadSettingsWindow('win32')

    openSettingsWindow(parent as never, 125, 'dark')

    const instance = electronMock.instances[0]
    expect(instance.options.parent).toBe(parent)
    expect(instance.options.modal).toBe(true)
    expect(instance.options.hasShadow).toBe(true)
    expect(instance.options.frame).toBe(false)
    expect(instance.webContents.setZoomFactor).toHaveBeenCalledWith(1.25)
    instance.webContents.setZoomFactor.mockClear()
    instance.webContents.handlers.get('did-finish-load')?.()
    expect(instance.webContents.setZoomFactor).toHaveBeenCalledWith(1.25)
    expect(parent.webContents.send).toHaveBeenCalledWith('ui:settings-window-state', true)

    instance.handlers.get('closed')?.()
    expect(parent.webContents.send).toHaveBeenLastCalledWith('ui:settings-window-state', false)
  })

  it('重复打开现有窗口时维持遮罩并聚焦原窗口', async () => {
    const parent = makeParent()
    const { openSettingsWindow } = await loadSettingsWindow('linux')

    openSettingsWindow(parent as never, 100, 'dark')

    const instance = electronMock.instances[0]
    instance.handlers.get('ready-to-show')?.()
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    instance.show.mockClear()
    openSettingsWindow(parent as never, 110, 'dark')

    expect(electronMock.instances).toHaveLength(1)
    expect(parent.webContents.send).toHaveBeenLastCalledWith('ui:settings-window-state', true)
    expect(instance.show).toHaveBeenCalledTimes(1)
    expect(instance.focus).toHaveBeenCalledTimes(1)
    expect(instance.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.1)
  })

  it('macOS 保留原生阴影与父子窗口，不向主窗增加遮罩', async () => {
    const parent = makeParent()
    const { openSettingsWindow } = await loadSettingsWindow('darwin')

    openSettingsWindow(parent as never, 100, 'light')

    const instance = electronMock.instances[0]
    expect(instance.options.modal).toBeUndefined()
    expect(instance.options.hasShadow).toBe(true)
    expect(instance.options.titleBarStyle).toBe('hiddenInset')
    expect(parent.webContents.send).not.toHaveBeenCalled()
  })

  it.each(['light', 'dark'] as const)('使用 %s 背景并等待主题绘制后显示', async (theme) => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(makeParent() as never, 100, theme)
    const instance = electronMock.instances[0]
    expect(instance.options.show).toBe(false)
    expect(instance.options.webPreferences.backgroundThrottling).toBe(false)
    expect(instance.options.backgroundColor).toBe(theme === 'dark' ? '#171e29' : '#ffffff')

    instance.handlers.get('ready-to-show')?.()
    expect(instance.show).not.toHaveBeenCalled()
    expect(instance.webContents.setBackgroundThrottling).not.toHaveBeenCalled()
    instance.webContents.handlers.get('ipc-message')?.({}, 'unrelated:message')
    expect(instance.show).not.toHaveBeenCalled()

    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(instance.show).toHaveBeenCalledTimes(1)
    expect(instance.webContents.setBackgroundThrottling).toHaveBeenCalledWith(true)
    vi.advanceTimersByTime(16_000)
    expect(instance.destroy).not.toHaveBeenCalled()
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(instance.show).toHaveBeenCalledTimes(1)
  })

  it.each(['timeout', 'crash'] as const)('首帧未就绪时 %s 能清理遮罩并重新打开', async reason => {
    const parent = makeParent()
    const { openSettingsWindow } = await loadSettingsWindow('linux')
    openSettingsWindow(parent as never, 100, 'light')
    const first = electronMock.instances[0]
    first.handlers.get('ready-to-show')?.()
    if (reason === 'crash') first.webContents.handlers.get('render-process-gone')?.()
    else vi.advanceTimersByTime(15_000)
    expect(first.destroy).toHaveBeenCalledOnce()
    expect(first.show).not.toHaveBeenCalled()
    expect(parent.webContents.send).toHaveBeenLastCalledWith('ui:settings-window-state', false)

    openSettingsWindow(parent as never, 100, 'light')
    const second = electronMock.instances[1]
    first.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    openSettingsWindow(parent as never, 100, 'light', 'network')
    expect(second.webContents.send).not.toHaveBeenCalled()
    second.handlers.get('ready-to-show')?.()
    second.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(second.webContents.send).toHaveBeenCalledWith('ui:open-network-settings')
    expect(second.show).toHaveBeenCalledOnce()
  })

  it('页面加载失败后立即释放遮罩，无需等到首帧超时', async () => {
    const parent = makeParent()
    const { openSettingsWindow, getSettingsWebContents } = await loadSettingsWindow('linux')
    electronMock.loadFile.mockRejectedValueOnce(new Error('page unavailable'))
    openSettingsWindow(parent as never, 100, 'light')
    await Promise.resolve()
    expect(getSettingsWebContents()).toBeUndefined()
    expect(parent.webContents.send).toHaveBeenLastCalledWith('ui:settings-window-state', false)
  })

  it('主题先就绪时仍等待原生窗口 ready-to-show', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'dark')
    const instance = electronMock.instances[0]
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(instance.show).not.toHaveBeenCalled()
    instance.handlers.get('ready-to-show')?.()
    expect(instance.show).toHaveBeenCalledTimes(1)
  })

  it('缩放后重开时原生就绪事件丢失，已完成主题初始化的设置窗仍可显示', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('linux')
    openSettingsWindow(makeParent() as never, 125, 'dark', 'network')
    const instance = electronMock.instances[0]
    vi.advanceTimersByTime(1000)
    expect(instance.show).not.toHaveBeenCalled()
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    vi.advanceTimersByTime(100)
    expect(instance.show).toHaveBeenCalledOnce()
    instance.handlers.get('ready-to-show')?.()
    vi.advanceTimersByTime(15_000)
    expect(instance.show).toHaveBeenCalledOnce()
    expect(instance.destroy).not.toHaveBeenCalled()
  })

  it('加载中重复打开不会提前显示或聚焦', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'dark')
    const instance = electronMock.instances[0]
    instance.handlers.get('ready-to-show')?.()
    openSettingsWindow(null, 125, 'dark')
    expect(electronMock.instances).toHaveLength(1)
    expect(instance.show).not.toHaveBeenCalled()
    expect(instance.focus).not.toHaveBeenCalled()
    expect(instance.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.25)
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(instance.show).toHaveBeenCalledTimes(1)
  })


  it('冷启动网络深链接使用固定 settings/network 哈希', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'light', 'network')
    const instance = electronMock.instances[0]
    expect(instance.loadFile).toHaveBeenCalledWith(expect.any(String), { hash: '/settings/network' })
  })

  it('已就绪窗口收到网络深链接事件且不新建或重载', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'light')
    const instance = electronMock.instances[0]
    instance.handlers.get('ready-to-show')?.()
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    instance.webContents.send.mockClear()
    instance.loadFile.mockClear()

    openSettingsWindow(null, 100, 'light', 'network')

    expect(electronMock.instances).toHaveLength(1)
    expect(instance.loadFile).not.toHaveBeenCalled()
    expect(instance.webContents.send).toHaveBeenCalledWith('ui:open-network-settings')
    expect(instance.focus).toHaveBeenCalledTimes(1)
  })

  it('加载中的窗口记住网络目标并在设置就绪后只发送一次', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'light')
    const instance = electronMock.instances[0]

    openSettingsWindow(null, 100, 'light', 'network')
    expect(instance.webContents.send).not.toHaveBeenCalledWith('ui:open-network-settings')

    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    instance.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(instance.webContents.send).toHaveBeenCalledTimes(1)
    expect(instance.webContents.send).toHaveBeenCalledWith('ui:open-network-settings')
  })

  it('关闭后重开重新等待就绪，旧窗口回调不会显示新窗口', async () => {
    const { openSettingsWindow } = await loadSettingsWindow('win32')
    openSettingsWindow(null, 100, 'dark')
    const previous = electronMock.instances[0]
    previous.handlers.get('closed')?.()
    openSettingsWindow(null, 100, 'light')
    const current = electronMock.instances[1]

    previous.handlers.get('ready-to-show')?.()
    previous.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(previous.show).not.toHaveBeenCalled()
    expect(current.show).not.toHaveBeenCalled()
    expect(current.options.backgroundColor).toBe('#ffffff')
    current.handlers.get('ready-to-show')?.()
    expect(current.show).not.toHaveBeenCalled()
    current.webContents.handlers.get('ipc-message')?.({}, 'ui:settings-ready')
    expect(current.show).toHaveBeenCalledTimes(1)
  })
})
