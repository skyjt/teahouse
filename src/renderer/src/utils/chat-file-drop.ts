import { ref } from 'vue'

export function useChatFileDrop(available: () => boolean, send: (paths: string[]) => Promise<void>) {
  const dragging = ref(false)

  function onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    dragging.value = available()
    event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
  }

  function onDragLeave(event: DragEvent): void {
    const current = event.currentTarget
    if (current instanceof Node && event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return
    dragging.value = false
  }

  async function onDrop(event: DragEvent): Promise<void> {
    dragging.value = false
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    if (!available()) return
    const paths = Array.from(event.dataTransfer.files, file => (file as File & { path?: string }).path).filter((path): path is string => !!path)
    if (paths.length) await send([...new Set(paths)])
  }

  return { dragging, onDragOver, onDragLeave, onDrop }
}
