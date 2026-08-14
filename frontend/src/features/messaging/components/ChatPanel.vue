<template>
  <section v-if="!conversation" class="grid h-full min-h-0 min-w-0 place-items-center bg-[#fbfbfb] px-6">
    <p class="text-center text-[14px] text-[#737373]">{{ emptyStateMessage }}</p>
  </section>

  <section v-else class="grid h-full min-h-0 min-w-0 grid-rows-[64px_minmax(0,1fr)_auto] bg-[#fbfbfb]">
    <header class="border-b border-[#e8e8e8] bg-white px-5">
      <div
        v-if="isSearching"
        class="grid h-full grid-cols-[36px_minmax(0,1fr)_auto_36px_36px] items-center gap-2"
      >
        <button
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
          type="button"
          aria-label="Fechar busca"
          @click="$emit('closeSearch')"
        >
          <X :size="17" :stroke-width="2" aria-hidden="true" />
        </button>

        <label class="sr-only" for="message-search">Buscar na conversa</label>
        <div class="relative">
          <Search
            class="absolute left-3 top-1/2 -translate-y-1/2 text-[#737373]"
            :size="16"
            :stroke-width="2"
            aria-hidden="true"
          />
          <input
            id="message-search"
            ref="searchInput"
            :value="searchTerm"
            class="h-10 w-full rounded-lg border border-[#171717] bg-white pl-9 pr-3 text-[#171717] placeholder:text-[#a3a3a3] focus:outline-2 focus:outline-offset-1 focus:outline-black"
            type="text"
            @input="$emit('update:searchTerm', ($event.target as HTMLInputElement).value)"
          />
        </div>

        <span
          class="min-w-14 px-1 text-center text-[13px]"
          :class="searchStatus === 'error' || searchStatus === 'validation' ? 'text-[#991b1b]' : 'text-[#737373]'"
          role="status"
        >
          {{ searchStatusLabel }}
        </span>

        <button
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
          type="button"
          aria-label="Resultado anterior"
          :disabled="!canNavigateSearch"
          @click="$emit('previousSearchResult')"
        >
          <ChevronUp :size="17" :stroke-width="2" aria-hidden="true" />
        </button>

        <button
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
          type="button"
          aria-label="Proximo resultado"
          :disabled="!canNavigateSearch"
          @click="$emit('nextSearchResult')"
        >
          <ChevronDown :size="17" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>

      <div v-else class="flex h-full items-center gap-3">
        <button
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5] min-[860px]:hidden"
          type="button"
          aria-label="Voltar para conversas"
          @click="$emit('closeConversation')"
        >
          <ArrowLeft :size="18" :stroke-width="2" aria-hidden="true" />
        </button>
        <span
          class="grid h-[40px] w-[40px] place-items-center rounded-full border border-[#e8e8e8] bg-[#f4f4f5] text-[13px] font-bold text-[#444444]"
        >
          {{ conversation.initials }}
        </span>
        <div class="min-w-0 flex-1">
          <strong class="block truncate text-[15px] text-[#171717]">
            {{ conversation.name }}
          </strong>
          <span class="block truncate text-[13px] text-[#737373]">
            {{ realtimeError ?? conversation.subtitle }}
          </span>
        </div>
        <button
          v-if="conversation.type === 'group'"
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
          type="button"
          aria-label="Gerenciar grupo"
          @click="$emit('openGroupDetails')"
        >
          <UsersRound :size="18" :stroke-width="2" aria-hidden="true" />
        </button>
        <button
          class="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
          type="button"
          aria-label="Buscar na conversa"
          @click="$emit('openSearch')"
        >
          <Search :size="18" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>
    </header>

    <div
      ref="messageScroller"
      aria-label="Mensagens da conversa"
      role="log"
      class="min-h-0 overflow-y-auto overflow-x-hidden px-6 py-7 min-[860px]:px-[150px]"
    >
      <div
        class="mx-auto mb-7 w-max rounded-full border border-[#e8e8e8] bg-white px-3 py-1 text-[12px] text-[#a3a3a3]"
      >
        Hoje
      </div>

      <div class="grid gap-2">
        <button
          v-if="canLoadOlder"
          class="mx-auto mb-5 rounded-lg border border-[#e8e8e8] bg-white px-4 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f5f5f5] disabled:cursor-not-allowed disabled:text-[#a3a3a3]"
          type="button"
          :disabled="isLoadingOlder"
          @click="$emit('loadOlderMessages')"
        >
          {{ isLoadingOlder ? 'Carregando...' : 'Carregar mensagens anteriores' }}
        </button>

        <p v-if="isLoadingHistory" class="py-10 text-center text-[14px] text-[#737373]">
          Carregando historico...
        </p>
        <p v-else-if="historyError" class="py-10 text-center text-[14px] text-[#737373]">
          {{ historyError }}
        </p>
        <p v-else-if="conversation.messages.length === 0" class="py-10 text-center text-[14px] text-[#737373]">
          Nenhuma mensagem nesta conversa.
        </p>
        <template v-else>
          <MessageBubble
            v-for="(message, index) in conversation.messages"
            :key="messageKey(message, index)"
            :data-message-id="message.id"
            :side="message.side"
            :text="message.text"
            :time="message.time"
            :wide="message.wide"
            :author="conversation.type === 'group' ? message.author : undefined"
            :is-highlighted="message.id === searchActiveMessageId"
            :highlight-ranges="message.id === searchActiveMessageId ? searchActiveMatchOffsets : []"
          >
            <template v-if="message.imageId" #attachment>
              <MessageImageAttachment
                :image-id="message.imageId"
                :side="message.side"
                :token="authToken"
              />
            </template>
          </MessageBubble>
        </template>
      </div>
    </div>

    <form
      class="grid grid-cols-[44px_minmax(0,1fr)_44px] gap-x-3 gap-y-2 border-t border-[#e8e8e8] bg-white px-5 py-3"
      @submit.prevent="$emit('sendMessage')"
    >
      <p class="col-span-3 text-[12px] text-[#737373]">Enviar: CTRL + ENTER</p>

      <ul v-if="attachments.length > 0" class="col-span-3 flex gap-2 overflow-x-auto pb-1">
        <li v-for="attachment in attachments" :key="attachment.id" class="relative shrink-0">
          <img
            :src="attachment.previewUrl"
            :alt="attachment.name"
            class="h-16 w-16 rounded-md border border-[#e8e8e8] object-cover"
          />
          <button
            class="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
            type="button"
            :aria-label="`Remover ${attachment.name}`"
            @click="$emit('removeImage', attachment.id)"
          >
            <X :size="12" :stroke-width="2" aria-hidden="true" />
          </button>
        </li>
      </ul>

      <p v-if="composerError" class="col-span-3 text-[12px] text-[#991b1b]" role="alert">
        {{ composerError }}
      </p>

      <label class="sr-only" for="message-images">Selecionar imagens</label>
      <input
        id="message-images"
        ref="imageInput"
        class="sr-only"
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        @change="selectImages"
      />
      <button
        class="grid h-full min-h-11 w-11 place-items-center rounded-lg border border-[#e8e8e8] bg-white text-[#171717] hover:bg-[#f5f5f5]"
        type="button"
        aria-label="Anexar imagens"
        @click="openImagePicker"
      >
        <Paperclip :size="18" :stroke-width="2" aria-hidden="true" />
      </button>

      <label class="sr-only" for="message">Mensagem</label>
      <textarea
        id="message"
        :value="messageDraft"
        class="min-h-11 resize-none rounded-lg border border-[#e8e8e8] bg-white px-4 py-3 text-[#171717] placeholder:text-[#a3a3a3] focus:outline-2 focus:outline-offset-1 focus:outline-black"
        placeholder="Escreva uma mensagem..."
        rows="1"
        @input="$emit('update:messageDraft', ($event.target as HTMLTextAreaElement).value)"
        @keydown.ctrl.enter.prevent="$emit('sendMessage')"
      />
      <button
        class="grid h-full min-h-11 w-11 place-items-center rounded-lg border border-black bg-black text-white hover:bg-[#222222]"
        :class="{ 'opacity-50': isSendDisabled }"
        type="submit"
        aria-label="Enviar mensagem"
        :disabled="isSendDisabled"
      >
        <Navigation fill="currentColor" :size="18" :stroke-width="2" aria-hidden="true" />
      </button>
    </form>
  </section>
