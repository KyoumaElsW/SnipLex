import type { CaptureMode, DisplayInfo, Rect } from '@shared/types'

/**
 * Converts a display-local logical selection rectangle into physical image pixel coordinates
 * aligned with display scaleFactor (Windows 125%/150%/200%, macOS Retina 2x), clamped safely
 * within the captured image dimensions.
 */
export function logicalToPhysicalRect(
  logicalRegion: Rect,
  scaleFactor: number,
  imageWidth: number,
  imageHeight: number
): Rect {
  const safeScale = scaleFactor > 0 ? scaleFactor : 1
  const rawX = Math.max(0, Math.round(logicalRegion.x * safeScale))
  const rawY = Math.max(0, Math.round(logicalRegion.y * safeScale))
  const rawW = Math.max(1, Math.round(logicalRegion.width * safeScale))
  const rawH = Math.max(1, Math.round(logicalRegion.height * safeScale))

  const x = Math.min(rawX, Math.max(0, imageWidth - 1))
  const y = Math.min(rawY, Math.max(0, imageHeight - 1))
  const width = Math.max(1, Math.min(rawW, imageWidth - x))
  const height = Math.max(1, Math.min(rawH, imageHeight - y))

  return { x, y, width, height }
}

/**
 * Computes the screen position for the floating result card:
 * - Fullscreen capture: top-right of the active display's work area (out of center reading flow)
 * - Region capture: adjacent to the selected region (right -> left -> below -> above), clamped to workArea
 */
export function computeFloatingWindowPosition(
  display: DisplayInfo,
  mode: CaptureMode,
  cardSize: { width: number; height: number },
  selectionRegion?: Rect
): { x: number; y: number } {
  const margin = 16
  const work = display.workArea

  const clampX = (x: number) =>
    Math.max(work.x + margin, Math.min(x, work.x + work.width - cardSize.width - margin))
  const clampY = (y: number) =>
    Math.max(work.y + margin, Math.min(y, work.y + work.height - cardSize.height - margin))

  if (mode === 'fullscreen' || !selectionRegion) {
    return {
      x: clampX(work.x + work.width - cardSize.width - margin),
      y: clampY(work.y + 40)
    }
  }

  // Convert display-local selection to global desktop coordinates
  const absRegion: Rect = {
    x: display.bounds.x + selectionRegion.x,
    y: display.bounds.y + selectionRegion.y,
    width: selectionRegion.width,
    height: selectionRegion.height
  }

  // 1. Prefer right of selection
  const rightX = absRegion.x + absRegion.width + margin
  if (rightX + cardSize.width + margin <= work.x + work.width) {
    return {
      x: rightX,
      y: clampY(absRegion.y)
    }
  }

  // 2. Try left of selection
  const leftX = absRegion.x - cardSize.width - margin
  if (leftX >= work.x + margin) {
    return {
      x: leftX,
      y: clampY(absRegion.y)
    }
  }

  // 3. Try below selection
  const belowY = absRegion.y + absRegion.height + margin
  if (belowY + cardSize.height + margin <= work.y + work.height) {
    return {
      x: clampX(absRegion.x),
      y: belowY
    }
  }

  // 4. Fallback above or clamped top-right
  const aboveY = absRegion.y - cardSize.height - margin
  if (aboveY >= work.y + margin) {
    return {
      x: clampX(absRegion.x),
      y: aboveY
    }
  }

  return {
    x: clampX(work.x + work.width - cardSize.width - margin),
    y: clampY(work.y + 40)
  }
}
