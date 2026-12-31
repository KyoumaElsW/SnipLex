import type {
  HttpRequestOptions,
  HttpStreamResponse,
  HttpTransportPort
} from '@main/ports/http-transport'

export interface ScriptedHttpResponse {
  status: number
  headers?: Record<string, string>
  chunks: string[]
  errorAfterChunkIndex?: number
  errorToThrow?: Error
}

async function* createScriptedChunks(spec: ScriptedHttpResponse): AsyncIterable<string> {
  for (let i = 0; i < spec.chunks.length; i++) {
    yield spec.chunks[i]
    if (spec.errorAfterChunkIndex === i) {
      throw spec.errorToThrow ?? new Error('Simulated stream interruption')
    }
  }
}

export class FakeHttpTransport implements HttpTransportPort {
  readonly requests: HttpRequestOptions[] = []
  private readonly queue: Array<ScriptedHttpResponse | Error> = []

  enqueueResponse(response: ScriptedHttpResponse): void {
    this.queue.push(response)
  }

  enqueueError(error: Error): void {
    this.queue.push(error)
  }

  async requestStream(options: HttpRequestOptions): Promise<HttpStreamResponse> {
    this.requests.push(options)
    const next = this.queue.shift()
    if (!next) {
      throw new Error(`FakeHttpTransport queue exhausted for ${options.method} ${options.url}`)
    }
    if (next instanceof Error) {
      throw next
    }
    return {
      status: next.status,
      headers: next.headers ?? { 'content-type': 'text/event-stream' },
      chunks: createScriptedChunks(next)
    }
  }
}
