import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const { TEA_QA_EXE: exe, TEA_QA_STATE: root, TEA_QA_OUTPUT: output, TEA_QA_WINE: wine } = process.env
const puppeteer = createRequire(import.meta.url)(process.env.TEA_QA_PUPPETEER)
const flag = '--disable-features=WebAssemblyTrapHandler'
const scanRanges = ['127.30.0.0/22', '127.31.0.0/22']
const report = { host: os.type() + ' ' + os.release(), runtime: wine ? 'Wine' : 'Windows', cases: [] }
fs.mkdirSync(root, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const toWindowsPath = p => wine ? 'Z:' + p.replaceAll('/', '\\') : p

function record(result) {
  report.cases.push(result)
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(result))
}
function events(dir) {
  const logs = path.join(dir, 'logs')
  if (!fs.existsSync(logs)) return []
  const records = []
  for (const file of fs.readdirSync(logs).filter(f => f.endsWith('.jsonl'))) {
    for (const line of fs.readFileSync(path.join(logs, file), 'utf8').split(/\r?\n/).filter(Boolean)) {
      try { records.push(JSON.parse(line)) } catch { /* The forced stop can interrupt the final write. */ }
    }
  }
  return records.sort((a, b) => a.at.localeCompare(b.at))
}
async function waitFor(read, ms, label) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const value = await read()
    if (value) return value
    await sleep(150)
  }
  throw Error('Timed out waiting for ' + label)
}
async function start(profile, name, compat, smoke, extra = []) {
  fs.mkdirSync(profile, { recursive: true })
  const old = new Set(events(profile).map(r => r.runId))
  const file = fs.openSync(path.join(root, name + '.log'), 'w')
  const args = [...(wine ? [toWindowsPath(exe)] : []), ...(compat ? [flag] : []), ...extra]
  const env = { ...process.env, PANTRY_USER_DATA: toWindowsPath(profile), PANTRY_UDP_PORT: '32176', PANTRY_TCP_PORT: '32177' }
  if (smoke) env.PANTRY_SMOKE = '1'
  else delete env.PANTRY_SMOKE
  const child = spawn(wine || exe, args, { env, stdio: ['ignore', file, file], windowsHide: false })
  const closed = once(child, 'exit').then(([code, signal]) => ({ code, signal }))
  // Retain termination information even if the program dies before the first UI query.
  await once(child, 'spawn')
  fs.closeSync(file)
  return { child, closed, records: () => events(profile).filter(r => !old.has(r.runId)) }
}
async function terminate(run) {
  if (run.child.exitCode === null && run.child.signalCode === null) {
    if (wine) {
      // This prefix is exclusive to this test, including the application's renderer children.
      spawnSync(path.join(path.dirname(wine), 'wineserver64'), ['-k'], { timeout: 10000 })
    } else {
      const killed = spawnSync('taskkill.exe', ['/PID', String(run.child.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
      if (killed.status !== 0 && run.child.exitCode === null) throw Error('taskkill: ' + (killed.stderr || killed.stdout))
    }
  }
  await Promise.race([run.closed, sleep(12000, null, { ref: false }).then(() => { throw Error('Process did not terminate') })])
}
function diagnostics(run) {
  const logs = run.records()
  return {
    runIds: [...new Set(logs.map(r => r.runId))],
    previousExit: logs.find(r => r.event === 'app.previous-exit')?.status ?? null,
    visibleAttempt: logs.find(r => r.stage === 'window-show' && r.status === 'ready')?.attempt ?? null,
    diskStore: logs.some(r => r.event === 'store.open' && r.kind === 'file' && r.status === 'ready'),
    failures: logs.filter(r => r.event === 'process.exit' || ['failed','timeout'].includes(r.status))
      .map(({ event, stage, kind, process: processType, processType: type, source, status, reason, exitCode, attempt }) => ({ event, stage, kind, processType: processType ?? type, source, status, reason, exitCode, attempt }))
  }
}
async function smoke(profile, name, compat, previousExit) {
  const run = await start(profile, name, compat, true)
  const ended = await Promise.race([run.closed, sleep(55000, null, { ref: false })])
  if (!ended) await terminate(run)
  const evidence = diagnostics(run)
  const database = path.join(profile, 'data', 'db', 'chat.db')
  const databaseBytes = fs.existsSync(database) ? fs.statSync(database).size : 0
  const pass = ended?.code === 0 && evidence.visibleAttempt === 1 && evidence.diskStore &&
    evidence.previousExit === previousExit && databaseBytes > 0
  record({ name, compat, pass: Boolean(pass), exitCode: ended?.code ?? null, timedOut: !ended, databaseBytes, ...evidence })
  return Boolean(pass)
}
function operatingSystemWindow(pid) {
  if (wine) {
    const tree = spawnSync('xwininfo', ['-root','-tree'], { encoding: 'utf8' }).stdout
    for (const line of tree.split('\n')) {
      const window = line.match(/^\s*(0x[\da-f]+)\s+"([^"]+)"[^\n]*\("teahouse.exe" "teahouse.exe"\)\s+(\d+)x(\d+)/i)
      if (!window || Number(window[3]) < 320 || Number(window[4]) < 200) continue
      const state = spawnSync('xwininfo', ['-id',window[1]], { encoding: 'utf8' }).stdout
      if (state.includes('Map State: IsViewable')) return { title: window[2], width: +window[3], height: +window[4] }
    }
    return null
  }
  const check = '$p = Get-Process -Id ' + pid + ' -ErrorAction Stop; $p.Refresh(); ' +
    'if ($p.MainWindowHandle -ne 0 -and $p.Responding -and $p.MainWindowTitle) { ' +
    '@{title=$p.MainWindowTitle; responding=$p.Responding; handle=$p.MainWindowHandle.ToInt64()} | ConvertTo-Json -Compress }'
  const result = spawnSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ' + check], { encoding: 'utf8', timeout: 9000 })
  return result.stdout?.trim() ? JSON.parse(result.stdout) : null
}
async function plainRestart(profile, name, compat) {
  // Release executable, no smoke mode and no DevTools connection.
  const run = await start(profile, name, compat, false)
  try {
    await waitFor(() => {
      if (run.child.exitCode !== null) throw Error('Exited before showing a window')
      return diagnostics(run).visibleAttempt
    }, 45000, 'application window-show')
    await sleep(2000)
    const window = await waitFor(() => operatingSystemWindow(run.child.pid), 12000, 'visible OS window')
    const evidence = diagnostics(run)
    assert.equal(evidence.previousExit, 'abnormal')
    assert.equal(evidence.visibleAttempt, 1)
    assert.ok(evidence.diskStore)
    assert.ok(run.records().some(r => r.stage === 'dom-ready' && r.status === 'ready'))
    assert.ok(!evidence.failures.some(r => r.processType === 'renderer' || ['failed','timeout'].includes(r.status)))
    return { compat, window, ...evidence }
  } finally { await terminate(run) }
}
function configure(profile) {
  const file = path.join(profile, 'config.json')
  const config = JSON.parse(fs.readFileSync(file, 'utf8'))
  Object.assign(config, { nick: 'Issue 107 QA', setupDone: true, language: 'zh-CN', notifications: false,
    autoLaunch: false, closeToTray: false, manualPeers: [], scanRanges, scanRangeSources: {} })
  fs.writeFileSync(file, JSON.stringify(config))
}
async function openUi(profile, name, compat, action) {
  const socket = net.createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const run = await start(profile, name, compat, false, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port])
  try {
    const url = 'http://127.0.0.1:' + port
    await waitFor(async () => {
      if (run.child.exitCode !== null) throw Error('Application exited with ' + run.child.exitCode)
      return fetch(url + '/json/version', { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false)
    }, 45000, 'local renderer debugger')
    const browser = await puppeteer.connect({ browserURL: url, defaultViewport: null })
    try {
      const page = await waitFor(async () => {
        for (const p of await browser.pages()) {
          if (await p.$('.shell').catch(() => null)) return p
        }
      }, 30000, 'main window')
      return await action(page, browser, run)
    } finally { browser.disconnect() }
  } finally {
    await terminate(run)
  }
}
async function interruptScan(profile, compat) {
  const observed = await openUi(profile, 'scan', compat, async (page, _context, run) => {
    const button = 'button:has(.scan-ring)'
    await page.click(button)
    await page.waitForSelector('.scan-confirm-list code', { visible: true })
    const listed = await page.$$eval('.scan-confirm-list code', nodes => nodes.map(n => n.textContent))
    assert.deepEqual([...listed].sort(), [...scanRanges].sort(), 'manual scan must be limited to fixture loopback ranges')
    await page.click('.scan-confirm-actions button:last-child')
    const pattern = /(\d+)\s*\/\s*(\d+)/
    const read = async () => {
      const match = (await page.$eval(button, el => el.getAttribute('data-label')))?.match(pattern)
      return match ? { done: Number(match[1]), total: Number(match[2]) } : null
    }
    const first = await waitFor(async () => {
      const progress = await read()
      return progress && progress.done > 0 && progress.done < progress.total && progress
    }, 25000, 'positive scan progress')
    await page.hover(button)
    await page.screenshot({ path: path.join(output, 'scan-in-progress.png') })
    const last = await waitFor(async () => {
      const progress = await read()
      return progress && progress.done > first.done && progress.done < progress.total && progress
    }, 5000, 'advancing incomplete scan')
    return { ranges: listed, first, atInterruption: last, ...diagnostics(run) }
  })
  assert.ok(fs.existsSync(path.join(profile, 'logs', 'running.json')), 'unclean marker must survive process-tree kill')
  return observed
}
function seedImage(profile) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const imageDir = path.join(profile, 'data','images')
  fs.mkdirSync(imageDir, { recursive: true })
  const image = path.join(imageDir, 'sample.png')
  fs.copyFileSync(fileURLToPath(new URL('sample.png', import.meta.url)), image)
  const bytes = fs.statSync(image).size
  const db = new DatabaseSync(path.join(profile, 'data','db','chat.db'))
  try {
    const t = Date.now()
    db.prepare('INSERT INTO peers(node_id,nick,ip,udp_port,tcp_port,first_seen,last_seen) VALUES (?,?,?,?,?,?,?)')
      .run('qa-peer','Issue 107 QA','127.0.0.1',31130,31131,t,t)
    db.prepare("INSERT INTO conversations(id,type,peer_or_group_id,last_ts) VALUES (?,'single',?,?)").run('qa-chat','qa-peer',t)
    const ref = JSON.stringify({ transferId: 'qa-image', name: 'sample.png', size: bytes, count: 1, dir: false })
    db.prepare("INSERT INTO messages(id,conv_id,sender_id,is_mine,kind,content,file_ref,ts,seq,status) VALUES (?,?,?,0,'image','',?,?,1,'sent')").run('qa-message','qa-chat','qa-peer',ref,t)
    db.prepare("INSERT INTO transfers(transfer_id,msg_id,peer_id,direction,files,status,bytes_done,total,ts) VALUES (?,?,?,'in',?,'done',?,?,?)")
      .run('qa-image','qa-message','qa-peer',JSON.stringify({ name: 'sample.png', savedPath: toWindowsPath(image) }),bytes,bytes,t)
  } finally { db.close() }
}
async function ocr(profile) {
  configure(profile)
  seedImage(profile)
  return openUi(profile, 'ocr', true, async (page, context) => {
    await page.evaluate(() => window.pantry.openImageViewer('qa-image'))
    const viewer = await waitFor(async () => (await context.pages()).find(p => p.url().includes('/image-viewer?')), 20000, 'image viewer')
    const recognize = 'button.tool[aria-label*="识别文字"]:not(:disabled),button.tool[aria-label*="Recognize text" i]:not(:disabled)'
    await viewer.waitForSelector(recognize, { visible: true, timeout: 15000 })
    await viewer.click(recognize)
    await viewer.waitForSelector('.image-text-line', { timeout: 75000 })
    const text = await viewer.$$eval('.image-text-line', nodes => nodes.map(n => n.textContent))
    const screenshot = path.join(output, 'compat-ocr.png')
    if (wine) {
      // On Wine's software compositor the DevTools screenshot can stall on a second window.
      const capture = spawnSync('import', ['-window','sample.png',screenshot], { timeout: 8000 })
      assert.equal(capture.status, 0, 'Could not capture the native Wine viewer window')
    } else await viewer.screenshot({ path: screenshot })
    const joined = text.join('').replace(/\s/g, '')
    assert.ok(['截图保存与文字选择','高亮文字依然可读'].every(s => joined.includes(s)), 'Unexpected OCR result: ' + JSON.stringify(text))
    return { text }
  })
}
async function trial(name, action) {
  try {
    const evidence = await action()
    record({ name, pass: true, ...evidence })
    return true
  } catch (e) {
    record({ name, pass: false, error: String(e.message ?? e).slice(0, 1000) })
    return false
  }
}
const defaults = path.join(root, 'fresh-default')
const compatibility = path.join(root, 'fresh-compat')
const defaultOk = await smoke(defaults, 'fresh-default', false, 'normal')
const compatOk = await smoke(compatibility, 'fresh-compat', true, 'normal')
if (defaultOk || compatOk) {
  const profile = path.join(root, 'interrupt-profile')
  fs.cpSync(defaultOk ? defaults : compatibility, profile, { recursive: true })
  configure(profile)
  if (await trial('interrupt-scan', () => interruptScan(profile, !defaultOk))) {
    const snapshot = path.join(root, 'crash-snapshot')
    fs.cpSync(profile, snapshot, { recursive: true })
    function restore(name) {
      // Restore the same post-kill files to the same path for every paired trial.
      fs.renameSync(profile, path.join(root, 'before-' + name))
      fs.cpSync(snapshot, profile, { recursive: true })
    }
    for (let i = 1; i <= 3; i++) {
      for (const compat of [false, true]) {
        const name = 'restart-' + (compat ? 'compat-' : 'default-') + i
        restore(name)
        await smoke(profile, name, compat, 'abnormal')
      }
    }
    for (const compat of [false, true]) {
      const name = 'desktop-restart-' + (compat ? 'compat' : 'default')
      restore(name)
      await trial(name, () => plainRestart(profile, name, compat))
    }
  }
} else record({ name: 'interrupt-scan', skipped: 'Neither fresh profile reached its main window' })
if (compatOk) await trial('compat-ocr', () => ocr(compatibility))
else record({ name: 'compat-ocr', skipped: 'The compatibility startup did not reach the main window' })
process.exitCode = report.cases.some(r => r.pass === false) ? 1 : 0