</template>

<script setup lang="ts">
import { ArrowLeft, ChevronDown, ChevronUp, Navigation, Paperclip, Search, UsersRound, X } from '@lucide/vue'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import MessageBubble from '@/components/MessageBubble.vue'
import type { ChatConversation } from '@/types/chat'
import type { ConversationSearchStatus, SearchMatchOffset } from '@/types/search'

import type { MessageAttachment } from '../useMessageComposer'
import MessageImageAttachment from './MessageImageAttachment.vue'

const props = defineProps<{
  conversation: ChatConversation | null
  attachments: readonly MessageAttachment[]
  attachmentError: string | null
  sendError: string | null
  authToken: string | null
  canSendMessage: boolean
  isSendingMessage: boolean
  isSearching: boolean
  isLoadingHistory: boolean
  isLoadingOlder: boolean
  canLoadOlder: boolean
  historyError: string | null
  searchTerm: string
  messageDraft: string
  realtimeError: string | null
  searchStatus: ConversationSearchStatus
  searchError: string | null
  searchActivePosition: number | null
  searchTotalMatches: number
  searchTruncated: boolean
  searchActiveMessageId: string | null
  searchActiveMatchOffsets: SearchMatchOffset[]
}>()

const messageScroller = useTemplateRef<HTMLElement>('messageScroller')
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const imageInput = useTemplateRef<HTMLInputElement>('imageInput')
let previousScrollHeight = 0

