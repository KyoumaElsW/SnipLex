import type {
  AiProviderProtocol,
  CapturedImage,
  ProxyConfig,
  SnipErrorInfo
} from '@shared/types'
import type { HttpRequestOptions, HttpTransportPort } from '@main/ports/http-transport'

export interface ResolvedModelPreset {
  id: string
  name: string
  protocol: AiProviderProtocol
  baseUrl: string
  model: string
  apiKey: string
}

export interface AiStreamRequest {
  preset: ResolvedModelPreset
  proxy: ProxyConfig
  systemPrompt: string
  userPrompt: string
  image?: CapturedImage
  timeoutMs?: number
  signal?: AbortSignal
}

export class AiGatewayError extends Error {
  readonly info: SnipErrorInfo

  constructor(info: SnipErrorInfo) {
    super(info.message)
    this.name = 'AiGatewayError'
    this.info = info
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

function buildGeminiUrl(baseUrl: string, model: string): string {
  const clean = stripTrailingSlash(baseUrl)
  if (clean.includes(':streamGenerateContent')) {
    return clean.includes('alt=sse') ? clean : `${clean}${clean.includes('?') ? '&' : '?'}alt=sse`
  }
  const withVersion = clean.endsWith('/v1beta') || clean.endsWith('/v1') ? clean : `${clean}/v1beta`
  return `${withVersion}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
}

function buildOpenAiUrl(baseUrl: string): string {
  const clean = stripTrailingSlash(baseUrl)
  if (clean.endsWith('/chat/completions')) return clean
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`
  return `${clean}/v1/chat/completions`
}

function buildClaudeUrl(baseUrl: string): string {
  const clean = stripTrailingSlash(baseUrl)
  if (clean.endsWith('/messages')) return clean
  if (clean.endsWith('/v1')) return `${clean}/messages`
  return `${clean}/v1/messages`
}

function buildProtocolRequest(req: AiStreamRequest): HttpRequestOptions {
  const imageBase64 = req.image ? Buffer.from(req.image.bytes).toString('base64') : null
  const mimeType = req.image?.mimeType ?? 'image/png'

  if (req.preset.protocol === 'gemini') {
    const parts: Array<Record<string, unknown>> = [{ text: req.userPrompt }]
    if (imageBase64) {
      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageBase64
        }
      })
    }

