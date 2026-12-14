// Exercise the packaged opt-in wizard and settings without contacting the LAN.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const [executable, artifactDir] = process.argv.slice(2).map(p => resolve(p))
assert(executable && artifactDir, 'usage: test-nwt-optin-ui.mjs <executable> <artifact-dir>')
await mkdir(artifactDir, { recursive: true })
const sandboxProfile = join(artifactDir, 'loopback-only.sb')
const onMac = process.platform === 'darwin'
if (!onMac) {
  assert(process.platform === 'linux' && Object.values(networkInterfaces()).flat().every(address => address?.internal),
    'Run the Linux desktop test in an isolated network namespace with only loopback enabled')
}
if (onMac) await writeFile(sandboxProfile, `(version 1)
(allow default)
(deny network-outbound)
(deny network-inbound)
(allow network-outbound
  (remote tcp "localhost:*") (remote udp "localhost:*")
  (prefix "/var/folders/") (prefix "/private/var/folders/") (prefix "/tmp/") (prefix "/private/tmp/"))
(allow network-inbound
  (local tcp "localhost:*") (local udp "localhost:*"))
(allow network-bind)
`)

const processes = []
const udpHolders = []
const profiles = []

async function until(check, message, rounds = 160) {
  for (let i = 0; i < rounds; i++) {
    try {
      const result = await check()
      if (result) return result
    } catch (error) {
      if (!/Execution context was destroyed|Cannot find context with specified id/.test(error.message)) throw error
    }
    if (processes.some(p => p.exitCode != null)) throw Error('packaged desktop exited early')
    await pause(250)
  }
  throw Error(message)
}

// CDP runs over inherited pipes so the UI driver also works with loopback firewalls enabled.
function connectPipe(child) {
  const input = child.stdio[3], output = child.stdio[4]
  const pending = new Map()
  let buffer = '', nextId = 0
  output.setEncoding('utf8')
  output.on('data', chunk => {
    buffer += chunk
    let end
    while ((end = buffer.indexOf('\0')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end))
      buffer = buffer.slice(end + 1)
      pending.get(message.id)?.(message)
    }
  })
  function closed() {
    for (const finish of pending.values()) finish({ error: { message: 'CDP pipe closed' } })
  }
  input.on('error', closed)
  output.on('close', closed)
  return (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error(`Timed out waiting for ${method}`))
    }, 15000)
    pending.set(id, reply => {
      clearTimeout(timer)
      pending.delete(id)
      if (reply.error) reject(Error(`${method}: ${reply.error.message}`))
      else resolve(reply.result)
    })
    input.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
}

async function connect(call, hash) {
  const target = await until(async () => {
    const { targetInfos } = await call('Target.getTargets')
    return targetInfos.find(p => p.type === 'page' && p.url.includes('index.html') && p.url.includes(hash))
  }, 'packaged desktop page did not open')
  const { sessionId } = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true })
  const page = {
    async evaluate(expression) {
      const reply = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
      return reply.result.value
    },
    async screenshot(path) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' }, sessionId)
      await writeFile(path, Buffer.from(data, 'base64'))
    }
  }
  await until(() => page.evaluate("document.readyState === 'complete' && Boolean(window.pantry)"), 'renderer did not finish loading')
  return page
}

async function launch(profile, chatPorts) {
  const env = { ...process.env, PANTRY_USER_DATA: profile, ELECTRON_DISABLE_SANDBOX: '1', PANTRY_UDP_PORT: String(chatPorts.udp), PANTRY_TCP_PORT: String(chatPorts.tcp) }
  delete env.ELECTRON_RUN_AS_NODE
  const args = ['--remote-debugging-pipe', '--disable-backgrounding-occluded-windows']
  const app = spawn(onMac ? 'sandbox-exec' : executable,
    onMac ? ['-f', sandboxProfile, executable, ...args] : ['--no-sandbox', ...args],
    { env, stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] })
  processes.push(app)
  return { app, call: connectPipe(app) }
}

