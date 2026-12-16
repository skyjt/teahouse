// Exercise the installed renderer, IPC, bundled Python, ENet and TCP on loopback.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { basename, join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import checkMainHeader from './check-main-header.cjs'

const [executable, runtime] = process.argv.slice(2).map(p => resolve(p))
const profile = await mkdtemp(join(tmpdir(), 'nwt-clipboard-'))
const clipboardHelper = join(profile, 'test-file-clipboard')
let app, peer, socket, sequence = 0

async function until(check, message) {
  for (let i = 0; i < 200; i++) {
    for (const [name, child] of [['desktop', app], ['peer', peer]]) {
      if (child?.exitCode != null || child?.signalCode != null) {
        throw Error(`Clipboard test ${name} exited early (${child.exitCode ?? child.signalCode}) while waiting: ${message}`)
      }
    }
    const result = await check()
    if (result) return result
    await pause(250)
  }
  throw Error(message)
}

// 'served' means the sender finished writing to the socket. The peer still has
// to close its temporary file and atomically rename it to the final path.
function readReceivedFile(name) {
  const path = join(profile, 'received-' + name)
  return until(async () => {
    try {
      return await readFile(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return null
    }
  }, 'The peer did not save ' + name)
}

async function command(method, params, client = socket) {
  const id = ++sequence
  const response = new Promise((resolve, reject) => {
    function receive(event) {
      const reply = JSON.parse(event.data)
      if (reply.id !== id) return
      client.removeEventListener('message', receive)
      if (reply.error?.code === -32000 && /context was destroyed|cannot find context/i.test(reply.error.message)) resolve(undefined)
      else if (reply.error) reject(Error(JSON.stringify(reply.error)))
      else resolve(reply.result)
    }
    client.addEventListener('message', receive)
  })
  client.send(JSON.stringify({ id, method, params }))
  return response
}
async function evaluate(expression, client = socket) {
  const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, client)
  if (reply?.exceptionDetails) throw Error(JSON.stringify(reply.exceptionDetails))
  return reply?.result.value
}

async function connectWindow(route) {
  const page = await until(async () => {
    try {
      const port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]
      const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
      return pages.find(p => p.type === 'page' && p.url.includes(route))
    } catch { return null }
  }, 'The packaged desktop did not open ' + route)
  const client = new WebSocket(page.webSocketDebuggerUrl)
  await once(client, 'open')
  return client
}

function recentRow(name) {
  return `[...document.querySelectorAll('.conv-list .nwt-row')].find(row => row.querySelector('strong')?.textContent === ${JSON.stringify(name)})`
}

async function recentAction(name, label) {
  await until(() => evaluate(`!!${recentRow(name)}`), 'Missing recent chat: ' + name)
  await evaluate(`${recentRow(name)}.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, button:2, clientX:140, clientY:120}))`)
  await until(() => evaluate(`(() => {
    const button = [...document.querySelectorAll('.conv-menu button')].find(b => b.textContent === ${JSON.stringify(label)})
    if (button) button.click()
    return !!button
  })()`), 'Missing recent conversation action: ' + label)
}

const sendVisible = () => evaluate("getComputedStyle(document.querySelector('.nwt-chat .input-well .send')).visibility === 'visible'")

async function checkCompatibleComposer(attachments = 0) {
  // Verify the tool is available without capturing the runner's desktop.
  const layout = await evaluate(`(() => {
    const bar = document.querySelector('.nwt-chat .input-bar')
    const screenshot = [...bar.querySelectorAll('#composer-tools button')].find(b => b.textContent.trim() === '截图')
    const rect = s => bar.querySelector(s).getBoundingClientRect()
    const well = rect(':scope > .input-well'), shell = rect('.input-well .input-shell')
    const tray = bar.querySelector('.input-well .attachments')?.getBoundingClientRect()
    const controls = ['.composer-plus', '.input-well .send', '.input-well + .emoji-scope > button'].map(rect)
    const aligned = controls.every(r => r.top + r.height / 2 === shell.top + shell.height / 2)
    const enclosed = bar.getBoundingClientRect().height === well.height && shell.bottom === well.bottom &&
      (tray ? tray.height > 0 && tray.top >= well.top && tray.bottom <= shell.top &&
        tray.left >= well.left && tray.right <= well.right : well.height === shell.height)
    return { screenshot: !!screenshot && !screenshot.disabled, aligned, enclosed,
      heights: [shell.height, ...controls.map(r => r.height)],
      cards: bar.querySelectorAll('.input-well .attachments .attachment-card').length }
  })()`)
  assert.deepEqual(layout, { screenshot: true, heights: [36, 36, 28, 36], aligned: true, enclosed: true, cards: attachments })
  await until(() => evaluate(`(() => {
    const chat = document.querySelector('.nwt-chat'), log = chat.querySelector('.msgs')
    const bottom = chat.getBoundingClientRect().bottom
    const well = chat.querySelector('.input-well').getBoundingClientRect()
    return Math.abs(log.getBoundingClientRect().bottom - bottom) < 1 &&
      log.contains(document.elementFromPoint(well.left - 5, well.top + well.height / 2)) &&
      log.contains(document.elementFromPoint(well.left + well.width / 2, chat.querySelector('.input-area').getBoundingClientRect().top - 8)) &&
      getComputedStyle(chat.querySelector('.input-area')).backgroundColor === 'rgba(0, 0, 0, 0)'
  })()`), 'The compatible chat should scroll behind the floating composer')
  assert.equal(await sendVisible(), attachments > 0, 'Attachment-only drafts show the send button, empty chats hide it')
}

async function checkPendingImage(name) {
  await until(() => evaluate(`(() => {
    const img = document.querySelector('.nwt-chat .input-well .attachment-preview img')
    return img?.naturalWidth > 0 && img.offsetWidth > 0 && img.offsetHeight > 0
  })()`), 'The compatible chat did not show a decoded thumbnail for ' + name)
  const draft = await evaluate(`(() => {
    const preview = document.querySelector('.nwt-chat .input-well .attachment-preview')
    const card = preview.closest('.attachment-card')
    return { label: preview.getAttribute('aria-label'), remove: card.querySelector('.remove-attachment').getAttribute('aria-label'),
      metadata: !!card.querySelector('.attachment-name, .attachment-size'), text: card.innerText.trim() }
  })()`)
  assert.deepEqual(draft, { label: `预览图片 · ${name}`, remove: `移除附件：${name}`, metadata: false, text: '' })
}

