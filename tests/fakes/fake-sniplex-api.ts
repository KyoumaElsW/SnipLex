import type { SnipLexApi } from '@shared/ipc'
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
  OverlaySessionPayload,
  RegionSelection,
  ResolvedLexiconCard,
  ScreenPermissionStatus,
  SnipStreamEvent
} from '@shared/types'
import { DEFAULT_FLOATING_SIZE, DEFAULT_SHORTCUTS } from '@shared/types'

export class FakeSnipLexApi implements SnipLexApi {
  settings: AppSettings = {
    presets: [],
    activePresetId: null,
    proxy: { mode: 'system' },
    shortcuts: { ...DEFAULT_SHORTCUTS },
    dataDir: '/mock/sniplex-data',
    launchAtStartup: false,
    ttsAccent: 'en-US',
    theme: 'light',
    floatingSize: { ...DEFAULT_FLOATING_SIZE },
    floatingPosition: null,
    floatingAutoHideOnBlur: false
  }

  history: CaptureRecord[] = []
  lexicon: LexiconEntryWithContexts[] = []
  screenPermission: ScreenPermissionStatus = 'granted'

  floatingPinned = true
  floatingClosedCount = 0
  regionCancelledCount = 0
  fullscreenTriggerCount = 0
  openPermissionSettingsCount = 0
  pickedDirectoryPath: string | null = null
  submittedRegions: RegionSelection[] = []
  openedMainTabs: Array<'history' | 'lexicon' | 'settings' | undefined> = []

  private readonly streamListeners = new Set<(event: SnipStreamEvent) => void>()
  private readonly overlayListeners = new Set<(payload: OverlaySessionPayload) => void>()
  private readonly settingsListeners = new Set<(settings: AppSettings) => void>()

  emitStreamEvent(event: SnipStreamEvent): void {
    for (const listener of this.streamListeners) {
      listener(event)
    }
  }

  emitOverlaySession(payload: OverlaySessionPayload): void {
    for (const listener of this.overlayListeners) {
      listener(payload)
    }
  }

  async triggerFullscreenCapture(): Promise<{ recordId: string }> {
    this.fullscreenTriggerCount += 1
    return { recordId: `rec-${this.fullscreenTriggerCount}` }
  }

  async startRegionCapture(): Promise<void> {
    // no-op
  }

  async submitRegionCapture(selection: RegionSelection): Promise<{ recordId: string }> {
    this.submittedRegions.push(selection)
    return { recordId: `region-${this.submittedRegions.length}` }
  }

  async cancelRegionCapture(): Promise<void> {
    this.regionCancelledCount += 1
  }

  readonly statusUpdates: Array<{ entryId: string; patch: { ignored?: boolean; favorited?: boolean } }> = []
  readonly lookupCalls: Array<{ recordId: string; word: string; contextSentence: string }> = []
  readonly svgRequests: string[] = []
  readonly retriedRecordIds: string[] = []

  async retryCapture(recordId: string): Promise<{ recordId: string }> {
    this.retriedRecordIds.push(recordId)
    return { recordId }
  }

  async lookupWordInRecord(
    recordId: string,
    word: string,
    contextSentence: string
  ): Promise<ResolvedLexiconCard> {
    this.lookupCalls.push({ recordId, word, contextSentence })
    const now = new Date().toISOString()
    const card: ResolvedLexiconCard = {
      entry: {
        id: `entry-${word.toLowerCase()}`,
        normalizedKey: word.toLowerCase(),
        displayTerm: word,
        category: 'advanced',
        coreImage: `核心意象画面：${word}`,
        etymologyAnchor: `词源锚点：${word}`,
        meaningBranches: [
          {
            meaning: `${word} 的语境义`,
            bridgeFromImage: '由核心意象直接引申',
            example: contextSentence,
            isCurrent: true
          }
        ],
        svgDiagram: null,
        isFavorited: false,
        isIgnored: false,
        firstSeenAt: now,
        lastSeenAt: now,
        encounterCount: 1
      },
      contextMeaning: `${word} 的语境义`,
      matchedBranchIndex: 0,
      contextSentence,
      reusedFromCache: false
    }
    this.lexicon.push({ ...card.entry, contexts: [] })
    return card
  }

  async generateWordSvg(entryId: string): Promise<{ entryId: string; svgDiagram: string }> {
    this.svgRequests.push(entryId)
    const svgDiagram =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><circle cx="60" cy="40" r="24" /></svg>'
    const found = this.lexicon.find((item) => item.id === entryId)
    if (found) found.svgDiagram = svgDiagram
    return { entryId, svgDiagram }
  }

  async setWordStatus(
    entryId: string,
    patch: { ignored?: boolean; favorited?: boolean }
  ): Promise<LexiconEntry> {
    this.statusUpdates.push({ entryId, patch })
    let found = this.lexicon.find((item) => item.id === entryId)
    if (!found) {
      const now = new Date().toISOString()
      found = {
        id: entryId,
        normalizedKey: entryId,
        displayTerm: entryId,
        category: 'polysemy',
        coreImage: '',
        etymologyAnchor: '',
        meaningBranches: [],
        svgDiagram: null,
        isFavorited: false,
        isIgnored: false,
        firstSeenAt: now,
        lastSeenAt: now,
        encounterCount: 1,
        contexts: []
      }
      this.lexicon.push(found)
    }
    if (patch.ignored !== undefined) found.isIgnored = patch.ignored
    if (patch.favorited !== undefined) found.isFavorited = patch.favorited
    return { ...found }
  }

