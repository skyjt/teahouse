import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

// 红线（README）：渲染层基线 Chrome 108，主进程/preload 基线 Node 16.17 —— Electron 22 焊死。
// 构建目标写死在这里，越线语法在编译期直接失败。
// externalizeDepsPlugin：依赖（尤其 native 的 better-sqlite3）不打进 bundle，运行时从 node_modules 加载。
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { target: 'node16' }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { target: 'node16' }
  },
  renderer: {
    build: {
      target: 'chrome108',
      // Electron 22 on Debian 10 can drop file:// requests when all dependent JS and CSS
      // are preloaded together. Let native imports fetch JS; Vite still loads component CSS.
      modulePreload: false,
      manifest: true,
      // Keep the native contact keys shared by the main window and lazy chat panes
      // outside the App.vue facade so all five window entry points stay independent.
      rollupOptions: { output: { onlyExplicitManualChunks: true, manualChunks(id) {
        // The lazy contacts and cabinet views also use the main list and its menu placement.
        // Keep shared exports out of the App.vue entry so it remains an independent window root.
        if (id.includes('/components/ListHeading.vue') || id.includes('/components/VirtualList.vue') ||
            id.endsWith('/utils/list-layout.ts') || id.endsWith('/utils/menu-position.ts') ||
            id.endsWith('/stores/cabinet.ts') || id.endsWith('/utils/share-browser.ts') ||
            id.endsWith('/shared/share-sort.ts')) return 'main-list'
        if (id.includes('/components/GroupAvatar.vue') || id.includes('/components/GroupMemberIdentity.vue')) return 'group-avatar'
        if (id.includes('/components/ConversationRow.vue') || id.includes('/components/UnreadBadge.vue')) return 'conversation-row'
        // The native directory and the lazy compatible group share rows and pagination.
        if (id.includes('/components/DirectoryContact.vue') || id.includes('/components/MoreContacts.vue') ||
            id.endsWith('/stores/directory.ts') || id.endsWith('/utils/use-contact-batch.ts') ||
            id.includes('/components/RecipientPicker.vue') ||
            id.endsWith('/utils/recipient-picker.ts') || id.endsWith('/utils/recipient-dialog.ts')) return 'directory-contacts'
        // Keep shared chat controls out of the main window facade and the settings window's input utilities.
        if (id.includes('/components/ChatNavigation.vue') || id.includes('/components/ChatHeaderMenu.vue') ||
            id.includes('/components/ChatComposer.vue') || id.includes('/components/ChatCaptureButton.vue') ||
            id.endsWith('/utils/use-menu-dismiss.ts')) return 'chat-navigation'
        // HistorySearch and the main conversation view share stores and thumbnail state.
        if (/\/src\/renderer\/src\/(stores\/(chat|groups|peers)|utils\/(window-attention|conversation-list|conversation-updates)|directives\/cached-image)\.ts$/.test(id)) return 'chat-state'
        if (id.endsWith('/src/renderer/src/stores/nwt.ts') || id.endsWith('/utils/nwt-snapshot.ts')) return 'nwt-contacts'
        // Both store chunks own draft state and must not depend on the App.vue entry.
        if (id.endsWith('/utils/conversation-drafts.ts')) return 'conversation-drafts'
        if (id.endsWith('/src/shared/nwt.ts')) return 'nwt-views'
        // Both the main search panel and lazy history view render matches.
        if (id.includes('/components/SearchMatch.vue') || id.endsWith('/utils/search-highlight.ts') ||
            id.endsWith('/src/shared/person-search.ts') || id.endsWith('/src/shared/search-terms.ts')) return 'search-match'
        if (id.includes('/components/ChatNudgeButton.vue') || id.includes('/styles/chat-tool-tip.css')) return 'chat-nudge'
        if (id.includes('/components/FileCardLayout.vue') || id.includes('/components/FileName.vue') ||
            id.includes('/components/ReceivedFileActions.vue') || id.endsWith('/utils/file-name.ts') ||
            id.endsWith('/utils/file-transfer.ts') || id.includes('/styles/file-card.css')) return 'chat-file-card'
        if (id.includes('/components/ChatTextActions.vue') || id.endsWith('/utils/chat-selection.ts')) return 'chat-text-actions'
        if (id.includes('/components/ChatImageActions.vue') || id.endsWith('/utils/use-image-preview.ts')) return 'chat-image-actions'
        if (id.includes('/components/EmojiPicker.vue')) return 'emoji-picker'
        if (id.endsWith('/src/renderer/src/stores/stickers.ts')) return 'sticker-library'
        if (id.endsWith('/src/renderer/src/utils/clipboard.ts')) return 'clipboard'
        if (id.includes('/components/CompatEmoji.vue') || id.endsWith('/src/shared/compat-emoji.ts')) return 'emoji-view'
        if (id.endsWith('/src/renderer/src/utils/chat-file-drop.ts') || id.endsWith('/src/renderer/src/utils/pending-attachments.ts') ||
            id.endsWith('/utils/mention-picker.ts') || id.endsWith('/src/renderer/src/utils/chat-input-resize.ts') || id.endsWith('/utils/chat-enter.ts') ||
            id.endsWith('/utils/chat-viewport.ts') || id.endsWith('/utils/text-delivery.ts')) return 'chat-composer'
        if (id.endsWith('/src/shared/chat-url.ts') || id.endsWith('/src/renderer/src/utils/message-row.ts') ||
            id.endsWith('/src/renderer/src/utils/recall.ts') || id.endsWith('/src/renderer/src/utils/time.ts') ||
            id.includes('/components/FileTypeIcon.vue') || id.includes('/components/MessageTimeline.vue') ||
            id.endsWith('/src/renderer/src/utils/format.ts')) return 'chat-message-shared'
        if (id.endsWith('/src/shared/media.ts')) return 'media-shared'
        if (id.includes('/components/MessageReceipt.vue') || id.includes('/assets/file-types/file-type-atlas.png')) return 'chat-message-shared'
      } } },
      minify: 'esbuild',
      assetsInlineLimit(file) {
        // 单色品牌图标独立输出，避免 SVG 缩小后内联导致主窗静态 JS 超预算。
        if (file.endsWith('/assets/brand/icon-macos-menubar-outline.svg')) return false
        // 本地 emoji SVG 由 img 按需读取，避免把全部图形数据解析进每个窗口的 JS 闭包。
        if (file.includes('/assets/twemoji/') && file.endsWith('.svg')) return false
      }
    },
    plugins: [
      vue(),
      {
        // onnxruntime-web 的 bundle 版用 new URL 触发 vite 又复制一份 ~11MB 的 wasm 到 assets/，
        // 但运行时我们用 env.wasm.wasmPaths 指向 public/ocr/ 那份（file:// 下最可靠，同 tesseract 机制），
        // assets/ 这份纯冗余，打包时删掉省体积。
        name: 'pantry-drop-bundled-ort-wasm',
        generateBundle(_options, bundle) {
          for (const fileName of Object.keys(bundle)) {
            if (/ort-wasm.*\.wasm$/.test(fileName)) delete bundle[fileName]
          }
        }
      }
    ]
  }
})
