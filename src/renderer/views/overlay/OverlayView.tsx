import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { OverlaySessionPayload } from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'
import {
  cancelSelection,
  confirmSelection,
  createInitialSelectionState,
  endPointer,
  startHandleAdjustment,
  startNewSelection,
  updatePointer,
  type OverlaySelectionState,
  type ResizeHandle
} from './selection-machine'

const EDGE_STRIPS: Array<{ id: 'n' | 'e' | 's' | 'w'; cursor: string; style: React.CSSProperties }> = [
  { id: 'n', cursor: 'ns-resize', style: { top: -4, left: 6, right: 6, height: 8 } },
  { id: 's', cursor: 'ns-resize', style: { bottom: -4, left: 6, right: 6, height: 8 } },
  { id: 'e', cursor: 'ew-resize', style: { right: -4, top: 6, bottom: 6, width: 8 } },
  { id: 'w', cursor: 'ew-resize', style: { left: -4, top: 6, bottom: 6, width: 8 } }
]

const HANDLES: Array<{ id: Exclude<ResizeHandle, 'move'>; cursor: string; style: React.CSSProperties }> = [
  { id: 'nw', cursor: 'nwse-resize', style: { top: -5, left: -5 } },
  { id: 'n', cursor: 'ns-resize', style: { top: -5, left: '50%', transform: 'translateX(-50%)' } },
  { id: 'ne', cursor: 'nesw-resize', style: { top: -5, right: -5 } },
  { id: 'e', cursor: 'ew-resize', style: { top: '50%', right: -5, transform: 'translateY(-50%)' } },
  { id: 'se', cursor: 'nwse-resize', style: { bottom: -5, right: -5 } },
  { id: 's', cursor: 'ns-resize', style: { bottom: -5, left: '50%', transform: 'translateX(-50%)' } },
  { id: 'sw', cursor: 'nesw-resize', style: { bottom: -5, left: -5 } },
  { id: 'w', cursor: 'ew-resize', style: { top: '50%', left: -5, transform: 'translateY(-50%)' } }
]

