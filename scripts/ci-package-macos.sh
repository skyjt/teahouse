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

# Build once, including afterPack's native runtime checks and any signing.
build=("${builder[@]}" --mac dir "--$arch")
if [[ "$arch" == "$(node -p 'process.arch')" ]]; then
  build+=(--config.electronDist=node_modules/electron/dist)
fi
"${build[@]}"
test -x "$app/Contents/MacOS/Teahouse"

package_archives() {
  if ! "${builder[@]}" --mac "--$arch" --prepackaged "$app" 2>&1 | tee "$work/build.log"; then
    # Finder or Spotlight sometimes retains the builder's writable staging image on CI.
    grep -Fq 'hdiutil detach' "$work/build.log"
    grep -Fq 'Resource busy' "$work/build.log"
    "${builder[@]}" --mac zip "--$arch" --prepackaged "$app"
    mkdir "$work/installer"
    ditto "$app" "$work/installer/Teahouse.app"
    ln -s /Applications "$work/installer/Applications"
    hdiutil create -ov -volname Teahouse -format UDZO -fs "$filesystem" -srcfolder "$work/installer" "$image"
  fi
  hdiutil verify "$image"
  test -s "release/Teahouse-$version-mac-$arch.zip"
}

test_ui() {
  # Never launch the bundle being archived. The two UI tests share focus and clipboard.
  local copy="$work/Teahouse.app"
  ditto "$app" "$copy"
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