watch(
  () => ({
    conversationId: props.conversation?.id ?? null,
    messageIds: props.conversation?.messages.map(messageIdentity) ?? [],
    isLoadingHistory: props.isLoadingHistory,
  }),
  (current, previous) => {
    const shouldPreservePosition =
      previous?.conversationId === current.conversationId &&
      messagesWerePrepended(previous.messageIds, current.messageIds)
    const previousScrollTop = messageScroller.value?.scrollTop ?? 0

    void nextTick(() => {
      const scroller = messageScroller.value

      if (!scroller) {
        return
      }

      if (props.searchActiveMessageId) {
        previousScrollHeight = scroller.scrollHeight
        return
      }

      if (shouldPreservePosition) {
        scroller.scrollTop = previousScrollTop + Math.max(0, scroller.scrollHeight - previousScrollHeight)
      } else {
        scroller.scrollTop = scroller.scrollHeight
      }

      previousScrollHeight = scroller.scrollHeight
    })
  },
  { flush: 'post', immediate: true },
)

watch(
  () => ({
    activeMessageId: props.searchActiveMessageId,
    messageIds: props.conversation?.messages.map(messageIdentity) ?? [],
  }),
  async ({ activeMessageId }) => {
    if (!activeMessageId) {
      return
    }

    await nextTick()
    scrollToMessage(activeMessageId)
  },
  { flush: 'post', immediate: true },
)

const emit = defineEmits<{
  closeSearch: []
  closeConversation: []
  openGroupDetails: []
  openSearch: []
  loadOlderMessages: []
  nextSearchResult: []
  previousSearchResult: []
  removeImage: [attachmentId: string]
  selectImages: [images: File[]]
  sendMessage: []
  'update:searchTerm': [searchTerm: string]
  'update:messageDraft': [messageDraft: string]
}>()

const canNavigateSearch = computed(() => props.searchTotalMatches > 1 && props.searchStatus === 'success')
const emptyStateMessage = computed(() => props.realtimeError ?? 'Selecione uma conversa')
const composerError = computed(() => props.attachmentError ?? props.sendError)
// Attachments upload over HTTP, so a pending selection is sendable even while
// the realtime channel is down.
const isSendDisabled = computed(
  () => props.isSendingMessage || (props.attachments.length === 0 && !props.canSendMessage),
)

watch(
  () => props.isSearching,
  async (isSearching) => {
    if (!isSearching) {
      return
    }

    await nextTick()
    searchInput.value?.focus()
  },
)

const searchStatusLabel = computed(() => {
  if (props.searchStatus === 'loading') {
    return 'Buscando...'
  }

  if (props.searchStatus === 'validation' || props.searchStatus === 'error') {
    return props.searchError ?? 'Falha'
  }

  if (props.searchStatus === 'success') {
    if (props.searchTotalMatches === 0) {
      return '0 / 0'
    }

    const total = props.searchTruncated ? `${props.searchTotalMatches}+` : String(props.searchTotalMatches)

    return `${props.searchActivePosition ?? 1} / ${total}`
  }

  return '0 / 0'
})

function openImagePicker(): void {
  imageInput.value?.click()
}

function selectImages(event: Event): void {
  const input = event.target as HTMLInputElement
  const images = Array.from(input.files ?? [])

  if (images.length > 0) {
    emit('selectImages', images)
  }

  // Clearing the input lets the same file be picked again after removal.
  input.value = ''
}

function messageIdentity(message: ChatConversation['messages'][number]): string {
  return message.id ?? message.clientRef ?? `${message.side}:${message.time}:${message.author ?? ''}:${message.text}`
}

function messageKey(message: ChatConversation['messages'][number], index: number): string {
  return message.id ?? message.clientRef ?? `${messageIdentity(message)}:${index}`
}

function scrollToMessage(messageId: string): void {
  const scroller = messageScroller.value

  if (!scroller) {
    return
  }

  const messageElement = Array.from(scroller.querySelectorAll<HTMLElement>('[data-message-id]')).find(
    (element) => element.dataset.messageId === messageId,
  )

  if (typeof messageElement?.scrollIntoView !== 'function') {
    return
  }

  messageElement.scrollIntoView({
    behavior: 'smooth',
    block: 'center',
    inline: 'nearest',
  })
}

function messagesWerePrepended(previousIds: string[], currentIds: string[]): boolean {
  const addedCount = currentIds.length - previousIds.length

  if (addedCount <= 0) {
    return false
  }

  return previousIds.every((id, index) => currentIds[addedCount + index] === id)
}
</script>
