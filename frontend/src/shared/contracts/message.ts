import type { PersistedMessage } from '@/types/message'

import { requireOptionalNullableString, requireRecord, requireString, requireText } from './decoders'
import { decodeChatUser } from './user'

export function decodePersistedMessage(payload: unknown): PersistedMessage {
  const data = requireRecord(payload)

  return {
    id: requireString(data.id),
    conversationId: requireString(data.conversation_id),
    body: requireText(data.body),
    imageId: requireOptionalNullableString(data.image_id),
    insertedAt: requireString(data.inserted_at),
    sender: decodeChatUser(data.sender),
  }
}
