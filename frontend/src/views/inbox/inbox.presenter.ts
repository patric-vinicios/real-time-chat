import type {
  ConversationRecord,
  InboxConversationSummary,
} from '@/features/conversations/conversations.contracts'
import { messagePreviewText } from '@/features/messaging/messagePreview'
import type { ConversationSearchHit } from '@/features/search/search.contracts'
import { formatMessageTime } from '@/shared/date/formatMessageTime'
import { toChatMessage } from '@/shared/chat/toChatMessage'
import type { ChatConversation, ChatMessage } from '@/types/chat'
import type { PersistedMessage } from '@/types/message'
import type { ChatUser } from '@/types/user'

interface ConversationHistory {
  messages: readonly PersistedMessage[]
}

export interface InboxPresenterContext {
  currentUserId: string | null
  histories: Readonly<Record<string, ConversationHistory>>
  initialsFor: (name: string) => string
  presenceSubtitleFor: (user: ChatUser) => string
}

export function toConversationItem(
  conversation: ConversationRecord,
  context: InboxPresenterContext,
): ChatConversation {
  const messages =
    context.histories[conversation.id]?.messages.map((message) =>
      toChatMessage(message, context.currentUserId),
    ) ?? []

  if (conversation.type === 'private') {
    return {
      id: conversation.id,
      type: conversation.type,
      initials: context.initialsFor(conversation.counterpart.name),
      name: conversation.counterpart.name,
      subtitle: context.presenceSubtitleFor(conversation.counterpart),
      preview: 'Conversa iniciada',
      time: '',
      messages,
    }
  }

  return {
    id: conversation.id,
    type: conversation.type,
    initials: context.initialsFor(conversation.name),
    name: conversation.name,
    subtitle: `${conversation.memberCount} membros`,
    preview: 'Grupo criado',
    time: '',
    messages,
  }
}

export function toInboxConversationItem(
  conversation: InboxConversationSummary,
  context: InboxPresenterContext,
): ChatConversation & { unreadLabel?: string } {
  const messages =
    context.histories[conversation.id]?.messages.map((message) =>
      toChatMessage(message, context.currentUserId),
    ) ?? []

  return {
    id: conversation.id,
    type: conversation.type,
    initials: context.initialsFor(conversation.title),
    name: conversation.title,
    subtitle:
      conversation.type === 'group'
        ? `${conversation.memberCount ?? 0} membros`
        : conversation.counterpart
          ? context.presenceSubtitleFor(conversation.counterpart)
          : 'offline',
    preview: inboxPreview(conversation, context.currentUserId),
    time: conversation.lastMessage ? formatMessageTime(conversation.lastMessage.insertedAt) : '',
    messages,
    unreadLabel: unreadLabel(conversation),
  }
}

export function inboxPreview(
  conversation: InboxConversationSummary,
  currentUserId: string | null,
): string {
  const message = conversation.lastMessage

  if (!message) {
    return 'Nenhuma mensagem'
  }

  const prefix = message.senderId === currentUserId ? 'Voce: ' : ''

  return `${prefix}${messagePreviewText(message.body, message.imageId)}`
}

export function unreadLabel(conversation: InboxConversationSummary): string | undefined {
  if (conversation.unreadCount <= 0) {
    return undefined
  }

  return conversation.unreadOverflow ? '99+' : String(conversation.unreadCount)
}

export function withActiveSearchHit(
  conversation: ChatConversation,
  hit: ConversationSearchHit | null,
  currentUserId: string | null,
): ChatConversation {
  if (!hit || hit.message.conversationId !== conversation.id) {
    return conversation
  }

  if (conversation.messages.some((message) => message.id === hit.message.id)) {
    return conversation
  }

  const message = toChatMessage(hit.message, currentUserId)

  return {
    ...conversation,
    messages: insertByInsertedAt(conversation.messages, message),
  }
}

function insertByInsertedAt(messages: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const insertedAt = timestampFor(message)

  if (insertedAt === null) {
    return [...messages, message]
  }

  const index = messages.findIndex((currentMessage) => {
    const currentInsertedAt = timestampFor(currentMessage)

    return currentInsertedAt !== null && insertedAt < currentInsertedAt
  })

  if (index === -1) {
    return [...messages, message]
  }

  return [
    ...messages.slice(0, index),
    message,
    ...messages.slice(index),
  ]
}

function timestampFor(message: ChatMessage): number | null {
  if (!message.insertedAt) {
    return null
  }

  const timestamp = Date.parse(message.insertedAt)

  return Number.isFinite(timestamp) ? timestamp : null
}
