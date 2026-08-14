import { requestBlob, requestJson } from '@/shared/api/httpClient'
import type { PersistedMessage } from '@/types/message'

import {
  decodeCreatedMessage,
  decodeMessageHistoryPage,
  type MessageHistoryPage,
} from './messaging.contracts'

export function listMessages(
  conversationId: string,
  token: string,
  options: { before?: string | null; limit?: number; signal?: AbortSignal } = {},
): Promise<MessageHistoryPage> {
  return requestJson('/conversations/' + encodeURIComponent(conversationId) + '/messages' + queryString(options), {
    method: 'GET',
    token,
    signal: options.signal,
    decode: decodeMessageHistoryPage,
  })
}

/**
 * Sends one image, optionally captioned, as a new message. The channel carries
 * only an `image_id` reference, so the bytes travel over HTTP.
 */
export function uploadMessageImage(
  conversationId: string,
  token: string,
  { image, body, signal }: { image: File; body?: string; signal?: AbortSignal },
): Promise<PersistedMessage> {
  const form = new FormData()
  form.append('image', image)

  if (body) {
    form.append('body', body)
  }

  return requestJson('/conversations/' + encodeURIComponent(conversationId) + '/messages/upload', {
    method: 'POST',
    token,
    body: form,
    signal,
    decode: decodeCreatedMessage,
  })
}

export function fetchMessageImage(
  imageId: string,
  token: string,
  signal?: AbortSignal,
): Promise<Blob> {
  return requestBlob('/uploads/' + encodeURIComponent(imageId), { token, signal })
}

function queryString(options: { before?: string | null; limit?: number }): string {
  const params = new URLSearchParams()

  if (options.limit !== undefined) {
    params.set('limit', String(options.limit))
  }

  if (options.before) {
    params.set('before', options.before)
  }

  const serialized = params.toString()

  return serialized ? `?${serialized}` : ''
}
