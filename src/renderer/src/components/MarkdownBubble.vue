<script setup lang="ts">
import { computed, h } from 'vue'
import { markdownNodes } from '../utils/markdown-message'
import CompatEmoji from './CompatEmoji.vue'

const props = defineProps<{ text: string; truncated?: boolean }>()
const nodes = computed(() => markdownNodes(props.text, emoji => h(CompatEmoji, { emoji }), props.truncated))
const Content = () => nodes.value
</script>

<template>
  <div class="markdown"><Content /></div>
</template>

<style scoped>
.markdown {
  --md-edge: var(--control-edge);
  --md-tint: rgba(var(--primary-rgb), .09);
  max-width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
  line-height: 1.55;
  user-select: text;
}
:global(.msgs .mine .bubble .markdown) {
  --md-edge: #ffffff54;
  --md-tint: #0000001c;
}
.markdown :deep(p) { white-space: pre-wrap; }
.markdown :deep(:is(p, blockquote, ul, ol, pre, .table-scroll, h1, h2, h3, h4, h5, h6, hr):not(:first-child)) {
  margin-top: .55em;
}
.markdown :deep(:is(h1, h2, h3, h4, h5, h6)) { font-size: 1.08em; line-height: 1.4; }
.markdown :deep(h1) { font-size: 1.25em; }
.markdown :deep(h2) { font-size: 1.15em; }
.markdown :deep(:is(ul, ol)) { padding-inline-start: 1.6em; }
.markdown :deep(li + li) { margin-top: .15em; }
.markdown :deep(blockquote) {
  border-inline-start: 3px solid var(--md-edge);
  padding-inline-start: .7em;
}
.markdown :deep(hr) { border: 0; border-top: 1px solid currentColor; opacity: .5; }
.markdown :deep(code) {
  font-family: ui-monospace, Consolas, monospace;
  font-size: .95em;
  background: var(--md-tint);
  border-radius: 4px;
  padding: .05em .25em;
}
.markdown :deep(:is(pre, .table-scroll)) { max-width: 100%; overflow-x: auto; }
.markdown :deep(pre) {
  padding: .55em .75em;
  background: var(--md-tint);
  border-radius: var(--radius-control);
  tab-size: 4;
}
.markdown :deep(pre code) { padding: 0; background: transparent; }
.markdown :deep(table) { border-collapse: collapse; width: 100%; font-size: .95em; }
.markdown :deep(:is(th, td)) {
  text-align: start;
  border: 1px solid var(--md-edge);
  padding: .35em .55em;
  min-width: 5.25em;
  vertical-align: top;
}
.markdown :deep(th) { background: var(--md-tint); font-weight: 600; }
.markdown :deep(.text-link) {
  font: inherit;
  color: var(--primary);
  background: transparent;
  border: 0;
  text-decoration: underline;
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
  max-width: 100%;
  text-align: start;
  cursor: pointer;
  user-select: text;
}
</style>