  readonly exportCalls: Array<{ format: ExportFormat; filter?: ExportFilter }> = []
  readonly switchedDirs: Array<{ targetPath: string; migrate: boolean }> = []

  async queryHistory(query?: HistoryQuery): Promise<CaptureRecord[]> {
    const search = query?.search?.trim().toLowerCase()
    const filtered = search
      ? this.history.filter(
          (r) =>
            r.sourceText.toLowerCase().includes(search) ||
            r.translation.toLowerCase().includes(search)
        )
      : this.history
    return structuredClone(filtered)
  }

  async deleteHistoryRecord(recordId: string): Promise<{ deleted: boolean }> {
    const before = this.history.length
    this.history = this.history.filter((r) => r.id !== recordId)
    return { deleted: this.history.length < before }
  }

  async queryLexicon(query?: LexiconQuery): Promise<LexiconEntryWithContexts[]> {
    const search = query?.search?.trim().toLowerCase()
    const filtered = this.lexicon.filter((entry) => {
      if (query?.category && entry.category !== query.category) return false
      if (query?.onlyFavorited && !entry.isFavorited) return false
      if (query?.onlyIgnored && !entry.isIgnored) return false
      if (query?.includeIgnored === false && entry.isIgnored) return false
      if (
        search &&
        !entry.displayTerm.toLowerCase().includes(search) &&
        !entry.coreImage.toLowerCase().includes(search)
      ) {
        return false
      }
      return true
    })
    return structuredClone(filtered)
  }

  async exportData(format: ExportFormat, filter?: ExportFilter): Promise<ExportResult> {
    this.exportCalls.push({ format, filter })
    return {
      filePath: `/mock/export.${format === 'markdown' ? 'md' : 'json'}`,
      format,
      recordCount: this.history.length,
      lexiconCount: this.lexicon.length
    }
  }

  async getSettings(): Promise<AppSettings> {
    return structuredClone(this.settings)
  }

  async updateSettings(patch: AppSettingsPatch): Promise<AppSettings> {
    if (patch.presets) {
      this.settings.presets = patch.presets.map((p, idx) => ({
        id: p.id ?? `preset-${idx}`,
        name: p.name,
        protocol: p.protocol,
        baseUrl: p.baseUrl,
        model: p.model,
        hasApiKey:
          Boolean(p.apiKey) ||
          this.settings.presets.some((existing) => existing.id === p.id && existing.hasApiKey)
      }))
    }
    if (patch.proxy) this.settings.proxy = { ...patch.proxy }
    if (patch.shortcuts) this.settings.shortcuts = { ...patch.shortcuts }
    if (patch.launchAtStartup !== undefined) this.settings.launchAtStartup = patch.launchAtStartup
    if (patch.ttsAccent) this.settings.ttsAccent = patch.ttsAccent
    if (patch.theme) this.settings.theme = patch.theme
    if (patch.floatingSize) this.settings.floatingSize = { ...patch.floatingSize }
    if (patch.floatingPosition !== undefined) {
      this.settings.floatingPosition = patch.floatingPosition
        ? { ...patch.floatingPosition }
        : null
    }
    if (patch.floatingAutoHideOnBlur !== undefined) {
      this.settings.floatingAutoHideOnBlur = patch.floatingAutoHideOnBlur
    }
    if (patch.activePresetId !== undefined) this.settings.activePresetId = patch.activePresetId
    const next = await this.getSettings()
    for (const listener of this.settingsListeners) {
      listener(next)
    }
    return next
  }

  async testConnection(_presetId?: string): Promise<ConnectionTestResult> {
    return { ok: true, latencyMs: 42, message: '连接成功 (42ms)' }
  }

  async switchDataDirectory(targetPath: string, migrate: boolean): Promise<{ dataDir: string }> {
    this.switchedDirs.push({ targetPath, migrate })
    this.settings.dataDir = targetPath
    return { dataDir: targetPath }
  }

  async pickDataDirectory(): Promise<string | null> {
    return this.pickedDirectoryPath
  }

  async getScreenPermissionStatus(): Promise<ScreenPermissionStatus> {
    return this.screenPermission
  }

  async openScreenPermissionSettings(): Promise<void> {
    this.openPermissionSettingsCount += 1
  }

  async setFloatingPinned(pinned: boolean): Promise<void> {
    this.floatingPinned = pinned
  }

  async closeFloatingWindow(): Promise<void> {
    this.floatingClosedCount += 1
  }

  async openMainWindow(initialTab?: 'history' | 'lexicon' | 'settings'): Promise<void> {
    this.openedMainTabs.push(initialTab)
  }

  onStreamEvent(listener: (event: SnipStreamEvent) => void): () => void {
    this.streamListeners.add(listener)
    return () => {
      this.streamListeners.delete(listener)
    }
  }

  onOverlaySession(listener: (payload: OverlaySessionPayload) => void): () => void {
    this.overlayListeners.add(listener)
    return () => {
      this.overlayListeners.delete(listener)
    }
  }

  onSettingsUpdated(listener: (settings: AppSettings) => void): () => void {
    this.settingsListeners.add(listener)
    return () => {
      this.settingsListeners.delete(listener)
    }
  }
}
