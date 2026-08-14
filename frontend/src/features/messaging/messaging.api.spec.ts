import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchMessageImage, listMessages, uploadMessageImage } from './messaging.api'

describe('messaging.api', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads conversation history through the documented endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        messages: [
          messageResponse({
            id: 'message-1',
            body: 'bom dia',
            insertedAt: '2026-07-22T13:48:17.123456Z',
          }),
        ],
        next_cursor: 'older-cursor',
        has_more: true,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(listMessages('conversation-1', 'jwt-token', { before: 'cursor atual', limit: 30 })).resolves.toEqual({
      messages: [
        {
          id: 'message-1',
          conversationId: 'conversation-1',
          body: 'bom dia',
          imageId: null,
          insertedAt: '2026-07-22T13:48:17.123456Z',
          sender: {
            id: 'user-ana',
            username: 'anabeatriz',
            name: 'Ana Beatriz',
            lastSeenAt: null,
            online: false,
          },
        },
      ],
      nextCursor: 'older-cursor',
      hasMore: true,
    })

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:4000/api/conversations/conversation-1/messages?limit=30&before=cursor+atual',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer jwt-token',
        }),
      }),
    )
  })

  it('preserves message history error codes for UI decisions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(400, {
          errors: {
            code: 'invalid_cursor',
            detail: 'The pagination cursor is invalid',
          },
        }),
      ),
    )

    await expect(listMessages('conversation-1', 'jwt-token', { before: 'tampered' })).rejects.toMatchObject({
      code: 'invalid_cursor',
      status: 400,
      message: 'O cursor de paginação é inválido.',
    })
  })

  it('rejects invalid response payloads at the transport boundary', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          messages: [{ id: 'message-1' }],
          next_cursor: null,
          has_more: false,
        }),
      ),
    )

    await expect(listMessages('conversation-1', 'jwt-token')).rejects.toMatchObject({
      code: 'invalid_response',
    })
  })

  it('uploads an image with its caption as a single multipart message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(201, {
        message: {
          ...messageResponse({ id: 'message-1', body: 'olha isso', insertedAt: '2026-07-22T13:48:17.123456Z' }),
          image_id: 'image-1',
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const image = new File(['bytes'], 'foto.png', { type: 'image/png' })

    await expect(
      uploadMessageImage('conversation-1', 'jwt-token', { image, body: 'olha isso' }),
    ).resolves.toMatchObject({
      id: 'message-1',
      body: 'olha isso',
      imageId: 'image-1',
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:4000/api/conversations/conversation-1/messages/upload')
    expect(init.method).toBe('POST')
    expect(init.body.get('image')).toBe(image)
    expect(init.body.get('body')).toBe('olha isso')
  })

  it('omits an empty caption so the server receives an image-only message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(201, {
        message: {
          ...messageResponse({ id: 'message-2', body: 'ignorado', insertedAt: '2026-07-22T13:48:17.123456Z' }),
          body: null,
          image_id: 'image-2',
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      uploadMessageImage('conversation-1', 'jwt-token', {
        image: new File(['bytes'], 'foto.png', { type: 'image/png' }),
        body: '',
      }),
    ).resolves.toMatchObject({ body: '', imageId: 'image-2' })

    expect(fetchMock.mock.calls[0][1].body.has('body')).toBe(false)
  })

  it('fetches image bytes through the authenticated upload endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('bytes', { status: 200, headers: { 'Content-Type': 'image/png' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const blob = await fetchMessageImage('image-1', 'jwt-token')

    expect(blob.type).toBe('image/png')
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:4000/api/uploads/image-1')
  })
})

function messageResponse(options: { id: string; body: string; insertedAt: string }) {
  return {
    id: options.id,
    conversation_id: 'conversation-1',
    body: options.body,
    inserted_at: options.insertedAt,
    sender: {
      id: 'user-ana',
      username: 'anabeatriz',
      name: 'Ana Beatriz',
      last_seen_at: null,
    },
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
