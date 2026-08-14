import { render, screen } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'

import MessageImageAttachment from './MessageImageAttachment.vue'

describe('MessageImageAttachment', () => {
  it('shows a placeholder until the image bytes arrive', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))

    renderAttachment()

    expect(screen.getByRole('status', { name: 'Carregando imagem' })).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('renders the downloaded image once it is cached', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('bytes', { status: 200, headers: { 'Content-Type': 'image/png' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    renderAttachment()
    await flushPromises()

    const image = screen.getByAltText('Imagem da mensagem') as HTMLImageElement
    expect(image.src).toMatch(/^blob:/)
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:4000/api/uploads/image-1')
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer jwt-token' })
  })

  it('reports a failed download instead of a broken image', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))

    renderAttachment()
    await flushPromises()

    expect(screen.getByText('Nao foi possivel carregar a imagem.')).toBeTruthy()
  })

  it('waits for a session before requesting the image', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    renderAttachment({ token: null })
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('status', { name: 'Carregando imagem' })).toBeTruthy()
  })
})

function renderAttachment(props: { token?: string | null } = {}) {
  return render(MessageImageAttachment, {
    props: {
      imageId: 'image-1',
      side: 'in' as const,
      token: props.token === undefined ? 'jwt-token' : props.token,
    },
    global: {
      plugins: [createPinia()],
    },
  })
}
