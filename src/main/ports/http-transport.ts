import type { ProxyConfig } from '@shared/types'

export interface HttpRequestOptions {
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
  proxy: ProxyConfig
  timeoutMs?: number
  signal?: AbortSignal
}

export interface HttpStreamResponse {
  status: number
  headers: Record<string, string>
  /** Async iterable of UTF-8 text chunks for SSE or JSON responses */
  chunks: AsyncIterable<string>
}

/**
 * Testing Seam #1b — Outbound HTTP / SSE Transport Port
 *
 * All multimodal AI requests, SVG generation requests, and connection tests
 * pass through this thin boundary so tests can inject deterministic SSE
 * streams, mid-stream disconnects, 401/429 errors, and verify proxy routing.
 */
export interface HttpTransportPort {
  requestStream(options: HttpRequestOptions): Promise<HttpStreamResponse>
}
