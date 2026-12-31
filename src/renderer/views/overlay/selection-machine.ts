import type { Point, Rect } from '@shared/types'

export type OverlayPhase = 'idle' | 'dragging' | 'adjusting' | 'confirmed' | 'cancelled'

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

export interface OverlaySelectionState {
  phase: OverlayPhase
  viewport: { width: number; height: number }
  selection: Rect | null
  anchorPoint: Point | null
  activeHandle: ResizeHandle | null
  dragStartPointer: Point | null
  dragStartRect: Rect | null
}

const MIN_SELECTION_SIZE = 8

export function createInitialSelectionState(viewport: {
  width: number
  height: number
}): OverlaySelectionState {
  return {
    phase: 'idle',
    viewport,
    selection: null,
    anchorPoint: null,
    activeHandle: null,
    dragStartPointer: null,
    dragStartRect: null
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function rectFromPoints(a: Point, b: Point, viewport: { width: number; height: number }): Rect {
  const x1 = clamp(Math.round(Math.min(a.x, b.x)), 0, viewport.width)
  const y1 = clamp(Math.round(Math.min(a.y, b.y)), 0, viewport.height)
  const x2 = clamp(Math.round(Math.max(a.x, b.x)), 0, viewport.width)
  const y2 = clamp(Math.round(Math.max(a.y, b.y)), 0, viewport.height)
  return {
    x: x1,
    y: y1,
    width: Math.max(0, x2 - x1),
    height: Math.max(0, y2 - y1)
  }
}

export function startNewSelection(
  state: OverlaySelectionState,
  point: Point
): OverlaySelectionState {
  const clamped: Point = {
    x: clamp(Math.round(point.x), 0, state.viewport.width),
    y: clamp(Math.round(point.y), 0, state.viewport.height)
  }
  return {
    ...state,
    phase: 'dragging',
    anchorPoint: clamped,
    selection: { x: clamped.x, y: clamped.y, width: 0, height: 0 },
    activeHandle: null,
    dragStartPointer: clamped,
    dragStartRect: null
  }
}

export function startHandleAdjustment(
  state: OverlaySelectionState,
  handle: ResizeHandle,
  point: Point
): OverlaySelectionState {
  if (state.phase !== 'adjusting' || !state.selection) return state
  return {
    ...state,
    activeHandle: handle,
    dragStartPointer: { x: Math.round(point.x), y: Math.round(point.y) },
    dragStartRect: { ...state.selection }
  }
}

export function updatePointer(
  state: OverlaySelectionState,
  point: Point
): OverlaySelectionState {
  if (state.phase === 'dragging' && state.anchorPoint) {
    return {
      ...state,
      selection: rectFromPoints(state.anchorPoint, point, state.viewport)
    }
  }

  if (
    state.phase === 'adjusting' &&
    state.activeHandle &&
    state.dragStartPointer &&
    state.dragStartRect
  ) {
    const dx = Math.round(point.x) - state.dragStartPointer.x
    const dy = Math.round(point.y) - state.dragStartPointer.y
    const start = state.dragStartRect
    const { width: vw, height: vh } = state.viewport

    if (state.activeHandle === 'move') {
      const nextX = clamp(start.x + dx, 0, Math.max(0, vw - start.width))
      const nextY = clamp(start.y + dy, 0, Math.max(0, vh - start.height))
      return {
        ...state,
        selection: {
          x: nextX,
          y: nextY,
          width: start.width,
          height: start.height
        }
      }
    }

    let left = start.x
    let top = start.y
    let right = start.x + start.width
    let bottom = start.y + start.height

    if (state.activeHandle.includes('w')) left = clamp(start.x + dx, 0, vw)
    if (state.activeHandle.includes('e')) right = clamp(start.x + start.width + dx, 0, vw)
    if (state.activeHandle.includes('n')) top = clamp(start.y + dy, 0, vh)
    if (state.activeHandle.includes('s')) bottom = clamp(start.y + start.height + dy, 0, vh)

    const normLeft = Math.min(left, right)
    const normRight = Math.max(left, right)
    const normTop = Math.min(top, bottom)
    const normBottom = Math.max(top, bottom)

    return {
      ...state,
      selection: {
        x: normLeft,
        y: normTop,
        width: Math.max(MIN_SELECTION_SIZE, normRight - normLeft),
        height: Math.max(MIN_SELECTION_SIZE, normBottom - normTop)
      }
    }
  }

  return state
}

export function endPointer(state: OverlaySelectionState): OverlaySelectionState {
  if (state.phase === 'dragging') {
    if (
      !state.selection ||
      state.selection.width < MIN_SELECTION_SIZE ||
      state.selection.height < MIN_SELECTION_SIZE
    ) {
      return createInitialSelectionState(state.viewport)
    }
    return {
      ...state,
      phase: 'adjusting',
      anchorPoint: null,
      activeHandle: null,
      dragStartPointer: null,
      dragStartRect: null
    }
  }

  if (state.phase === 'adjusting' && state.activeHandle) {
    return {
      ...state,
      activeHandle: null,
      dragStartPointer: null,
      dragStartRect: null
    }
  }

  return state
}

export function confirmSelection(state: OverlaySelectionState): OverlaySelectionState {
  if (
    state.phase !== 'adjusting' ||
    !state.selection ||
    state.selection.width < MIN_SELECTION_SIZE ||
    state.selection.height < MIN_SELECTION_SIZE
  ) {
    return state
  }
  return {
    ...state,
    phase: 'confirmed'
  }
}

export function cancelSelection(state: OverlaySelectionState): OverlaySelectionState {
  return {
    ...state,
    phase: 'cancelled',
    activeHandle: null
  }
}
