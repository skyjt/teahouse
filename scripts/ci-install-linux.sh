#!/usr/bin/env bash
set -euo pipefail

# 决议 #300：先跳过自动钩子，避免 better-sqlite3 在依赖安装、根 postinstall 和强制重建中反复编译。
npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
# 恢复锁文件中其余 Linux 依赖的安装钩子；fsevents 仅适用于 macOS。
npm rebuild electron esbuild protobufjs vue-demi

# Actions 按架构、依赖与原生构建脚本精确匹配。缓存目录在 npm ci 清理范围外。
cached=.cache/linux-native/better_sqlite3.node
native=node_modules/better-sqlite3/build/Release/better_sqlite3.node
restore_native() {
  local machine limit
  [[ -s "$cached" ]] || return 1
  case "$(node -p 'process.arch')" in
    arm64) machine=AArch64; limit=GLIBC_2.17 ;;
    x64) machine=X86-64; limit=GLIBC_2.28 ;;
    *) return 1 ;;
  esac
  LC_ALL=C readelf -h "$cached" | grep "Machine:.*$machine" >/dev/null || return 1
  node scripts/check-native-glibc.cjs "$cached" "$limit" || return 1
  install -D "$cached" "$native" || return 1
  # 在目标 Electron 中打开内存数据库，排除损坏或 ABI 不兼容的缓存。
  ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron -e 'require("better-sqlite3")(":memory:").close()'
}

if [[ ${GITHUB_ACTIONS:-} == true ]] && restore_native; then
  echo "已验证并复用 better-sqlite3 原生模块"
  exit 0
fi

bash scripts/rebuild-linux-native.sh
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  install -D "$native" "$cached"
fi
