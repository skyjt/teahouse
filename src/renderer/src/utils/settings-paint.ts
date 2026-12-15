// 调用时主题、表单和窗口控件已经挂载。通常跨一次绘制再显示；
// 隐藏窗口可能被 Chromium 限制到 1 fps，不能让第二次回调一直挡住主窗。
export function afterSettingsPaint(ready: () => void): () => void {
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish) })
  const timeout = window.setTimeout(finish, 64)

  function cancel(): void {
    cancelAnimationFrame(frame)
    window.clearTimeout(timeout)
  }

  function finish(): void {
    cancel()
    ready()
  }

  return cancel
}
