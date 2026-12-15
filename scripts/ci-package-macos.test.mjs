import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Exercise the actual bash control flow without requiring macOS or building Electron.
function run(arch, { ui = true, busy = false, zip = 'missing', fail = '' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'mac package-'))
  try {
    const stub = `#!/usr/bin/env bash
set -eu
step() {
  echo "$1" >> events
  if [[ "$FAIL" == "$1" ]]; then exit 7; fi
}
write_zip() {
  python3 - "$archive" "$1" <<'PY'
import sys
from pathlib import Path
from zipfile import ZipFile
path, kind = Path(sys.argv[1]), sys.argv[2]
with ZipFile(path, "w") as package:
    if kind != "no-app":
        package.writestr("Teahouse.app/Contents/MacOS/Teahouse", "wrong" if kind == "wrong-app" else "app")
    package.writestr("Teahouse.app/Contents/Resources/data", "good")
if kind == "corrupt":
    path.write_bytes(path.read_bytes().replace(b"good", b"oops"))
PY
}
case "$(basename "$0")" in
  npx)
    archive="release/Teahouse-test-mac-$ARCH.zip"
    app=release/mac/Teahouse.app
    if [[ "$ARCH" == arm64 ]]; then app=release/mac-arm64/Teahouse.app; fi
    case "$*" in
      *"--mac dir --$ARCH --config.electronDist=node_modules/electron/dist")
        step build
        mkdir -p "$app/Contents/MacOS"
        printf app > "$app/Contents/MacOS/Teahouse"
        chmod +x "$app/Contents/MacOS/Teahouse"
        if [[ "$ZIP_STATE" == stale ]]; then write_zip valid; fi
        exit 0 ;;
      *"--mac --$ARCH --prepackaged $app")
        step archive
        if [[ "$BUSY" == true ]]; then
          if [[ "$ZIP_STATE" != missing && "$ZIP_STATE" != stale ]]; then write_zip "$ZIP_STATE"; fi
          echo 'hdiutil detach: Resource busy'
          exit 1
        fi ;;
      *"--mac zip --$ARCH --prepackaged $app")
        step retry
        [[ ! -e "$archive" ]]
        write_zip valid
        exit 0 ;;
      *) exit 2 ;;
    esac
    if [[ "$FAIL" != missing-zip ]]; then write_zip valid; fi ;;
  osascript)
    [[ "$*" == '-l JavaScript -e ObjC.import("AppKit"); $.NSPasteboard.generalPasteboard.changeCount' ]]
    step warmup ;;
  ditto) step copy; cp -R "$1" "$2" ;;
  hdiutil) step "$1"; echo "$*" >> events ;;
  node)
    if [[ "$1" == -p && "$2" == process.arch ]]; then echo "$ARCH"; exit 0; fi
    if [[ "$1" == -p ]]; then echo test; exit 0; fi
    [[ "$2" == "$TMPDIR/"* && -x "$2" ]]
    case "$1" in
      scripts/test-nwt-desktop-images.mjs) step images ;;
      scripts/test-nwt-optin-ui.mjs) step optin ;;
      *) exit 2 ;;
    esac ;;
esac
`
    for (const cmd of ['node', 'npx', 'ditto', 'hdiutil', 'osascript']) {
      writeFileSync(join(cwd, cmd), stub, { mode: 0o755 })
    }
    const result = spawnSync('bash', [resolve('scripts/ci-package-macos.sh'), arch, ...(ui ? ['--test-ui'] : [])], {
      cwd, encoding: 'utf8', timeout: 10000,
      env: { ...process.env, PATH: cwd + ':' + process.env.PATH, TMPDIR: cwd, RUNNER_TEMP: cwd, ARCH: arch, BUSY: String(busy), ZIP_STATE: zip, FAIL: fail }
    })
    if (result.error) throw result.error
    return { status: result.status, events: readFileSync(join(cwd, 'events'), 'utf8') }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

describe.skipIf(process.platform === 'win32')('macOS 成品打包', () => {
  it('仅打包时不启动 UI', () => {
    const { status, events } = run('x64', { ui: false })
    expect(status).toBe(0)
    expect(events).toMatch(/^build\narchive\nverify\n/)
    expect(events).not.toContain('warmup')
    expect(events).not.toContain('images')
  })

  it('两路都成功才结束，界面测试依次执行', () => {
    const { status, events } = run('arm64')
    expect(status).toBe(0)
    expect(events).toMatch(/build.*archive.*verify/s)
    expect(events).toMatch(/build.*copy.*warmup.*images.*optin/s)
    expect(events).not.toContain('retry')
  })

  it.each([['x64', 'HFS+'], ['arm64', 'APFS']])('%s 镜像忙时重用同一应用并校验回退镜像', (arch, fs) => {
    const { status, events } = run(arch, { busy: true })
    expect(status).toBe(0)
    expect(events.match(/^build$/gm)).toHaveLength(1)
    expect(events).toMatch(/archive.*retry.*create.*verify/s)
    expect(events).toContain('-fs ' + fs)
    expect(events).toMatch(/images.*optin/s)
  })

  it('镜像忙时复用本轮完整且包含对应主程序的 ZIP', () => {
    const { status, events } = run('x64', { busy: true, zip: 'valid' })
    expect(status).toBe(0)
    expect(events).not.toContain('retry')
    expect(events).toMatch(/archive.*create.*verify/s)
  })

  it.each(['stale', 'no-app', 'wrong-app', 'corrupt'])('镜像忙时重建不符合要求的 ZIP (%s)', zip => {
    const { status, events } = run('x64', { busy: true, zip })
    expect(status).toBe(0)
    expect(events).toMatch(/archive.*retry.*create.*verify/s)
  })

  it.each(['build', 'archive', 'verify', 'missing-zip', 'copy', 'warmup', 'images', 'optin', 'retry', 'create'])('%s 失败会阻止发布', fail => {
    const { status, events } = run('x64', { fail, busy: ['retry', 'create'].includes(fail) })
    expect(status).toBe(fail === 'build' ? 7 : 1)
    if (fail === 'archive') expect(events).not.toContain('retry')
    if (fail === 'warmup') expect(events).not.toContain('images')
    if (fail === 'images') expect(events).not.toContain('optin')
    if (fail === 'build') expect(events).toBe('build\n')
  })
})
