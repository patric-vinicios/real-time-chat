import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useMessageImagesStore } from './messaging.images.store'

describe('message images store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('downloads image bytes once and keeps the object url cached', async () => {
    const fetchMock = vi.fn().mockResolvedValue(imageResponse())
    vi.stubGlobal('fetch', fetchMock)
    const store = useMessageImagesStore()

    await store.load('image-1', 'jwt-token')
    await store.load('image-1', 'jwt-token')

    expect(store.entries['image-1'].status).toBe('ready')
    expect(store.entries['image-1'].url).toMatch(/^blob:/)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('marks the image as failed when the download is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            errors: { code: 'not_found', detail: 'The requested resource was not found' },
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    const store = useMessageImagesStore()

    await store.load('image-1', 'jwt-token')

    expect(store.entries['image-1']).toEqual({ status: 'error', url: null })
  })

  it('releases every downloaded object url when the session ends', async () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(imageResponse()))
    const store = useMessageImagesStore()

    await store.load('image-1', 'jwt-token')
    const { url } = store.entries['image-1']
    store.reset()

    expect(revokeObjectURL).toHaveBeenCalledWith(url)
    expect(store.entries).toEqual({})
  })

  it('has no url to release for an image that never downloaded', async () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const store = useMessageImagesStore()

    await store.load('image-1', 'jwt-token')
    store.reset()

    expect(revokeObjectURL).not.toHaveBeenCalled()
    expect(store.entries).toEqual({})
  })
})

function imageResponse(): Response {
  return new Response('bytes', { status: 200, headers: { 'Content-Type': 'image/png' } })
}
