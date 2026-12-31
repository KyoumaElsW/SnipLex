import type { SnipLexApi } from '@shared/ipc'

/**
 * Testing Seam #2 — Renderer Preload Bridge Accessor
 *
 * UI components talk exclusively through this accessor so React Testing Library
 * integration tests can inject an in-memory fake on `window.sniplex` without
 * mocking individual internal modules.
 */
export function getSnipLexApi(): SnipLexApi {
  if (!window.sniplex) {
    throw new Error('window.sniplex bridge is not available in this context')
  }
  return window.sniplex
}