export function OverlayView() {
  const [session, setSession] = useState<OverlaySessionPayload | null>(null)
  const [state, setState] = useState<OverlaySelectionState>(() =>
    createInitialSelectionState({
      width: window.innerWidth || 1920,
      height: window.innerHeight || 1080
    })
  )
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const api = getSnipLexApi()
    return api.onOverlaySession((payload) => {
      setSession(payload)
      const next = createInitialSelectionState({
        width: payload.display.bounds.width,
        height: payload.display.bounds.height
      })
      stateRef.current = next
      setState(next)
    })
  }, [])

  const handleCancel = useCallback(() => {
    const next = cancelSelection(stateRef.current)
    stateRef.current = next
    setState(next)
    void getSnipLexApi().cancelRegionCapture()
  }, [])

  const handleConfirm = useCallback(() => {
    const prev = stateRef.current
    const next = confirmSelection(prev)
    if (next === prev) return
    stateRef.current = next
    setState(next)
    if (next.phase === 'confirmed' && next.selection) {
      const displayId = session?.display.id ?? 'primary'
      void getSnipLexApi().submitRegionCapture({
        displayId,
        region: next.selection
      })
    }
  }, [session])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        handleCancel()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        handleConfirm()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleCancel, handleConfirm])

  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      setState((prev) => updatePointer(prev, { x: event.clientX, y: event.clientY }))
    }
    const onMouseUp = () => {
      setState((prev) => endPointer(prev))
    }
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [])

  const selection = state.selection
  const scaleFactor = session?.display.scaleFactor ?? 1
  const toolbarBelow =
    selection && selection.y + selection.height + 52 <= state.viewport.height

  return (
    <div
      data-testid="overlay-canvas"
      className="relative h-full w-full overflow-hidden select-none cursor-crosshair"
      onMouseDown={(event) => {
        if (event.button !== 0) return
        if (state.phase === 'idle') {
          setState((prev) => startNewSelection(prev, { x: event.clientX, y: event.clientY }))
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        handleCancel()
      }}
    >
      {/* Frozen desktop frame */}
      {session?.frozenFrameDataUrl && (
        <img
          src={session.frozenFrameDataUrl}
          alt="Frozen screen"
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
        />
      )}

      {/* Dimmed backdrop when no selection yet */}
      {!selection && <div className="pointer-events-none absolute inset-0 bg-slate-950/45" />}

      {/* Top hint pill when idle */}
      {state.phase === 'idle' && (
        <div className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 px-4 py-1.5 text-xs font-medium text-white shadow-lg">
          按住左键拖拽框选英文区域 · 松手后可微调边界 · Enter/双击确认 · Esc/右键取消
        </div>
      )}

      {/* Selection cutout with PixPin-style dark surround via massive box-shadow */}
      {selection && selection.width > 0 && selection.height > 0 && (
        <div
          data-testid="selection-box"
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.width,
            height: selection.height,
            boxShadow: '0 0 0 99999px rgba(15, 23, 42, 0.48)'
          }}
          className={`absolute border-2 border-indigo-400 ${
            state.phase === 'adjusting' ? 'cursor-move' : 'pointer-events-none'
          }`}
          onMouseDown={(event) => {
            if (event.button !== 0 || state.phase !== 'adjusting') return
            event.stopPropagation()
            setState((prev) =>
              startHandleAdjustment(prev, 'move', { x: event.clientX, y: event.clientY })
            )
          }}
          onDoubleClick={(event) => {
            event.stopPropagation()
            handleConfirm()
          }}
        >
          {/* Live size badge */}
          <div
            data-testid="selection-dimensions"
            className="pointer-events-none absolute -top-7 left-0 whitespace-nowrap rounded bg-slate-900/90 px-2 py-0.5 font-mono text-[11px] text-white shadow"
          >
            {Math.round(selection.width * scaleFactor)} × {Math.round(selection.height * scaleFactor)}
          </div>

          {/* 4 draggable full-length edge strips + 8 PixPin-style corner/midpoint handles */}
          {state.phase === 'adjusting' &&
            EDGE_STRIPS.map((edge) => (
              <div
                key={`edge-${edge.id}`}
                data-testid={`edge-${edge.id}`}
                style={{ ...edge.style, cursor: edge.cursor }}
                className="absolute"
                onMouseDown={(event) => {
                  if (event.button !== 0) return
                  event.stopPropagation()
                  setState((prev) =>
                    startHandleAdjustment(prev, edge.id, {
                      x: event.clientX,
                      y: event.clientY
                    })
                  )
                }}
              />
            ))}

          {state.phase === 'adjusting' &&
            HANDLES.map((handle) => (
              <div
                key={handle.id}
                data-testid={`handle-${handle.id}`}
                style={{ ...handle.style, cursor: handle.cursor }}
                className="absolute h-2.5 w-2.5 rounded-full border border-indigo-600 bg-white shadow"
                onMouseDown={(event) => {
                  if (event.button !== 0) return
                  event.stopPropagation()
                  setState((prev) =>
                    startHandleAdjustment(prev, handle.id, {
                      x: event.clientX,
                      y: event.clientY
                    })
                  )
                }}
              />
            ))}

          {/* Mini confirm/cancel toolbar */}
          {state.phase === 'adjusting' && (
            <div
              data-testid="selection-toolbar"
              className={`absolute right-0 flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/95 p-1 text-xs text-white shadow-xl ${
                toolbarBelow ? '-bottom-11' : 'bottom-2 right-2'
              }`}
              onMouseDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                aria-label="取消选区"
                onClick={handleCancel}
                className="flex items-center gap-1 rounded px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
                取消
              </button>
              <button
                type="button"
                aria-label="确认解析"
                onClick={handleConfirm}
                className="flex items-center gap-1 rounded bg-indigo-500 px-2.5 py-1 font-medium text-white hover:bg-indigo-600"
              >
                <Check className="h-3.5 w-3.5" />
                确认
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
