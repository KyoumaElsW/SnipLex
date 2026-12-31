import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  AppSettings,
  AppSettingsPatch,
  CapturedImage,
  CaptureMode,
  CaptureRecord,
  ConnectionTestResult,
  ExportFilter,
  ExportFormat,
  ExportResult,
  HighlightSpan,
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
import type { DesktopPlatformPort } from '@main/ports/desktop-platform'
import type { HttpTransportPort } from '@main/ports/http-transport'
import { DataDirManager } from '@main/storage/data-dir-manager'
import { exportSnipLexData } from '@main/storage/exporter'
import { LocalSecretsStore } from '@main/storage/secrets-store'
import { normalizeLexiconKey } from '@main/storage/normalize-key'
import {
  mimeTypeFromPath,
  type LexiconItemDraft,
  type StoredPresetRecord
} from '@main/storage/sniplex-repository'
import {
  AiGatewayError,
  AiProviderGateway,
  mapTransportExceptionToError,
  type ResolvedModelPreset
} from '@main/ai/ai-gateway'
import {
  buildCaptureSystemPrompt,
  buildCaptureUserPrompt,
  buildSvgDiagramPrompt,
  buildWordLookupSystemPrompt,
  buildWordLookupUserPrompt
} from '@main/ai/prompts'
import { computeHighlightSpans, StructuredStreamParser } from '@main/ai/stream-parser'
import { sanitizeSvg } from '@main/ai/svg-sanitizer'

export interface OrchestratorDeps {
  platform: DesktopPlatformPort
  httpTransport: HttpTransportPort
  /** Fixed directory holding bootstrap.json; defaults to sibling of dataDir */
  bootstrapDir?: string
  /** Optional explicit initial dataDir override (useful in tests) */
  dataDir?: string
}

type StreamListener = (event: SnipStreamEvent) => void

interface PendingCaptureCache {
  image: CapturedImage
  captureMode: CaptureMode
}

export class SnipAnalysisOrchestrator {
  private readonly platform: DesktopPlatformPort
  private readonly gateway: AiProviderGateway
  private readonly dataDirManager: DataDirManager
  private readonly secretsStore: LocalSecretsStore
  private readonly listeners = new Set<StreamListener>()
  private readonly recentCaptures = new Map<string, PendingCaptureCache>()
  private pendingRegionFrame: { displayId: string; scaleFactor: number; image: CapturedImage } | null =
    null
  private activeAbortController: AbortController | null = null

  constructor(deps: OrchestratorDeps) {
    this.platform = deps.platform
    this.gateway = new AiProviderGateway(deps.httpTransport)

    const defaultDataDir = deps.dataDir ?? deps.platform.getDefaultDataDir()
    const bootstrapDir = deps.bootstrapDir ?? join(defaultDataDir, '.bootstrap')

    this.secretsStore = new LocalSecretsStore(bootstrapDir)
    this.dataDirManager = new DataDirManager({
      bootstrapDir,
      defaultDataDir,
      initialDataDir: deps.dataDir
    })
    this.migrateLegacySecretsFromDb()
  }

  /**
   * Losslessly moves any legacy encryptedApiKey stored inside syncable sniplex.db
   * into the machine-local secrets.json store and scrubs the DB copy.
   */
  private migrateLegacySecretsFromDb(): void {
    const config = this.repo.getAppConfig()
    let migrated = false
    for (const preset of config.presets) {
      if (preset.encryptedApiKey) {
        if (!this.secretsStore.hasPresetKey(preset.id)) {
          this.secretsStore.setPresetKey(preset.id, preset.encryptedApiKey)
        }
        preset.encryptedApiKey = null
        migrated = true
      }
    }
    if (migrated) {
      this.repo.saveAppConfig(config)
    }
  }

  private get repo() {
    return this.dataDirManager.getRepository()
  }

  close(): void {
    this.activeAbortController?.abort()
    this.dataDirManager.close()
  }

