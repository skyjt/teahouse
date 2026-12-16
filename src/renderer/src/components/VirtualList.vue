<script setup lang="ts" generic="T">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type VNode } from 'vue'
import { anchorDelta, listLayout, windowIndices, type VirtualListHandle } from '../utils/list-layout'

const props = defineProps<{
  items: readonly T[]
  itemKey: (item: T) => string
  rowHeight: number | ((item: T) => number)
  label: string
}>()
const emit = defineEmits<{ focusRemoved: [index: number] }>()
const viewport = ref<HTMLElement>()
const header = ref<HTMLElement>()
const list = ref<HTMLElement>()
const scroll = ref(0)
const height = ref(window.innerHeight)
const headerHeight = ref(0)
const focusKey = ref<string>()
const layout = computed(() => listLayout(props.items, props.rowHeight))
const total = computed(() => layout.value.top(props.items.length))
// 删除或折叠到底部的记录时，浏览器要到布局后才会收回 scrollTop。先补足最后一屏。
const offset = computed(() => Math.min(scroll.value - headerHeight.value, total.value - height.value))
const start = computed(() => layout.value.indexAt(offset.value))
const end = computed(() => layout.value.indexAt(offset.value + height.value) + 1)
const focused = computed(() => focusKey.value === undefined ? -1 :
  props.items.findIndex(item => props.itemKey(item) === focusKey.value))
const indices = computed(() => windowIndices(start.value, end.value, props.items.length, focused.value))

function measure(): void {
  const element = viewport.value
  if (!element) return
  const top = header.value?.offsetHeight ?? 0
  if (element.scrollTop > headerHeight.value && top !== headerHeight.value) {
    element.scrollTop += top - headerHeight.value
  }
  height.value = element.clientHeight
  headerHeight.value = top
  scroll.value = element.scrollTop
}
const observer = new ResizeObserver(measure)
onMounted(() => {
  observer.observe(viewport.value!)
  if (header.value) observer.observe(header.value)
})
onUnmounted(() => observer.disconnect())

function resetScroll(): void {
  scroll.value = 0
  if (viewport.value) viewport.value.scrollTop = 0
}

function focusRow(index: number): void {
  if (index < 0 || index >= props.items.length) return
  const target = () => list.value?.querySelector<HTMLButtonElement>('li[data-index="' + index + '"] button')
  const button = target()
  if (button) return button.focus()
  viewport.value!.scrollTop = headerHeight.value + layout.value.top(index)
  scroll.value = viewport.value!.scrollTop
  void nextTick(() => target()?.focus())
}
defineExpose<VirtualListHandle>({ focusRow, resetScroll })

function onFocus(event: FocusEvent): void {
  const index = (event.target as HTMLElement).closest('li')?.dataset.index
  if (index !== undefined) focusKey.value = props.itemKey(props.items[Number(index)])
}

function beforeRemove({ el }: VNode, index: number): void {
  if (el instanceof HTMLElement && el.contains(document.activeElement)) {
    focusKey.value = undefined
    emit('focusRemoved', index)
  }
}

watch(layout, (current, old) => {
  const element = viewport.value
  if (!element) return
  const delta = anchorDelta(old, current, scroll.value - headerHeight.value, props.itemKey)
  if (delta) {
    scroll.value += delta
    void nextTick(() => { element.scrollTop = scroll.value })
  }
  // Vue 移动带焦点的 DOM 节点时 Chromium 可能将焦点退回 body。
  const active = document.activeElement
  if (active instanceof HTMLElement && element.contains(active)) {
    void nextTick(() => {
      if (active.isConnected && document.activeElement === document.body) active.focus({ preventScroll: true })
    })
  }
})
</script>

<template>
  <div ref="viewport" class="virtual-list" @scroll="scroll = viewport!.scrollTop">
    <div v-if="$slots.header" ref="header"><slot name="header" /></div>
    <ul ref="list" :aria-label="label" :style="{ height: total + 'px' }"
      @focusin="onFocus" @focusout="focusKey = undefined">
      <li v-for="index in indices" :key="itemKey(items[index])" :data-index="index"
        :aria-setsize="items.length" :aria-posinset="index + 1"
        :style="{ top: layout.top(index) + 'px', height: layout.top(index + 1) - layout.top(index) + 'px' }"
        @vue:before-unmount="beforeRemove($event, index)">
        <slot :item="items[index]" :index="index" />
      </li>
    </ul>
  </div>
</template>

<style scoped>
.virtual-list {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
}
ul { position: relative; list-style: none; }
li { position: absolute; inset-inline: 0; }
</style>