async function stop(app) {
  if (app.exitCode == null) {
    app.kill('SIGTERM')
    await Promise.race([once(app, 'exit'), pause(5000)])
  }
  if (app.exitCode == null) app.kill('SIGKILL')
  const index = processes.indexOf(app)
  if (index >= 0) processes.splice(index, 1)
}

async function reserveUdp(port) {
  const socket = createSocket('udp4')
  return new Promise(resolve => {
    socket.once('error', () => {
      try { socket.close() } catch { /* The failed probe holder is already closed. */ }
      resolve(null)
    })
    socket.bind({ port, address: '0.0.0.0', exclusive: true }, () => resolve(socket))
  })
}

function closeUdp(socket) {
  return new Promise(resolve => {
    try { socket.close(() => resolve()) } catch { resolve() }
  })
}

async function freeUdpPort() {
  const socket = createSocket('udp4')
  await new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', resolve)
  })
  const port = socket.address().port
  await closeUdp(socket)
  return port
}

async function freeTcpPort() {
  const server = createServer(socket => socket.destroy())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise(resolve => server.close(() => resolve()))
  return port
}

async function clickPrimary(page) {
  assert.equal(await page.evaluate(`(() => {
    const button = [...document.querySelectorAll('.mask button.primary')].at(-1)
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`), true)
}

