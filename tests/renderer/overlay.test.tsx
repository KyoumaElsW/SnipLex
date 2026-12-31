import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@renderer/App'
import { FakeSnipLexApi } from '../fakes/fake-sniplex-api'

describe('Phase 3 UI: PixPin-style Region Selection Overlay', () => {
  let fakeApi: FakeSnipLexApi

  beforeEach(() => {
    fakeApi = new FakeSnipLexApi()
    window.sniplex = fakeApi
  })

  afterEach(() => {
    cleanup()
  })

  function emitRetinaOverlaySession() {
    act(() => {
      fakeApi.emitOverlaySession({
        display: {
          id: 'retina-display',
          label: 'Retina',
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
          workArea: { x: 0, y: 0, width: 1440, height: 870 },
          scaleFactor: 2,
          isPrimary: true
        },
        frozenFrameDataUrl: 'data:image/png;base64,iVBORw0KGgo='
      })
    })
  }

  it('draws a selection, stays in adjusting mode, allows edge resize + move, and confirms via toolbar or Enter', async () => {
    const user = userEvent.setup()
    render(<App role="overlay" />)
    emitRetinaOverlaySession()

    const canvas = screen.getByTestId('overlay-canvas')

    // 1. Drag from (100, 120) to (400, 320) -> 300x200 logical (600x400 physical at 2x)
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 120 })
    fireEvent.mouseMove(window, { clientX: 400, clientY: 320 })
    fireEvent.mouseUp(window)

    // Selection stays on screen with 8 resize handles & toolbar
    expect(screen.getByTestId('selection-box')).toBeInTheDocument()
    expect(screen.getByTestId('selection-dimensions')).toHaveTextContent('600 × 400')
    expect(screen.getByTestId('handle-se')).toBeInTheDocument()
    expect(screen.getByTestId('selection-toolbar')).toBeInTheDocument()

    // 2. Drag south-east handle by (+50, +30) -> 350x230 logical
    const seHandle = screen.getByTestId('handle-se')
    fireEvent.mouseDown(seHandle, { button: 0, clientX: 400, clientY: 320 })
    fireEvent.mouseMove(window, { clientX: 450, clientY: 350 })
    fireEvent.mouseUp(window)
    expect(screen.getByTestId('selection-dimensions')).toHaveTextContent('700 × 460')

    // 3. Drag inside selection box to pan by (+20, +10) -> x: 120, y: 130
    const box = screen.getByTestId('selection-box')
    fireEvent.mouseDown(box, { button: 0, clientX: 200, clientY: 200 })
    fireEvent.mouseMove(window, { clientX: 220, clientY: 210 })
    fireEvent.mouseUp(window)

    // 4. Press Enter to confirm
    await user.keyboard('{Enter}')

    expect(fakeApi.submittedRegions).toEqual([
      {
        displayId: 'retina-display',
        region: { x: 120, y: 130, width: 350, height: 230 }
      }
    ])
  })

  it('confirms on double-click inside selection and cancels on right-click', () => {
    render(<App role="overlay" />)
    emitRetinaOverlaySession()

    const canvas = screen.getByTestId('overlay-canvas')
    fireEvent.mouseDown(canvas, { button: 0, clientX: 50, clientY: 60 })
    fireEvent.mouseMove(window, { clientX: 250, clientY: 160 })
    fireEvent.mouseUp(window)

    fireEvent.doubleClick(screen.getByTestId('selection-box'))
    expect(fakeApi.submittedRegions).toEqual([
      {
        displayId: 'retina-display',
        region: { x: 50, y: 60, width: 200, height: 100 }
      }
    ])

    fireEvent.contextMenu(canvas)
    expect(fakeApi.regionCancelledCount).toBe(1)
  })

  it('submits region capture only once under React StrictMode and supports dragging full selection edges', async () => {
    const user = userEvent.setup()
    render(
      <StrictMode>
        <App role="overlay" />
      </StrictMode>
    )
    emitRetinaOverlaySession()

    const canvas = screen.getByTestId('overlay-canvas')
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 })
    fireEvent.mouseMove(window, { clientX: 300, clientY: 200 })
    fireEvent.mouseUp(window)

    // Drag the full east edge strip by +40px
    const eastEdge = screen.getByTestId('edge-e')
    fireEvent.mouseDown(eastEdge, { button: 0, clientX: 300, clientY: 150 })
    fireEvent.mouseMove(window, { clientX: 340, clientY: 150 })
    fireEvent.mouseUp(window)

    await user.keyboard('{Enter}')
    expect(fakeApi.submittedRegions).toEqual([
      {
        displayId: 'retina-display',
        region: { x: 100, y: 100, width: 240, height: 100 }
      }
    ])
  })
})
