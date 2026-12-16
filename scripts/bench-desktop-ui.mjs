// macOS packaged renderer benchmark. Only the disposable fixture can be seeded.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const [binArg, outputArg, mode] = process.argv.slice(2)
assert(binArg && outputArg && (!mode || mode === '--settings-only') && process.platform === 'darwin', 'usage: node scripts/bench-desktop-ui.mjs <Mac app executable> <new results directory> [--settings-only]')
const executable = resolve(binArg), output = resolve(outputArg)
await access(executable)
await mkdir(output) // Never overwrite a previous run.
const profile = await mkdtemp(join(tmpdir(), 'teahouse-render-bench-'))
const policy = join(profile, 'network.sb')
const db = join(profile, 'data/db/chat.db')
let child, closed, nextId = 0
const sockets = new Set()
const results = { viewport: null, samples: {}, screenshots: [], messages: [50, 300], contacts: 180 }
const directoryHeadings = 1 + 6 + 18 // company, departments and teams
const expandedRows = results.contacts + directoryHeadings
const yieldTask = 'new Promise(resolve => setTimeout(resolve, 16))'
const peerSink = createSocket('udp4')

async function fixturePorts() {
  const udp = createSocket('udp4')
  udp.bind(0, '127.0.0.1')
  await once(udp, 'listening')
  const udpPort = udp.address().port
  await new Promise(resolve => udp.close(resolve))
  const tcp = createServer()
  tcp.listen(0, '127.0.0.1')
  await once(tcp, 'listening')
  const tcpPort = tcp.address().port
  await new Promise(resolve => tcp.close(resolve))
  return { PANTRY_UDP_PORT: String(udpPort), PANTRY_TCP_PORT: String(tcpPort) }
}
async function until(fn, label) {
  for (let i = 0; i < 220; i++) {
    if (child?.exitCode != null || child?.signalCode) throw Error(`application stopped: ${label}`)
    const value = await fn()
    if (value) return value
    await pause(80)
  }
  throw Error(`timeout: ${label}`)
}
async function page(hash) {
  const target = await until(async () => {
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')
      const pages = await (await fetch(`http://127.0.0.1:${Number(port)}/json/list`)).json()
      return pages.find(p => p.type === 'page' && p.url.startsWith('file:') && p.url.split('#')[0].endsWith('/index.html') && (p.url.split('#')[1] ?? '') === hash)
    } catch { return null }
  }, `connect ${hash}`)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  sockets.add(ws)
  await once(ws, 'open')
  ws.addEventListener('close', () => { if (sockets.has(ws)) console.warn('renderer disconnected', hash || 'main') })
  ws.addEventListener('message', e => {
    const { method, params } = JSON.parse(e.data)
    if (method === 'Inspector.targetCrashed' || method === 'Runtime.exceptionThrown') console.error(method, params)
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') console.error('renderer:', params.args.map(a => a.description ?? a.value).join(' '))
  })
  const rpc = (method, params) => new Promise((res, rej) => {
    const id = ++nextId
    const receive = e => {
      const msg = JSON.parse(e.data)
      if (msg.id !== id) return
      ws.removeEventListener('message', receive)
      clearTimeout(timer)
      if (msg.error || msg.result.exceptionDetails) rej(Error(JSON.stringify(msg.error ?? msg.result.exceptionDetails)))
      else res(msg.result)
    }
    const timer = setTimeout(() => { ws.removeEventListener('message', receive); rej(Error(`CDP timeout: ${method} ${params.expression?.slice(0, 110) ?? ''}`)) }, 30000)
    ws.addEventListener('message', receive)
    ws.send(JSON.stringify({ id, method, params }))
  })
  await rpc('Runtime.enable', {})
  return {
    eval: async expression => (await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value,
    shot: async name => {
      await pause(400) // Account for color transitions and the window's first committed paint.
      const { data } = await rpc('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'))
      results.screenshots.push(name)
    }
  }
}
async function launch() {
  await rm(join(profile, 'DevToolsActivePort'), { force: true })
  const env = { ...process.env, ...await fixturePorts(), PANTRY_USER_DATA: profile, ELECTRON_DISABLE_SANDBOX: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn('/usr/bin/sandbox-exec', ['-f', policy, executable, '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  closed = once(child, 'close')
  const p = await page('')
  await until(() => p.eval('!!document.querySelector(".shell")'), 'main mounted')
  return p
}
async function stop() {
  for (const ws of sockets) ws.close()
  sockets.clear()
  if (child && child.exitCode === null && !child.signalCode) {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child?.kill('SIGKILL'), 5000)
    try { await closed } finally { clearTimeout(timer) }
  }
  child = undefined
}
function seed(peerPort) {
  assert(Number.isInteger(peerPort) && peerPort > 0 && peerPort <= 65535)
  const sql = `
BEGIN;
WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<180)
INSERT INTO peers(node_id,nick,company,dept,team,ip,udp_port,tcp_port,first_seen,last_seen)
SELECT printf('aaaaaaaa-0000-4000-8000-%012d',i),
       CASE i WHEN 1 THEN '林溪' WHEN 2 THEN '周宁' WHEN 3 THEN '陈晨' WHEN 4 THEN '程言' WHEN 5 THEN '余夏' WHEN 6 THEN '许川' ELSE printf('同事 %03d',i) END,
       '设计工作室',printf('项目 %02d',1+(i-1)/30),printf('小组 %d',1+(i-1)%30/10),'127.0.0.1',${peerPort},51238,1700000000000,1700000000000
FROM n;
INSERT INTO conversations(id,type,peer_or_group_id,last_ts)
SELECT 'single:'||node_id,'single',node_id,1700000100000-rowid FROM peers WHERE rowid<=12;
INSERT INTO messages(id,conv_id,sender_id,is_mine,kind,content,ts,seq,status)
SELECT 'preview-'||rowid,'single:'||node_id,node_id,0,'text',
       CASE rowid%3 WHEN 0 THEN '我在会议室，稍后回你。' WHEN 1 THEN '明早一起过一下方案？' ELSE '已经收到，谢谢！' END,
       1700000100000-rowid,300+rowid,'sent' FROM peers WHERE rowid BETWEEN 2 AND 12;
WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<300)
INSERT INTO messages(id,conv_id,sender_id,is_mine,kind,content,ts,seq,status)
SELECT printf('bench-%03d',i),'single:aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
       i%2,'text',CASE i%5 WHEN 0 THEN '收到，我把修改说明放在这里。' WHEN 1 THEN '下午三点再核一遍交付清单。' WHEN 2 THEN '好的，时间合适。' WHEN 3 THEN '设计稿的标注已经更新。' ELSE '辛苦了，稍后见！' END,
       1700000000000+i*45000,i,'sent' FROM n;
COMMIT;`
  execFileSync('/usr/bin/sqlite3', ['-batch', '-bail', db], { input: sql })
}
async function typing(p, count) {
  // Time actual input events through DOM commit and synchronous layout, not frame presentation.
  // Alternating empty/nonempty guarantees the disabled send control changes every time.
  const data = await p.eval(`(async()=>{
    const el = document.querySelector('textarea.input'), btn = document.querySelector('.input-bar .send')
    const rows = () => document.querySelectorAll('.msgs .row').length
    if (!el || el.disabled || rows() !== ${count}) throw Error('invalid fixture or editor')
    el.focus()
    const runs = []
    for (let round=0;round<19;round++){
      await ${yieldTask}
      let ms=0
      for(let edit=0;edit<16;edit++){
        const value=edit%2===0?'新的草稿':''
        const t=performance.now()
        el.value=value; el.dispatchEvent(new Event('input',{bubbles:true}))
        await Promise.resolve()
        void btn.offsetWidth
        ms+=performance.now()-t
        if(btn.disabled !== !value) throw Error('send state has not committed')
      }
      if(round>=2) runs.push(ms/16)
    }
    if(rows()!==${count}) throw Error('history was lost')
    return runs
  })()`)
  results.samples['draft' + count] = data
  console.log(`measured ${count} message rows`)
}
async function directory(p) {
  // Walk the actual viewport before timing. All 180 contacts must remain reachable.
  const contacts = await p.eval(`(async()=>{
    const list=document.querySelector('.tree'), names=new Set()
    const frame=()=>new Promise(r=>requestAnimationFrame(r))
    const step=list.clientHeight, max=list.scrollHeight-step
    if(!step) throw Error('empty directory viewport')
    for(let y=0; y<max+step; y+=step){
      list.scrollTop=Math.min(y,max)
      await frame(); await frame()
      list.querySelectorAll('.tree-row.peer .peer-name').forEach(el=>names.add(el.textContent))
    }
    list.scrollTop=0
    await frame(); await frame()
    return names.size
  })()`)
  assert.equal(contacts, results.contacts, 'all contacts must be reachable')
  results.samples.teamToggle = await p.eval(`(async()=>{
    const team=[...document.querySelectorAll('button.tree-row.group')].find(el=>el.textContent.includes('小组 1'))
    const visible=()=>Number(team.closest('li').getAttribute('aria-setsize'))-${directoryHeadings}
    if(!team || team.getAttribute('aria-expanded')!=='true') throw Error('fixture tree is not expanded')
    const runs=[]
    for(let round=0;round<19;round++){
      await ${yieldTask}
      let ms=0
      for(let edit=0;edit<8;edit++){
        const t=performance.now(); team.click(); await Promise.resolve()
        void team.offsetTop
        ms+=performance.now()-t
        if(visible()!==(edit%2?180:170)) throw Error('lost or extra visible peers')
      }
      if(round>=2) runs.push(ms/8)
    }
    return runs
  })()`)
}
try {
  peerSink.bind(0, '127.0.0.1')
  await once(peerSink, 'listening')
  await writeFile(policy, `(version 1)
(allow default)
(deny network-outbound)
(deny network-inbound)
(allow network-outbound (remote tcp "localhost:*") (remote udp "localhost:*") (prefix "/var/folders/") (prefix "/private/var/folders/") (prefix "/tmp/") (prefix "/private/tmp/"))
(allow network-inbound (local tcp "localhost:*") (local udp "localhost:*"))
(allow network-bind)`)
  await writeFile(join(profile, 'config.json'), JSON.stringify({ nick: '界面测试', setupDone: true, autoLaunch: false, notifications: false, nwtEnabled: false, language: 'zh-CN', theme: 'light', fontScale: 100 }))
  await launch()
  await until(() => access(db).then(() => true, () => false), 'fixture schema')
  await stop()
  seed(peerSink.address().port)
  const p = await launch()
  results.viewport = await p.eval('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,engine:navigator.userAgent})')
  if (mode !== '--settings-only') await exerciseWorkspace(p)
  await exerciseSettings(p)
  if (mode !== '--settings-only') {
    await writeFile(join(output, 'timings.json'), JSON.stringify(results, null, 2) + '\n')
    for (const [name, arr] of Object.entries(results.samples)) {
      const sorted = arr.slice().sort((a,b) => a-b)
      console.log(`${name}: ${sorted[Math.floor(sorted.length/2)].toFixed(3)} ms median of ${arr.length} batches`)
    }
  }
  console.log(output)
} finally {
  await stop()
  try { peerSink.close() } catch { /* bind may have failed */ }
  await rm(profile, { recursive: true, force: true })
}

async function exerciseWorkspace(p) {
  await until(() => p.eval(`!!document.querySelector('.conv-list li[aria-setsize="12"] .conv')`), 'conversations')
  console.log('opening fixture chat')
  await p.eval("document.querySelector('.conv-list .conv').click()")
  await until(() => p.eval("document.querySelectorAll('.msgs .row').length===50"), 'first message page')
  await typing(p, 50)
  await p.shot('chat-light')
  for (let target=100; target<=300; target+=50) {
    await p.eval(`(async()=>{await ${yieldTask};await ${yieldTask};const el=document.querySelector('.msgs');el.scrollTop=0;el.dispatchEvent(new Event('scroll'))})()`)
    await until(() => p.eval(`document.querySelectorAll('.msgs .row').length===${target}`), `page ${target}`)
  }
  await typing(p, 300)
  await p.eval(`(() => { const el=document.querySelector('.msgs'); el.scrollTop=el.scrollHeight })()`)
  await p.eval("window.pantry.saveAppSettings({theme:'dark'})")
  await until(() => p.eval("document.documentElement.dataset.theme==='dark'"), 'dark theme')
  await p.shot('chat-dark')
  await p.eval(`(() => {
    const el=document.querySelector('textarea.input'), btn=document.querySelector('.input-bar .send')
    el.value='isolation-fixture-message'; el.dispatchEvent(new Event('input',{bubbles:true}))
    return Promise.resolve().then(()=>btn.click())
  })()`)
  await until(() => p.eval(`document.querySelector('.msgs .row:last-of-type')?.textContent.includes('isolation-fixture-message') || [...document.querySelectorAll('.msgs .bubble')].at(-1)?.textContent.includes('isolation-fixture-message')`), 'new message reflected in timeline')
  await p.eval("window.pantry.saveAppSettings({theme:'light'})")
  await p.eval("document.querySelector('button[aria-label=\"通讯录\"]').click()")
  await until(() => p.eval(`!!document.querySelector('.tree li[aria-setsize="${expandedRows}"] .peer')`), 'address book')
  await directory(p)
  assert.equal(await p.eval(`(async()=>{
    const root=document.querySelector('.tree-row.group')
    const team=()=>[...document.querySelectorAll('.tree-row.group')].find(e=>e.textContent.includes('小组 1'))
    team().click(); await Promise.resolve()
    root.click(); await Promise.resolve(); root.click(); await Promise.resolve()
    if(team().getAttribute('aria-expanded')!=='false') return false
    team().click(); await Promise.resolve(); return team().closest('li').getAttribute('aria-setsize')==='${expandedRows}'
  })()`), true, 'nested collapse state must survive closing and reopening an ancestor')
  await p.eval("document.querySelector('.tree-row.peer').click()")
  await p.shot('contacts')
  await p.eval("document.querySelector('button.rail-btn[aria-label=\"文件柜\"]').click()")
  await until(() => p.eval("!!document.querySelector('.cabinet-pane')"), 'file cabinet')
  await p.shot('cabinet')
}

async function exerciseSettings(p) {
  await p.eval("window.pantry.openSettings('network')")
  const settings = await page('/settings/network')
  await until(() => settings.eval("!!document.querySelector('.compat-switch .n-switch')"), 'network settings')
  assert.equal(await settings.eval(`(async()=>{
    const d=document.querySelector('details.protocol-options'), s=d?.querySelector('summary')
    if(!d || !s || d.open || getComputedStyle(s).display!=='list-item') return false
    s.focus(); s.click(); await Promise.resolve()
    if(!d.open || !d.querySelector('select').offsetWidth) return false
    s.click(); await Promise.resolve(); return !d.open
  })()`), true, 'native protocol disclosure lost its marker or cannot toggle')
  await settings.shot('settings')
  await p.eval("window.pantry.saveAppSettings({fontScale:125})")
  await until(() => settings.eval("innerWidth < 540"), 'settings at 125 percent desktop zoom')
  assert.equal(await settings.eval("document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('.compat-control .n-switch').getBoundingClientRect().right <= innerWidth + 1"), true, 'settings overflow at 125 percent')
  await settings.shot('settings-125')
}
