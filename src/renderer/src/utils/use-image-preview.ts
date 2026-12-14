import { ref, watch } from 'vue'

/** A preview failure must leave the displayed thumbnail available for retry. */
export function useImagePreview(mediaId: () => string | undefined) {
  const opening = ref(false)
  const openFailed = ref(false)
  let request = 0
  watch(mediaId, () => {
    request++
    opening.value = false
    openFailed.value = false
  })

  async function open(): Promise<void> {
    const id = mediaId()
    if (!id || opening.value) return
    const token = ++request
    opening.value = true
    openFailed.value = false
    try {
      const opened = await window.pantry.openImageViewer(id)
      if (token === request) openFailed.value = !opened
    } catch {
      if (token === request) openFailed.value = true
    } finally {
      if (token === request) opening.value = false
    }
  }

  return { opening, openFailed, open }
}
