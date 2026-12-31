import type { SnipLexApi } from '@shared/ipc'

declare global {
  interface Window {
    sniplex: SnipLexApi
  }
}

export {}