    return {
      url: buildGeminiUrl(req.preset.baseUrl, req.preset.model),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': req.preset.apiKey
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: req.systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts
          }
        ]
      }),
      proxy: req.proxy,
      timeoutMs: req.timeoutMs ?? 60_000,
      signal: req.signal
    }
  }

  if (req.preset.protocol === 'claude') {
    const content: Array<Record<string, unknown>> = []
    if (imageBase64) {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: mimeType,
          data: imageBase64
        }
      })
    }
    content.push({ type: 'text', text: req.userPrompt })

    return {
      url: buildClaudeUrl(req.preset.baseUrl),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': req.preset.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: req.preset.model,
        max_tokens: 16384,
        stream: true,
        system: req.systemPrompt,
        messages: [{ role: 'user', content }]
      }),
      proxy: req.proxy,
      timeoutMs: req.timeoutMs ?? 60_000,
      signal: req.signal
    }
  }

  // OpenAI-compatible protocol
  const userContent: Array<Record<string, unknown>> | string = imageBase64
    ? [
        { type: 'text', text: req.userPrompt },
        {
          type: 'image_url',
          image_url: {
            url: `data:${mimeType};base64,${imageBase64}`
          }
        }
      ]
    : req.userPrompt

  return {
    url: buildOpenAiUrl(req.preset.baseUrl),
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${req.preset.apiKey}`
    },
    body: JSON.stringify({
      model: req.preset.model,
      stream: true,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: userContent }
      ]
    }),
    proxy: req.proxy,
    timeoutMs: req.timeoutMs ?? 60_000,
    signal: req.signal
  }
}

function extractTextDeltaFromSseData(protocol: AiProviderProtocol, dataPayload: string): string {
  const trimmed = dataPayload.trim()
  if (!trimmed || trimmed === '[DONE]') return ''

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    return ''
  }

  if (protocol === 'gemini') {
    const candidates = parsed.candidates as Array<Record<string, unknown>> | undefined
    const content = candidates?.[0]?.content as Record<string, unknown> | undefined
    const parts = content?.parts as Array<Record<string, unknown>> | undefined
    if (!parts) return ''
    return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('')
  }

  if (protocol === 'claude') {
    if (parsed.type === 'content_block_delta') {
      const delta = parsed.delta as Record<string, unknown> | undefined
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
        return delta.text
      }
    }
    return ''
  }

  // openai-compatible
  const choices = parsed.choices as Array<Record<string, unknown>> | undefined
  const delta = choices?.[0]?.delta as Record<string, unknown> | undefined
  if (typeof delta?.content === 'string') {
    return delta.content
  }
  return ''
}

async function* iterateSseDataLines(chunks: AsyncIterable<string>): AsyncIterable<string> {
  let buffer = ''
  for await (const chunk of chunks) {
    buffer += chunk
    let lineBreakIndex: number
    while ((lineBreakIndex = buffer.indexOf('\n')) !== -1) {
      const rawLine = buffer.slice(0, lineBreakIndex).replace(/\r$/, '')
      buffer = buffer.slice(lineBreakIndex + 1)
      if (rawLine.startsWith('data:')) {
        yield rawLine.slice(5).trim()
      }
    }
  }
  const trailing = buffer.replace(/\r$/, '')
  if (trailing.startsWith('data:')) {
    yield trailing.slice(5).trim()
  }
}

export function mapHttpStatusToError(status: number, bodyText: string): SnipErrorInfo {
  const detail = bodyText.trim().slice(0, 200)
  if (status === 401 || status === 403) {
    return {
      code: 'UNAUTHORIZED',
      message: `API Key 无效或无权限（HTTP ${status}）${detail ? `：${detail}` : ''}`,
      retryable: false,
      openSettingsRecommended: true
    }
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: `模型请求频率受限或额度不足（HTTP 429）${detail ? `：${detail}` : ''}`,
      retryable: true,
      openSettingsRecommended: true
    }
  }
  return {
    code: 'NETWORK_ERROR',
    message: `模型服务返回异常状态码 HTTP ${status}${detail ? `：${detail}` : ''}`,
    retryable: status >= 500
  }
}

export function mapTransportExceptionToError(error: unknown): SnipErrorInfo {
  if (error instanceof AiGatewayError) {
    return error.info
  }
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()

  if (lower.includes('proxy') || lower.includes('socks') || lower.includes('econnrefused 127.0.0.1')) {
    return {
      code: 'PROXY_ERROR',
      message: `代理连接失败，请检查代理地址与端口配置：${message}`,
      retryable: true,
      openSettingsRecommended: true
    }
  }
  if (lower.includes('timeout') || lower.includes('abort')) {
    return {
      code: 'TIMEOUT',
      message: `模型响应超时，请稍后重试或检查网络代理：${message}`,
      retryable: true
    }
  }
  return {
    code: 'NETWORK_ERROR',
    message: `网络请求失败：${message}`,
    retryable: true
  }
}

export class AiProviderGateway {
  private readonly transport: HttpTransportPort

  constructor(transport: HttpTransportPort) {
    this.transport = transport
  }

  async *streamText(req: AiStreamRequest): AsyncIterable<string> {
    const httpReq = buildProtocolRequest(req)

    let response
    try {
      response = await this.transport.requestStream(httpReq)
    } catch (error) {
      throw new AiGatewayError(mapTransportExceptionToError(error))
    }

    if (response.status < 200 || response.status >= 300) {
      let bodyText = ''
      try {
        for await (const chunk of response.chunks) {
          bodyText += chunk
          if (bodyText.length > 1000) break
        }
      } catch {
        // ignore body read error
      }
      throw new AiGatewayError(mapHttpStatusToError(response.status, bodyText))
    }

    try {
      for await (const sseData of iterateSseDataLines(response.chunks)) {
        const delta = extractTextDeltaFromSseData(req.preset.protocol, sseData)
        if (delta) {
          yield delta
        }
      }
    } catch (error) {
      throw new AiGatewayError({
        code: 'STREAM_INTERRUPTED',
        message: `流式响应意外中断：${error instanceof Error ? error.message : String(error)}`,
        retryable: true
      })
    }
  }

  async collectText(req: AiStreamRequest): Promise<string> {
    let full = ''
    for await (const delta of this.streamText(req)) {
      full += delta
    }
    return full
  }

  async testPresetConnection(
    preset: ResolvedModelPreset,
    proxy: ProxyConfig
  ): Promise<{ ok: boolean; latencyMs: number; message: string; errorCode?: SnipErrorInfo['code'] }> {
    const startedAt = Date.now()
    try {
      const text = await this.collectText({
        preset,
        proxy,
        systemPrompt: 'Reply with OK only.',
        userPrompt: 'Ping',
        timeoutMs: 15_000
      })
      const latencyMs = Date.now() - startedAt
      if (!text.trim()) {
        return {
          ok: false,
          latencyMs,
          message: '服务返回了空响应或非有效模型流，请检查 Base URL、接口协议与代理配置。',
          errorCode: 'NETWORK_ERROR'
        }
      }
      return {
        ok: true,
        latencyMs,
        message: `连接成功（${latencyMs}ms）`
      }
    } catch (error) {
      const info = mapTransportExceptionToError(error)
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        message: info.message,
        errorCode: info.code
      }
    }
  }
}
