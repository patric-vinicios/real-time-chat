import type { ChatUser } from './user'

export interface PersistedMessage {
  id: string
  conversationId: string
  body: string
  imageId: string | null
  insertedAt: string
  sender: ChatUser
}
