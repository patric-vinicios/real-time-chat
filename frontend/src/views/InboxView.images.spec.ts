import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  authenticate,
  defaultAnaInboxSummary,
  mockAuthenticatedFetch,
  realtimeMessageResponse,
  renderInbox,
  resetInboxHarness,
} from './inbox/inboxTestHarness'

describe('Inbox image attachments', () => {
  beforeEach(resetInboxHarness)

  it('sends the selected images with the typed caption and shows them in the thread', async () => {
    const user = userEvent.setup()
    const fetchMock = await renderAuthenticatedInbox({
      uploadedMessages: [
        realtimeMessageResponse({
          id: 'message-image-1',
          body: 'olha isso',
          senderId: 'user-current',
          senderName: 'Patric',
          imageId: 'image-1',
        }),
        realtimeMessageResponse({
          id: 'message-image-2',
          body: null,
          senderId: 'user-current',
          senderName: 'Patric',
          imageId: 'image-2',
        }),
      ],
    })

    await user.upload(screen.getByLabelText('Selecionar imagens'), [
      imageFile('primeira.png'),
      imageFile('segunda.png'),
    ])

    expect(screen.getByAltText('primeira.png')).toBeTruthy()
    expect(screen.getByAltText('segunda.png')).toBeTruthy()

    const messageInput = screen.getByLabelText(/^mensagem$/i) as HTMLTextAreaElement
    await user.type(messageInput, 'olha isso')
    await user.click(screen.getByRole('button', { name: /enviar mensagem/i }))

    await waitFor(() => expect(screen.getAllByAltText('Imagem da mensagem')).toHaveLength(2))

    const uploads = uploadCalls(fetchMock)
    expect(uploads).toHaveLength(2)
    expect(String(uploads[0][0])).toBe('http://localhost:4000/api/conversations/ana/messages/upload')
    expect((uploads[0][1]?.body as FormData).get('body')).toBe('olha isso')
    expect((uploads[0][1]?.body as FormData).get('image')).toMatchObject({ name: 'primeira.png' })
    expect((uploads[1][1]?.body as FormData).has('body')).toBe(false)

    expect(messageInput.value).toBe('')
    expect(screen.queryByAltText('primeira.png')).toBeNull()
    expect(screen.getByText('olha isso')).toBeTruthy()
  })

  it('keeps the selection when the upload is refused', async () => {
    const user = userEvent.setup()
    await renderAuthenticatedInbox({ uploadedMessages: [] })

    await user.upload(screen.getByLabelText('Selecionar imagens'), [imageFile('primeira.png')])
    await user.click(screen.getByRole('button', { name: /enviar mensagem/i }))

    await waitFor(() => expect(screen.getByAltText('primeira.png')).toBeTruthy())
    expect(screen.queryByAltText('Imagem da mensagem')).toBeNull()
  })

  it('refuses a file the server would reject before any upload starts', async () => {
    const user = userEvent.setup()
    const fetchMock = await renderAuthenticatedInbox()

    await user.upload(screen.getByLabelText('Selecionar imagens'), oversizedImageFile('enorme.png'))

    expect(screen.getByRole('alert').textContent).toContain('enorme.png (acima de 5 MB)')
    expect(screen.queryByAltText('enorme.png')).toBeNull()
    expect(uploadCalls(fetchMock)).toHaveLength(0)
  })
})

async function renderAuthenticatedInbox(options: { uploadedMessages?: unknown[] } = {}) {
  const fetchMock = mockAuthenticatedFetch({
    conversations: [defaultAnaInboxSummary()],
    uploadedMessages: options.uploadedMessages,
  })
  const { pinia } = await renderInbox()

  vi.stubGlobal('fetch', fetchMock)
  authenticate(pinia)

  // The history request only happens once the loaded inbox selects a real
  // conversation, which is what replaces the signed-out placeholder list.
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/conversations/ana/messages?')),
    ).toBe(true),
  )

  return fetchMock
}

function uploadCalls(fetchMock: ReturnType<typeof mockAuthenticatedFetch>) {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/messages/upload'))
}

function imageFile(name: string): File {
  return new File(['bytes'], name, { type: 'image/png' })
}

function oversizedImageFile(name: string): File {
  const file = imageFile(name)

  Object.defineProperty(file, 'size', { value: 5 * 1024 * 1024 + 1 })

  return file
}
