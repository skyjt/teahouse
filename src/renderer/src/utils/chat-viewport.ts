import { watch, type Ref } from 'vue'

/** .msgs 在输入栏下仍可滚动，定位消息只用 .body-wrap 内无遮挡的高度。 */
export function chatVisibleHeight(el: HTMLElement): number {
  return Math.min(el.clientHeight, el.parentElement?.clientHeight ?? el.clientHeight)
}

export function chatScrollState(el: HTMLElement): 'bottom' | 'near' | 'far' {
  const gap = el.scrollHeight - el.clientHeight - el.scrollTop
  if (gap <= 24) return 'bottom'
  return gap >= chatVisibleHeight(el) ? 'far' : 'near'
}

/** 消息按时间自上而下排列。滚动时二分定位第一条可见内容，避免遍历已展开的全部历史。 */
export function readingPosition(el: HTMLElement, content: HTMLElement) {
  const top = el.getBoundingClientRect().top
  const rows = content.children
  let low = 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].getBoundingClientRect().bottom <= top) low = mid + 1
    else high = mid
  }
  // 前插一页后，相邻时间相近的两段会合并，原有时间分隔线可能随之消失。
  const row = rows[low]?.classList?.contains('sep') ? rows[low + 1] : rows[low]
  if (row) return { row, offset: row.getBoundingClientRect().top - top, scrollTop: el.scrollTop }
}

/** 窗口和输入区改变视口高度，密度、图片和文件卡片改变内容高度。按改变前的阅读意图调整。 */
export function useChatViewport(
  viewport: Ref<HTMLElement | null>,
  content: Ref<HTMLElement | null>,
  following: () => boolean,
  onResize?: (el: HTMLElement) => void
): void {
  watch([viewport, content], ([el, list], _, onCleanup) => {
    if (!el || !list || typeof ResizeObserver === 'undefined') return
    const body = el.parentElement
    const pane = body?.parentElement
    // 只测量正常排版的外层。导航、附件、输入行数和窗口边距变化都计入遮挡高度。
    const syncOverlap = () => {
      if (!body || !pane) return
      const overlap = Math.max(0, pane.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom)
      const value = overlap + 'px'
      if (el.style.getPropertyValue('--chat-overlap') !== value) el.style.setProperty('--chat-overlap', value)
    }
    syncOverlap()
    let position: ReturnType<typeof readingPosition>
    let lastBottom: number | undefined
    let resizeFrame: number | undefined
    const followBottom = () => {
      if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) el.scrollTop = el.scrollHeight
      lastBottom = el.scrollTop
    }
    // 连续换行时，scroll 可能先于 ResizeObserver 读到新高度，浏览器也可能已向下锚定一段。
    // 在会话判断是否离底前补足差值。上翻或定位历史时不再跟随。
    const finishPendingScroll = () => {
      if (lastBottom === undefined) return
      // 更改缩放时 Chromium 会按设备像素重新取整，例如 63 → 62.4。
      if (el.scrollTop >= lastBottom - 1 && following()) followBottom()
      else lastBottom = undefined
    }
    const remember = () => {
      position = following() ? undefined : readingPosition(el, list)
    }
    const observer = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target === body || entry.target === pane)) syncOverlap()
      if (following()) {
        position = undefined
        followBottom()
      } else {
        lastBottom = undefined
        // 原生滚动锚定、加载旧页或搜索跳转若已经移动视口，沿用它们的新位置。
        if (position && position.scrollTop === el.scrollTop && list.contains(position.row)) {
          const offset = position.row.getBoundingClientRect().top - el.getBoundingClientRect().top
          el.scrollTop += offset - position.offset
        }
        remember()
      }
      // 锚定位置立即更新。回调可能显示「回到最新」并改变视口高度，留到下一帧，避免循环测量。
      if (onResize && resizeFrame === undefined) {
        resizeFrame = requestAnimationFrame(() => {
          resizeFrame = undefined
          // 连续移除、粘贴附件时，新布局可能已生效，下一次尺寸通知尚未到达。
          finishPendingScroll()
          onResize(el)
        })
      }
    })
    el.addEventListener('scroll', finishPendingScroll, { capture: true, passive: true })
    el.addEventListener('scroll', remember, { passive: true })
    observer.observe(el)
    observer.observe(list)
    if (body) observer.observe(body)
    if (pane) observer.observe(pane)
    onCleanup(() => {
      observer.disconnect()
      if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
      el.removeEventListener('scroll', finishPendingScroll, true)
      el.removeEventListener('scroll', remember)
    })
  }, { immediate: true, flush: 'post' })
}
