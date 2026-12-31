export type WindowRole = 'main' | 'floating' | 'overlay'

export type CaptureMode = 'fullscreen' | 'region'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface DisplayInfo {
  id: string
  label: string
  bounds: Rect
  workArea: Rect
  scaleFactor: number
  isPrimary: boolean
}

export interface RegionSelection {
  displayId: string
  /** Logical screen coordinates relative to the target display */
  region: Rect
}

export interface CapturedImage {
  /** Encoded image bytes (PNG or WebP) */
  bytes: Uint8Array
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg'
  width: number
  height: number
  displayId: string
}

export type LexiconCategory = 'polysemy' | 'phrase' | 'advanced'

export const LEXICON_CATEGORY_LABELS: Record<LexiconCategory, string> = {
  polysemy: '熟词僻义 / 多义词',
  phrase: '短语 / 地道搭配',
  advanced: '高阶生词'
}

export interface MeaningBranch {
  meaning: string
  bridgeFromImage: string
  example: string
  isCurrent: boolean
}

export interface HighlightSpan {
  term: string
  normalizedKey: string
  category: LexiconCategory
  start: number
  end: number
}

export interface LexiconEntry {
  id: string
  normalizedKey: string
  displayTerm: string
  category: LexiconCategory
  coreImage: string
  etymologyAnchor: string
  meaningBranches: MeaningBranch[]
  svgDiagram: string | null
  isFavorited: boolean
  isIgnored: boolean
  firstSeenAt: string
  lastSeenAt: string
  encounterCount: number
}

export interface RecordLexiconLink {
  recordId: string
  entryId: string
  contextMeaning: string
  matchedBranchIndex: number
  contextSentence: string
}

export interface ResolvedLexiconCard {
  entry: LexiconEntry
  contextMeaning: string
  matchedBranchIndex: number
  contextSentence: string
  reusedFromCache: boolean
}

export interface CaptureRecord {
  id: string
  createdAt: string
  captureMode: CaptureMode
  imageRelPath: string
  imageDataUrl?: string
  sourceText: string
  translation: string
  highlights: HighlightSpan[]
  modelUsed: string
  cards: ResolvedLexiconCard[]
}

export type AiProviderProtocol = 'gemini' | 'openai-compatible' | 'claude'

export interface AiModelPreset {
  id: string
  name: string
  protocol: AiProviderProtocol
  baseUrl: string
  model: string
  hasApiKey: boolean
}

export interface AiModelPresetInput {
  id?: string
  name: string
  protocol: AiProviderProtocol
  baseUrl: string
  model: string
  /** Optional when editing an existing preset without changing the stored key */
  apiKey?: string
}

export type ProxyMode = 'system' | 'direct' | 'manual'

export interface ProxyConfig {
  mode: ProxyMode
  url?: string
}

export interface ShortcutConfig {
  fullscreen: string
  region: string
  toggleFloating?: string
}

export interface ShortcutRegistrationResult {
  accelerator: string
  registered: boolean
  conflictReason?: string
}

export interface ShortcutBindingStatus {
  fullscreen: ShortcutRegistrationResult
  region: ShortcutRegistrationResult
  toggleFloating?: ShortcutRegistrationResult
}

export type MainTab = 'history' | 'lexicon' | 'settings'

export type TtsAccent = 'en-US' | 'en-GB'

export type ThemeMode = 'light' | 'dark' | 'system'

export interface FloatingWindowSize {
  width: number
  height: number
}

export interface AppSettings {
  presets: AiModelPreset[]
  activePresetId: string | null
  proxy: ProxyConfig
  shortcuts: ShortcutConfig
  shortcutStatus?: ShortcutBindingStatus
  dataDir: string
  launchAtStartup: boolean
  ttsAccent: TtsAccent
  theme: ThemeMode
  floatingSize: FloatingWindowSize
  floatingPosition: Point | null
  floatingAutoHideOnBlur: boolean
}

export interface AppSettingsPatch {
  presets?: AiModelPresetInput[]
  activePresetId?: string | null
  proxy?: ProxyConfig
  shortcuts?: ShortcutConfig
  launchAtStartup?: boolean
  ttsAccent?: TtsAccent
  theme?: ThemeMode
  floatingSize?: FloatingWindowSize
  floatingPosition?: Point | null
  floatingAutoHideOnBlur?: boolean
}

export type SnipErrorCode =
  | 'NO_ACTIVE_PRESET'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'PROXY_ERROR'
  | 'TIMEOUT'
  | 'NO_ENGLISH_TEXT'
  | 'PERMISSION_DENIED'
  | 'STREAM_INTERRUPTED'
  | 'UNKNOWN'

export interface SnipErrorInfo {
  code: SnipErrorCode
  message: string
  retryable: boolean
  openSettingsRecommended?: boolean
}

export type SnipStreamEvent =
  | {
      type: 'capture_started'
      recordId: string
      captureMode: CaptureMode
      startedAt: string
    }
  | {
      type: 'translation_chunk'
      recordId: string
      delta: string
      fullText: string
    }
  | {
      type: 'translation_done'
      recordId: string
      translation: string
    }
  | {
      type: 'source_text_done'
      recordId: string
      sourceText: string
      highlights: HighlightSpan[]
    }
  | {
      type: 'lexicon_card'
      recordId: string
      card: ResolvedLexiconCard
    }
  | {
      type: 'word_lookup_started'
      recordId: string
      word: string
    }
  | {
      type: 'word_lookup_done'
      recordId: string
      word: string
      card: ResolvedLexiconCard
    }
  | {
      type: 'completed'
      recordId: string
      record: CaptureRecord
    }
  | {
      type: 'error'
      recordId: string
      error: SnipErrorInfo
    }

export interface HistoryQuery {
  search?: string
  limit?: number
  offset?: number
}

export interface LexiconQuery {
  search?: string
  category?: LexiconCategory
  onlyFavorited?: boolean
  includeIgnored?: boolean
  onlyIgnored?: boolean
  limit?: number
  offset?: number
}

export interface LexiconEntryWithContexts extends LexiconEntry {
  contexts: Array<{
    recordId: string
    createdAt: string
    contextMeaning: string
    matchedBranchIndex: number
    contextSentence: string
  }>
}

export type ExportFormat = 'markdown' | 'json'

export interface ExportFilter {
  fromDate?: string
  toDate?: string
  onlyFavorited?: boolean
  includeHistory?: boolean
  includeLexicon?: boolean
  outputPath?: string
}

export interface ExportResult {
  filePath: string
  format: ExportFormat
  recordCount: number
  lexiconCount: number
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number
  message: string
  errorCode?: SnipErrorCode
}

export type ScreenPermissionStatus = 'granted' | 'denied' | 'not-determined' | 'unsupported'

export interface OverlaySessionPayload {
  display: DisplayInfo
  /** Data URL of the frozen display frame rendered behind the selection mask */
  frozenFrameDataUrl: string
}

export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  fullscreen: 'Alt+1',
  region: 'Alt+2',
  toggleFloating: 'Alt+3'
}

export const DEFAULT_FLOATING_SIZE: FloatingWindowSize = {
  width: 460,
  height: 640
}
