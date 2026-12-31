import type {
  AppSettings,
  AppSettingsPatch,
  CaptureRecord,
  ConnectionTestResult,
  ExportFilter,
  ExportFormat,
  ExportResult,
  HistoryQuery,
  LexiconEntry,
  LexiconEntryWithContexts,
  LexiconQuery,
  MainTab,
  OverlaySessionPayload,
  RegionSelection,
  ResolvedLexiconCard,
  ScreenPermissionStatus,
  SnipStreamEvent
} from './types'

export const IPC_CHANNELS = {
  // Capture & analysis commands
  TRIGGER_FULLSCREEN_CAPTURE: 'sniplex:trigger-fullscreen-capture',
  START_REGION_CAPTURE: 'sniplex:start-region-capture',
  SUBMIT_REGION_CAPTURE: 'sniplex:submit-region-capture',
  CANCEL_REGION_CAPTURE: 'sniplex:cancel-region-capture',
  RETRY_CAPTURE: 'sniplex:retry-capture',
  LOOKUP_WORD_IN_RECORD: 'sniplex:lookup-word-in-record',
  GENERATE_WORD_SVG: 'sniplex:generate-word-svg',
  SET_WORD_STATUS: 'sniplex:set-word-status',

  // History, lexicon & export commands
  QUERY_HISTORY: 'sniplex:query-history',
  DELETE_HISTORY_RECORD: 'sniplex:delete-history-record',
  QUERY_LEXICON: 'sniplex:query-lexicon',
  EXPORT_DATA: 'sniplex:export-data',

  // Settings & platform commands
  GET_SETTINGS: 'sniplex:get-settings',
  UPDATE_SETTINGS: 'sniplex:update-settings',
  TEST_CONNECTION: 'sniplex:test-connection',
  SWITCH_DATA_DIRECTORY: 'sniplex:switch-data-directory',
  PICK_DATA_DIRECTORY: 'sniplex:pick-data-directory',
  GET_SCREEN_PERMISSION: 'sniplex:get-screen-permission',
  OPEN_SCREEN_PERMISSION_SETTINGS: 'sniplex:open-screen-permission-settings',

  // Window control commands
  SET_FLOATING_PINNED: 'sniplex:set-floating-pinned',
  CLOSE_FLOATING_WINDOW: 'sniplex:close-floating-window',
  OPEN_MAIN_WINDOW: 'sniplex:open-main-window',

  // Main -> Renderer push events
  SNIP_STREAM_EVENT: 'sniplex:stream-event',
  STREAM_SUBSCRIBER_READY: 'sniplex:stream-subscriber-ready',
  OVERLAY_SESSION_READY: 'sniplex:overlay-session-ready',
  SETTINGS_UPDATED: 'sniplex:settings-updated'
} as const

export interface SnipLexApi {
  // Capture & analysis
  triggerFullscreenCapture(): Promise<{ recordId: string }>
  startRegionCapture(): Promise<void>
  submitRegionCapture(selection: RegionSelection): Promise<{ recordId: string }>
  cancelRegionCapture(): Promise<void>
  retryCapture(recordId: string): Promise<{ recordId: string }>
  lookupWordInRecord(
    recordId: string,
    word: string,
    contextSentence: string
  ): Promise<ResolvedLexiconCard>
  generateWordSvg(entryId: string): Promise<{ entryId: string; svgDiagram: string }>
  setWordStatus(
    entryId: string,
    patch: { ignored?: boolean; favorited?: boolean }
  ): Promise<LexiconEntry>

  // History, lexicon & export
  queryHistory(query?: HistoryQuery): Promise<CaptureRecord[]>
  deleteHistoryRecord(recordId: string): Promise<{ deleted: boolean }>
  queryLexicon(query?: LexiconQuery): Promise<LexiconEntryWithContexts[]>
  exportData(format: ExportFormat, filter?: ExportFilter): Promise<ExportResult>

  // Settings & platform
  getSettings(): Promise<AppSettings>
  updateSettings(patch: AppSettingsPatch): Promise<AppSettings>
  testConnection(presetId?: string): Promise<ConnectionTestResult>
  switchDataDirectory(targetPath: string, migrate: boolean): Promise<{ dataDir: string }>
  pickDataDirectory(): Promise<string | null>
  getScreenPermissionStatus(): Promise<ScreenPermissionStatus>
  openScreenPermissionSettings(): Promise<void>

  // Window controls
  setFloatingPinned(pinned: boolean): Promise<void>
  closeFloatingWindow(): Promise<void>
  openMainWindow(initialTab?: MainTab): Promise<void>

  // Event subscriptions (return unsubscribe function)
  onStreamEvent(listener: (event: SnipStreamEvent) => void): () => void
  onOverlaySession(listener: (payload: OverlaySessionPayload) => void): () => void
  onSettingsUpdated(listener: (settings: AppSettings) => void): () => void
}
