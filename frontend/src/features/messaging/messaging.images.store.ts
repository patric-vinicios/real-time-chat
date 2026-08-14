import { defineStore } from 'pinia'
import { ref } from 'vue'

import { fetchMessageImage } from './messaging.api'

export type MessageImageStatus = 'loading' | 'ready' | 'error'

interface MessageImageEntry {
  status: MessageImageStatus
  url: string | null
}

/**
 * Image bytes sit behind the authenticated pipeline, out of reach of an
 * `<img src>`. They are downloaded once per id and kept as an object URL, which
 * never goes stale because the server treats images as immutable.
 */
export const useMessageImagesStore = defineStore('message-images', () => {
  const entries = ref<Record<string, MessageImageEntry>>({})

  async function load(imageId: string, token: string): Promise<void> {
    if (entries.value[imageId]) {
      return
    }

    setEntry(imageId, { status: 'loading', url: null })

    try {
      const url = URL.createObjectURL(await fetchMessageImage(imageId, token))
      setEntry(imageId, { status: 'ready', url })
    } catch {
      setEntry(imageId, { status: 'error', url: null })
    }
  }

  function reset(): void {
    for (const entry of Object.values(entries.value)) {
      if (entry.url) {
        URL.revokeObjectURL(entry.url)
      }
    }

    entries.value = {}
  }

  function setEntry(imageId: string, entry: MessageImageEntry): void {
    entries.value = {
      ...entries.value,
      [imageId]: entry,
    }
  }

  return {
    entries,
    load,
    reset,
  }
})
