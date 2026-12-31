import { execFile } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  app,
  desktopCapturer,
  globalShortcut,
  nativeImage,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences
} from 'electron'

const execFileAsync = promisify(execFile)
import type {
  CapturedImage,
  DisplayInfo,
  Point,
  Rect,
  ScreenPermissionStatus
} from '@shared/types'
import type {
  DesktopPlatformPort,
  ShortcutRegistrationResult
} from '@main/ports/desktop-platform'
import { logicalToPhysicalRect } from '@main/windows/positioning'

function mapDisplay(display: Electron.Display, primaryId: number): DisplayInfo {
  return {
    id: String(display.id),
    label: display.label || `Display ${display.id}`,
    bounds: { ...display.bounds },
    workArea: { ...display.workArea },
    scaleFactor: display.scaleFactor,
    isPrimary: display.id === primaryId
  }
}

export class ElectronDesktopPlatform implements DesktopPlatformPort {
  async listDisplays(): Promise<DisplayInfo[]> {
    const primary = screen.getPrimaryDisplay()
    return screen.getAllDisplays().map((d) => mapDisplay(d, primary.id))
  }

  async getCursorPoint(): Promise<Point> {
    return screen.getCursorScreenPoint()
  }

  async getDisplayAtCursor(): Promise<DisplayInfo> {
    const cursor = screen.getCursorScreenPoint()
    const target = screen.getDisplayNearestPoint(cursor)
    const primary = screen.getPrimaryDisplay()
    return mapDisplay(target, primary.id)
  }

  private resolveWinHdrCaptureExe(): string | null {
    if (process.platform !== 'win32') return null
    const candidates = [
      join(process.resourcesPath, 'win-hdr-capture.exe'),
      join(app.getAppPath(), 'build', 'win-hdr-capture.exe'),
      join(process.cwd(), 'build', 'win-hdr-capture.exe')
    ]
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  private async captureDisplayWithWinHdrHelper(
    target: Electron.Display
  ): Promise<CapturedImage | null> {
    const exePath = this.resolveWinHdrCaptureExe()
    if (!exePath) return null

    const outPath = join(
      tmpdir(),
      `sniplex-dxgi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
    )
    const centerDip = {
      x: target.bounds.x + Math.floor(target.bounds.width / 2),
      y: target.bounds.y + Math.floor(target.bounds.height / 2)
    }
    const centerPhysical = screen.dipToScreenPoint(centerDip)

    try {
      const { stdout } = await execFileAsync(
        exePath,
        [
          '--out',
          outPath,
          '--x',
          String(centerPhysical.x),
          '--y',
          String(centerPhysical.y),
          '--quality',
          '90'
        ],
        { timeout: 5_000, windowsHide: true }
      )

      const meta = JSON.parse(stdout.trim()) as { ok?: boolean; width?: number; height?: number }
      if (!meta.ok || !existsSync(outPath)) return null

      const bytes = new Uint8Array(readFileSync(outPath))
      return {
        bytes,
        mimeType: 'image/jpeg',
        width: meta.width ?? Math.round(target.size.width * target.scaleFactor),
        height: meta.height ?? Math.round(target.size.height * target.scaleFactor),
        displayId: String(target.id)
      }
    } catch {
      return null
    } finally {
      try {
        if (existsSync(outPath)) unlinkSync(outPath)
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  async captureDisplay(displayId: string): Promise<CapturedImage> {
    const displays = screen.getAllDisplays()
    const target = displays.find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay()

    // On Windows, prefer our DXGI FP16 HDR-aware capturer so HDR / OLED games tone-map cleanly to SDR
    const hdrCaptured = await this.captureDisplayWithWinHdrHelper(target)
    if (hdrCaptured) {
      return hdrCaptured
    }

    const physicalWidth = Math.round(target.size.width * target.scaleFactor)
    const physicalHeight = Math.round(target.size.height * target.scaleFactor)

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: physicalWidth, height: physicalHeight }
    })

    const matched =
      sources.find((source) => source.display_id === String(target.id)) ?? sources[0]

    if (!matched) {
      throw new Error(`No screen capture source available for display ${displayId}`)
    }

    const jpegBuffer = matched.thumbnail.toJPEG(90)
    const size = matched.thumbnail.getSize()

    return {
      bytes: new Uint8Array(jpegBuffer),
      mimeType: 'image/jpeg',
      width: size.width,
      height: size.height,
      displayId: String(target.id)
    }
  }

  async cropImage(
    image: CapturedImage,
    logicalRegion: Rect,
    scaleFactor: number
  ): Promise<CapturedImage> {
    const sourceImage = nativeImage.createFromBuffer(Buffer.from(image.bytes))
    const clampedRect = logicalToPhysicalRect(logicalRegion, scaleFactor, image.width, image.height)

    const cropped = sourceImage.crop(clampedRect)
    const jpegBuffer = cropped.toJPEG(92)
    const size = cropped.getSize()

    return {
      bytes: new Uint8Array(jpegBuffer),
      mimeType: 'image/jpeg',
      width: size.width,
      height: size.height,
      displayId: image.displayId
    }
  }

  async registerGlobalShortcut(
    accelerator: string,
    handler: () => void
  ): Promise<ShortcutRegistrationResult> {
    try {
      const registered = globalShortcut.register(accelerator, handler)
      return registered
        ? { accelerator, registered: true }
        : {
            accelerator,
            registered: false,
            conflictReason: `快捷键 ${accelerator} 已被其他应用占用`
          }
    } catch (error) {
      return {
        accelerator,
        registered: false,
        conflictReason: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async unregisterGlobalShortcut(accelerator: string): Promise<void> {
    globalShortcut.unregister(accelerator)
  }

  async unregisterAllShortcuts(): Promise<void> {
    globalShortcut.unregisterAll()
  }

  async encryptSecret(plaintext: string): Promise<string> {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS-level encryption (safeStorage) is unavailable on this platform')
    }
    return safeStorage.encryptString(plaintext).toString('base64')
  }

  async decryptSecret(ciphertext: string): Promise<string> {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('OS-level encryption (safeStorage) is unavailable on this platform')
    }
    return safeStorage.decryptString(Buffer.from(ciphertext, 'base64'))
  }

  async resolveSystemProxy(targetUrl: string): Promise<string | null> {
    try {
      const resolved = await session.defaultSession.resolveProxy(targetUrl)
      return resolved && resolved !== 'DIRECT' ? resolved : null
    } catch {
      return null
    }
  }

  private getLoginItemArgs(): string[] {
    return app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden']
  }

  async setLaunchAtStartup(enabled: boolean): Promise<void> {
    if (process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: this.getLoginItemArgs()
      })
      return
    }
    app.setLoginItemSettings({
      openAtLogin: enabled
    })
  }

  async getLaunchAtStartup(): Promise<boolean> {
    if (process.platform === 'win32') {
      return app.getLoginItemSettings({
        path: process.execPath,
        args: this.getLoginItemArgs()
      }).openAtLogin
    }
    return app.getLoginItemSettings().openAtLogin
  }

  async getScreenPermissionStatus(): Promise<ScreenPermissionStatus> {
    if (process.platform !== 'darwin') {
      return 'granted'
    }
    const status = systemPreferences.getMediaAccessStatus('screen')
    if (status === 'granted') return 'granted'
    if (status === 'denied' || status === 'restricted') return 'denied'
    return 'not-determined'
  }

  async openScreenPermissionSettings(): Promise<void> {
    if (process.platform === 'darwin') {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
      )
    }
  }

  getDefaultDataDir(): string {
    return join(app.getPath('userData'), 'data')
  }
}
