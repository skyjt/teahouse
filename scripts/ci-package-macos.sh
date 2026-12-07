#!/usr/bin/env bash
set -euo pipefail

arch=${1:?expected x64 or arm64}
case "$arch" in
  arm64) filesystem=APFS ;;
  x64) filesystem=HFS+ ;;
  *) exit 2 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
builder=(npx --no-install electron-builder --publish never)
version=$(node -p "require('./package.json').version")
image="release/Teahouse-$version-mac-$arch.dmg"

if ! "${builder[@]}" --mac "--$arch" 2>&1 | tee "$work/build.log"; then
  # Finder or Spotlight sometimes retains the builder's writable staging image on CI.
  grep -Fq 'hdiutil detach' "$work/build.log"
  grep -Fq 'Resource busy' "$work/build.log"
  "${builder[@]}" --mac zip "--$arch"
  apps=(release/mac*/Teahouse.app)
  mkdir "$work/installer"
  ditto "${apps[0]}" "$work/installer/Teahouse.app"
  ln -s /Applications "$work/installer/Applications"
  hdiutil create -ov -volname Teahouse -format UDZO -fs "$filesystem" -srcfolder "$work/installer" "$image"
fi
hdiutil verify "$image"
