import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, Menu, nativeTheme, screen } from 'electron'
import type {
  AppSettings,
  CaptureMode,
  DisplayInfo,
  FloatingWindowSize,
  OverlaySessionPayload,
  Point,
  Rect,
  SnipStreamEvent,
  ThemeMode,
  WindowRole
} from '@shared/types'
import { DEFAULT_FLOATING_SIZE } from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipc'
import { computeFloatingWindowPosition } from './positioning'

function getRendererUrl(role: WindowRole, extraParams?: Record<string, string>): string {
  const search = new URLSearchParams({ view: role, ...extraParams }).toString()
  if (process.env.ELECTRON_RENDERER_URL) {
    return `${process.env.ELECTRON_RENDERER_URL}?${search}`
  }
  const fileUrl = pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
  return `${fileUrl}?${search}`
}

export interface WindowManagerOptions {
  onFloatingBoundsChanged?: (bounds: {
    floatingSize: FloatingWindowSize
    floatingPosition: Point
  }) => void
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private floatingWindow: BrowserWindow | null = null
  private floatingLoaded = false
  private overlayWindow: BrowserWindow | null = null
  private overlayLoaded = false
  private floatingPinned = false
  private floatingAutoHideOnBlur = false
  private floatingSize: FloatingWindowSize = { ...DEFAULT_FLOATING_SIZE }
  private floatingPosition: Point | null = null
  private boundsSaveTimer: ReturnType<typeof setTimeout> | null = null
  private isApplyingBounds = false
  private isStreaming = false
  private isQuitting = false
  private currentTheme: ThemeMode = 'system'
  private activeSessionEvents: SnipStreamEvent[] = []
  private readonly onFloatingBoundsChanged?: WindowManagerOptions['onFloatingBoundsChanged']

