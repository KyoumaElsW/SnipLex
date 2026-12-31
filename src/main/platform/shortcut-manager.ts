import type {
  ShortcutBindingStatus,
  ShortcutConfig,
  ShortcutRegistrationResult
} from '@shared/types'
import { DEFAULT_SHORTCUTS } from '@shared/types'
import type { DesktopPlatformPort } from '@main/ports/desktop-platform'

export type { ShortcutBindingStatus }

export class GlobalShortcutCoordinator {
  private readonly platform: DesktopPlatformPort
  private readonly onFullscreen: () => void
  private readonly onRegion: () => void
  private readonly onToggleFloating?: () => void
  private activeConfig: ShortcutConfig | null = null
  private lastStatus: ShortcutBindingStatus | null = null

  constructor(options: {
    platform: DesktopPlatformPort
    onFullscreen: () => void
    onRegion: () => void
    onToggleFloating?: () => void
  }) {
    this.platform = options.platform
    this.onFullscreen = options.onFullscreen
    this.onRegion = options.onRegion
    this.onToggleFloating = options.onToggleFloating
  }

  async apply(config: ShortcutConfig): Promise<ShortcutBindingStatus> {
    if (this.activeConfig) {
      await this.platform.unregisterGlobalShortcut(this.activeConfig.fullscreen)
      await this.platform.unregisterGlobalShortcut(this.activeConfig.region)
      if (this.activeConfig.toggleFloating) {
        await this.platform.unregisterGlobalShortcut(this.activeConfig.toggleFloating)
      }
    }

    const fullscreen = await this.platform.registerGlobalShortcut(
      config.fullscreen,
      this.onFullscreen
    )

    let region: ShortcutRegistrationResult
    if (config.region === config.fullscreen) {
      region = {
        accelerator: config.region,
        registered: false,
        conflictReason: '区域截图快捷键与全屏截图快捷键不能相同'
      }
    } else {
      region = await this.platform.registerGlobalShortcut(config.region, this.onRegion)
    }

    const toggleAcc = config.toggleFloating ?? DEFAULT_SHORTCUTS.toggleFloating
    let toggleFloating: ShortcutRegistrationResult | undefined
    if (toggleAcc && this.onToggleFloating) {
      if (toggleAcc === config.fullscreen || toggleAcc === config.region) {
        toggleFloating = {
          accelerator: toggleAcc,
          registered: false,
          conflictReason: '复原悬浮卡快捷键不能与截屏快捷键相同'
        }
      } else {
        toggleFloating = await this.platform.registerGlobalShortcut(
          toggleAcc,
          this.onToggleFloating
        )
      }
    }

    this.activeConfig = { ...config, toggleFloating: toggleAcc }
    this.lastStatus = { fullscreen, region, toggleFloating }
    return this.lastStatus
  }

  getStatus(): ShortcutBindingStatus | undefined {
    return this.lastStatus ? structuredClone(this.lastStatus) : undefined
  }

  async dispose(): Promise<void> {
    await this.platform.unregisterAllShortcuts()
    this.activeConfig = null
    this.lastStatus = null
  }
}