  onStreamEvent(listener: StreamListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(event: SnipStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  private async resolveActivePreset(presetId?: string | null): Promise<ResolvedModelPreset | null> {
    const config = this.repo.getAppConfig()
    const targetId = presetId ?? config.activePresetId
    if (!targetId) return null

    const stored = config.presets.find((p) => p.id === targetId)
    if (!stored) return null

    const encryptedKey = this.secretsStore.getPresetKey(stored.id) ?? stored.encryptedApiKey
    let apiKey = ''
    if (encryptedKey) {
      try {
        apiKey = await this.platform.decryptSecret(encryptedKey)
      } catch {
        throw new AiGatewayError({
          code: 'UNAUTHORIZED',
          message: `本机无法解密预设「${stored.name}」的 API Key（可能来自跨设备同步或密文损坏），请前往模型设置重新填写。`,
          retryable: false,
          openSettingsRecommended: true
        })
      }
    }

    return {
      id: stored.id,
      name: stored.name,
      protocol: stored.protocol,
      baseUrl: stored.baseUrl,
      model: stored.model,
      apiKey
    }
  }

  private rememberCapture(recordId: string, image: CapturedImage, captureMode: CaptureMode): void {
    this.recentCaptures.set(recordId, { image, captureMode })
    // Keep only the last 5 captures in memory for retry
    if (this.recentCaptures.size > 5) {
      const oldestKey = this.recentCaptures.keys().next().value
      if (oldestKey) this.recentCaptures.delete(oldestKey)
    }
  }

  async triggerFullscreenCapture(options?: {
    onImageCaptured?: (displayId: string) => void
  }): Promise<{ recordId: string }> {
    const permission = await this.platform.getScreenPermissionStatus()
    if (permission === 'denied' || permission === 'not-determined') {
      const recordId = randomUUID()
      options?.onImageCaptured?.(permission)
      this.emit({
        type: 'capture_started',
        recordId,
        captureMode: 'fullscreen',
        startedAt: new Date().toISOString()
      })
      this.emit({
        type: 'error',
        recordId,
        error: {
          code: 'PERMISSION_DENIED',
          message: '缺少屏幕录制权限，请先在系统设置中授予 SnipLex 屏幕录制权限。',
          retryable: true,
          openSettingsRecommended: true
        }
      })
      return { recordId }
    }

    const display = await this.platform.getDisplayAtCursor()
    const image = await this.platform.captureDisplay(display.id)
    options?.onImageCaptured?.(display.id)
    return this.analyzeCapturedImage(image, 'fullscreen')
  }

  async prepareRegionCapture(): Promise<OverlaySessionPayload> {
    const permission = await this.platform.getScreenPermissionStatus()
    if (permission === 'denied' || permission === 'not-determined') {
      const recordId = randomUUID()
      this.emit({
        type: 'capture_started',
        recordId,
        captureMode: 'region',
        startedAt: new Date().toISOString()
      })
      this.emit({
        type: 'error',
        recordId,
        error: {
          code: 'PERMISSION_DENIED',
          message: '缺少屏幕录制权限，请先在系统设置中授予 SnipLex 屏幕录制权限。',
          retryable: true,
          openSettingsRecommended: true
        }
      })
      throw new AiGatewayError({
        code: 'PERMISSION_DENIED',
        message: '缺少屏幕录制权限，请先在系统设置中授予 SnipLex 屏幕录制权限。',
        retryable: true,
        openSettingsRecommended: true
      })
    }

    const display = await this.platform.getDisplayAtCursor()
    const captured = await this.platform.captureDisplay(display.id)
    this.pendingRegionFrame = {
      displayId: display.id,
      scaleFactor: display.scaleFactor,
      image: captured
    }
    const frozenFrameDataUrl = `data:${captured.mimeType};base64,${Buffer.from(captured.bytes).toString('base64')}`
    return { display, frozenFrameDataUrl }
  }

  cancelRegionCapture(): void {
    this.pendingRegionFrame = null
  }

  async submitRegionCapture(selection: RegionSelection): Promise<{ recordId: string }> {
    const pending = this.pendingRegionFrame
    this.pendingRegionFrame = null

    let fullFrame: CapturedImage
    let scaleFactor: number

    if (pending && pending.displayId === selection.displayId) {
      // Reuse the exact frozen frame captured when opening the overlay (zero second screen capture!)
      fullFrame = pending.image
      scaleFactor = pending.scaleFactor
    } else {
      const displays = await this.platform.listDisplays()
      const targetDisplay = displays.find((d) => d.id === selection.displayId)
      if (!targetDisplay) {
        throw new Error(`Display not found: ${selection.displayId}`)
      }
      fullFrame = await this.platform.captureDisplay(targetDisplay.id)
      scaleFactor = targetDisplay.scaleFactor
    }

    const cropped = await this.platform.cropImage(fullFrame, selection.region, scaleFactor)
    return this.analyzeCapturedImage(cropped, 'region')
  }

  async retryCapture(recordId: string): Promise<{ recordId: string }> {
    const cached = this.recentCaptures.get(recordId)
    if (cached) {
      return this.analyzeCapturedImage(cached.image, cached.captureMode)
    }
    const existingRecord = this.repo.getCaptureRecordById(recordId)
    if (existingRecord && existingRecord.imageRelPath) {
      const bytes = this.repo.readCaptureImageBytes(existingRecord.imageRelPath)
      if (bytes) {
        return this.analyzeCapturedImage(
          {
            bytes,
            mimeType: mimeTypeFromPath(existingRecord.imageRelPath),
            width: 0,
            height: 0,
            displayId: 'retry'
          },
          existingRecord.captureMode
        )
      }
    }
    return this.triggerFullscreenCapture()
  }

  private async analyzeCapturedImage(
    image: CapturedImage,
    captureMode: CaptureMode
  ): Promise<{ recordId: string }> {
    const recordId = randomUUID()
    const startedAt = new Date().toISOString()
    this.rememberCapture(recordId, image, captureMode)

    this.activeAbortController?.abort()
    const abortController = new AbortController()
    this.activeAbortController = abortController

    this.emit({
      type: 'capture_started',
      recordId,
      captureMode,
      startedAt
    })

    const config = this.repo.getAppConfig()
    let preset: ResolvedModelPreset | null
    try {
      preset = await this.resolveActivePreset()
    } catch (error) {
      this.emit({
        type: 'error',
        recordId,
        error: mapTransportExceptionToError(error)
      })
      return { recordId }
    }
    if (!preset) {
      this.emit({
        type: 'error',
        recordId,
        error: {
          code: 'NO_ACTIVE_PRESET',
          message: '尚未配置可用的多模态模型预设，请先前往模型设置完成配置。',
          retryable: false,
          openSettingsRecommended: true
        }
      })
      return { recordId }
    }

    const ignoredKeys = this.repo.getIgnoredNormalizedKeys()
    const ignoredSet = new Set(ignoredKeys)
    const systemPrompt = buildCaptureSystemPrompt(ignoredKeys, captureMode)
    const userPrompt = buildCaptureUserPrompt(captureMode)

    let translation = ''
    let sourceText = ''
    let noEnglishReason: string | null = null
    const pendingDrafts: LexiconItemDraft[] = []
    const seenNormalizedKeys = new Set<string>()
    const highlightInputs: Array<{
      term: string
      normalizedKey: string
      category: LexiconItemDraft['category']
    }> = []
    let latestHighlights: HighlightSpan[] = []

    const parser = new StructuredStreamParser({
      onTranslationDelta: (delta, fullText) => {
        translation = fullText
        this.emit({
          type: 'translation_chunk',
          recordId,
          delta,
          fullText
        })
      },
      onTranslationDone: (full) => {
        translation = full
        this.emit({
          type: 'translation_done',
          recordId,
          translation: full
        })
      },
      onSourceTextDone: (text) => {
        sourceText = text
        this.emit({
          type: 'source_text_done',
          recordId,
          sourceText: text,
          highlights: latestHighlights
        })
      },
      onLexiconItem: (draft) => {
        const normalizedKey = normalizeLexiconKey(draft.lemma || draft.term)
        // Enforce local ignore list even if the model occasionally slips a mastered word through
        if (!normalizedKey || ignoredSet.has(normalizedKey)) {
          return
        }
        // Prevent duplicate cards within the same capture
        if (seenNormalizedKeys.has(normalizedKey)) {
          return
        }
        seenNormalizedKeys.add(normalizedKey)

        const normalizedDraft: LexiconItemDraft = {
          ...draft,
          contextSentence: draft.contextSentence || sourceText
        }
        pendingDrafts.push(normalizedDraft)

        // Stream a read-only preview immediately without mutating SQLite before stream completion
        const previewCard = this.repo.previewLexiconCard(normalizedDraft, startedAt)
        highlightInputs.push({
          term: draft.term,
          normalizedKey: previewCard.entry.normalizedKey,
          category: previewCard.entry.category
        })

        if (sourceText) {
          latestHighlights = computeHighlightSpans(sourceText, highlightInputs)
          this.emit({
            type: 'source_text_done',
            recordId,
            sourceText,
            highlights: latestHighlights
          })
        }

        this.emit({
          type: 'lexicon_card',
          recordId,
          card: previewCard
        })
      },
      onNoEnglishText: (reason) => {
        noEnglishReason = reason
      }
    })

    try {
      for await (const delta of this.gateway.streamText({
        preset,
        proxy: config.proxy,
        systemPrompt,
        userPrompt,
        image,
        signal: abortController.signal
      })) {
        parser.feed(delta)
      }
      parser.finish()
    } catch (error) {
      // Flush any complete section already buffered before reporting interruption
      const info = mapTransportExceptionToError(error)
      this.emit({
        type: 'error',
        recordId,
        error: info
      })
      return { recordId }
    }

    if (noEnglishReason || (!translation && !sourceText)) {
      this.emit({
        type: 'error',
        recordId,
        error: {
          code: 'NO_ENGLISH_TEXT',
          message: noEnglishReason ?? '截图中未检测到可翻译的英文内容，请调整截图区域后重试。',
          retryable: true
        }
      })
      return { recordId }
    }

    const imageRelPath = this.repo.saveCaptureImage(recordId, image, startedAt)
    const savedRecord = this.repo.saveCaptureRecordWithDrafts({
      id: recordId,
      createdAt: startedAt,
      captureMode,
      imageRelPath,
      sourceText,
      translation,
      highlights: latestHighlights,
      modelUsed: `${preset.name} (${preset.model})`,
      drafts: pendingDrafts
    })

    this.emit({
      type: 'completed',
      recordId,
      record: savedRecord
    })

    return { recordId }
  }

  async lookupWordInRecord(
    recordId: string,
    word: string,
    contextSentence: string
  ): Promise<ResolvedLexiconCard> {
    const cleanWord = word.trim()
    if (!cleanWord) {
      throw new Error('Word to look up cannot be empty')
    }

    this.emit({
      type: 'word_lookup_started',
      recordId,
      word: cleanWord
    })

    const normalizedKey = normalizeLexiconKey(cleanWord)
    const now = new Date().toISOString()
    const existingRecord = this.repo.getCaptureRecordById(recordId)
    const effectiveSentence = contextSentence.trim() || existingRecord?.sourceText || cleanWord

    // Check local cache first so manual lookups also reuse established core image & SVG
    const cachedEntry = this.repo.findLexiconByNormalizedKey(normalizedKey)
    let resolvedCard: ResolvedLexiconCard

    if (cachedEntry) {
      const reused = this.repo.upsertLexiconCard(
        {
          term: cleanWord,
          lemma: cachedEntry.normalizedKey,
          category: cachedEntry.category,
          contextMeaning:
            cachedEntry.meaningBranches.find((b) => b.isCurrent)?.meaning ??
            cachedEntry.meaningBranches[0]?.meaning ??
            cachedEntry.coreImage,
          coreImage: cachedEntry.coreImage,
          etymologyAnchor: cachedEntry.etymologyAnchor,
          meaningBranches: cachedEntry.meaningBranches,
          contextSentence: effectiveSentence
        },
        now
      )
      resolvedCard = reused
    } else {
      const config = this.repo.getAppConfig()
      const preset = await this.resolveActivePreset()
      if (!preset) {
        throw new AiGatewayError({
          code: 'NO_ACTIVE_PRESET',
          message: '尚未配置可用的多模态模型预设，请先前往模型设置完成配置。',
          retryable: false,
          openSettingsRecommended: true
        })
      }

      const responseText = await this.gateway.collectText({
        preset,
        proxy: config.proxy,
        systemPrompt: buildWordLookupSystemPrompt(),
        userPrompt: buildWordLookupUserPrompt(cleanWord, effectiveSentence)
      })

      let parsedDraft: LexiconItemDraft | null = null
      const parser = new StructuredStreamParser({
        onTranslationDelta: () => {},
        onTranslationDone: () => {},
        onSourceTextDone: () => {},
        onLexiconItem: (draft) => {
          parsedDraft = draft
        },
        onNoEnglishText: () => {}
      })
      parser.feed(responseText)
      parser.finish()

      if (!parsedDraft) {
        throw new Error(`未能解析单词「${cleanWord}」的核心意象结果`)
      }

      const draft = parsedDraft as LexiconItemDraft
      resolvedCard = this.repo.upsertLexiconCard(
        {
          ...draft,
          contextSentence: draft.contextSentence || effectiveSentence
        },
        now
      )
    }

    if (existingRecord) {
      const spans = computeHighlightSpans(existingRecord.sourceText, [
        {
          term: cleanWord,
          normalizedKey: resolvedCard.entry.normalizedKey,
          category: resolvedCard.entry.category
        }
      ])
      this.repo.linkLexiconCardToRecord(recordId, resolvedCard, spans[0])
      const updatedRecord = this.repo.getCaptureRecordById(recordId)
      if (updatedRecord) {
        this.emit({
          type: 'source_text_done',
          recordId,
          sourceText: updatedRecord.sourceText,
          highlights: updatedRecord.highlights
        })
      }
    }

    this.emit({
      type: 'word_lookup_done',
      recordId,
      word: cleanWord,
      card: resolvedCard
    })

    return resolvedCard
  }

  async generateWordSvg(entryId: string): Promise<{ entryId: string; svgDiagram: string }> {
    const entry = this.repo.getLexiconEntryById(entryId)
    if (!entry) {
      throw new Error(`Lexicon entry not found: ${entryId}`)
    }

    if (entry.svgDiagram) {
      return { entryId, svgDiagram: entry.svgDiagram }
    }

    const config = this.repo.getAppConfig()
    const preset = await this.resolveActivePreset()
    if (!preset) {
      throw new AiGatewayError({
        code: 'NO_ACTIVE_PRESET',
        message: '尚未配置可用的模型预设，无法生成 SVG 意象图。',
        retryable: false,
        openSettingsRecommended: true
      })
    }

    const rawSvg = await this.gateway.collectText({
      preset,
      proxy: config.proxy,
      systemPrompt: '你是极简信息图矢量绘制专家，只输出干净合法的纯 <svg> 代码。',
      userPrompt: buildSvgDiagramPrompt(entry)
    })

    const sanitized = sanitizeSvg(rawSvg)
    this.repo.saveWordSvg(entryId, sanitized)

    return { entryId, svgDiagram: sanitized }
  }

  async setWordStatus(
    entryId: string,
    patch: { ignored?: boolean; favorited?: boolean }
  ): Promise<LexiconEntry> {
    return this.repo.setWordStatus(entryId, patch)
  }

  async queryHistory(query?: HistoryQuery): Promise<CaptureRecord[]> {
    return this.repo.queryHistory(query)
  }

  async deleteHistoryRecord(recordId: string): Promise<{ deleted: boolean }> {
    return { deleted: this.repo.deleteHistoryRecord(recordId) }
  }

  async queryLexicon(query?: LexiconQuery): Promise<LexiconEntryWithContexts[]> {
    return this.repo.queryLexicon(query)
  }

  async exportData(format: ExportFormat, filter?: ExportFilter): Promise<ExportResult> {
    return exportSnipLexData(this.repo, format, filter)
  }

  async getSettings(): Promise<AppSettings> {
    const config = this.repo.getAppConfig()
    let launchAtStartup = config.launchAtStartup
    try {
      launchAtStartup = await this.platform.getLaunchAtStartup()
    } catch {
      // keep stored preference if platform check unavailable
    }
    return {
      presets: config.presets.map((preset) => ({
        id: preset.id,
        name: preset.name,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        model: preset.model,
        hasApiKey: this.secretsStore.hasPresetKey(preset.id) || Boolean(preset.encryptedApiKey)
      })),
      activePresetId: config.activePresetId,
      proxy: { ...config.proxy },
      shortcuts: { ...config.shortcuts },
      dataDir: this.dataDirManager.getCurrentDataDir(),
      launchAtStartup,
      ttsAccent: config.ttsAccent,
      theme: config.theme,
      floatingSize: { ...config.floatingSize },
      floatingPosition: config.floatingPosition ? { ...config.floatingPosition } : null,
      floatingAutoHideOnBlur: config.floatingAutoHideOnBlur
    }
  }

  async updateSettings(patch: AppSettingsPatch): Promise<AppSettings> {
    const current = this.repo.getAppConfig()

    if (patch.presets) {
      const nextPresets: StoredPresetRecord[] = []

      for (const input of patch.presets) {
        const id = input.id ?? randomUUID()
        if (input.apiKey !== undefined && input.apiKey !== '') {
          const encryptedApiKey = await this.platform.encryptSecret(input.apiKey)
          this.secretsStore.setPresetKey(id, encryptedApiKey)
        }
        nextPresets.push({
          id,
          name: input.name,
          protocol: input.protocol,
          baseUrl: input.baseUrl,
          model: input.model,
          // Never store machine-bound safeStorage ciphertext in syncable SQLite DB
          encryptedApiKey: null
        })
      }

      this.secretsStore.pruneToPresetIds(new Set(nextPresets.map((p) => p.id)))
      current.presets = nextPresets
      if (current.activePresetId && !nextPresets.some((p) => p.id === current.activePresetId)) {
        current.activePresetId = nextPresets[0]?.id ?? null
      }
    }

    if (patch.activePresetId !== undefined) {
      current.activePresetId = patch.activePresetId
    }
    if (patch.proxy) {
      current.proxy = { ...patch.proxy }
    }
    if (patch.shortcuts) {
      current.shortcuts = { ...patch.shortcuts }
    }
    if (patch.launchAtStartup !== undefined) {
      await this.platform.setLaunchAtStartup(patch.launchAtStartup)
      current.launchAtStartup = patch.launchAtStartup
    }
    if (patch.ttsAccent) {
      current.ttsAccent = patch.ttsAccent
    }
    if (patch.theme) {
      current.theme = patch.theme
    }
    if (patch.floatingSize) {
      current.floatingSize = {
        width: Math.max(360, Math.round(patch.floatingSize.width)),
        height: Math.max(320, Math.round(patch.floatingSize.height))
      }
    }
    if (patch.floatingPosition !== undefined) {
      current.floatingPosition = patch.floatingPosition
        ? {
            x: Math.round(patch.floatingPosition.x),
            y: Math.round(patch.floatingPosition.y)
          }
        : null
    }
    if (patch.floatingAutoHideOnBlur !== undefined) {
      current.floatingAutoHideOnBlur = patch.floatingAutoHideOnBlur
    }

    this.repo.saveAppConfig(current)
    return this.getSettings()
  }

  async testConnection(presetId?: string): Promise<ConnectionTestResult> {
    const config = this.repo.getAppConfig()
    let preset: ResolvedModelPreset | null
    try {
      preset = await this.resolveActivePreset(presetId)
    } catch (error) {
      const info = mapTransportExceptionToError(error)
      return {
        ok: false,
        latencyMs: 0,
        message: info.message,
        errorCode: info.code
      }
    }
    if (!preset) {
      return {
        ok: false,
        latencyMs: 0,
        message: '未找到待测试的模型预设',
        errorCode: 'NO_ACTIVE_PRESET'
      }
    }

    return this.gateway.testPresetConnection(preset, config.proxy)
  }

  async switchDataDirectory(targetPath: string, migrate: boolean): Promise<{ dataDir: string }> {
    const result = this.dataDirManager.switchDataDirectory(targetPath, migrate)
    this.migrateLegacySecretsFromDb()
    return result
  }

  async getScreenPermissionStatus(): Promise<ScreenPermissionStatus> {
    return this.platform.getScreenPermissionStatus()
  }

  async openScreenPermissionSettings(): Promise<void> {
    await this.platform.openScreenPermissionSettings()
  }
}
