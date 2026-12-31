import type {
  CapturedImage,
  DisplayInfo,
  Point,
  Rect,
  ScreenPermissionStatus
} from '@shared/types'

export interface ShortcutRegistrationResult {
  accelerator: string
  registered: boolean
  conflictReason?: string
}

/**
 * Testing Seam #1a — Desktop Platform Port
 *
 * Thin boundary wrapping OS-coupled Electron capabilities:
 * - Multi-display enumeration & cursor display lookup
 * - Physical-pixel screen capture & DPI-aware region cropping
 * - Global shortcuts with conflict detection
 * - OS-level credential encryption (Electron safeStorage)
 * - System proxy resolution, auto-launch, and macOS screen permissions
 */
export interface DesktopPlatformPort {
  listDisplays(): Promise<DisplayInfo[]>
  getCursorPoint(): Promise<Point>
  getDisplayAtCursor(): Promise<DisplayInfo>
  captureDisplay(displayId: string): Promise<CapturedImage>
  cropImage(image: CapturedImage, logicalRegion: Rect, scaleFactor: number): Promise<CapturedImage>

  registerGlobalShortcut(
    accelerator: string,
    handler: () => void
  ): Promise<ShortcutRegistrationResult>
  unregisterGlobalShortcut(accelerator: string): Promise<void>
  unregisterAllShortcuts(): Promise<void>

  encryptSecret(plaintext: string): Promise<string>
  decryptSecret(ciphertext: string): Promise<string>

  resolveSystemProxy(targetUrl: string): Promise<string | null>
  setLaunchAtStartup(enabled: boolean): Promise<void>
  getLaunchAtStartup(): Promise<boolean>

  getScreenPermissionStatus(): Promise<ScreenPermissionStatus>
  openScreenPermissionSettings(): Promise<void>
  getDefaultDataDir(): string
}
