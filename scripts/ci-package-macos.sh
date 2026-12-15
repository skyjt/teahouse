#!/usr/bin/env bash
set -euo pipefail

arch=${1:?expected x64 or arm64}
case "$arch" in
  arm64) filesystem=APFS; app=release/mac-arm64/Teahouse.app ;;
  x64) filesystem=HFS+; app=release/mac/Teahouse.app ;;
  *) exit 2 ;;
esac
if [[ $# -gt 2 || ( $# -eq 2 && ${2-} != --test-ui ) ]]; then
  echo "Usage: $0 x64|arm64 [--test-ui]" >&2
  exit 2
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
builder=(npx --no-install electron-builder --publish never)
version=$(node -p "require('./package.json').version")
image="release/Teahouse-$version-mac-$arch.dmg"
archive="release/Teahouse-$version-mac-$arch.zip"

# Build once, including afterPack's native runtime checks and any signing.
build=("${builder[@]}" --mac dir "--$arch")
if [[ "$arch" == "$(node -p 'process.arch')" ]]; then
  build+=(--config.electronDist=node_modules/electron/dist)
fi
"${build[@]}"
test -x "$app/Contents/MacOS/Teahouse"

valid_archive() {
  [[ -s "$archive" ]] || return 1
  python3 - "$archive" "$app/Contents/MacOS/Teahouse" <<'PY'
import sys
from pathlib import Path
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as package:
    if package.read("Teahouse.app/Contents/MacOS/Teahouse") != Path(sys.argv[2]).read_bytes():
        sys.exit("ZIP executable does not match the packaged app")
    if package.testzip() is not None:
        sys.exit("ZIP integrity check failed")
PY
}

package_archives() {
  # electron-builder can skip a newer archive left by an earlier run.
  rm -f "$archive" "$archive.blockmap"
  if ! "${builder[@]}" --mac "--$arch" --prepackaged "$app" 2>&1 | tee "$work/build.log"; then
    # Finder or Spotlight sometimes retains the builder's writable staging image on CI.
    grep -Fq 'hdiutil detach' "$work/build.log"
    grep -Fq 'Resource busy' "$work/build.log"
    if valid_archive 2>/dev/null; then
      echo "已校验本次生成的 ZIP，仅重建磁盘映像"
    else
      rm -f "$archive" "$archive.blockmap"
      "${builder[@]}" --mac zip "--$arch" --prepackaged "$app"
      valid_archive
    fi
    mkdir "$work/installer"
    ditto "$app" "$work/installer/Teahouse.app"
    ln -s /Applications "$work/installer/Applications"
    hdiutil create -ov -volname Teahouse -format UDZO -fs "$filesystem" -srcfolder "$work/installer" "$image"
  fi
  hdiutil verify "$image"
  test -s "$archive"
}

test_ui() {
  # Never launch the bundle being archived. The two UI tests share focus and clipboard.
  local copy="$work/Teahouse.app"
  ditto "$app" "$copy"
  # Load JXA and AppKit before the first timed paste without reading clipboard data.
  osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSPasteboard.generalPasteboard.changeCount' >/dev/null
  node scripts/test-nwt-desktop-images.mjs "$copy/Contents/MacOS/Teahouse" "$copy/Contents/Resources/nwt"
  node scripts/test-nwt-optin-ui.mjs "$copy/Contents/MacOS/Teahouse" "$RUNNER_TEMP/nwt-ui"
}

if [[ $# -eq 1 ]]; then
  package_archives
  exit 0
fi

# Keep errexit active in each child and join both before removing the temporary copy.
package_archives &
archives_pid=$!
test_ui &
ui_pid=$!
status=0
wait "$archives_pid" || { echo "macOS 打包或校验失败" >&2; status=1; }
wait "$ui_pid" || { echo "macOS 成品界面测试失败" >&2; status=1; }
exit "$status"