  constructor(options?: WindowManagerOptions) {
    this.onFloatingBoundsChanged = options?.onFloatingBoundsChanged
    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null)
    }
    nativeTheme.on('updated', () => {
      if (this.currentTheme === 'system') {
        this.applyMainTitleBarOverlay()
      }
    })
  }

  private resolveEffectiveDark(): boolean {
    if (this.currentTheme === 'dark') return true
    if (this.currentTheme === 'light') return false
    return nativeTheme.shouldUseDarkColors
  }

  private resolveAppIconPath(): string | undefined {
    const candidates = [
      join(process.resourcesPath, 'icon.png'),
      join(app.getAppPath(), 'build', 'icon.png'),
      join(process.cwd(), 'build', 'icon.png')
    ]
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return undefined
  }

  syncTheme(theme: ThemeMode): void {
    this.currentTheme = theme
    nativeTheme.themeSource = theme
    this.applyMainTitleBarOverlay()
  }

  private applyMainTitleBarOverlay(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || process.platform !== 'win32') return
    const isDark = this.resolveEffectiveDark()
    this.mainWindow.setTitleBarOverlay({
      color: '#00000000',
      symbolColor: isDark ? '#cbd5e1' : '#334155',
      height: 36
    })
  }

  configureFloatingPreferences(prefs: {
    floatingSize?: FloatingWindowSize
    floatingPosition?: Point | null
    floatingAutoHideOnBlur?: boolean
  }): void {
    if (prefs.floatingSize) {
      this.floatingSize = {
        width: Math.max(360, Math.round(prefs.floatingSize.width)),
        height: Math.max(320, Math.round(prefs.floatingSize.height))
      }
    }
    if (prefs.floatingPosition !== undefined) {
      this.floatingPosition = prefs.floatingPosition ? { ...prefs.floatingPosition } : null
    }
    if (prefs.floatingAutoHideOnBlur !== undefined) {
      this.floatingAutoHideOnBlur = prefs.floatingAutoHideOnBlur
    }
  }

  private get preloadPath(): string {
    return join(__dirname, '../preload/index.js')
  }

  private get commonWebPreferences(): Electron.WebPreferences {
    return {
      preload: this.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  }

  markQuitting(): void {
    this.isQuitting = true
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy()
      this.overlayWindow = null
    }
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.destroy()
      this.floatingWindow = null
    }
  }

  /**
   * Pre-warms hidden floating and overlay BrowserWindows on startup so
   * Alt+1 / Alt+Shift+1 pop up instantaneously (< 50ms) with zero cold-boot lag.
   */
  prewarmWindows(): void {
    this.ensureFloatingWindow()
    this.ensureOverlayWindow()
  }

  openMainWindow(initialTab?: 'history' | 'lexicon' | 'settings'): BrowserWindow {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (initialTab) {
        void this.mainWindow.loadURL(getRendererUrl('main', { tab: initialTab }))
      }
      this.mainWindow.show()
      this.mainWindow.focus()
      return this.mainWindow
    }

    const isDark = this.resolveEffectiveDark()
    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 840,
      minHeight: 560,
      title: 'SnipLex',
      icon: this.resolveAppIconPath(),
      backgroundColor: isDark ? '#020617' : '#f8fafc',
      autoHideMenuBar: true,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      titleBarOverlay:
        process.platform === 'win32'
          ? {
              color: '#00000000',
              symbolColor: isDark ? '#cbd5e1' : '#334155',
              height: 36
            }
          : undefined,
      show: false,
      webPreferences: this.commonWebPreferences
    })
    win.setMenuBarVisibility(false)

    win.once('ready-to-show', () => win.show())
    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault()
        win.hide()
      }
    })
    win.on('closed', () => {
      this.mainWindow = null
    })

    const extra = initialTab ? { tab: initialTab } : undefined
    void win.loadURL(getRendererUrl('main', extra))
    this.mainWindow = win
    return win
  }

  private ensureFloatingWindow(): BrowserWindow {
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      return this.floatingWindow
    }

    this.floatingLoaded = false
    const win = new BrowserWindow({
      width: this.floatingSize.width,
      height: this.floatingSize.height,
      minWidth: 360,
      minHeight: 320,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: true,
      skipTaskbar: true,
      show: false,
      webPreferences: this.commonWebPreferences
    })

    win.webContents.once('did-finish-load', () => {
      this.floatingLoaded = true
    })
    const scheduleSaveBounds = () => {
      if (this.isApplyingBounds || win.isDestroyed() || !win.isVisible()) return
      const b = win.getBounds()
      this.floatingSize = {
        width: Math.max(360, b.width),
        height: Math.max(320, b.height)
      }
      this.floatingPosition = { x: b.x, y: b.y }
      if (this.boundsSaveTimer) clearTimeout(this.boundsSaveTimer)
      this.boundsSaveTimer = setTimeout(() => {
        if (this.floatingPosition) {
          this.onFloatingBoundsChanged?.({
            floatingSize: { ...this.floatingSize },
            floatingPosition: { ...this.floatingPosition }
          })
        }
      }, 250)
    }

    win.on('resize', scheduleSaveBounds)
    win.on('move', scheduleSaveBounds)
    win.on('blur', () => {
      if (this.floatingAutoHideOnBlur && !this.floatingPinned && !this.isStreaming && !win.isDestroyed()) {
        win.hide()
      }
    })
    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault()
        win.hide()
      }
    })
    win.on('closed', () => {
      this.floatingWindow = null
      this.floatingLoaded = false
    })

    void win.loadURL(getRendererUrl('floating'))
    this.floatingWindow = win
    return win
  }

  private resolveRememberedPosition(size: FloatingWindowSize): Point | null {
    if (!this.floatingPosition) return null
    const saved = this.floatingPosition
    const displays = screen.getAllDisplays()
    const target = displays.find(
      (d) =>
        saved.x >= d.workArea.x - 100 &&
        saved.x < d.workArea.x + d.workArea.width &&
        saved.y >= d.workArea.y - 40 &&
        saved.y < d.workArea.y + d.workArea.height
    )
    if (!target) return null
    const work = target.workArea
    const x = Math.max(work.x, Math.min(saved.x, work.x + work.width - size.width))
    const y = Math.max(work.y, Math.min(saved.y, work.y + work.height - size.height))
    return { x, y }
  }

  openFloatingWindow(anchor?: {
    display: DisplayInfo
    mode: CaptureMode
    selectionRegion?: Rect
  }): BrowserWindow {
    const clampedSize: FloatingWindowSize = anchor
      ? {
          width: Math.min(this.floatingSize.width, Math.max(360, anchor.display.workArea.width - 32)),
          height: Math.min(this.floatingSize.height, Math.max(320, anchor.display.workArea.height - 32))
        }
      : { ...this.floatingSize }

    const rememberedPos = this.resolveRememberedPosition(clampedSize)
    const pos =
      rememberedPos ??
      (anchor
        ? computeFloatingWindowPosition(
            anchor.display,
            anchor.mode,
            clampedSize,
            anchor.selectionRegion
          )
        : undefined)

    const win = this.ensureFloatingWindow()
    this.isApplyingBounds = true
    try {
      if (pos) {
        win.setBounds({
          x: pos.x,
          y: pos.y,
          width: clampedSize.width,
          height: clampedSize.height
        })
      } else {
        win.setSize(clampedSize.width, clampedSize.height)
      }
    } finally {
      this.isApplyingBounds = false
    }

    const reveal = () => {
      if (!win.isDestroyed()) {
        win.show()
        win.focus()
      }
    }

    if (this.floatingLoaded || !win.webContents.isLoading()) {
      reveal()
    } else {
      win.webContents.once('did-finish-load', reveal)
    }

    return win
  }

  setFloatingPinned(pinned: boolean): void {
    this.floatingPinned = pinned
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.setAlwaysOnTop(pinned, pinned ? 'floating' : 'normal')
    }
  }

  closeFloatingWindow(): void {
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.hide()
    }
  }

  hasActiveSession(): boolean {
    return this.activeSessionEvents.length > 0
  }

  toggleFloatingWindow(fallbackDisplay?: DisplayInfo): boolean {
    if (
      this.floatingWindow &&
      !this.floatingWindow.isDestroyed() &&
      this.floatingWindow.isVisible() &&
      this.floatingWindow.isFocused()
    ) {
      this.floatingWindow.hide()
      return false
    }

    this.openFloatingWindow(
      fallbackDisplay ? { display: fallbackDisplay, mode: 'fullscreen' } : undefined
    )
    return true
  }

  private ensureOverlayWindow(): BrowserWindow {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow
    }

    this.overlayLoaded = false
    const win = new BrowserWindow({
      width: 1280,
      height: 720,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      fullscreenable: false,
      resizable: true,
      movable: true,
      skipTaskbar: true,
      show: false,
      webPreferences: this.commonWebPreferences
    })

    win.webContents.once('did-finish-load', () => {
      this.overlayLoaded = true
    })
    win.on('close', (event) => {
      if (!this.isQuitting) {
        event.preventDefault()
        win.hide()
      }
    })
    win.on('closed', () => {
      this.overlayWindow = null
      this.overlayLoaded = false
    })

    void win.loadURL(getRendererUrl('overlay'))
    this.overlayWindow = win
    return win
  }

  openOverlayWindow(payload: OverlaySessionPayload): BrowserWindow {
    const win = this.ensureOverlayWindow()
    const { bounds } = payload.display

    win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height
    })
    win.setAlwaysOnTop(true, 'screen-saver')

    const present = () => {
      if (win.isDestroyed()) return
      win.webContents.send(IPC_CHANNELS.OVERLAY_SESSION_READY, payload)
      win.show()
      win.focus()
    }

    if (this.overlayLoaded || !win.webContents.isLoading()) {
      present()
    } else {
      win.webContents.once('did-finish-load', present)
    }

    return win
  }

  closeOverlayWindow(): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.hide()
    }
  }

  broadcastStreamEvent(event: SnipStreamEvent): void {
    if (event.type === 'capture_started') {
      this.isStreaming = true
      this.activeSessionEvents = [event]
    } else {
      if (event.type === 'completed' || event.type === 'error') {
        this.isStreaming = false
      }
      this.activeSessionEvents.push(event)
    }

    for (const win of [this.floatingWindow, this.mainWindow]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.SNIP_STREAM_EVENT, event)
      }
    }
  }

  broadcastSettingsUpdated(settings: AppSettings): void {
    for (const win of [this.floatingWindow, this.mainWindow]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.SETTINGS_UPDATED, settings)
      }
    }
  }

  replayActiveSessionTo(webContents: Electron.WebContents): void {
    if (webContents.isDestroyed() || this.activeSessionEvents.length === 0) return
    for (const event of this.activeSessionEvents) {
      webContents.send(IPC_CHANNELS.SNIP_STREAM_EVENT, event)
    }
  }
}
