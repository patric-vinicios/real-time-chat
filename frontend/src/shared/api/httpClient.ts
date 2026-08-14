import { getApiBaseUrl } from '@/shared/config/apiConfig'

import { ApiError, decodeApiError, invalidResponseError, networkError } from './errors'

interface HttpRequestOptions<T> {
  method?: 'GET' | 'POST' | 'DELETE' | 'PATCH'
  body?: unknown
  token?: string
  signal?: AbortSignal
  decode: (payload: unknown) => T
}

let terminalAuthFailureHandler: (() => void) | null = null

export function setTerminalAuthFailureHandler(handler: (() => void) | null): void {
  terminalAuthFailureHandler = handler
}

export async function requestJson<T>(
  path: string,
  { method = 'GET', body, token, signal, decode }: HttpRequestOptions<T>,
): Promise<T> {
  const response = await sendRequest(path, { method, body, token, signal })

  if (!response.ok) {
    throw await apiErrorFrom(response, token)
  }

  try {
    return decode(await readJson(response))
  } catch {
    throw invalidResponseError()
  }
}

/**
 * Fetches a binary resource behind the authenticated pipeline, which a plain
 * `<img src>` cannot reach because it carries no bearer token.
 */
export async function requestBlob(
  path: string,
  { token, signal }: { token?: string; signal?: AbortSignal } = {},
): Promise<Blob> {
  const response = await sendRequest(path, { method: 'GET', token, signal })

  if (!response.ok) {
    throw await apiErrorFrom(response, token)
  }

  try {
    return await response.blob()
  } catch {
    throw invalidResponseError()
  }
}

async function sendRequest(
  path: string,
  { method, body, token, signal }: { method: string; body?: unknown; token?: string; signal?: AbortSignal },
): Promise<Response> {
  try {
    return await fetch(`${getApiBaseUrl()}${path}`, {
      method,
      signal,
      headers: buildHeaders(body, token),
      body: serializeBody(body),
    })
  } catch (error) {
    if (isAbortError(error)) {
      throw error
    }

    throw networkError()
  }
}

async function apiErrorFrom(response: Response, token: string | undefined): Promise<ApiError> {
  const apiError = decodeApiError(await readJson(response))

  if (token && response.status === 401 && (apiError?.code === 'token_expired' || apiError?.code === 'unauthenticated')) {
    terminalAuthFailureHandler?.()
  }

  return new ApiError(
    apiError ?? { code: 'invalid_response', detail: 'A resposta de erro do servidor e invalida.' },
    response.status,
  )
}

function serializeBody(body: unknown): BodyInit | undefined {
  if (body === undefined) {
    return undefined
  }

  return body instanceof FormData ? body : JSON.stringify(body)
}

function buildHeaders(body: unknown, token: string | undefined): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }

  // A form body is left untyped so the browser can append its own boundary.
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  return headers
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return null
  }

  try {
    return await response.json()
  } catch {
    return null
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}
