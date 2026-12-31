import { describe, expect, it, vi } from 'vitest'
import type { DisplayInfo } from '@shared/types'
import { GlobalShortcutCoordinator } from '@main/platform/shortcut-manager'
import {
  computeFloatingWindowPosition,
  logicalToPhysicalRect
} from '@main/windows/positioning'
import { FakeDesktopPlatform } from '../fakes/fake-desktop-platform'

describe('Phase 3: DPI Coordinate Mapping, Window Positioning & Global Shortcuts', () => {
  it('converts logical selection rects to physical pixels and clamps safely for HiDPI displays', () => {
    expect(
      logicalToPhysicalRect({ x: 100, y: 200, width: 400, height: 150 }, 1.25, 2400, 1350)
    ).toEqual({ x: 125, y: 250, width: 500, height: 188 })

    expect(
      logicalToPhysicalRect({ x: 1200, y: 800, width: 500, height: 400 }, 2, 2560, 1440)
    ).toEqual({ x: 2400, y: 1439, width: 160, height: 1 })
  })

  it('positions floating card top-right on fullscreen capture and adjacent to selection on region capture', () => {
    const rightDisplay: DisplayInfo = {
      id: 'd2',
      label: 'Right 1440p',
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
      scaleFactor: 2,
      isPrimary: false
    }

    const fullscreenPos = computeFloatingWindowPosition(rightDisplay, 'fullscreen', {
      width: 460,
      height: 640
    })
    expect(fullscreenPos.x).toBe(1920 + 2560 - 460 - 16)
    expect(fullscreenPos.y).toBe(40)

    // Selection on left side -> card pops to its right
    const regionRightPos = computeFloatingWindowPosition(
      rightDisplay,
      'region',
      { width: 460, height: 640 },
      { x: 100, y: 200, width: 300, height: 120 }
    )
    expect(regionRightPos.x).toBe(1920 + 100 + 300 + 16)
    expect(regionRightPos.y).toBe(200)

    // Selection near right edge -> card flips to its left
    const regionLeftPos = computeFloatingWindowPosition(
      rightDisplay,
      'region',
      { width: 460, height: 640 },
      { x: 2100, y: 200, width: 400, height: 120 }
    )
    expect(regionLeftPos.x).toBe(1920 + 2100 - 460 - 16)
    expect(regionLeftPos.y).toBe(200)
  })

  it('registers, detects conflicts, and cleanly rebinds global shortcuts', async () => {
    const platform = new FakeDesktopPlatform()
    platform.conflictingShortcuts.add('Ctrl+1')

    const onFull = vi.fn()
    const onRegion = vi.fn()
    const coordinator = new GlobalShortcutCoordinator({
      platform,
      onFullscreen: onFull,
      onRegion
    })

    const conflictStatus = await coordinator.apply({
      fullscreen: 'Ctrl+1',
      region: 'Alt+Shift+1'
    })
    expect(conflictStatus.fullscreen.registered).toBe(false)
    expect(conflictStatus.region.registered).toBe(true)

    const rebound = await coordinator.apply({
      fullscreen: 'Alt+X',
      region: 'Alt+Shift+X'
    })
    expect(rebound.fullscreen.registered).toBe(true)
    expect(rebound.region.registered).toBe(true)
    expect(platform.registeredShortcuts.has('Alt+Shift+1')).toBe(false)
    expect(platform.registeredShortcuts.has('Alt+X')).toBe(true)

    // Triggering registered shortcut invokes handler
    platform.registeredShortcuts.get('Alt+X')?.()
    expect(onFull).toHaveBeenCalledTimes(1)
  })
})
