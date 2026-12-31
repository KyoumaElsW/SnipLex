import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@renderer/App'
import { FakeSnipLexApi } from '../fakes/fake-sniplex-api'

describe('Testing Seam #2: Renderer UI via window.sniplex bridge', () => {
  let fakeApi: FakeSnipLexApi

  beforeEach(() => {
    fakeApi = new FakeSnipLexApi()
    window.sniplex = fakeApi
  })

  afterEach(() => {
    cleanup()
  })

  it('switches main window views and triggers fullscreen capture through window.sniplex', async () => {
    const user = userEvent.setup()
    render(<App role="main" />)

    expect(screen.getByRole('heading', { name: '截图历史' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '个人词条库' }))
    expect(screen.getByRole('heading', { name: '个人词条库' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByDisplayValue('/mock/sniplex-data')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '立即全屏截词' }))
    expect(fakeApi.fullscreenTriggerCount).toBe(1)
  })

  it('renders streaming translation chunks and handles pin/close in FloatingView', async () => {
    const user = userEvent.setup()
    render(<App role="floating" />)

    act(() => {
      fakeApi.emitStreamEvent({
        type: 'capture_started',
        recordId: 'r-1',
        captureMode: 'fullscreen',
        startedAt: new Date().toISOString()
      })
      fakeApi.emitStreamEvent({
        type: 'translation_chunk',
        recordId: 'r-1',
        delta: '这是一个',
        fullText: '这是一个流式译文示例。'
      })
    })

    expect(screen.getByText('这是一个流式译文示例。')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '取消置顶' }))
    expect(fakeApi.floatingPinned).toBe(false)

    await user.click(screen.getByRole('button', { name: '图钉置顶' }))
    expect(fakeApi.floatingPinned).toBe(true)

    await user.click(screen.getByRole('button', { name: '关闭悬浮卡' }))
    expect(fakeApi.floatingClosedCount).toBe(1)
  })

  it('cancels region capture when pressing Escape in OverlayView', async () => {
    const user = userEvent.setup()
    render(<App role="overlay" />)

    await user.keyboard('{Escape}')
    expect(fakeApi.regionCancelledCount).toBe(1)
  })
})
