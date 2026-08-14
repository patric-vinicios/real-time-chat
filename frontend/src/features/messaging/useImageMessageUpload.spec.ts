import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useMessagingStore } from './messaging.store'
import { useImageMessageUpload } from './useImageMessageUpload'

describe('useImageMessageUpload', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('uploads one message per image and places them in the thread', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(uploadedMessage('message-1', 'olha isso', 'image-1'))
      .mockResolvedValueOnce(uploadedMessage('message-2', null, 'image-2'))
    vi.stubGlobal('fetch', fetchMock)
    const upload = useImageMessageUpload(options())

    const sentCount = await upload.send('olha isso', [imageFile('a.png'), imageFile('b.png')])

    expect(sentCount).toBe(2)
    expect(upload.error.value).toBeNull()

    const [firstCall, secondCall] = fetchMock.mock.calls
    expect(firstCall[0]).toBe(
      'http://localhost:4000/api/conversations/conversation-1/messages/upload',
    )
    expect(firstCall[1].body.get('body')).toBe('olha isso')
    expect(secondCall[1].body.has('body')).toBe(false)

    const store = useMessagingStore()
    expect(store.conversations['conversation-1'].messages.map((message) => message.id)).toEqual([
      'message-1',
      'message-2',
    ])
  })

  it('reports the failure and how many images had already been sent', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(uploadedMessage('message-1', 'olha isso', 'image-1'))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              errors: { code: 'validation_error', detail: 'The request could not be processed' },
            }),
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
    )
    const upload = useImageMessageUpload(options())

    const sentCount = await upload.send('olha isso', [imageFile('a.png'), imageFile('b.png')])

    expect(sentCount).toBe(1)
    expect(upload.error.value).toBe('A solicitação não pôde ser processada.')
  })

  it('sends nothing without a session, a conversation or an image', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      useImageMessageUpload({ ...options(), token: ref(null) }).send('', [imageFile('a.png')]),
    ).resolves.toBe(0)
    await expect(
      useImageMessageUpload({ ...options(), conversationId: ref(null) }).send('', [imageFile('a.png')]),
    ).resolves.toBe(0)
    await expect(
      useImageMessageUpload({ ...options(), userId: ref(null) }).send('', [imageFile('a.png')]),
    ).resolves.toBe(0)
    await expect(useImageMessageUpload(options()).send('', [])).resolves.toBe(0)

    expect(fetchMock).not.toHaveBeenCalled()
  })
})

function options() {
  return {
    token: ref<string | null>('jwt-token'),
    userId: ref<string | null>('user-current'),
    conversationId: ref<string | null>('conversation-1'),
  }
}

function uploadedMessage(id: string, body: string | null, imageId: string): Response {
  return new Response(
    JSON.stringify({
      message: {
        id,
        conversation_id: 'conversation-1',
        body,
        image_id: imageId,
        inserted_at: '2026-07-22T13:48:17.123456Z',
        sender: {
          id: 'user-current',
          username: 'patric',
          name: 'Patric',
          last_seen_at: null,
        },
      },
    }),
    { status: 201, headers: { 'Content-Type': 'application/json' } },
  )
}

function imageFile(name: string): File {
  return new File(['x'], name, { type: 'image/png' })
}
