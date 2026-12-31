import { app, BrowserWindow } from 'electron'
import { ElectronDesktopPlatform } from '@main/adapters/electron-desktop-platform'

// Force sRGB color profile so Windows HDR / OLED Auto-HDR captures don't over-expose to white
app.commandLine.appendSwitch('force-color-profile', 'srgb')
import { NodeHttpTransport } from '@main/adapters/node-http-transport'
import { SnipAnalysisOrchestrator } from '@main/orchestrator/snip-analysis-orchestrator'
import { GlobalShortcutCoordinator } from '@main/platform/shortcut-manager'
import { TrayManager } from '@main/tray/tray-manager'
import { WindowManager } from '@main/windows/window-manager'
import { registerIpcHandlers } from '@main/ipc/register-ipc'

let cleanupIpc: (() => void) | null = null
let activeWindows: WindowManager | null = null

const isSmokeTest = process.env.SNIPLEX_SMOKE_TEST === '1'
const hasSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    activeWindows?.openMainWindow('history')
  })
}

async function bootstrap(): Promise<void> {
  const platform = new ElectronDesktopPlatform()
  const httpTransport = new NodeHttpTransport({
    resolveSystemProxy: (url) => platform.resolveSystemProxy(url)
  })
  const orchestrator = new SnipAnalysisOrchestrator({
    platform,
    httpTransport,
    bootstrapDir: app.getPath('userData')
  })
  const windows = new WindowManager({
    onFloatingBoundsChanged: ({ floatingSize, floatingPosition }) => {
      void orchestrator.updateSettings({ floatingSize, floatingPosition })
    }
  })
  activeWindows = windows

  const triggerFullscreen = async () => {
    windows.closeFloatingWindow()
    const display = await platform.getDisplayAtCursor()
    return orchestrator.triggerFullscreenCapture({
      onImageCaptured: () => {
        windows.openFloatingWindow({ display, mode: 'fullscreen' })
      }
    })
  }

  const startRegion = async () => {
    windows.closeFloatingWindow()
    const display = await platform.getDisplayAtCursor()
    try {
      const payload = await orchestrator.prepareRegionCapture()
      windows.openOverlayWindow(payload)
    } catch {
      // Permission error was already emitted on stream; open floating card so user sees it
      windows.openFloatingWindow({ display, mode: 'region' })
    }
  }

  const toggleFloating = async () => {
    const display = await platform.getDisplayAtCursor()
    const shown = windows.toggleFloatingWindow(display)
    if (shown && !windows.hasActiveSession()) {
      const recent = await orchestrator.queryHistory({ limit: 1 })
      if (recent[0]) {
        windows.broadcastStreamEvent({
          type: 'completed',
          recordId: recent[0].id,
          record: recent[0]
        })
      }
    }
  }

  const shortcuts = new GlobalShortcutCoordinator({
    platform,
    onFullscreen: () => void triggerFullscreen(),
    onRegion: () => void startRegion(),
    onToggleFloating: () => void toggleFloating()
  })

  const tray = new TrayManager({
    onTriggerFullscreen: () => void triggerFullscreen(),
    onStartRegion: () => void startRegion(),
    onToggleFloating: () => void toggleFloating(),
    onOpenMainTab: (tab) => windows.openMainWindow(tab),
    onQuit: () => windows.markQuitting()
  })

  cleanupIpc = registerIpcHandlers(orchestrator, windows, platform, {
    onShortcutsUpdated: async (nextShortcuts) => {
      const status = await shortcuts.apply(nextShortcuts)
      tray.updateMenu(nextShortcuts)
      return status
    },
    getShortcutStatus: () => shortcuts.getStatus(),
    onTriggerFullscreen: triggerFullscreen,
    onStartRegion: startRegion
  })

  const settings = await orchestrator.getSettings()
  windows.syncTheme(settings.theme)
  windows.configureFloatingPreferences({
    floatingSize: settings.floatingSize,
    floatingPosition: settings.floatingPosition,
    floatingAutoHideOnBlur: settings.floatingAutoHideOnBlur
  })
  await shortcuts.apply(settings.shortcuts)
  tray.init(settings.shortcuts)

  const startHidden = process.argv.includes('--hidden') && !isSmokeTest
  const mainWindow = startHidden ? null : windows.openMainWindow('history')
  if (!isSmokeTest) {
    windows.prewarmWindows()
  }

  const shutdownResources = async () => {
    await shortcuts.dispose()
    tray.destroy()
    cleanupIpc?.()
    cleanupIpc = null
    orchestrator.close()
  }

  if (isSmokeTest && mainWindow) {
    mainWindow.webContents.once('did-finish-load', () => {
      void (async () => {
        try {
          const check = (await mainWindow.webContents.executeJavaScript(`
            (async () => {
              if (!window.sniplex || typeof window.sniplex.getSettings !== 'function') {
                throw new Error('window.sniplex preload bridge missing');
              }
              const settings = await window.sniplex.getSettings();
              await new Promise((r) => setTimeout(r, 150));
              const bodyText = document.body.innerText || '';
              if (!bodyText.includes('SnipLex') || !bodyText.includes('截图历史')) {
                throw new Error('Expected main view text not rendered: ' + bodyText.slice(0, 120));
              }
              return { ok: true, dataDir: settings.dataDir, shortcuts: settings.shortcuts };
            })()
          `)) as { ok: boolean; dataDir: string; shortcuts: { fullscreen: string; region: string } }

          console.log('ELECTRON_SMOKE_OK', JSON.stringify(check))
          windows.markQuitting()
          await shutdownResources()
          app.exit(0)
        } catch (error) {
          console.error('ELECTRON_SMOKE_FAIL', error)
          windows.markQuitting()
          await shutdownResources()
          app.exit(1)
        }
      })()
    })
  }

  app.on('before-quit', () => {
    windows.markQuitting()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      windows.openMainWindow('history')
    } else {
      windows.openMainWindow()
    }
  })

  app.on('will-quit', () => {
    void shutdownResources()
  })
}

if (hasSingleInstanceLock) {
  void app.whenReady().then(bootstrap)
}

app.on('window-all-closed', () => {
  // Stay resident in system tray / menu bar until explicitly quit
})
