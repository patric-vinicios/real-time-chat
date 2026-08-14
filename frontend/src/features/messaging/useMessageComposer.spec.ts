import { describe, expect, it, vi } from 'vitest'

import { withSetup } from '@/test/composable'

import { useMessageComposer } from './useMessageComposer'

describe('useMessageComposer', () => {
  it('ignores whitespace-only drafts', async () => {
    const { composer, send } = mountComposer()
    composer.draft.value = '   '

    await composer.submit()

    expect(send).not.toHaveBeenCalled()
    expect(composer.draft.value).toBe('   ')
  })

  it('keeps the draft when the transport rejects the send', async () => {
    const { composer, send } = mountComposer({ send: () => false })
    composer.draft.value = '  Mensagem pendente  '

    await composer.submit()

    expect(send).toHaveBeenCalledWith('Mensagem pendente')
    expect(composer.draft.value).toBe('  Mensagem pendente  ')
  })

  it('clears the draft only after a successful send', async () => {
    const { composer, send } = mountComposer()
    composer.draft.value = '  Mensagem enviada  '

    await composer.submit()

    expect(send).toHaveBeenCalledWith('Mensagem enviada')
    expect(composer.draft.value).toBe('')
  })

  it('attaches every accepted image and keeps the picked order', () => {
    const { composer } = mountComposer()

    composer.addImages([imageFile('primeira.png'), imageFile('segunda.jpg', 'image/jpeg')])

    expect(composer.attachments.value.map((attachment) => attachment.name)).toEqual([
      'primeira.png',
      'segunda.jpg',
    ])
    expect(composer.attachments.value[0].previewUrl).toMatch(/^blob:/)
    expect(composer.attachmentError.value).toBeNull()
  })

  it('rejects unsupported formats and oversized files by name', () => {
    const { composer } = mountComposer()

    composer.addImages([
      imageFile('ok.png'),
      imageFile('documento.pdf', 'application/pdf'),
      imageFile('enorme.png', 'image/png', 5 * 1024 * 1024 + 1),
    ])

    expect(composer.attachments.value.map((attachment) => attachment.name)).toEqual(['ok.png'])
    expect(composer.attachmentError.value).toBe(
      'Nao foi possivel anexar: documento.pdf (formato nao suportado), enorme.png (acima de 5 MB).',
    )
  })

  it('releases the preview of a removed attachment', () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    const { composer } = mountComposer()
    composer.addImages([imageFile('primeira.png'), imageFile('segunda.png')])
    const [removed] = composer.attachments.value

    composer.removeImage(removed.id)

    expect(revokeObjectURL).toHaveBeenCalledWith(removed.previewUrl)
    expect(composer.attachments.value.map((attachment) => attachment.name)).toEqual(['segunda.png'])
  })

  it('sends the attachments with the typed caption and clears both', async () => {
    const { composer, send, sendImages } = mountComposer({ sendImages: () => Promise.resolve(2) })
    composer.draft.value = '  olha isso  '
    composer.addImages([imageFile('primeira.png'), imageFile('segunda.png')])

    await composer.submit()

    expect(sendImages).toHaveBeenCalledWith('olha isso', [
      expect.objectContaining({ name: 'primeira.png' }),
      expect.objectContaining({ name: 'segunda.png' }),
    ])
    expect(send).not.toHaveBeenCalled()
    expect(composer.draft.value).toBe('')
    expect(composer.attachments.value).toEqual([])
  })

  it('keeps only the attachments an interrupted batch never sent', async () => {
    const { composer } = mountComposer({ sendImages: () => Promise.resolve(1) })
    composer.draft.value = 'olha isso'
    composer.addImages([imageFile('primeira.png'), imageFile('segunda.png')])

    await composer.submit()

    expect(composer.attachments.value.map((attachment) => attachment.name)).toEqual(['segunda.png'])
    expect(composer.draft.value).toBe('')
  })

  it('keeps the whole selection when no upload succeeds', async () => {
    const { composer } = mountComposer({ sendImages: () => Promise.resolve(0) })
    composer.draft.value = 'olha isso'
    composer.addImages([imageFile('primeira.png')])

    await composer.submit()

    expect(composer.attachments.value).toHaveLength(1)
    expect(composer.draft.value).toBe('olha isso')
  })

  it('ignores a second submit while the upload is in flight', async () => {
    let resolveUpload: (count: number) => void = () => {}
    const { composer, sendImages } = mountComposer({
      sendImages: () =>
        new Promise<number>((resolve) => {
          resolveUpload = resolve
        }),
    })
    composer.addImages([imageFile('primeira.png')])

    const first = composer.submit()
    await composer.submit()

    expect(composer.isSending.value).toBe(true)
    expect(sendImages).toHaveBeenCalledOnce()

    resolveUpload(1)
    await first

    expect(composer.isSending.value).toBe(false)
  })

  it('releases pending previews when the composer goes away', () => {
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL')
    const { composer, unmount } = mountComposer()
    composer.addImages([imageFile('primeira.png')])
    const [pending] = composer.attachments.value

    unmount()

    expect(revokeObjectURL).toHaveBeenCalledWith(pending.previewUrl)
  })
})

function mountComposer(
  options: {
    send?: (body: string) => boolean
    sendImages?: (body: string, images: File[]) => Promise<number>
  } = {},
) {
  const send = vi.fn(options.send ?? (() => true))
  const sendImages = vi.fn(options.sendImages ?? (() => Promise.resolve(0)))
  const { result, unmount } = withSetup(() => useMessageComposer({ send, sendImages }))

  return { composer: result, send, sendImages, unmount }
}

function imageFile(name: string, type = 'image/png', size = 1024): File {
  const file = new File(['x'], name, { type })

  Object.defineProperty(file, 'size', { value: size })

  return file
}
