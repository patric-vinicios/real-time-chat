import { onScopeDispose, ref, shallowRef } from 'vue'

export interface MessageAttachment {
  id: string
  file: File
  name: string
  previewUrl: string
}

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface UseMessageComposerOptions {
  send: (body: string) => boolean
  /** Answers how many attachments reached the server, so an interrupted batch
   * leaves only the unsent images in the composer. */
  sendImages: (body: string, images: File[]) => Promise<number>
}

export function useMessageComposer({ send, sendImages }: UseMessageComposerOptions) {
  const draft = shallowRef('')
  const attachments = ref<MessageAttachment[]>([])
  const attachmentError = shallowRef<string | null>(null)
  const isSending = shallowRef(false)

  onScopeDispose(() => {
    releaseAttachments(attachments.value)
  })

  function addImages(files: readonly File[]): void {
    const accepted: MessageAttachment[] = []
    const rejected: string[] = []

    for (const file of files) {
      if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
        rejected.push(`${file.name} (formato nao suportado)`)
        continue
      }

      if (file.size > MAX_IMAGE_BYTES) {
        rejected.push(`${file.name} (acima de 5 MB)`)
        continue
      }

      accepted.push({
        id: crypto.randomUUID(),
        file,
        name: file.name,
        previewUrl: URL.createObjectURL(file),
      })
    }

    attachments.value = [...attachments.value, ...accepted]
    attachmentError.value = rejected.length > 0 ? `Nao foi possivel anexar: ${rejected.join(', ')}.` : null
  }

  function removeImage(attachmentId: string): void {
    const removed = attachments.value.filter((attachment) => attachment.id === attachmentId)

    releaseAttachments(removed)
    attachments.value = attachments.value.filter((attachment) => attachment.id !== attachmentId)
  }

  async function submit(): Promise<void> {
    if (isSending.value) {
      return
    }

    const body = draft.value.trim()
    const pending = attachments.value

    if (pending.length === 0) {
      if (body && send(body)) {
        draft.value = ''
      }

      return
    }

    isSending.value = true

    try {
      const sentCount = await sendImages(body, pending.map((attachment) => attachment.file))

      if (sentCount === 0) {
        return
      }

      // The caption travels with the first image.
      draft.value = ''
      discard(pending.slice(0, sentCount))
    } finally {
      isSending.value = false
    }
  }

  function discard(sent: readonly MessageAttachment[]): void {
    const sentIds = new Set(sent.map((attachment) => attachment.id))

    releaseAttachments(sent)
    attachments.value = attachments.value.filter((attachment) => !sentIds.has(attachment.id))
  }

  return {
    attachmentError,
    attachments,
    addImages,
    draft,
    isSending,
    removeImage,
    submit,
  }
}

function releaseAttachments(attachments: readonly MessageAttachment[]): void {
  for (const attachment of attachments) {
    URL.revokeObjectURL(attachment.previewUrl)
  }
}
