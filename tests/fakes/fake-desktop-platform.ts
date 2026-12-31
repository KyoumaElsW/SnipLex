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

export interface FakeCropRecord {
  displayId: string
  logicalRegion: Rect
  scaleFactor: number
  physicalRegion: Rect
}

export class FakeDesktopPlatform implements DesktopPlatformPort {
  displays: DisplayInfo[]
  cursorPoint: Point
  permissionStatus: ScreenPermissionStatus = 'granted'
  launchAtStartup = false
  systemProxyUrl: string | null = null
  defaultDataDir: string

  readonly registeredShortcuts = new Map<string, () => void>()
  readonly conflictingShortcuts = new Set<string>()
  readonly capturedDisplayIds: string[] = []
  readonly cropHistory: FakeCropRecord[] = []
  readonly encryptedSecrets: string[] = []

  constructor(options?: {
    displays?: DisplayInfo[]
    cursorPoint?: Point
    defaultDataDir?: string
  }) {
    this.displays = options?.displays ?? [
      {
        id: 'display-1',
        label: 'Primary 1080p',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1.5,
        isPrimary: true
      }
    ]
    this.cursorPoint = options?.cursorPoint ?? { x: 200, y: 200 }
    this.defaultDataDir = options?.defaultDataDir ?? '/tmp/sniplex-test-data'
  }

  async listDisplays(): Promise<DisplayInfo[]> {
    return this.displays.map((d) => ({ ...d, bounds: { ...d.bounds }, workArea: { ...d.workArea } }))
  }

  async getCursorPoint(): Promise<Point> {
    return { ...this.cursorPoint }
  }

  async getDisplayAtCursor(): Promise<DisplayInfo> {
    const found = this.displays.find(
      (d) =>
        this.cursorPoint.x >= d.bounds.x &&
        this.cursorPoint.x < d.bounds.x + d.bounds.width &&
        this.cursorPoint.y >= d.bounds.y &&
        this.cursorPoint.y < d.bounds.y + d.bounds.height
    )
    return found ?? this.displays[0]
  }

  async captureDisplay(displayId: string): Promise<CapturedImage> {
    const display = this.displays.find((d) => d.id === displayId) ?? this.displays[0]
    this.capturedDisplayIds.push(display.id)
    return {
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mimeType: 'image/png',
      width: Math.round(display.bounds.width * display.scaleFactor),
      height: Math.round(display.bounds.height * display.scaleFactor),
      displayId: display.id
    }
  }

  async cropImage(
    image: CapturedImage,
    logicalRegion: Rect,
    scaleFactor: number
  ): Promise<CapturedImage> {
    const physicalRegion: Rect = {
      x: Math.round(logicalRegion.x * scaleFactor),
      y: Math.round(logicalRegion.y * scaleFactor),
      width: Math.round(logicalRegion.width * scaleFactor),
      height: Math.round(logicalRegion.height * scaleFactor)
    }

    this.cropHistory.push({
      displayId: image.displayId,
      logicalRegion: { ...logicalRegion },
      scaleFactor,
      physicalRegion
    })

    return {
      ...image,
      width: physicalRegion.width,
      height: physicalRegion.height
    }
  }

  async registerGlobalShortcut(
    accelerator: string,
    handler: () => void
  ): Promise<ShortcutRegistrationResult> {
    if (this.conflictingShortcuts.has(accelerator)) {
      return {
        accelerator,
        registered: false,
        conflictReason: `Shortcut ${accelerator} is already in use`
      }
    }
    this.registeredShortcuts.set(accelerator, handler)
    return { accelerator, registered: true }
  }

  async unregisterGlobalShortcut(accelerator: string): Promise<void> {
    this.registeredShortcuts.delete(accelerator)
  }

  async unregisterAllShortcuts(): Promise<void> {
    this.registeredShortcuts.clear()
  }

  async encryptSecret(plaintext: string): Promise<string> {
    const ciphertext = `enc:${Buffer.from(plaintext, 'utf8').toString('base64')}`
    this.encryptedSecrets.push(ciphertext)
    return ciphertext
  }

  async decryptSecret(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith('enc:')) {
      throw new Error('Invalid fake ciphertext')
    }
    return Buffer.from(ciphertext.slice(4), 'base64').toString('utf8')
  }

  async resolveSystemProxy(_targetUrl: string): Promise<string | null> {
    return this.systemProxyUrl
  }

  async setLaunchAtStartup(enabled: boolean): Promise<void> {
    this.launchAtStartup = enabled
  }

  async getLaunchAtStartup(): Promise<boolean> {
    return this.launchAtStartup
  }

  async getScreenPermissionStatus(): Promise<ScreenPermissionStatus> {
    return this.permissionStatus
  }

  async openScreenPermissionSettings(): Promise<void> {
    // no-op in fake
  }

  getDefaultDataDir(): string {
    return this.defaultDataDir
  }
}
