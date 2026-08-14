export interface ConversationUpdated {
  conversationId: string
  lastMessage: {
    preview: string
    imageId: string | null
    senderId: string
    insertedAt: string
  }
  unread: boolean
}
