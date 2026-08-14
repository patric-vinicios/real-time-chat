import { shallowRef, toValue, type MaybeRefOrGetter } from 'vue'

import { uploadMessageImage } from './messaging.api'
import { useMessagingStore } from './messaging.store'

interface UseImageMessageUploadOptions {
  token: MaybeRefOrGetter<string | null>
  userId: MaybeRefOrGetter<string | null>
  conversationId: MaybeRefOrGetter<string | null>
}

/**
 * Images travel over HTTP rather than the channel. The server stores at most one
 * per message, so a selection of several is uploaded one message at a time, in
 * the order it was picked.
 */
export function useImageMessageUpload({ token, userId, conversationId }: UseImageMessageUploadOptions) {
  const store = useMessagingStore()
  const error = shallowRef<string | null>(null)

  async function send(body: string, images: readonly File[]): Promise<number> {
    const currentToken = toValue(token)
    const currentUserId = toValue(userId)
    const currentConversationId = toValue(conversationId)

    if (!currentToken || !currentUserId || !currentConversationId || images.length === 0) {
      return 0
    }

    error.value = null
    let sentCount = 0

    try {
      for (const image of images) {
        const message = await uploadMessageImage(currentConversationId, currentToken, {
          image,
          // Only the first upload carries the caption the user typed.
          body: sentCount === 0 ? body : '',
        })

        store.receiveMessage(message, currentUserId)
        sentCount += 1
      }
    } catch (uploadError) {
      error.value =
        uploadError instanceof Error ? uploadError.message : 'Nao foi possivel enviar a imagem.'
    }

    return sentCount
  }

  return {
    error,
    send,
  }
}
