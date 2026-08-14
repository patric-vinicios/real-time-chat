import { afterEach, describe, expect, it, vi } from 'vitest'

import { requestBlob, requestJson, setTerminalAuthFailureHandler } from './httpClient'

describe('httpClient', () => {
  afterEach(() => {
    setTerminalAuthFailureHandler(null)
    vi.unstubAllGlobals()
  })

  it('preserves AbortError so cancelled requests stay silent', async () => {
    const abortError = new DOMException('The operation was aborted', 'AbortError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortError))

    await expect(
      requestJson('/conversations/conversation-1/messages', {
        signal: new AbortController().signal,
        decode: (payload) => payload,
      }),
    ).rejects.toBe(abortError)
  })

  it('calls the terminal auth failure handler for authenticated expired sessions', async () => {
    const handler = vi.fn()
    setTerminalAuthFailureHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          errors: {
            code: 'token_expired',
            detail: 'Your session has expired, please log in again',
          },
        }),
      ),
    )

    await expect(
      requestJson('/auth/me', {
        token: 'expired-token',
        decode: (payload) => payload,
      }),
    ).rejects.toMatchObject({ status: 401 })

    expect(handler).toHaveBeenCalledOnce()
  })

  it('does not call the terminal auth failure handler for anonymous unauthorized responses', async () => {
    const handler = vi.fn()
    setTerminalAuthFailureHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          errors: {
            code: 'unauthenticated',
            detail: 'You need to sign in',
          },
        }),
      ),
    )

    await expect(
      requestJson('/auth/login', {
        decode: (payload) => payload,
      }),
    ).rejects.toMatchObject({ status: 401 })

    expect(handler).not.toHaveBeenCalled()
  })

  it('lets the browser define the multipart boundary for form bodies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    const form = new FormData()
    form.append('body', 'olha isso')

    await requestJson('/conversations/conversation-1/messages/upload', {
      method: 'POST',
      token: 'jwt-token',
      body: form,
      decode: (payload) => payload,
    })

    const [, init] = fetchMock.mock.calls[0]
    expect(init.body).toBe(form)
    expect(init.headers).not.toHaveProperty('Content-Type')
  })

  it('reads binary responses behind the authenticated pipeline', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('bytes', {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const blob = await requestBlob('/uploads/image-1', { token: 'jwt-token' })

    expect(blob.type).toBe('image/png')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:4000/api/uploads/image-1',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer jwt-token' }),
      }),
    )
  })

  it('surfaces api errors raised by binary endpoints', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(404, {
          errors: {
            code: 'not_found',
            detail: 'The requested resource was not found',
          },
        }),
      ),
    )

    await expect(requestBlob('/uploads/image-1', { token: 'jwt-token' })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    })
  })
})

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
