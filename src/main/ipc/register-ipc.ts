import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc'
import type {
  AppSettingsPatch,
  ExportFilter,
  ExportFormat,
  HistoryQuery,
  LexiconQuery,
  RegionSelection,
  ShortcutConfig
} from '@shared/types'
import type { DesktopPlatformPort } from '@main/ports/desktop-platform'
import type { SnipAnalysisOrchestrator } from '@main/orchestrator/snip-analysis-orchestrator'
import type { WindowManager } from '@main/windows/window-manager'

export interface RegisterIpcHooks {
  onShortcutsUpdated?: (shortcuts: ShortcutConfig) => Promise<void> | void
}

export function registerIpcHandlers(
  orchestrator: SnipAnalysisOrchestrator,
  windows: WindowManager,
  platform: DesktopPlatformPort,
  hooks?: RegisterIpcHooks
): () => void {
  const unsubscribeStream = orchestrator.onStreamEvent((event) => {
    windows.broadcastStreamEvent(event)
  })

  const onSubscriberReady = (event: Electron.IpcMainEvent) => {
    windows.replayActiveSessionTo(event.sender)
  }
  ipcMain.on(IPC_CHANNELS.STREAM_SUBSCRIBER_READY, onSubscriberReady)

  ipcMain.handle(IPC_CHANNELS.TRIGGER_FULLSCREEN_CAPTURE, async () => {
    windows.closeFloatingWindow()
    const display = await platform.getDisplayAtCursor()
    return orchestrator.triggerFullscreenCapture({
      onImageCaptured: () => {
        windows.openFloatingWindow({ display, mode: 'fullscreen' })
      }
    })
  })

  ipcMain.handle(IPC_CHANNELS.START_REGION_CAPTURE, async () => {
    windows.closeFloatingWindow()
    const payload = await orchestrator.prepareRegionCapture()
    windows.openOverlayWindow(payload)
  })

  ipcMain.handle(
    IPC_CHANNELS.SUBMIT_REGION_CAPTURE,
    async (_event, selection: RegionSelection) => {
      windows.closeOverlayWindow()
      const displays = await platform.listDisplays()
      const display =
        displays.find((d) => d.id === selection.displayId) ?? (await platform.getDisplayAtCursor())
      windows.openFloatingWindow({
        display,
        mode: 'region',
        selectionRegion: selection.region
      })
      return orchestrator.submitRegionCapture(selection)
    }
  )

  ipcMain.handle(IPC_CHANNELS.CANCEL_REGION_CAPTURE, () => {
    orchestrator.cancelRegionCapture()
    windows.closeOverlayWindow()
  })

  ipcMain.handle(IPC_CHANNELS.RETRY_CAPTURE, (_event, recordId: string) =>
    orchestrator.retryCapture(recordId)
  )

  ipcMain.handle(
    IPC_CHANNELS.LOOKUP_WORD_IN_RECORD,
    (_event, recordId: string, word: string, contextSentence: string) =>
      orchestrator.lookupWordInRecord(recordId, word, contextSentence)
  )

  ipcMain.handle(IPC_CHANNELS.GENERATE_WORD_SVG, (_event, entryId: string) =>
    orchestrator.generateWordSvg(entryId)
  )

  ipcMain.handle(
    IPC_CHANNELS.SET_WORD_STATUS,
    (_event, entryId: string, patch: { ignored?: boolean; favorited?: boolean }) =>
      orchestrator.setWordStatus(entryId, patch)
  )

  ipcMain.handle(IPC_CHANNELS.QUERY_HISTORY, (_event, query?: HistoryQuery) =>
    orchestrator.queryHistory(query)
  )

  ipcMain.handle(IPC_CHANNELS.DELETE_HISTORY_RECORD, (_event, recordId: string) =>
    orchestrator.deleteHistoryRecord(recordId)
  )

  ipcMain.handle(IPC_CHANNELS.QUERY_LEXICON, (_event, query?: LexiconQuery) =>
    orchestrator.queryLexicon(query)
  )

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_DATA,
    (_event, format: ExportFormat, filter?: ExportFilter) =>
      orchestrator.exportData(format, filter)
  )

  ipcMain.handle(IPC_CHANNELS.GET_SETTINGS, () => orchestrator.getSettings())

  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, async (_event, patch: AppSettingsPatch) => {
    const updated = await orchestrator.updateSettings(patch)
    if (patch.shortcuts && hooks?.onShortcutsUpdated) {
      await hooks.onShortcutsUpdated(updated.shortcuts)
    }
    if (
      patch.floatingAutoHideOnBlur !== undefined ||
      patch.floatingSize !== undefined ||
      patch.floatingPosition !== undefined
    ) {
      windows.configureFloatingPreferences({
        floatingSize: updated.floatingSize,
        floatingPosition: updated.floatingPosition,
        floatingAutoHideOnBlur: updated.floatingAutoHideOnBlur
      })
    }
    if (patch.theme) {
      windows.syncTheme(updated.theme)
    }
    windows.broadcastSettingsUpdated(updated)
    return updated
  })

  ipcMain.handle(IPC_CHANNELS.TEST_CONNECTION, (_event, presetId?: string) =>
    orchestrator.testConnection(presetId)
  )

  ipcMain.handle(
    IPC_CHANNELS.SWITCH_DATA_DIRECTORY,
    (_event, targetPath: string, migrate: boolean) =>
      orchestrator.switchDataDirectory(targetPath, migrate)
  )

  ipcMain.handle(IPC_CHANNELS.GET_SCREEN_PERMISSION, () =>
    orchestrator.getScreenPermissionStatus()
  )

  ipcMain.handle(IPC_CHANNELS.OPEN_SCREEN_PERMISSION_SETTINGS, () =>
    orchestrator.openScreenPermissionSettings()
  )

  ipcMain.handle(IPC_CHANNELS.SET_FLOATING_PINNED, (_event, pinned: boolean) => {
    windows.setFloatingPinned(pinned)
  })

  ipcMain.handle(IPC_CHANNELS.CLOSE_FLOATING_WINDOW, () => {
    windows.closeFloatingWindow()
  })

  ipcMain.handle(
    IPC_CHANNELS.OPEN_MAIN_WINDOW,
    (_event, initialTab?: 'history' | 'lexicon' | 'settings') => {
      windows.openMainWindow(initialTab)
    }
  )

  return () => {
    unsubscribeStream()
    ipcMain.removeListener(IPC_CHANNELS.STREAM_SUBSCRIBER_READY, onSubscriberReady)
    for (const channel of Object.values(IPC_CHANNELS)) {
      ipcMain.removeHandler(channel)
    }
  }
}
