import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type SnipLexApi } from '@shared/ipc'
import type { AppSettings, OverlaySessionPayload, SnipStreamEvent } from '@shared/types'

const sniplexApi: SnipLexApi = {
  triggerFullscreenCapture: () => ipcRenderer.invoke(IPC_CHANNELS.TRIGGER_FULLSCREEN_CAPTURE),
  startRegionCapture: () => ipcRenderer.invoke(IPC_CHANNELS.START_REGION_CAPTURE),
  submitRegionCapture: (selection) =>
    ipcRenderer.invoke(IPC_CHANNELS.SUBMIT_REGION_CAPTURE, selection),
  cancelRegionCapture: () => ipcRenderer.invoke(IPC_CHANNELS.CANCEL_REGION_CAPTURE),
  retryCapture: (recordId) => ipcRenderer.invoke(IPC_CHANNELS.RETRY_CAPTURE, recordId),
  lookupWordInRecord: (recordId, word, contextSentence) =>
    ipcRenderer.invoke(IPC_CHANNELS.LOOKUP_WORD_IN_RECORD, recordId, word, contextSentence),
  generateWordSvg: (entryId) => ipcRenderer.invoke(IPC_CHANNELS.GENERATE_WORD_SVG, entryId),
  setWordStatus: (entryId, patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_WORD_STATUS, entryId, patch),

  queryHistory: (query) => ipcRenderer.invoke(IPC_CHANNELS.QUERY_HISTORY, query),
  deleteHistoryRecord: (recordId) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_HISTORY_RECORD, recordId),
  queryLexicon: (query) => ipcRenderer.invoke(IPC_CHANNELS.QUERY_LEXICON, query),
  exportData: (format, filter) => ipcRenderer.invoke(IPC_CHANNELS.EXPORT_DATA, format, filter),

  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.GET_SETTINGS),
  updateSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SETTINGS, patch),
  testConnection: (presetId) => ipcRenderer.invoke(IPC_CHANNELS.TEST_CONNECTION, presetId),
  switchDataDirectory: (targetPath, migrate) =>
    ipcRenderer.invoke(IPC_CHANNELS.SWITCH_DATA_DIRECTORY, targetPath, migrate),
  pickDataDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.PICK_DATA_DIRECTORY),
  getScreenPermissionStatus: () => ipcRenderer.invoke(IPC_CHANNELS.GET_SCREEN_PERMISSION),
  openScreenPermissionSettings: () =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_SCREEN_PERMISSION_SETTINGS),

  setFloatingPinned: (pinned) => ipcRenderer.invoke(IPC_CHANNELS.SET_FLOATING_PINNED, pinned),
  closeFloatingWindow: () => ipcRenderer.invoke(IPC_CHANNELS.CLOSE_FLOATING_WINDOW),
  openMainWindow: (initialTab) => ipcRenderer.invoke(IPC_CHANNELS.OPEN_MAIN_WINDOW, initialTab),

  onStreamEvent: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SnipStreamEvent) => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.SNIP_STREAM_EVENT, wrapped)
    ipcRenderer.send(IPC_CHANNELS.STREAM_SUBSCRIBER_READY)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.SNIP_STREAM_EVENT, wrapped)
    }
  },

  onOverlaySession: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: OverlaySessionPayload) => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.OVERLAY_SESSION_READY, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.OVERLAY_SESSION_READY, wrapped)
    }
  },

  onSettingsUpdated: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: AppSettings) => {
      listener(payload)
    }
    ipcRenderer.on(IPC_CHANNELS.SETTINGS_UPDATED, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.SETTINGS_UPDATED, wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('sniplex', sniplexApi)
