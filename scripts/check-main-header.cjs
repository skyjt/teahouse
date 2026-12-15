const assert = require('node:assert/strict')

// 与主窗口语言无关。普通会话和内网通成品测试各自打开会话后复用。
module.exports = async function checkMainHeader(evaluate) {
  if (process.platform !== 'win32' && process.platform !== 'linux') return

  const layout = await evaluate(`(() => {
    const el = selector => document.querySelector(selector)
    const rect = selector => el(selector).getBoundingClientRect()
    const region = selector => getComputedStyle(el(selector)).getPropertyValue('-webkit-app-region')
    const strip = rect('.drag-strip')
    const controls = rect('.win-controls')
    const direct = el('.chat .title-button')
    const selectors = ['.avatar-wrap', '.search-box', direct ? '.title-button' : '.head-avatar', '.find-button', '.more-button']
    const blocked = selectors.filter(selector => {
      const r = rect(selector)
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 4)
      return !el(selector).contains(hit) || r.right > controls.left ||
        Math.abs(r.top + r.height / 2 - (controls.top + controls.height / 2)) > 1
    })
    return {
      blocked,
      sizes: [strip.height, rect('.chat .head').height, controls.width],
      corner: strip.right <= controls.left && !!document.elementFromPoint(innerWidth - 2, 2)?.closest('.ctrl.close'),
      drag: region('.drag-strip'),
      direct: !!direct,
      title: region(direct ? '.title-button' : '.head > .title-text')
    }
  })()`)
  assert.deepEqual(layout.sizes, [12, 64, 126], '窗口拖动区、标题行和窗口按钮尺寸有误')
  assert.deepEqual(layout.blocked, [], '标题行控件须对齐并可点击')
  assert.ok(layout.corner, '拖动区不能挡住右上角关闭按钮')
  if (process.platform === 'win32') {
    assert.equal(layout.drag, 'drag', 'Windows 保留原生窗口拖动')
    assert.equal(layout.title, layout.direct ? 'no-drag' : 'drag', 'Windows 可点击联系人姓名并拖动标题空白处')
  } else {
    assert.notEqual(layout.drag, 'drag', 'Linux 只使用指针捕获拖窗')
  }
}