async function checkSelectedTextCopy() {
  await command('Page.bringToFront', {})
  const originalTheme = await evaluate("document.documentElement.dataset.theme")
  for (const theme of ['dark', 'light']) {
    await evaluate(`window.pantry.saveAppSettings({theme:${JSON.stringify(theme)}})`)
    await until(() => evaluate(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 'Chat theme did not change')
    const ratios = await evaluate(`(() => {
      function luminance(rgb) {
        const channels = rgb.match(/[0-9.]+/g).slice(0,3).map(n => Number(n) / 255)
          .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
      }
      const ratio = (a,b) => (Math.max(a,b) + .05) / (Math.min(a,b) + .05)
      return [['.bubble','.bubble'], ['textarea.input','.input-well']].map(([target,background]) => {
        const e = document.querySelector('.nwt-chat '+target)
        const selection = getComputedStyle(e, '::selection')
        const bg = luminance(selection.backgroundColor)
        return [ratio(bg, luminance(selection.color)), ratio(bg, luminance(getComputedStyle(document.querySelector('.nwt-chat '+background)).backgroundColor))]
      })
    })()`)
    assert.ok(ratios.every(([text, surface]) => text >= 4.5 && surface >= 3), theme + ' text selection contrast: ' + JSON.stringify(ratios))
  }
  if (originalTheme === 'dark') await evaluate("window.pantry.saveAppSettings({theme:'dark'})")
  // Drive Chromium's real drag selection. The first incoming bubble mixes CJK, ASCII and emoji.
  // A short viewport keeps the first passage above the bottom on every runner display.
  await evaluate("document.querySelector('.nwt-chat .msgs').style.maxHeight='160px'; document.querySelector('.nwt-chat textarea.input').focus({preventScroll:true})")
  const coords = await until(() => evaluate(`(async () => {
    await document.fonts.ready
    const bubble = [...document.querySelectorAll('.nwt-chat .bubble')].find(b => b.textContent.startsWith('截图前 before'))
    bubble.scrollIntoView({ block: 'center', behavior: 'instant' })
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const node = [...bubble.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.startsWith('截图前 before'))
    const point = offset => {
      const r = document.createRange()
      r.setStart(node, offset); r.collapse(true)
      const b = r.getBoundingClientRect()
      return [b.x + 0.1, b.y + b.height / 2]
    }
    const points = [point(1), point(5)]
    return points.every(([x,y]) => bubble.contains(document.elementFromPoint(x,y))) ? points : null
  })()`), 'Selected text was outside the visible chat')
  const [[x1, y1], [x2, y2]] = coords
  await command('Input.dispatchMouseEvent', {type:'mouseMoved', x:x1, y:y1})
  await command('Input.dispatchMouseEvent', {type:'mousePressed', x:x1, y:y1, button:'left', buttons:1, clickCount:1})
  await command('Input.dispatchMouseEvent', {type:'mouseMoved', x:(x1+x2)/2, y:(y1+y2)/2, button:'left', buttons:1})
  await command('Input.dispatchMouseEvent', {type:'mouseMoved', x:x2, y:y2, button:'left', buttons:1})
  await command('Input.dispatchMouseEvent', {type:'mouseReleased', x:x2, y:y2, button:'left', clickCount:1})
  const expected = '图前 b'
  assert.equal(await evaluate('window.getSelection().toString()'), expected)
  await until(() => evaluate("document.querySelector('.chat-copy-popup button')?.innerText === '复制'"), 'Selecting part of the incoming text did not offer Copy')
  const distance = "(() => {const log=document.querySelector('.nwt-chat .msgs');return log.scrollHeight-log.clientHeight-log.scrollTop})()"
  assert.ok(await evaluate(distance) > 24, 'The selected passage should be above the end of the conversation')
  await writeFile(join(profile, 'while-reading-history'), '')
  await until(() => evaluate("document.querySelector('.nwt-chat .msgs').textContent.includes('阅读历史时的新消息')"), 'The new message did not arrive')
  assert.ok(await evaluate(distance) > 24, 'An incoming message scrolled away from the selected passage')
  assert.equal(await evaluate('window.getSelection().toString()'), expected)
  await evaluate("document.querySelector('.chat-copy-popup button').click()")
  await until(() => evaluate("!document.querySelector('.chat-copy-popup')"), 'Copy did not complete')
  // Paste into an independent input. This exercises the OS clipboard without granting read access to the app.
  await evaluate("const probe=document.createElement('textarea'); probe.id='qa-copied';document.body.append(probe);probe.focus()")
  await command('Input.dispatchKeyEvent', {type:'rawKeyDown', key:'v', code:'KeyV', modifiers:process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode:86, commands:['Paste']})
  await command('Input.dispatchKeyEvent', {type:'keyUp', key:'v', code:'KeyV', modifiers:process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode:86})
  assert.equal(await evaluate("document.querySelector('#qa-copied').value"), expected)
  await evaluate("document.querySelector('#qa-copied').remove();document.querySelector('.nwt-chat .msgs').style.removeProperty('max-height')")
  console.log('Dragging across part of a Neiwangtong message offered Copy and pasted only the selected Chinese and English into an independent input.')
}

async function checkImageViewer() {
  await evaluate("document.querySelector('.nwt-chat .inline-image').click()")
  const viewer = await connectWindow('#/image-viewer?')
  try {
    const inViewer = expression => evaluate(expression, viewer)
    await until(() => inViewer("document.querySelector('.viewer img')?.naturalWidth === 7 && document.querySelector('.navigate.next')?.disabled === false"), 'The first incoming picture did not open in the shared viewer')
    const source = await inViewer(`(async () => {
      const id = new URLSearchParams(location.hash.split('?')[1]).get('transferId')
      const image = await window.pantry.getImageOcrSource(id)
      return [image?.name.endsWith('.png'), image?.bytes.byteLength > 0, !document.querySelector('.navigate.previous')]
    })()`)
    assert.deepEqual(source, [true, true, true])
    const initialZoom = await inViewer("document.querySelector('.zoom-readout').textContent")
    await inViewer("document.querySelector('button[aria-label=放大]').click()")
    await until(async () => (await inViewer("document.querySelector('.zoom-readout').textContent")) !== initialZoom, 'Zoom did not update')
    await inViewer("document.querySelector('button[aria-label=向右旋转]').click()")
    await until(() => inViewer("document.querySelector('.viewer img').parentElement.style.transform.includes('90deg')"), 'Rotation did not update')
    await inViewer("document.querySelector('.navigate.next').click()")
    await until(() => inViewer("document.querySelector('.viewer img')?.naturalWidth === 1920 && !document.querySelector('.navigate.next') && document.querySelector('.navigate.previous')?.disabled === false"), 'Next did not open the retried picture')
    await inViewer("document.querySelector('.navigate.previous').click()")
    await until(() => inViewer("document.querySelector('.viewer img')?.naturalWidth === 7"), 'Previous did not return to the first picture')
    await inViewer("window.dispatchEvent(new KeyboardEvent('keydown', {key:'PageDown', repeat:true}))")
    assert.equal(await inViewer("document.querySelector('.viewer img').naturalWidth"), 7)
    await inViewer("window.dispatchEvent(new KeyboardEvent('keydown', {key:'PageDown'}))")
    await until(() => inViewer("document.querySelector('.viewer img')?.naturalWidth === 1920"), 'PageDown did not change pictures')
    await inViewer("window.dispatchEvent(new KeyboardEvent('keydown', {key:'PageUp'}))")
    await until(() => inViewer("document.querySelector('.viewer img')?.naturalWidth === 7"), 'PageUp did not return to the first picture')
    const closed = once(viewer, 'close')
    await inViewer("setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'})), 0)")
    await closed
  } finally {
    viewer.close()
  }
  await command('Page.bringToFront', {})
}

async function pasteLocalSelection(paths) {
  if (process.platform === 'darwin') {
    // Finder puts NSURL file objects on NSPasteboard. Exercise that system clipboard through a real editor paste.
    execFileSync(clipboardHelper, [String(app.pid), ...paths], { timeout: 20000 })
    await command('Page.bringToFront', {})
    await evaluate("document.querySelector('.nwt-chat textarea.input').focus()")
    const status = await evaluate(`(async () => ({ focused: document.hasFocus(),
      offered: window.pantry.hasNwtClipboardFiles(), names: (await window.pantry.readNwtClipboardFiles()).map(f => f.name) }))()`)
    console.log('Finder clipboard', status)
    assert.equal(status.offered, true, 'Finder clipboard selection was not detected: ' + JSON.stringify(status))
    assert.deepEqual(status.names, paths.map(p => basename(p)), 'Finder pasteboard must expose all test files')
    await evaluate(`(() => {
      window.qaPasteEvents = []
      for (const type of ['keydown','paste']) document.querySelector('.nwt-chat textarea.input').addEventListener(type,
        e => window.qaPasteEvents.push([e.type, e.isTrusted, e.key, e.metaKey]), {once:true})
    })()`)
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'v', code: 'KeyV', modifiers: 4, windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9 })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', modifiers: 4, windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9 })
    return
  }
  if (process.platform === 'win32') {
    // Explorer copies a CF_HDROP selection. Leave the clipboard populated after PowerShell exits.
    const writer = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Windows.Forms
      $paths = [string[]](ConvertFrom-Json $env:TEAHOUSE_QA_COPY_FILES)
      $files = New-Object System.Collections.Specialized.StringCollection
      $files.AddRange($paths)
      [System.Windows.Forms.Clipboard]::SetFileDropList($files)
      if ([System.Windows.Forms.Clipboard]::GetFileDropList().Count -ne $paths.Count) { throw 'Incomplete Explorer clipboard' }
    `
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(writer, 'utf16le').toString('base64')], {
      env: { ...process.env, TEAHOUSE_QA_COPY_FILES: JSON.stringify(paths) }, timeout: 20000
    })
    await command('Page.bringToFront', {})
    await evaluate("document.querySelector('.nwt-chat textarea.input').focus()")
    await command('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86, commands: ['Paste'] })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86 })
    return
  }
  await dispatchLocalFiles(paths, 'paste')
}

async function dispatchLocalFiles(paths, gesture) {
  // Chromium supplies genuine disk-backed File objects for desktop gestures.
  await evaluate(`(() => {const p=document.createElement('input');p.type='file';p.multiple=true;p.id='qa-local-files';p.hidden=true;document.body.append(p)})()`)
  const {root} = await command('DOM.getDocument', {})
  const {nodeId} = await command('DOM.querySelector', {nodeId:root.nodeId, selector:'#qa-local-files'})
  await command('DOM.setFileInputFiles', {nodeId, files:paths})
  await evaluate(`(() => {
    const p=document.querySelector('#qa-local-files'), data=new DataTransfer()
    for (const f of p.files) data.items.add(f)
    const editor = document.querySelector('.nwt-chat textarea.input')
    if (${JSON.stringify(gesture)} === 'drop') {
      editor.dispatchEvent(new DragEvent('dragover',{dataTransfer:data,bubbles:true,cancelable:true}))
      editor.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}))
    } else {
      data.setData('text/plain','file manager selection')
      editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
    }
    p.remove()
  })()`)
}

async function launchDesktop() {
  app = spawn(executable, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], {
    env: { ...process.env, PANTRY_USER_DATA: profile }, stdio: ['ignore', 'ignore', 'inherit']
  })
  socket = await connectWindow('index.html')
}

const watchdog = setTimeout(() => { peer?.kill(); app?.kill(); process.exit(1) }, process.platform === 'darwin' ? 230000 : 165000)
try {
  if (process.platform === 'darwin') {
    // Compile once. Interpreting Swift for each paste can exhaust the timeout on a busy Intel runner.
    const source = fileURLToPath(new URL('./test-macos-file-clipboard.m', import.meta.url))
    execFileSync('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-framework', 'AppKit', source, '-o', clipboardHelper], { timeout: 60000 })
  }
  const nodeId = randomUUID(), self = nodeId.replaceAll('-', '')
  await writeFile(join(profile, 'identity.json'), JSON.stringify({ nodeId, createdAt: Date.now() }))
  await writeFile(join(profile, 'nwt-groups.json'), JSON.stringify({ self, groups: [{
    id: 'de'.repeat(16), owner: self, name: '私聊入口验收', state: 'joined', version: 1, infoVersion: 1,
    members: { [self]: 'Mac QA', ['bc'.repeat(16)]: 'Clipboard QA' }, pending: []
  }] }))
  await writeFile(join(profile, 'config.json'), JSON.stringify({ nick: 'Mac QA', setupDone: true,
    language: 'zh-CN', fileDir: join(profile, 'downloads'), notifications: false, nwtMode: 'native', nwtEnabled: true, nwtTargets: ['127.0.0.1'] }))
  await launchDesktop()
  await until(() => evaluate("window.pantry?.getNwt().then(v => v.mode === 'native' && v.running)"), 'Native protocol did not start')
  console.log('Packaged native receiver is ready')
  peer = spawn(join(runtime, process.platform === 'win32' ? 'python/python.exe' : 'python/bin/python3.11'), ['-I', '-B', 'scripts/test-nwt-native.py', '--desktop-peer', profile], {
    env: { ...process.env, NWT_TEST_RUNTIME: runtime }, stdio: ['ignore', 'ignore', 'inherit']
  })
  // Keep the peer's working port until the packaged receiver confirms the first transfer.
  await until(() => evaluate(`window.pantry.getNwt().then(v => v.messages.some(m =>
    m.parts?.some(p => p.kind === 'image' && p.state === 'ready')))`), 'The first direct image transfer did not finish')
  await writeFile(join(profile, 'first-image-ready'), '')
  await until(() => evaluate(`(async () => {
    const received = (await window.pantry.getNwt()).messages.filter(m => m.parts?.some(p => p.kind === 'image'))
    const images = received.flatMap(m => m.parts.filter(p => p.kind === 'image'))
    if (!images.some(p => p.state === 'ready') || !images.some(p => p.state === 'failed' && ['refused', 'connect', 'unreachable', 'timeout'].includes(p.reason))) return false
    const row = [...document.querySelectorAll('button.nwt-row')].find(b => b.innerText.includes('Clipboard QA'))
    const badge = row?.querySelector('.badge')
    if (!row?.querySelector('.conv-time')?.textContent || !badge ||
        badge.parentElement !== row.querySelector('.sub').parentElement ||
        badge.getAttribute('aria-label') !== badge.textContent.trim() + ' 条未读消息') return false
    row.click()
    return true
  })()`), 'The chat did not distinguish the first image from the refused transfer')
  await until(() => evaluate(`(() => {
    return ['.nwt-chat .head', '.nwt-row.active'].every(selector => {
      const mark = document.querySelector(selector + ' .nwt-mark[role="img"]')
      return mark?.getAttribute('aria-label') === '内网通' && mark.title === '内网通' &&
        mark.innerText === '通' && mark.offsetWidth === 16 && mark.offsetHeight === 16
    })
  })()`), 'The open conversation and its selected row must both identify the native Neiwangtong peer')
  await checkMainHeader(evaluate)
  await checkCompatibleComposer()
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.nwt-row.active')).borderLeftWidth"), '2px')
  await command('Emulation.setEmulatedMedia', { features: [] })
  await evaluate(`document.querySelector('.rail-btn[aria-label="通讯录"]').click()`)
  await until(() => evaluate(`document.querySelector('.directory-toggle')?.getAttribute('aria-expanded') === 'false'`),
    'Compatible contacts should start in a collapsed directory section')
  assert.equal(await evaluate("document.querySelectorAll('.tree .nwt-row').length"), 0)
  assert.equal(await evaluate("document.querySelector('.directory-toggle .nwt-mark')?.getAttribute('aria-hidden')"), 'true')
  await evaluate(`document.querySelector('.directory-toggle').click()`)
  await until(() => evaluate(`[...document.querySelectorAll('#compat-directory-members .nwt-row')].some(b => b.innerText.includes('Clipboard QA'))`),
    'Opening the compatible section did not reveal the peer')
  await evaluate("document.querySelector('.compat-directory .create').click()")
  await until(() => evaluate("document.querySelector('.nwt-create')?.open && document.activeElement.id === 'nwt-create-name'"),
    'The native group picker did not open with the group name focused')
  await evaluate(`(() => {
    const search = document.querySelector('#nwt-member-search')
    search.value = 'Clipboard QA'
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(() => evaluate("document.querySelectorAll('.nwt-create .recipient-option').length === 1"), 'The native group picker did not find the named peer')
  await evaluate("document.querySelector('.nwt-create .recipient-option input').click()")
  await until(() => evaluate("document.querySelector('.nwt-create .chips button')?.textContent.includes('Clipboard QA')"),
    'The selected contact is missing from the invitation list')
  assert.equal(await evaluate("document.querySelector('.nwt-create button[type=submit]').disabled"), true)
  await evaluate("document.querySelector('.nwt-create .chips button').click()")
  await until(() => evaluate("document.querySelector('.nwt-create .recipient-option input')?.checked === false"), 'Removing an invitee did not clear its checkbox')
  await evaluate("document.querySelector('.nwt-create header button').click()")
  await until(() => evaluate("!document.querySelector('.nwt-create')"), 'Closing the group picker did not restore the directory')
  await evaluate("document.querySelector('.compat-directory .manage').click()")
  await until(() => evaluate("!!document.querySelector('.nwt-pane .settings-link')"), 'Contact discovery actions did not open')
  await evaluate(`[...document.querySelectorAll('#compat-directory-members .nwt-row')].find(b => b.innerText.includes('Clipboard QA')).click()`)
  await until(() => evaluate("document.querySelector('.nwt-chat h2')?.textContent === 'Clipboard QA'"), 'Directory row did not open the chat')
  await writeFile(join(profile, 'enable-image-callback'), '')
  await until(() => evaluate(`(() => {
    const retry = [...document.querySelectorAll('.nwt-chat article button')].find(b => b.innerText.includes('重新接收图片'))
    if (retry && !retry.disabled) { retry.click(); return true }
  })()`), 'Could not retry the failed image in chat')
  const bubbles = await until(() => evaluate(`(() => {
    const rows = [...document.querySelectorAll('.nwt-chat article')]
    const rendered = rows.map(row => {
      const img = row.querySelector('.inline-image img')
      return img ? [img.naturalWidth, img.naturalHeight] : row.querySelector('p')?.textContent
    })
    const faces = [...(rows[0]?.querySelectorAll('.compat-emoji img') ?? [])]
    return faces.length === 2 && faces.every(face => face.naturalWidth > 0) && rendered.length === 4 && rendered.filter(x => Array.isArray(x) && x[0] > 0).length === 2 && rendered
  })()`), 'Clipboard images did not decode in the packaged chat')
  assert.deepEqual(bubbles, ['截图前 before🤭😤[小作]', [7, 5], '截图后 after', [1920, 1500]])
  await checkSelectedTextCopy()
  await checkImageViewer()
  await evaluate("document.querySelector('.nwt-chat .emoji-scope > button').click()")
  await until(() => evaluate("document.querySelectorAll('.emoji-grid .emo').length === 99"), 'The full Classic palette did not open')
  await evaluate(`(() => {
    const field = document.querySelector('.emoji-scope input')
    field.value = '偷笑'
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await until(() => evaluate("document.querySelectorAll('.emoji-grid .emo').length === 2"), 'Search did not find both Classic variations')
  await evaluate("document.querySelector('.emo').click()")
  await until(() => evaluate("document.querySelector('.nwt-chat textarea').value.length > 0 && !!document.querySelector('.emoji-grid')"), 'Picking an emoji did not preserve the open palette')
  assert.equal(await sendVisible(), true, 'An emoji alone reveals the send button')
  await evaluate(`(() => {
    document.querySelector('.emoji-scope > button').click()
    const input = document.querySelector('.nwt-chat textarea')
    input.value = ''
    input.dispatchEvent(new Event('input', {bubbles:true}))
  })()`)
  assert.equal(await sendVisible(), false, 'Clearing the only emoji hides the send button')
  const pasteFixture = 'iVBORw0KGgoAAAANSUhEUgAAAAcAAAAFCAIAAAAG+GGPAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAATUlEQVQImQ3IQQrAQAgDwFRjNhZhwf8/tp3jAGa6ZLXP2Ne9fgFlilK1NDpXXjXASP7PZg11eZYG4skIRXZwom5o4+CXeIRo5IAXtdAHk9ACd6BcbrIAAAAASUVORK5CYII='
  const pasteDigest = 'fba9f6bbf91bda6bba9b839ea3e1ee29'
  const pastePng = async expression => evaluate(`(() => {
    const bytes = Uint8Array.from(atob('${pasteFixture}'), c => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }))
    const input = document.querySelector('.nwt-chat textarea.input')
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    ${expression}
  })()`)
  const outgoingImages = `window.pantry.getNwt().then(v => v.messages.filter(m => m.state !== 'received' && m.parts?.some(p => p.kind === 'image')))`
  const initialOutgoing = (await evaluate(outgoingImages)).length
  const mixedPasteUntouched = await evaluate(`(() => {
    const bytes = Uint8Array.from(atob('${pasteFixture}'), c => c.charCodeAt(0))
    const data = new DataTransfer()
    data.setData('text/plain', '保留正文')
    data.items.add(new File([bytes], 'web.png', { type: 'image/png' }))
    const input = document.querySelector('.nwt-chat textarea.input')
    return input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)
  assert.equal(mixedPasteUntouched, true)
  assert.equal(await evaluate(`document.querySelectorAll('.nwt-chat .attachments .attachment-card').length`), 0)
  assert.equal((await evaluate(outgoingImages)).length, initialOutgoing)
  await pastePng('')
  assert.equal(await until(() => evaluate(`document.querySelectorAll('.nwt-chat .attachments .attachment-card').length`), 'Pasted image did not become a draft'), 1)
  await checkPendingImage('clipboard.png')
  await checkCompatibleComposer(1)
  assert.equal((await evaluate(outgoingImages)).length, initialOutgoing)
  await evaluate(`document.querySelector('.nwt-chat .remove-attachment').click()`)
  assert.equal(await until(() => evaluate(`document.querySelectorAll('.nwt-chat .attachments .attachment-card').length === 0`), 'Draft remove did not clear'), true)
  await checkCompatibleComposer()
  assert.equal((await evaluate(outgoingImages)).length, initialOutgoing)
  await pastePng(`input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229, bubbles: true, cancelable: true }))`)
  assert.equal((await evaluate(outgoingImages)).length, initialOutgoing)
  await evaluate(`(() => { const send = document.querySelector('.nwt-chat .send'); send.click(); send.click() })()`)
  const outgoing = await until(async () => {
    const drafts = await evaluate(`document.querySelectorAll('.nwt-chat .attachments .attachment-card').length`)
    const messages = await evaluate(outgoingImages)
    return drafts === 0 && messages.length === initialOutgoing + 1 ? messages : false
  }, 'Confirmed paste draft did not send exactly once')
  assert.equal(outgoing.at(-1).parts.filter(p => p.kind === 'image' && p.key.endsWith('/' + pasteDigest)).length, 1)
  await checkCompatibleComposer()
  await evaluate(`(() => {
    const input = document.querySelector('.nwt-chat textarea.input')
    input.value = 'ab'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.setSelectionRange(1, 1)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
  })()`)
  assert.equal(await until(() => evaluate(`document.querySelector('.nwt-chat textarea.input').value === 'a\\nb' ? 'a\\nb' : false`), 'Meta+Enter did not insert exactly one newline'), 'a\nb')
  assert.equal((await evaluate(outgoingImages)).length, initialOutgoing + 1)
  await evaluate(`(() => {
    const input = document.querySelector('.nwt-chat textarea.input')
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  assert.equal(await evaluate(`(async () => {
    const fixture = document.createElement('canvas')
    fixture.width = 1920
    fixture.height = 1500
    const ctx = fixture.getContext('2d')
    ctx.fillStyle = '#347986'
    ctx.fillRect(0, 0, fixture.width, fixture.height)
    const png = await new Promise(resolve => fixture.toBlob(resolve, 'image/png'))
    return window.pantry.sendNwtImageBytes('nwt:' + 'bc'.repeat(16), await png.arrayBuffer())
  })()`), 'ok')
  const alignment = await until(() => evaluate(`(() => {
    const rows = [...document.querySelectorAll('.nwt-chat article.row')]
    const measured = rows.flatMap(row => {
      const img = row.querySelector('.inline-image img')
      if (!img?.naturalWidth) return []
      const mine = row.classList.contains('mine')
      const rowBounds = row.getBoundingClientRect()
      const photo = img.getBoundingClientRect()
      const stack = row.querySelector('.message-stack').getBoundingClientRect()
      const receipt = row.querySelector('.text-receipt .pantry-icon')?.getBoundingClientRect()
      return [{ mine, edgeGap: Math.abs(mine ? rowBounds.right - photo.right : photo.left - rowBounds.left),
        stackGap: photo.left - stack.left, receiptGap: receipt && photo.left - receipt.right,
        rowGap: parseFloat(getComputedStyle(row).columnGap),
        width: photo.width, height: photo.height, aspect: img.naturalWidth / img.naturalHeight }]
    })
    return measured.some(x => x.mine && x.aspect === 1920 / 1500) && measured.some(x => !x.mine && x.aspect === 1920 / 1500) && measured
  })()`), 'Both directions must render compatibility thumbnails')
  for (const image of alignment) {
    assert.ok(image.edgeGap <= 1, 'Thumbnail must align to the message side: ' + JSON.stringify(image))
    if (image.mine) {
      assert.ok(Math.abs(image.stackGap) <= 1, 'Sent thumbnail must not reserve unused width: ' + JSON.stringify(image))
      if (image.receiptGap != null) assert.ok(Math.abs(image.receiptGap - image.rowGap) <= 1,
        'Receipt must be next to the visible thumbnail: ' + JSON.stringify(image))
    }
    assert.ok(image.width <= 281 && image.height <= 281, 'Thumbnail must fit its bounds')
    assert.ok(Math.abs(image.width - image.height * image.aspect) <= 1, 'Thumbnail must preserve its aspect ratio')
  }
  const names = ['剪贴板 Agenda.pdf', 'Clipboard notes.txt']
  const paths = names.map(name => join(profile, name))
  const contents = [Buffer.from('%PDF-1.4\nClipboard QA\n%%EOF'), Buffer.from('中英文 hello\n')]
  await Promise.all(paths.map((path, i) => writeFile(path, contents[i])))
  const outgoingFiles = "(async () => (await window.pantry.getNwt()).messages.filter(m => m.file && m.state !== 'received'))()"
  const target = 'nwt:' + 'bc'.repeat(16)
  assert.equal(await evaluate('window.pantry.offerNwtFile('+JSON.stringify(target)+',undefined,'+JSON.stringify(paths[0])+')'), 'file-unavailable')
  const imagePath = join(profile, '本地图片.png')
  await writeFile(imagePath, Buffer.from(pasteFixture, 'base64'))
  await pasteLocalSelection([...paths, imagePath])
  await checkPendingImage(basename(imagePath))
  await checkCompatibleComposer(3)
  await evaluate("document.querySelector('.nwt-chat .attachment-preview').closest('.attachment-card').querySelector('.remove-attachment').click()")
  const cards = "Array.from(document.querySelectorAll('.nwt-chat .attachment-name'), x => x.getAttribute('aria-label'))"
  await until(async () => (await evaluate(cards)).length === 2, 'Files copied together did not produce two pending attachments')
  assert.deepEqual(await evaluate(cards), names)
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.nwt-chat .input-well .attachment-size'), x => x.innerText.trim())"),
    contents.map(bytes => `${bytes.length} B`))
  await checkCompatibleComposer(2)
  assert.equal(await evaluate("document.querySelector('.nwt-chat textarea.input').value"), '')
  assert.equal((await evaluate(outgoingFiles)).length, 0)
  await evaluate("document.querySelector('.nwt-chat .select-attachments').click()")
  assert.equal(await evaluate("document.querySelector('.nwt-chat .send').disabled"), true)
  await evaluate("document.querySelector('.nwt-chat .attachment-card input').click()")
  await evaluate("document.querySelector('.nwt-chat .remove-selected').click()")
  assert.deepEqual(await evaluate(cards), names.slice(1))
  await evaluate("document.querySelector('.nwt-chat .remove-attachment').click()")
  assert.deepEqual(await evaluate(cards), [])
  assert.equal((await evaluate(outgoingFiles)).length, 0)
  await pasteLocalSelection(paths)
  await until(async () => (await evaluate(cards)).length === 2, 'Repaste did not restore both files')
  await evaluate("document.querySelector('.nwt-chat .send').click(); document.querySelector('.nwt-chat .send').click()")
  await until(async () => (await evaluate(outgoingFiles)).filter(m=>m.file.state==='served').length===2, 'Both files must receive completed-transfer receipts')
  const sentFiles = await evaluate(outgoingFiles)
  assert.deepEqual(sentFiles.map(m=>m.file.name), names)
  assert.deepEqual(await evaluate(cards), [])
  await checkCompatibleComposer()
  for (const [i, name] of names.entries()) assert.deepEqual(await readReceivedFile(name), contents[i])
  await until(() => evaluate(`(() => {
    const group = [...document.querySelectorAll('.conv-list .nwt-row')].find(b => b.querySelector('strong')?.textContent === '私聊入口验收')
    if (!group) return false
    group.click()
    return true
  })()`), 'The saved group was missing from recent conversations')
  await until(() => evaluate("!!document.querySelector('.nwt-chat .roster-button')"), 'The group roster button is missing')
  await checkCompatibleComposer()
  await evaluate("document.querySelector('.nwt-chat .head .more-button').click()")
  await until(() => evaluate("document.querySelector('.nwt-chat .roster-button')?.offsetWidth > 0"), 'Group roster must be accessible through More')
  assert.equal(await evaluate("document.querySelector('.nwt-chat button[aria-label=窗口震动]') === null"), true)
  await evaluate("document.querySelector('.nwt-chat .roster-button').click()")
  await until(() => evaluate("document.querySelector('dialog.roster')?.open"), 'The group member list did not open')
  assert.deepEqual(await evaluate("[...document.querySelectorAll('dialog.roster button.member-identity .label')].map(e => e.textContent)"), ['Clipboard QA'])
  await evaluate("document.querySelector('dialog.roster button.member-identity .avatar-mark').click()")
  await until(() => evaluate("document.querySelector('.nwt-chat h2')?.textContent === 'Clipboard QA' && !document.querySelector('dialog.roster') && document.activeElement === document.querySelector('.nwt-chat textarea')"),
    'Clicking the member avatar did not focus the existing private conversation')
  assert.equal(await evaluate("document.querySelectorAll('.nwt-chat article .file-card').length"), 2)
  console.log('The packaged group roster opened the existing private chat with its file history and focused the composer.')

  const dropPath = join(profile, '拖入的文档.txt')
  await writeFile(dropPath, 'drag and drop')
  await dispatchLocalFiles([dropPath], 'drop')
  await until(async () => (await evaluate(outgoingFiles)).filter(m => m.file.state === 'served').length === 3,
    'A file dropped into the conversation did not reach the peer')
  assert.deepEqual(await readReceivedFile('拖入的文档.txt'), Buffer.from('drag and drop'))

  const receivedDir = join(profile, 'downloads', 'Clipboard QA')
  await mkdir(receivedDir, {recursive:true})
  await writeFile(join(receivedDir, '项目说明.txt'), 'existing document')
  await writeFile(join(profile, 'check-file-actions'), '')
  const receivedCard = "document.querySelector('.nwt-chat article.peer .file-card')"
  const savedPath = join(receivedDir, '项目说明 (1).txt')
  const button = label => `[...(${receivedCard}?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === ${JSON.stringify(label)})`
  await until(() => evaluate(`!!${button('接收')}`), 'Incoming document did not offer one-click receive')
  await evaluate(`${button('接收')}.click()`)
  await until(() => evaluate(`!!${button('打开文件')} && !!${button('打开所在文件夹')}`), 'Saved file actions were missing')
  assert.equal(await evaluate(`${receivedCard}.querySelector('.file-name').getAttribute('aria-label')`), '项目说明 (1).txt')
  assert.equal(await readFile(savedPath, 'utf8'), '已接收的文件内容')
  assert.equal(await readFile(join(receivedDir, '项目说明.txt'), 'utf8'), 'existing document')
  const systemLine = label => `[...document.querySelectorAll('.nwt-chat .system-line')].some(e => !e.closest('article') && e.textContent.trim() === ${JSON.stringify(label)})`
  await until(() => evaluate(systemLine('对方发来一次窗口震动')), 'Incoming nudge did not render as a system message')
  const nudgeButton = "document.querySelector('.nwt-chat button[aria-label=窗口震动]')"
  await evaluate("document.querySelector('.nwt-chat .composer-plus').click()")
  await until(() => evaluate(`${nudgeButton}?.offsetWidth > 0`), 'Nudge must be accessible through Message tools')
  await evaluate(`${nudgeButton}.click()`)
  await until(() => evaluate(`${systemLine('你发送了一次窗口震动')} && ${nudgeButton}.disabled`), 'Outgoing nudge did not show the system message and cooldown')
  await until(() => evaluate("document.querySelector('.nwt-chat .text-link')?.textContent === 'https://example.org/team'"), 'Private chat did not render the web link')
  assert.equal(await evaluate("document.querySelector('.nwt-chat .text-link').closest('.bubble').textContent"), '项目地址\nhttps://example.org/team')
  assert.equal(await evaluate("document.querySelector('.nwt-chat .msgs').textContent.includes('暂不支持的富媒体消息')"), false)
  console.log('Verified drag and drop, collision-safe receive, both saved-file actions and two-way nudge presentation.')

  const dmName = 'Clipboard QA', groupName = '私聊入口验收'
  const dm = recentRow(dmName), group = recentRow(groupName)
  await recentAction(dmName, '置顶')
  await until(() => evaluate(`${dm}?.classList.contains('pinned') && document.querySelector('.conv-list li button') === ${dm}`), 'Pin did not move this conversation to the top')
  await recentAction(dmName, '取消置顶')
  await until(() => evaluate(`!${dm}?.classList.contains('pinned')`), 'Unpin did not clear the indicator')
  await recentAction(dmName, '免打扰')
  await until(() => evaluate(`!!${dm}?.querySelector('[aria-label="静音"]')`), 'Mute did not update the conversation')
  await recentAction(dmName, '取消免打扰')
  await until(() => evaluate(`!${dm}?.querySelector('[aria-label="静音"]')`), 'Unmute did not clear the indicator')
  await recentAction(dmName, '置顶')
  await recentAction(dmName, '免打扰')
  const historyKey = 'nwt:' + 'bc'.repeat(16)
  const dmHistory = `window.pantry.getNwtHistory('native',${JSON.stringify(historyKey)},null)`
  const beforeHide = (await evaluate(dmHistory)).messages
  await recentAction(dmName, '从最近会话移除')
  await until(() => evaluate(`!${dm} && !document.querySelector('.nwt-chat')`), 'Removed open conversation was still visible')
  await evaluate('window.pantry.refreshNwt()')
  assert.deepEqual((await evaluate(dmHistory)).messages, beforeHide)
  assert.equal(await evaluate(`!!${dm}`), false)
  await writeFile(join(profile, 'new-private-message'), '')
  await until(() => evaluate(`${dm}?.textContent.includes('回到最近会话') && !!${dm}?.querySelector('.badge.muted')`), 'A fresh message did not restore the muted conversation and unread count')
  assert.equal(await evaluate(`${dm}.classList.contains('pinned')`), true)
  await evaluate(`${dm}.click()`)
  await until(() => evaluate("document.querySelector('.nwt-chat')?.textContent.includes('回到最近会话')"), 'Restored conversation did not open')
  await recentAction(groupName, '从最近会话移除')
  await until(() => evaluate(`!${group}`), 'Removed group stayed in recent conversations')
  await evaluate(`(() => {
    const input = document.querySelector('.nwt-chat textarea.input')
    input.value = '明天再聊 See you tomorrow'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const disconnected = once(peer, 'exit')
  await writeFile(join(profile, 'disconnect-peer'), '')
  assert.deepEqual(await disconnected, [0, null])
  peer = undefined
  const offlineEditor = `(() => {
    const input = document.querySelector('.nwt-chat textarea.input')
    if (!input || input.disabled || !input.getAttribute('aria-describedby')?.split(' ').includes('nwt-composer-status')) return null
    return { draft: input.value, reason: document.getElementById('nwt-composer-status')?.textContent }
  })()`
  await until(async () => (await evaluate(offlineEditor))?.reason === '对方当前离线，发送时会重新连接。', 'A known offline contact must preserve an editable draft and explain reconnection')
  await evaluate("window.pantry.saveAppSettings({language:'en'})")
  await until(async () => (await evaluate(offlineEditor))?.reason === 'Currently offline. Sending a message will try to reconnect.', 'The offline explanation must follow the display language')
  assert.equal((await evaluate(offlineEditor)).draft, '明天再聊 See you tomorrow')
  console.log('Graceful peer disconnection preserved the draft and exposed the offline reason in Chinese and English.')
  console.log('Copied two local files, checked the pending list, removed and canceled attachments, then verified both delivered files by content.')
  console.log('Packaged desktop displayed the Windows clipboard sample and a PNG larger than 8 MiB over the reverse connection after clicking Retry with the direct port still closed.')
  console.log('Packaged desktop kept a pasted PNG as a confirmed draft, canceled it, and sent exactly one inline image after explicit confirmation.')
  const previousImages = await evaluate(`(async () => (await window.pantry.getNwt()).messages.flatMap(m => (m.parts ?? []).filter(p => p.kind === 'image' && p.state === 'ready').map(p => p.viewerId)))()`)
  assert.ok(previousImages.length >= 2)
  await evaluate("window.pantry.saveAppSettings({language:'zh-CN',closeToTray:false})")
  await evaluate("window.pantry.setNwtEnabled(false)")
  const stopped = once(app, 'exit')
  socket.close()
  app.kill('SIGKILL')
  await stopped
  console.log('Relaunching from the same profile after forced termination.')
  await rm(join(profile, 'DevToolsActivePort'), {force:true})
  await launchDesktop()
  await until(() => evaluate("document.querySelector('.rail-btn') !== null"), 'Relaunched desktop did not open')
  await until(() => evaluate(`(() => {
    const row = [...document.querySelectorAll('.conv-list .nwt-row')].find(b => b.querySelector('strong')?.textContent === 'Clipboard QA')
    if (row) row.click()
    return !!row
  })()`), 'Offline contact and recent conversation disappeared after a full restart')
  await until(() => evaluate("document.querySelectorAll('.nwt-chat article .file-card').length === 4 && document.querySelectorAll('.nwt-chat .inline-image img').length >= 2"), 'Stored images or file records were lost after restart')
  assert.equal(await evaluate("document.querySelector('.nwt-chat .text-link')?.textContent"), 'https://example.org/team')
  for (const label of ['打开文件', '打开所在文件夹']) assert.equal(await evaluate(`${button(label)}?.disabled`), false)
  if (process.env.TEAHOUSE_QA_FILE_ACTION_LOG) {
    for (const [label, action] of [['打开文件', 'open'], ['打开所在文件夹', 'reveal']]) {
      await evaluate(`${button(label)}.click()`)
      await until(async () => {
        const log = await readFile(process.env.TEAHOUSE_QA_FILE_ACTION_LOG, 'utf8')
        return log.split('\n').filter(Boolean).map(line => JSON.parse(line)).some(e => e.action === action && e.path === savedPath)
      }, 'Linux desktop did not receive the exact saved path for ' + action)
    }
    console.log('Both offline card clicks reached the system document handler and file manager with the collision-resolved path.')
  }
  const groupHistory = await evaluate("window.pantry.getNwtHistory('native','group:'+'de'.repeat(16),null)")
  assert.ok(groupHistory.messages.some(m => m.text.includes('群记录 group history')))
  const restored = await evaluate(`window.pantry.getNwtHistory('native',${JSON.stringify(historyKey)},null)`)
  assert.ok(!restored.messages.some(m => m.text.includes('群记录 group history')))
  assert.deepEqual(restored.messages.flatMap(m => (m.parts ?? []).filter(p => p.kind === 'image' && p.state === 'ready').map(p => p.viewerId)), previousImages)
  await until(() => evaluate("[...document.querySelectorAll('.nwt-chat .inline-image img')].some(i => i.naturalWidth === 1920)"), 'An archived picture depended on the disconnected sender')
  assert.equal(await evaluate("document.querySelector('.nwt-chat textarea').disabled"), true)
  assert.equal(await evaluate(`!!${group}`), false)
  assert.equal(await evaluate(`${dm}?.classList.contains('pinned') && !!${dm}?.querySelector('[aria-label="静音"]')`), true)
  console.log('Full restart with networking off restored contacts, group, file cards, stable image references and the original picture bytes.')
  assert.equal(await evaluate("window.pantry.setNwtEnabled(true)"), 'ok')
  await until(() => evaluate("document.querySelector('.nwt-chat textarea')?.disabled === false"), 'A saved chat must be usable before the contact comes back online')
  assert.equal(await evaluate("window.pantry.getNwt().then(v => v.peers.find(p => p.name === 'Clipboard QA')?.online)"), false)
  await evaluate("window.pantry.refreshNwt()")
  assert.equal(await evaluate("document.querySelector('.nwt-chat h2')?.textContent"), 'Clipboard QA')
  await evaluate("document.querySelector('.rail-btn[aria-label=通讯录]').click()")
  await until(() => evaluate("!!document.querySelector('.directory-toggle')"), 'Directory did not reopen')
  await evaluate("const toggle = document.querySelector('.directory-toggle'); if (toggle.getAttribute('aria-expanded') === 'false') toggle.click()")
  await until(() => evaluate(`(() => {
    const row = [...document.querySelectorAll('#compat-directory-members .nwt-row')].find(r => r.textContent.includes('私聊入口验收'))
    if (row) row.click()
    return !!row
  })()`), 'Hidden recent group was missing from the directory')
  await until(() => evaluate(`!!${group} && document.querySelector('.nwt-chat')?.textContent.includes('群记录 group history')`), 'Explicitly reopening the hidden group did not restore its history')
  console.log('Recent menu preserved individual and group history, pin and mute across fresh messages and a restart.')
  console.log('Warm start kept the cached contact editable before the first presence reply.')
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN) {
    console.error('Clipboard test window', await evaluate(`(async () => {
      const v = await window.pantry?.getNwt()
      return { pasteEvents: window.qaPasteEvents, mode: v?.mode, running: v?.running, error: v?.error, targets: v?.targets,
        peers: v?.peers.map(p => [p.name, p.online]), images: JSON.stringify(v?.messages.flatMap(m =>
          (m.parts ?? []).filter(p => p.kind === 'image').map(p => [p.state, p.reason]))),
        contacts: [...document.querySelectorAll('button.nwt-row')].map(b => b.innerText), drafts: [...document.querySelectorAll('.nwt-chat .attachment-name')].map(b=>b.textContent), notice:document.querySelector('.nwt-chat .notice')?.textContent }
    })()`))
  }
  throw error
} finally {
  clearTimeout(watchdog)
  socket?.close()
  await Promise.all([peer, app].filter(p => p && p.exitCode === null && p.signalCode === null).map(async p => {
    const stopped = once(p, 'exit')
    p.kill()
    const force = setTimeout(() => p.kill('SIGKILL'), 4000)
    try { await stopped } finally { clearTimeout(force) }
  }))
  await rm(profile, { recursive: true, force: true })
}