async function setField(page, selector, value) {
  assert.equal(await page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return false
    input.value = ${JSON.stringify(value)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`), true)
}

const watchdog = setTimeout(() => { for (const p of processes) p.kill('SIGKILL'); process.exit(1) }, 150000)
try {
  for (const port of [9011, 9012]) {
    const held = await reserveUdp(port)
    if (held) {
      udpHolders.push(held)
    }
  }
  const chatPorts = { udp: await freeUdpPort(), tcp: await freeTcpPort() }
  const profile = await mkdtemp(join(tmpdir(), 'nwt-opt-in-'))
  profiles.push(profile)
  const first = await launch(profile, chatPorts)
  const page = await connect(first.call, 'index.html')
  await until(() => page.evaluate(`(() => {
    const languages = document.querySelector('.mask .language-choice select')
    if (!languages) return false
    if (languages.value !== 'zh-CN') {
      languages.value = 'zh-CN'
      languages.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return true
  })()`), 'first-run language selector did not open')
  await until(() => page.evaluate(`(document.body?.innerText ?? '').includes('怎么称呼你？')`), 'first-run profile step did not open')
  assert.equal(await page.evaluate(`window.pantry.getNwtControl().then(s => s.running)`), false)

  await setField(page, '.mask input.field', 'Mac QA')
  await clickPrimary(page)
  await until(() => page.evaluate(`(document.body?.innerText ?? '').includes('你在哪个团队？')`), 'team step did not open')
  await clickPrimary(page)
  await until(() => page.evaluate(`(document.body?.innerText ?? '').includes('收到的文件放哪？')`), 'storage step did not open')
  await clickPrimary(page)
  await until(() => page.evaluate(`(document.body?.innerText ?? '').includes('有同事还在使用内网通吗？')`), 'compatibility step did not open')

  const conflict = await until(() => page.evaluate(`(() => {
    const text = document.body?.innerText ?? ''
    if (!text.includes('重新检测')) return false
    if (text.includes('UDP 9011 已被占用')) return 'udp-9011-busy'
    if (text.includes('本机已在运行内网通')) return 'client-running'
    if (text.includes('无法检查本机客户端或端口')) return 'check-unavailable'
    return 'unexpected'
  })()`), 'wizard compatibility conflict was not shown')
  assert.notEqual(conflict, 'unexpected')
  assert.ok(['udp-9011-busy', 'check-unavailable'].includes(conflict), 'packaged check must be an honest port result or fail-closed inspection result')
  const switchState = await page.evaluate(`(() => {
    const control = document.querySelector('.compat-control .n-switch')
    return control ? { disabled: control.classList.contains('n-switch--disabled') } : null
  })()`)
  assert.ok(switchState, 'compatibility switch element missing')
  assert.equal(switchState.disabled, true)
  await page.screenshot(join(artifactDir, 'wizard-conflict.png'))

  await clickPrimary(page)
  await until(() => page.evaluate(`!document.querySelector('.mask')`), 'wizard did not close after explicit completion')
  const saved = JSON.parse(await readFile(join(profile, 'config.json'), 'utf8'))
  assert.equal(saved.setupDone, true)
  assert.equal(saved.nwtEnabled, false)
  assert.equal(await page.evaluate(`window.pantry.getNwtControl().then(s => s.running)`), false)

  await page.evaluate(`window.pantry.openSettings()`)
  const settings = await connect(first.call, '#/settings')
  assert.equal(await until(() => settings.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.innerText.includes('网络'))
    if (button) button.click()
    return Boolean(button)
  })()`), 'network settings navigation missing'), true)
  await until(() => settings.evaluate(`(document.body?.innerText ?? '').includes('内网通兼容')`), 'settings compatibility switch missing')
  await until(() => settings.evaluate(`(document.body?.innerText ?? '').includes('重新检测')`), 'settings conflict recovery missing')
  const mutation = await settings.evaluate(`window.pantry.setNwtEnabled(true)`)
  assert.equal(mutation, conflict)
  assert.equal(await settings.evaluate(`window.pantry.setNwtMode('invalid-mode')`), 'disabled')
  for (const mode of ['ipmsg', 'native']) {
    assert.equal(await settings.evaluate(`(() => {
      const details = document.querySelector('details.protocol-options')
      const select = details?.querySelector('select')
      if (!details || !select || select.disabled) return false
      details.open = true
      select.value = ${JSON.stringify(mode)}
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return select.value === ${JSON.stringify(mode)}
    })()`), true)
    await until(() => settings.evaluate(`(async () => {
      const control = await window.pantry.getNwtControl()
      const select = document.querySelector('details.protocol-options select')
      return control.mode === ${JSON.stringify(mode)} && control.running === false && !!select && !select.disabled && select.value === ${JSON.stringify(mode)}
    })()`), `settings protocol select did not switch to ${mode}`)
  }
  assert.equal(await settings.evaluate(`window.pantry.checkNwtAvailability()`), conflict)
  await until(() => settings.evaluate(`(document.body?.innerText ?? '').includes('重新检测')`), 'native-mode conflict recovery missing')
  assert.equal(await until(() => settings.evaluate(`(() => {
    const button = [...document.querySelectorAll('button.recheck')].find(b => b.innerText.includes('重新检测'))
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`), 'manual recheck button did not become enabled'), true)
  await until(() => settings.evaluate(`(document.body?.innerText ?? '').includes('重新检测') && !(document.body?.innerText ?? '').includes('检测中…')`), 'manual recheck did not settle')
  await settings.evaluate(`(() => {
    const details = document.querySelector('details.protocol-options')
    if (details) details.open = false
  })()`)
  await settings.screenshot(join(artifactDir, 'settings-conflict.png'))

  assert.equal(await settings.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(b => b.innerText.includes('账号资料'))
    if (!button) return false
    button.click()
    return true
  })()`), true)
  await until(() => settings.evaluate(`document.querySelector('.settings .page-head h1')?.textContent === '账号资料' &&
    !!document.querySelector('.settings .avatar-editor')`), 'ordinary profile navigation missing')
  await page.evaluate(`window.pantry.openSettings('network')`)
  await until(() => settings.evaluate(`document.activeElement?.id === 'compat-settings-title'`), 'warm network deep link did not focus compatibility heading')
  assert.equal(await settings.evaluate(`(document.body?.innerText ?? '').includes('手动节点')`), true)

  await settings.evaluate(`window.pantry.closeWindow()`)
  await pause(500)
  await page.evaluate(`window.pantry.openSettings('network')`)
  const coldSettings = await connect(first.call, '#/settings/network')
  await until(() => coldSettings.evaluate(`document.activeElement?.id === 'compat-settings-title' && (document.body?.innerText ?? '').includes('客户端互通')`), 'cold network deep link did not open and focus compatibility heading')
  await coldSettings.screenshot(join(artifactDir, 'settings-network-deep-link.png'))
  await stop(first.app)

  const migrationProfile = await mkdtemp(join(tmpdir(), 'nwt-opt-in-migration-'))
  profiles.push(migrationProfile)
  await copyFile(join(profile, 'config.json'), join(migrationProfile, 'config.json'))
  const migrationConfig = JSON.parse(await readFile(join(migrationProfile, 'config.json'), 'utf8'))
  delete migrationConfig.nwtEnabled
  await writeFile(join(migrationProfile, 'config.json'), JSON.stringify(migrationConfig))
  const migration = await launch(migrationProfile, chatPorts)
  const migrationPage = await connect(migration.call, 'index.html')
  await until(() => migrationPage.evaluate(`(document.body?.innerText ?? '').includes('有同事还在使用内网通吗？')`), 'migration-only compatibility step did not open')
  assert.equal(await migrationPage.evaluate(`Boolean(document.querySelector('.dots'))`), false)
  assert.equal(await migrationPage.evaluate(`(document.body?.innerText ?? '').includes('怎么称呼你？')`), false)
  await clickPrimary(migrationPage)
  await until(() => migrationPage.evaluate(`!document.querySelector('.mask')`), 'migration-only wizard did not close')
  assert.equal(JSON.parse(await readFile(join(migrationProfile, 'config.json'), 'utf8')).nwtEnabled, false)
  await stop(migration.app)

  const restartProfile = await mkdtemp(join(tmpdir(), 'nwt-opt-in-restart-'))
  profiles.push(restartProfile)
  await copyFile(join(profile, 'config.json'), join(restartProfile, 'config.json'))
  const restart = await launch(restartProfile, chatPorts)
  const restarted = await connect(restart.call, 'index.html')
  await until(() => restarted.evaluate(`window.pantry?.getSettings ? true : false`), 'restarted desktop did not become ready')
  await pause(1000)
  assert.equal(await restarted.evaluate(`Boolean(document.querySelector('.mask'))`), false)
  await stop(restart.app)

  const bootProfile = await mkdtemp(join(tmpdir(), 'nwt-opt-in-boot-'))
  profiles.push(bootProfile)
  await copyFile(join(profile, 'config.json'), join(bootProfile, 'config.json'))
  const bootConfig = JSON.parse(await readFile(join(bootProfile, 'config.json'), 'utf8'))
  bootConfig.nwtEnabled = true
  bootConfig.nwtMode = 'native'
  await writeFile(join(bootProfile, 'config.json'), JSON.stringify(bootConfig))
  const boot = await launch(bootProfile, chatPorts)
  const bootPage = await connect(boot.call, 'index.html')
  await until(async () => {
    const current = JSON.parse(await readFile(join(bootProfile, 'config.json'), 'utf8'))
    return current.nwtEnabled === false
  }, 'failed automatic restore did not persist compatibility off')
  assert.equal(await bootPage.evaluate(`window.pantry.getNwt().then(v => v.startupIssue)`), conflict)
  const expectedNotice = conflict === 'udp-9011-busy' ? 'UDP 9011 已被占用' : '无法检查本机客户端或端口'
  await until(() => bootPage.evaluate(`(document.body?.innerText ?? '').includes(${JSON.stringify(expectedNotice)})`), 'startup restore notice missing')
  await bootPage.screenshot(join(artifactDir, 'startup-restore-conflict.png'))
  await stop(boot.app)

  console.log('Packaged first-run wizard stayed off by default, showed the real compatibility conflict, and allowed completion.')
  console.log('Packaged settings independently rejected enablement with the same actionable reason and manual recheck.')
  console.log('Restart preserved the explicit opt-out without repeating the wizard; automatic restore rolled back and notified once.')
  console.log(conflict === 'udp-9011-busy'
    ? 'Packaged UI directly exercised the fixed UDP 9011 busy branch.'
    : 'Packaged UI honestly exercised the fail-closed process-inspection branch; fixed-port probing is covered separately because macOS sandboxing blocks setuid /bin/ps.')
} finally {
  clearTimeout(watchdog)
  for (const app of processes.splice(0)) await stop(app)
  for (const holder of udpHolders.splice(0)) await closeUdp(holder)
  for (const profile of profiles.splice(0)) await rm(profile, { recursive: true, force: true })
}
