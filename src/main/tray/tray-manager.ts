import { app, Menu, nativeImage, Tray } from 'electron'
import type { MainTab, ShortcutConfig } from '@shared/types'
import { DEFAULT_SHORTCUTS } from '@shared/types'

export interface TrayCallbacks {
  onTriggerFullscreen(): void
  onStartRegion(): void
  onToggleFloating(): void
  onOpenMainTab(tab: MainTab): void
  onQuit(): void
}

function createDefaultTrayIcon(): Electron.NativeImage {
  // Minimal 16x16 indigo badge PNG data URL so tray renders reliably without external asset dependencies
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
    '<rect x="2" y="2" width="28" height="28" rx="8" fill="#4F46E5"/>' +
    '<text x="16" y="22" text-anchor="middle" font-family="Arial, sans-serif" font-weight="bold" font-size="18" fill="#FFFFFF">S</text>' +
    '</svg>'
  const img = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  )
  return img.resize({ width: 16, height: 16 })
}

export class TrayManager {
  private tray: Tray | null = null
  private readonly callbacks: TrayCallbacks

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks
  }

  init(shortcuts: ShortcutConfig): void {
    if (this.tray) {
      this.updateMenu(shortcuts)
      return
    }

    this.tray = new Tray(createDefaultTrayIcon())
    this.tray.setToolTip('SnipLex — 核心意象截图词典')
    this.tray.on('click', () => {
      this.callbacks.onOpenMainTab('history')
    })
    this.updateMenu(shortcuts)
  }

  updateMenu(shortcuts: ShortcutConfig): void {
    if (!this.tray) return

    const menu = Menu.buildFromTemplate([
      {
        label: `全屏截词 (${shortcuts.fullscreen})`,
        click: () => this.callbacks.onTriggerFullscreen()
      },
      {
        label: `区域框选截词 (${shortcuts.region})`,
        click: () => this.callbacks.onStartRegion()
      },
      {
        label: `复原 / 隐藏悬浮卡 (${shortcuts.toggleFloating ?? DEFAULT_SHORTCUTS.toggleFloating})`,
        click: () => this.callbacks.onToggleFloating()
      },
      { type: 'separator' },
      {
        label: '截图历史',
        click: () => this.callbacks.onOpenMainTab('history')
      },
      {
        label: '个人词条库',
        click: () => this.callbacks.onOpenMainTab('lexicon')
      },
      {
        label: '设置',
        click: () => this.callbacks.onOpenMainTab('settings')
      },
      { type: 'separator' },
      {
        label: '退出 SnipLex',
        click: () => {
          this.callbacks.onQuit()
          app.quit()
        }
      }
    ])

    this.tray.setContextMenu(menu)
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }
}
