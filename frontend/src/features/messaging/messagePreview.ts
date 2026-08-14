/** Names the attachment when an image message carries no text. */
export function messagePreviewText(body: string, imageId: string | null | undefined): string {
  if (body) {
    return body
  }

  return imageId ? 'Imagem' : body
}
