import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import type {
  HttpRequestOptions,
  HttpStreamResponse,
  HttpTransportPort
} from '@main/ports/http-transport'

export interface NodeHttpTransportOptions {
  resolveSystemProxy?: (targetUrl: string) => Promise<string | null>
}

function parseSystemProxyString(proxyResult: string | null): string | null {
  if (!proxyResult) return null
  // Electron session.resolveProxy returns e.g. "PROXY 127.0.0.1:7890; DIRECT" or "SOCKS5 127.0.0.1:1080"
  const directives = proxyResult.split(';').map((part) => part.trim())
  for (const directive of directives) {
    if (!directive || directive.toUpperCase() === 'DIRECT') continue
    const [schemeRaw, hostPort] = directive.split(/\s+/)
    if (!hostPort) continue
    const scheme = schemeRaw.toUpperCase()
    if (scheme === 'PROXY' || scheme === 'HTTP') return `http://${hostPort}`
    if (scheme === 'HTTPS') return `https://${hostPort}`
    if (scheme === 'SOCKS5' || scheme === 'SOCKS') return `socks5://${hostPort}`
  }
  return null
}

function connectHttpTunnel(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  timeoutMs: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80)
    const headers: Record<string, string> = {
      Host: `${targetHost}:${targetPort}`
    }
    if (proxyUrl.username || proxyUrl.password) {
      const credentials = Buffer.from(
        `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
      ).toString('base64')
      headers['Proxy-Authorization'] = `Basic ${credentials}`
    }

    const req = (proxyUrl.protocol === 'https:' ? https : http).request({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: timeoutMs
    })

    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy()
        reject(new Error(`HTTP proxy CONNECT rejected with status ${res.statusCode}`))
        return
      }
      resolve(socket)
    })

    req.on('timeout', () => {
      req.destroy(new Error('HTTP proxy connection timeout'))
    })
    req.on('error', (err) => {
      reject(new Error(`HTTP proxy error: ${err.message}`))
    })
    req.end()
  })
}

function connectSocks5Tunnel(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  timeoutMs: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxyUrl.port) || 1080
    const socket = net.connect({ host: proxyUrl.hostname, port: proxyPort })
    socket.setTimeout(timeoutMs)

    const hasAuth = Boolean(proxyUrl.username || proxyUrl.password)
    let stage: 'greeting' | 'auth' | 'connect' = 'greeting'
    let buffer = Buffer.alloc(0)

    const fail = (message: string) => {
      socket.destroy()
      reject(new Error(`SOCKS5 proxy error: ${message}`))
    }

    const sendConnectRequest = () => {
      stage = 'connect'
      const hostBytes = Buffer.from(targetHost, 'utf8')
      const req = Buffer.alloc(7 + hostBytes.length)
      req[0] = 0x05 // VER
      req[1] = 0x01 // CMD = CONNECT
      req[2] = 0x00 // RSV
      req[3] = 0x03 // ATYP = DOMAINNAME
      req[4] = hostBytes.length
      hostBytes.copy(req, 5)
      req.writeUInt16BE(targetPort, 5 + hostBytes.length)
      socket.write(req)
    }

    socket.on('timeout', () => fail('connection timeout'))
    socket.on('error', (err) => fail(err.message))

    socket.on('connect', () => {
      const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00])
      socket.write(greeting)
    })

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])

      if (stage === 'greeting' && buffer.length >= 2) {
        const method = buffer[1]
        buffer = buffer.subarray(2)
        if (method === 0x00) {
          sendConnectRequest()
        } else if (method === 0x02 && hasAuth) {
          stage = 'auth'
          const user = Buffer.from(decodeURIComponent(proxyUrl.username), 'utf8')
          const pass = Buffer.from(decodeURIComponent(proxyUrl.password), 'utf8')
          const authPacket = Buffer.concat([
            Buffer.from([0x01, user.length]),
            user,
            Buffer.from([pass.length]),
            pass
          ])
          socket.write(authPacket)
        } else {
          fail(`unsupported SOCKS5 auth method ${method}`)
        }
        return
      }

      if (stage === 'auth' && buffer.length >= 2) {
        const status = buffer[1]
        buffer = buffer.subarray(2)
        if (status !== 0x00) {
          fail('SOCKS5 authentication failed')
          return
        }
        sendConnectRequest()
        return
      }

      if (stage === 'connect' && buffer.length >= 4) {
        const replyCode = buffer[1]
        const atyp = buffer[3]
        let expectedLength = 10
        if (atyp === 0x03) {
          if (buffer.length < 5) return
          expectedLength = 7 + buffer[4]
        } else if (atyp === 0x04) {
          expectedLength = 22
        }
        if (buffer.length < expectedLength) return

        if (replyCode !== 0x00) {
          fail(`SOCKS5 connect rejected with code ${replyCode}`)
          return
        }

        socket.removeAllListeners('data')
        socket.removeAllListeners('error')
        socket.removeAllListeners('timeout')
        resolve(socket)
      }
    })
  })
}

async function* readIncomingMessageChunks(res: http.IncomingMessage): AsyncIterable<string> {
  const decoder = new TextDecoder()
  for await (const chunk of res) {
    if (typeof chunk === 'string') {
      yield chunk
    } else {
      yield decoder.decode(chunk as Uint8Array, { stream: true })
    }
  }
  const trailing = decoder.decode()
  if (trailing) yield trailing
}

function executeNodeRequest(
  targetUrl: URL,
  options: HttpRequestOptions,
  proxyUrlStr: string | null
): Promise<HttpStreamResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:'
    const targetPort = Number(targetUrl.port) || (isHttps ? 443 : 80)
    const timeoutMs = options.timeoutMs ?? 60_000

    const startRequest = async () => {
      let agent: http.Agent | https.Agent | undefined
      let requestHost = targetUrl.hostname
      let requestPort = targetPort
      let requestPath = `${targetUrl.pathname}${targetUrl.search}`
      const requestHeaders: Record<string, string> = { ...options.headers }
      let useHttpsModule = isHttps

      if (proxyUrlStr) {
        const proxyUrl = new URL(proxyUrlStr)
        if (proxyUrl.protocol === 'socks5:' || proxyUrl.protocol === 'socks:') {
          const tunnelSocket = await connectSocks5Tunnel(
            proxyUrl,
            targetUrl.hostname,
            targetPort,
            timeoutMs
          )
          const transportSocket = isHttps
            ? tls.connect({ socket: tunnelSocket, servername: targetUrl.hostname })
            : tunnelSocket

          agent = new (isHttps ? https.Agent : http.Agent)({ keepAlive: false })
          ;(agent as unknown as { createConnection: () => net.Socket }).createConnection = () =>
            transportSocket
        } else if (isHttps) {
          const tunnelSocket = await connectHttpTunnel(
            proxyUrl,
            targetUrl.hostname,
            targetPort,
            timeoutMs
          )
          const tlsSocket = tls.connect({ socket: tunnelSocket, servername: targetUrl.hostname })
          agent = new https.Agent({ keepAlive: false })
          ;(agent as unknown as { createConnection: () => net.Socket }).createConnection = () =>
            tlsSocket
        } else {
          // Plain HTTP over HTTP proxy uses absolute URI form
          useHttpsModule = proxyUrl.protocol === 'https:'
          requestHost = proxyUrl.hostname
          requestPort = Number(proxyUrl.port) || (useHttpsModule ? 443 : 80)
          requestPath = targetUrl.toString()
          if (proxyUrl.username || proxyUrl.password) {
            const credentials = Buffer.from(
              `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
            ).toString('base64')
            requestHeaders['Proxy-Authorization'] = `Basic ${credentials}`
          }
        }
      }

      const client = useHttpsModule ? https : http
      const req = client.request(
        {
          host: requestHost,
          port: requestPort,
          path: requestPath,
          method: options.method,
          headers: requestHeaders,
          agent,
          timeout: timeoutMs
        },
        (res) => {
          const headers: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') headers[k.toLowerCase()] = v
            else if (Array.isArray(v)) headers[k.toLowerCase()] = v.join(', ')
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            chunks: readIncomingMessageChunks(res)
          })
        }
      )

      const onAbort = () => {
        req.destroy(new Error('Request aborted'))
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      req.on('timeout', () => {
        req.destroy(new Error('Request timeout'))
      })
      req.on('error', (err) => {
        options.signal?.removeEventListener('abort', onAbort)
        reject(err)
      })
      req.on('close', () => {
        options.signal?.removeEventListener('abort', onAbort)
      })

      if (options.body) {
        req.write(options.body)
      }
      req.end()
    }

    startRequest().catch(reject)
  })
}

export class NodeHttpTransport implements HttpTransportPort {
  private readonly resolveSystemProxy?: (targetUrl: string) => Promise<string | null>

  constructor(options?: NodeHttpTransportOptions) {
    this.resolveSystemProxy = options?.resolveSystemProxy
  }

  async requestStream(options: HttpRequestOptions): Promise<HttpStreamResponse> {
    const targetUrl = new URL(options.url)

    let proxyUrlStr: string | null = null
    if (options.proxy.mode === 'manual' && options.proxy.url?.trim()) {
      proxyUrlStr = options.proxy.url.trim()
    } else if (options.proxy.mode === 'system' && this.resolveSystemProxy) {
      const raw = await this.resolveSystemProxy(options.url)
      proxyUrlStr = parseSystemProxyString(raw)
    }

    return executeNodeRequest(targetUrl, options, proxyUrlStr)
  }
}
