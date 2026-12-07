#!/usr/bin/env bash
set -euo pipefail

version=$(node -p "require('./package.json').version")
[[ "$GITHUB_REF" == refs/heads/codex/nwt-compat-lab && "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-nwt\.[0-9]+$ ]]
tag="nwt-test-$version"
notes="$PWD/.github/release-notes/$tag.md"
test -s "$notes"
cd "$1"

files=()
for suffix in linux-{amd64,arm64}.deb linux-{x86_64,arm64}.AppImage mac-{arm64,x64}.{dmg,zip} win-{x64,ia32}-{setup,portable}.exe; do
  name="Teahouse-$version-$suffix"
  test -s "$name"
  files+=("$name")
done
for target in debian10-uos20-{x64,arm64} win7-{x64,ia32} mac-{arm64,x64}; do
  tr -d '\r' < "SHA256SUMS-$target.txt"
done | LC_ALL=C sort -k2 > SHA256SUMS.txt
diff -u <(printf '%s\n' "${files[@]}" | LC_ALL=C sort) <(cut -c 67- SHA256SUMS.txt)
sha256sum --check --strict SHA256SUMS.txt
files+=(SHA256SUMS.txt)

# A version stays attached to the original compatibility commit across retries.
existing_tag=$(git ls-remote --tags origin "refs/tags/$tag")
if [[ -n "$existing_tag" ]]; then
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/commits/$tag" --jq '.sha')" == "$GITHUB_SHA" ]]
fi
release=(--repo "$GITHUB_REPOSITORY")
if info=$(gh release view "$tag" "${release[@]}" --json targetCommitish,isPrerelease,isDraft,assets 2>/dev/null); then
  jq -e --arg sha "$GITHUB_SHA" '.targetCommitish == $sha and .isPrerelease' <<< "$info" >/dev/null
  if [[ "$(jq -r .isDraft <<< "$info")" == false ]]; then
    diff -u <(printf '%s\n' "${files[@]}" | LC_ALL=C sort) \
      <(jq -r '.assets[] | select(.state == "uploaded") | .name' <<< "$info" | LC_ALL=C sort)
    exit 0
  fi
else
  gh release create "$tag" "${release[@]}" --target "$GITHUB_SHA" --draft --prerelease --latest=false \
    --title "茶话间 · 内网通兼容测试版 $version" --notes-file "$notes"
fi
gh release upload "$tag" "${release[@]}" "${files[@]}" --clobber
gh release edit "$tag" "${release[@]}" --draft=false --prerelease --latest=false
