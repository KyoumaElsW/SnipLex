import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import type {
  AiModelPreset,
  AiProviderProtocol,
  CapturedImage,
  CaptureMode,
  CaptureRecord,
  FloatingWindowSize,
  HighlightSpan,
  HistoryQuery,
  LexiconCategory,
  LexiconEntry,
  LexiconEntryWithContexts,
  LexiconQuery,
  MeaningBranch,
  Point,
  ProxyConfig,
  ResolvedLexiconCard,
  ShortcutConfig,
  ThemeMode,
  TtsAccent
} from '@shared/types'
import { DEFAULT_FLOATING_SIZE, DEFAULT_SHORTCUTS } from '@shared/types'
import { normalizeLexiconKey } from './normalize-key'

export interface StoredPresetRecord {
  id: string
  name: string
  protocol: AiProviderProtocol
  baseUrl: string
  model: string
  encryptedApiKey: string | null
}

export interface PersistedAppConfig {
  presets: StoredPresetRecord[]
  activePresetId: string | null
  proxy: ProxyConfig
  shortcuts: ShortcutConfig
  launchAtStartup: boolean
  ttsAccent: TtsAccent
  theme: ThemeMode
  floatingSize: FloatingWindowSize
  floatingPosition: Point | null
  floatingAutoHideOnBlur: boolean
}

export interface LexiconItemDraft {
  term: string
  lemma?: string
  category: LexiconCategory
  contextMeaning: string
  coreImage: string
  etymologyAnchor: string
  meaningBranches: MeaningBranch[]
  contextSentence: string
}

export interface SaveCaptureInput {
  id: string
  createdAt: string
  captureMode: CaptureMode
  imageRelPath: string
  sourceText: string
  translation: string
  highlights: HighlightSpan[]
  modelUsed: string
  cards: ResolvedLexiconCard[]
}

interface CaptureRecordRow {
  id: string
  created_at: string
  capture_mode: string
  image_rel_path: string
  source_text: string
  translation: string
  highlights_json: string
  model_used: string
}

interface LexiconEntryRow {
  id: string
  normalized_key: string
  display_term: string
  category: string
  core_image: string
  etymology_anchor: string
  meaning_branches_json: string
  svg_diagram: string | null
  is_favorited: number
  is_ignored: number
  first_seen_at: string
  last_seen_at: string
  encounter_count: number
}

interface RecordLinkJoinedRow extends LexiconEntryRow {
  record_id: string
  context_meaning: string
  matched_branch_index: number
  context_sentence: string
  sort_order: number
}

interface ContextJoinedRow {
  entry_id: string
  record_id: string
  created_at: string
  context_meaning: string
  matched_branch_index: number
  context_sentence: string
}

const DEFAULT_PERSISTED_CONFIG: PersistedAppConfig = {
  presets: [],
  activePresetId: null,
  proxy: { mode: 'system' },
  shortcuts: { ...DEFAULT_SHORTCUTS },
  launchAtStartup: false,
  ttsAccent: 'en-US',
  theme: 'system',
  floatingSize: { ...DEFAULT_FLOATING_SIZE },
  floatingPosition: null,
  floatingAutoHideOnBlur: false
}

function rowToLexiconEntry(row: LexiconEntryRow): LexiconEntry {
  return {
    id: row.id,
    normalizedKey: row.normalized_key,
    displayTerm: row.display_term,
    category: row.category as LexiconCategory,
    coreImage: row.core_image,
    etymologyAnchor: row.etymology_anchor,
    meaningBranches: JSON.parse(row.meaning_branches_json) as MeaningBranch[],
    svgDiagram: row.svg_diagram,
    isFavorited: Boolean(row.is_favorited),
    isIgnored: Boolean(row.is_ignored),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    encounterCount: row.encounter_count
  }
}

export function mimeTypeFromPath(filePath: string): CapturedImage['mimeType'] {
  switch (extname(filePath).toLowerCase()) {
    case '.webp':
      return 'image/webp'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    default:
      return 'image/png'
  }
}

function extFromMime(mimeType: CapturedImage['mimeType']): string {
  switch (mimeType) {
    case 'image/webp':
      return 'webp'
    case 'image/jpeg':
      return 'jpg'
    default:
      return 'png'
  }
}

function toFtsMatchQuery(rawSearch: string): string | null {
  const tokens = rawSearch
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/["'*^():-]/g, ''))
    .filter((token) => token.length > 0)
  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token}"*`).join(' ')
}

export class SnipLexRepository {
  private readonly dataDir: string
  private readonly dbPath: string
  private readonly db: DatabaseSync
  private closed = false

  constructor(dataDir: string) {
    this.dataDir = resolve(dataDir)
    mkdirSync(this.dataDir, { recursive: true })
    mkdirSync(join(this.dataDir, 'images'), { recursive: true })

    this.dbPath = join(this.dataDir, 'sniplex.db')
    this.db = new DatabaseSync(this.dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.migrate()
  }

  getDataDir(): string {
    return this.dataDir
  }

  getDbPath(): string {
    return this.dbPath
  }

  private migrate(): void {
    const versionRow = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    const currentVersion = versionRow?.user_version ?? 0

    if (currentVersion < 1) {
      this.db.exec(`
        BEGIN;

        CREATE TABLE IF NOT EXISTS capture_records (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          capture_mode TEXT NOT NULL,
          image_rel_path TEXT NOT NULL,
          source_text TEXT NOT NULL,
          translation TEXT NOT NULL,
          highlights_json TEXT NOT NULL,
          model_used TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_capture_records_created_at
          ON capture_records(created_at DESC);

        CREATE VIRTUAL TABLE IF NOT EXISTS capture_records_fts USING fts5(
          record_id UNINDEXED,
          source_text,
          translation,
          tokenize = 'unicode61'
        );

        CREATE TABLE IF NOT EXISTS lexicon_entries (
          id TEXT PRIMARY KEY,
          normalized_key TEXT NOT NULL UNIQUE,
          display_term TEXT NOT NULL,
          category TEXT NOT NULL,
          core_image TEXT NOT NULL,
          etymology_anchor TEXT NOT NULL,
          meaning_branches_json TEXT NOT NULL,
          svg_diagram TEXT,
          is_favorited INTEGER NOT NULL DEFAULT 0,
          is_ignored INTEGER NOT NULL DEFAULT 0,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          encounter_count INTEGER NOT NULL DEFAULT 1
        );

        CREATE INDEX IF NOT EXISTS idx_lexicon_entries_category
          ON lexicon_entries(category);
        CREATE INDEX IF NOT EXISTS idx_lexicon_entries_flags
          ON lexicon_entries(is_ignored, is_favorited, last_seen_at DESC);

        CREATE TABLE IF NOT EXISTS record_lexicon_links (
          record_id TEXT NOT NULL REFERENCES capture_records(id) ON DELETE CASCADE,
          entry_id TEXT NOT NULL REFERENCES lexicon_entries(id) ON DELETE CASCADE,
          context_meaning TEXT NOT NULL,
          matched_branch_index INTEGER NOT NULL DEFAULT 0,
          context_sentence TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (record_id, entry_id)
        );

        CREATE INDEX IF NOT EXISTS idx_record_lexicon_links_entry
          ON record_lexicon_links(entry_id);

        CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL
        );

        PRAGMA user_version = 1;
        COMMIT;
      `)
    }
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;')
    try {
      const result = fn()
      this.db.exec('COMMIT;')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;')
      } catch {
        // ignore rollback error
      }
      throw error
    }
  }

  saveCaptureImage(recordId: string, image: CapturedImage, createdAtIso: string): string {
    const yearMonth = createdAtIso.slice(0, 7) || 'unknown'
    const ext = extFromMime(image.mimeType)
    const relPath = `images/${yearMonth}/${recordId}.${ext}`
    const fullPath = join(this.dataDir, relPath)
    mkdirSync(dirname(fullPath), { recursive: true })
    writeFileSync(fullPath, image.bytes)
    return relPath
  }

  readCaptureImageBytes(imageRelPath: string): Uint8Array | null {
    if (!imageRelPath) return null
    const fullPath = join(this.dataDir, imageRelPath)
    if (!existsSync(fullPath)) return null
    return new Uint8Array(readFileSync(fullPath))
  }

  readCaptureImageDataUrl(imageRelPath: string): string | undefined {
    const bytes = this.readCaptureImageBytes(imageRelPath)
    if (!bytes) return undefined
    const mime = mimeTypeFromPath(imageRelPath)
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
  }

  findLexiconByNormalizedKey(normalizedKey: string): LexiconEntry | null {
    const row = this.db
      .prepare('SELECT * FROM lexicon_entries WHERE normalized_key = ?')
      .get(normalizedKey) as LexiconEntryRow | undefined
    return row ? rowToLexiconEntry(row) : null
  }

  getLexiconEntryById(entryId: string): LexiconEntry | null {
    const row = this.db
      .prepare('SELECT * FROM lexicon_entries WHERE id = ?')
      .get(entryId) as LexiconEntryRow | undefined
    return row ? rowToLexiconEntry(row) : null
  }

  getIgnoredNormalizedKeys(): string[] {
    const rows = this.db
      .prepare('SELECT normalized_key FROM lexicon_entries WHERE is_ignored = 1 ORDER BY normalized_key ASC')
      .all() as Array<{ normalized_key: string }>
    return rows.map((r) => r.normalized_key)
  }

  /**
   * Read-only preview of a streamed lexicon card without mutating SQLite.
   * Reuses any existing entry's coreImage, etymologyAnchor, meaningBranches, and SVG.
   */
  previewLexiconCard(draft: LexiconItemDraft, seenAtIso: string): ResolvedLexiconCard {
    const normalizedKey = normalizeLexiconKey(draft.lemma || draft.term)
    const matchedBranchIndex = Math.max(
      0,
      draft.meaningBranches.findIndex((b) => b.isCurrent)
    )

    const existing = this.findLexiconByNormalizedKey(normalizedKey)
    if (existing) {
      const existingMatchedIndex = findBestBranchIndex(
        existing.meaningBranches,
        draft.contextMeaning,
        matchedBranchIndex
      )
      return {
        entry: {
          ...existing,
          lastSeenAt: seenAtIso,
          encounterCount: existing.encounterCount + 1
        },
        contextMeaning: draft.contextMeaning,
        matchedBranchIndex: existingMatchedIndex,
        contextSentence: draft.contextSentence,
        reusedFromCache: true
      }
    }

    const branches =
      draft.meaningBranches.length > 0
        ? draft.meaningBranches
        : [
            {
              meaning: draft.contextMeaning,
              bridgeFromImage: draft.coreImage,
              example: draft.contextSentence,
              isCurrent: true
            }
          ]

    return {
      entry: {
        id: `pending-${normalizedKey}`,
        normalizedKey,
        displayTerm: draft.term.trim(),
        category: draft.category,
        coreImage: draft.coreImage,
        etymologyAnchor: draft.etymologyAnchor,
        meaningBranches: branches,
        svgDiagram: null,
        isFavorited: false,
        isIgnored: false,
        firstSeenAt: seenAtIso,
        lastSeenAt: seenAtIso,
        encounterCount: 1
      },
      contextMeaning: draft.contextMeaning,
      matchedBranchIndex: Math.min(matchedBranchIndex, branches.length - 1),
      contextSentence: draft.contextSentence,
      reusedFromCache: false
    }
  }

  /**
   * Resolves a parsed lexicon draft against local deduplicated lexicon storage.
   * When an existing entry matches the normalized key, its established core image,
   * etymology anchor, meaning branches, cached SVG, and flags are preserved.
   */
  upsertLexiconCard(draft: LexiconItemDraft, seenAtIso: string): ResolvedLexiconCard {
    const normalizedKey = normalizeLexiconKey(draft.lemma || draft.term)
    const matchedBranchIndex = Math.max(
      0,
      draft.meaningBranches.findIndex((b) => b.isCurrent)
    )

    const existing = this.findLexiconByNormalizedKey(normalizedKey)
    if (existing) {
      const nextCount = existing.encounterCount + 1
      this.db
        .prepare(
          `UPDATE lexicon_entries
           SET last_seen_at = ?, encounter_count = ?
           WHERE id = ?`
        )
        .run(seenAtIso, nextCount, existing.id)

      const updated: LexiconEntry = {
        ...existing,
        lastSeenAt: seenAtIso,
        encounterCount: nextCount
      }

      const existingMatchedIndex = findBestBranchIndex(
        existing.meaningBranches,
        draft.contextMeaning,
        matchedBranchIndex
      )

      return {
        entry: updated,
        contextMeaning: draft.contextMeaning,
        matchedBranchIndex: existingMatchedIndex,
        contextSentence: draft.contextSentence,
        reusedFromCache: true
      }
    }

    const entryId = randomUUID()
    const branches =
      draft.meaningBranches.length > 0
        ? draft.meaningBranches
        : [
            {
              meaning: draft.contextMeaning,
              bridgeFromImage: draft.coreImage,
              example: draft.contextSentence,
              isCurrent: true
            }
          ]

    this.db
      .prepare(
        `INSERT INTO lexicon_entries (
          id, normalized_key, display_term, category,
          core_image, etymology_anchor, meaning_branches_json,
          svg_diagram, is_favorited, is_ignored,
          first_seen_at, last_seen_at, encounter_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?, ?, 1)`
      )
      .run(
        entryId,
        normalizedKey,
        draft.term.trim(),
        draft.category,
        draft.coreImage,
        draft.etymologyAnchor,
        JSON.stringify(branches),
        seenAtIso,
        seenAtIso
      )

    const created: LexiconEntry = {
      id: entryId,
      normalizedKey,
      displayTerm: draft.term.trim(),
      category: draft.category,
      coreImage: draft.coreImage,
      etymologyAnchor: draft.etymologyAnchor,
      meaningBranches: branches,
      svgDiagram: null,
      isFavorited: false,
      isIgnored: false,
      firstSeenAt: seenAtIso,
      lastSeenAt: seenAtIso,
      encounterCount: 1
    }

    return {
      entry: created,
      contextMeaning: draft.contextMeaning,
      matchedBranchIndex: Math.min(matchedBranchIndex, branches.length - 1),
      contextSentence: draft.contextSentence,
      reusedFromCache: false
    }
  }

  saveCaptureRecordWithDrafts(
    input: Omit<SaveCaptureInput, 'cards'> & { drafts: LexiconItemDraft[] }
  ): CaptureRecord {
    return this.runInTransaction(() => {
      const resolvedCards = input.drafts.map((draft) =>
        this.upsertLexiconCard(draft, input.createdAt)
      )
      return this.insertCaptureRecordWithinTransaction({
        id: input.id,
        createdAt: input.createdAt,
        captureMode: input.captureMode,
        imageRelPath: input.imageRelPath,
        sourceText: input.sourceText,
        translation: input.translation,
        highlights: input.highlights,
        modelUsed: input.modelUsed,
        cards: resolvedCards
      })
    })
  }

  saveCaptureRecord(input: SaveCaptureInput): CaptureRecord {
    return this.runInTransaction(() => this.insertCaptureRecordWithinTransaction(input))
  }

  private insertCaptureRecordWithinTransaction(input: SaveCaptureInput): CaptureRecord {
    this.db
      .prepare(
        `INSERT INTO capture_records (
          id, created_at, capture_mode, image_rel_path,
          source_text, translation, highlights_json, model_used
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.createdAt,
        input.captureMode,
        input.imageRelPath,
        input.sourceText,
        input.translation,
        JSON.stringify(input.highlights),
        input.modelUsed
      )

    this.db
      .prepare(
        `INSERT INTO capture_records_fts (record_id, source_text, translation)
         VALUES (?, ?, ?)`
      )
      .run(input.id, input.sourceText, input.translation)

    const insertLink = this.db.prepare(
      `INSERT OR REPLACE INTO record_lexicon_links (
        record_id, entry_id, context_meaning, matched_branch_index, context_sentence, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?)`
    )

    input.cards.forEach((card, index) => {
      insertLink.run(
        input.id,
        card.entry.id,
        card.contextMeaning,
        card.matchedBranchIndex,
        card.contextSentence,
        index
      )
    })

    return {
      id: input.id,
      createdAt: input.createdAt,
      captureMode: input.captureMode,
      imageRelPath: input.imageRelPath,
      imageDataUrl: this.readCaptureImageDataUrl(input.imageRelPath),
      sourceText: input.sourceText,
      translation: input.translation,
      highlights: input.highlights,
      modelUsed: input.modelUsed,
      cards: input.cards
    }
  }

  linkLexiconCardToRecord(
    recordId: string,
    card: ResolvedLexiconCard,
    newHighlight?: HighlightSpan
  ): void {
    this.runInTransaction(() => {
      const countRow = this.db
        .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM record_lexicon_links WHERE record_id = ?')
        .get(recordId) as { max_order: number }

      this.db
        .prepare(
          `INSERT OR REPLACE INTO record_lexicon_links (
            record_id, entry_id, context_meaning, matched_branch_index, context_sentence, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          recordId,
          card.entry.id,
          card.contextMeaning,
          card.matchedBranchIndex,
          card.contextSentence,
          (countRow?.max_order ?? -1) + 1
        )

      if (newHighlight) {
        const recRow = this.db
          .prepare('SELECT highlights_json FROM capture_records WHERE id = ?')
          .get(recordId) as { highlights_json: string } | undefined

        if (recRow) {
          const highlights = JSON.parse(recRow.highlights_json) as HighlightSpan[]
          const exists = highlights.some(
            (h) => h.start === newHighlight.start && h.end === newHighlight.end
          )
          if (!exists) {
            highlights.push(newHighlight)
            highlights.sort((a, b) => a.start - b.start)
            this.db
              .prepare('UPDATE capture_records SET highlights_json = ? WHERE id = ?')
              .run(JSON.stringify(highlights), recordId)
          }
        }
      }
    })
  }

  getCaptureRecordById(recordId: string): CaptureRecord | null {
    const row = this.db
      .prepare('SELECT * FROM capture_records WHERE id = ?')
      .get(recordId) as CaptureRecordRow | undefined
    if (!row) return null
    return this.hydrateCaptureRecords([row])[0] ?? null
  }

  queryHistory(query: HistoryQuery & { includeImageDataUrl?: boolean } = {}): CaptureRecord[] {
    const limit = query.limit ?? 100
    const offset = query.offset ?? 0
    const search = query.search?.trim()

    let rows: CaptureRecordRow[]
    if (search) {
      const likePattern = `%${search}%`
      const ftsQuery = toFtsMatchQuery(search)

      if (ftsQuery) {
        rows = this.db
          .prepare(
            `SELECT DISTINCT r.*
             FROM capture_records r
             LEFT JOIN record_lexicon_links l ON l.record_id = r.id
             LEFT JOIN lexicon_entries e ON e.id = l.entry_id
             WHERE r.id IN (SELECT record_id FROM capture_records_fts WHERE capture_records_fts MATCH ?)
                OR r.source_text LIKE ?
                OR r.translation LIKE ?
                OR e.display_term LIKE ?
                OR e.normalized_key LIKE ?
             ORDER BY r.created_at DESC
             LIMIT ? OFFSET ?`
          )
          .all(ftsQuery, likePattern, likePattern, likePattern, likePattern, limit, offset) as unknown as CaptureRecordRow[]
      } else {
        rows = this.db
          .prepare(
            `SELECT DISTINCT r.*
             FROM capture_records r
             LEFT JOIN record_lexicon_links l ON l.record_id = r.id
             LEFT JOIN lexicon_entries e ON e.id = l.entry_id
             WHERE r.source_text LIKE ?
                OR r.translation LIKE ?
                OR e.display_term LIKE ?
             ORDER BY r.created_at DESC
             LIMIT ? OFFSET ?`
          )
          .all(likePattern, likePattern, likePattern, limit, offset) as unknown as CaptureRecordRow[]
      }
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM capture_records
           ORDER BY created_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset) as unknown as CaptureRecordRow[]
    }

    return this.hydrateCaptureRecords(rows, query.includeImageDataUrl ?? true)
  }

  private hydrateCaptureRecords(
    rows: CaptureRecordRow[],
    includeImageDataUrl = true
  ): CaptureRecord[] {
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)
    const placeholders = ids.map(() => '?').join(', ')

    const joinedRows = this.db
      .prepare(
        `SELECT
           l.record_id, l.context_meaning, l.matched_branch_index, l.context_sentence, l.sort_order,
           e.*
         FROM record_lexicon_links l
         INNER JOIN lexicon_entries e ON e.id = l.entry_id
         WHERE l.record_id IN (${placeholders})
         ORDER BY l.sort_order ASC`
      )
      .all(...ids) as unknown as RecordLinkJoinedRow[]

    const cardsByRecord = new Map<string, ResolvedLexiconCard[]>()
    for (const row of joinedRows) {
      const list = cardsByRecord.get(row.record_id) ?? []
      list.push({
        entry: rowToLexiconEntry(row),
        contextMeaning: row.context_meaning,
        matchedBranchIndex: row.matched_branch_index,
        contextSentence: row.context_sentence,
        reusedFromCache: false
      })
      cardsByRecord.set(row.record_id, list)
    }

    return rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      captureMode: row.capture_mode as CaptureMode,
      imageRelPath: row.image_rel_path,
      imageDataUrl: includeImageDataUrl ? this.readCaptureImageDataUrl(row.image_rel_path) : undefined,
      sourceText: row.source_text,
      translation: row.translation,
      highlights: JSON.parse(row.highlights_json) as HighlightSpan[],
      modelUsed: row.model_used,
      cards: cardsByRecord.get(row.id) ?? []
    }))
  }

  deleteHistoryRecord(recordId: string): boolean {
    const existing = this.db
      .prepare('SELECT image_rel_path FROM capture_records WHERE id = ?')
      .get(recordId) as { image_rel_path: string } | undefined

    if (!existing) return false

    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM capture_records_fts WHERE record_id = ?').run(recordId)
      this.db.prepare('DELETE FROM capture_records WHERE id = ?').run(recordId)
    })

    if (existing.image_rel_path) {
      const fullPath = join(this.dataDir, existing.image_rel_path)
      if (existsSync(fullPath)) {
        try {
          unlinkSync(fullPath)
        } catch {
          // ignore filesystem delete error
        }
      }
    }

    return true
  }

  queryLexicon(query: LexiconQuery = {}): LexiconEntryWithContexts[] {
    const conditions: string[] = []
    const params: Array<string | number> = []

    if (query.category) {
      conditions.push('e.category = ?')
      params.push(query.category)
    }
    if (query.onlyFavorited) {
      conditions.push('e.is_favorited = 1')
    }
    if (query.onlyIgnored) {
      conditions.push('e.is_ignored = 1')
    } else if (query.includeIgnored === false) {
      conditions.push('e.is_ignored = 0')
    }
    if (query.search?.trim()) {
      const like = `%${query.search.trim()}%`
      conditions.push(
        '(e.display_term LIKE ? OR e.normalized_key LIKE ? OR e.core_image LIKE ? OR e.etymology_anchor LIKE ? OR e.meaning_branches_json LIKE ?)'
      )
      params.push(like, like, like, like, like)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const limit = query.limit ?? 200
    const offset = query.offset ?? 0

    const entryRows = this.db
      .prepare(
        `SELECT e.*
         FROM lexicon_entries e
         ${whereClause}
         ORDER BY e.is_favorited DESC, e.last_seen_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as LexiconEntryRow[]

    if (entryRows.length === 0) return []

    const entryIds = entryRows.map((e) => e.id)
    const placeholders = entryIds.map(() => '?').join(', ')

    const contextRows = this.db
      .prepare(
        `SELECT
           l.entry_id,
           l.record_id,
           r.created_at,
           l.context_meaning,
           l.matched_branch_index,
           l.context_sentence
         FROM record_lexicon_links l
         INNER JOIN capture_records r ON r.id = l.record_id
         WHERE l.entry_id IN (${placeholders})
         ORDER BY r.created_at DESC`
      )
      .all(...entryIds) as unknown as ContextJoinedRow[]

    const contextsByEntry = new Map<string, LexiconEntryWithContexts['contexts']>()
    for (const row of contextRows) {
      const list = contextsByEntry.get(row.entry_id) ?? []
      list.push({
        recordId: row.record_id,
        createdAt: row.created_at,
        contextMeaning: row.context_meaning,
        matchedBranchIndex: row.matched_branch_index,
        contextSentence: row.context_sentence
      })
      contextsByEntry.set(row.entry_id, list)
    }

    return entryRows.map((row) => ({
      ...rowToLexiconEntry(row),
      contexts: contextsByEntry.get(row.id) ?? []
    }))
  }

  saveWordSvg(entryId: string, svgDiagram: string): LexiconEntry {
    const result = this.db
      .prepare('UPDATE lexicon_entries SET svg_diagram = ? WHERE id = ?')
      .run(svgDiagram, entryId)

    if (result.changes === 0) {
      throw new Error(`Lexicon entry not found: ${entryId}`)
    }
    const updated = this.getLexiconEntryById(entryId)
    if (!updated) {
      throw new Error(`Lexicon entry not found after update: ${entryId}`)
    }
    return updated
  }

  setWordStatus(
    entryId: string,
    patch: { ignored?: boolean; favorited?: boolean }
  ): LexiconEntry {
    const current = this.getLexiconEntryById(entryId)
    if (!current) {
      throw new Error(`Lexicon entry not found: ${entryId}`)
    }

    const nextIgnored = patch.ignored !== undefined ? (patch.ignored ? 1 : 0) : current.isIgnored ? 1 : 0
    const nextFavorited =
      patch.favorited !== undefined ? (patch.favorited ? 1 : 0) : current.isFavorited ? 1 : 0

    this.db
      .prepare('UPDATE lexicon_entries SET is_ignored = ?, is_favorited = ? WHERE id = ?')
      .run(nextIgnored, nextFavorited, entryId)

    return {
      ...current,
      isIgnored: Boolean(nextIgnored),
      isFavorited: Boolean(nextFavorited)
    }
  }

  getAppConfig(): PersistedAppConfig {
    const row = this.db
      .prepare('SELECT value_json FROM app_meta WHERE key = ?')
      .get('app_config') as { value_json: string } | undefined

    if (!row) {
      return structuredClone(DEFAULT_PERSISTED_CONFIG)
    }

    const parsed = JSON.parse(row.value_json) as Partial<PersistedAppConfig>
    return {
      presets: parsed.presets ?? [],
      activePresetId: parsed.activePresetId ?? null,
      proxy: parsed.proxy ?? { mode: 'system' },
      shortcuts: {
        fullscreen: parsed.shortcuts?.fullscreen ?? DEFAULT_SHORTCUTS.fullscreen,
        region: parsed.shortcuts?.region ?? DEFAULT_SHORTCUTS.region,
        toggleFloating: parsed.shortcuts?.toggleFloating ?? DEFAULT_SHORTCUTS.toggleFloating
      },
      launchAtStartup: parsed.launchAtStartup ?? false,
      ttsAccent: parsed.ttsAccent ?? 'en-US',
      theme: parsed.theme ?? 'system',
      floatingSize: parsed.floatingSize
        ? {
            width: Math.max(360, Math.round(parsed.floatingSize.width)),
            height: Math.max(320, Math.round(parsed.floatingSize.height))
          }
        : { ...DEFAULT_FLOATING_SIZE },
      floatingPosition:
        parsed.floatingPosition &&
        typeof parsed.floatingPosition.x === 'number' &&
        typeof parsed.floatingPosition.y === 'number'
          ? {
              x: Math.round(parsed.floatingPosition.x),
              y: Math.round(parsed.floatingPosition.y)
            }
          : null,
      floatingAutoHideOnBlur: parsed.floatingAutoHideOnBlur ?? false
    }
  }

  saveAppConfig(config: PersistedAppConfig): void {
    this.db
      .prepare(
        `INSERT INTO app_meta (key, value_json)
         VALUES ('app_config', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run(JSON.stringify(config))
  }

  toPublicPresets(stored: StoredPresetRecord[]): AiModelPreset[] {
    return stored.map((preset) => ({
      id: preset.id,
      name: preset.name,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
      hasApiKey: Boolean(preset.encryptedApiKey)
    }))
  }

  checkpointAndClose(): void {
    if (this.closed) return
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    } catch {
      // best effort checkpoint
    }
    this.db.close()
    this.closed = true
  }
}

function findBestBranchIndex(
  branches: MeaningBranch[],
  contextMeaning: string,
  fallbackIndex: number
): number {
  if (branches.length === 0) return 0
  const needle = contextMeaning.trim().toLowerCase()
  if (needle) {
    const matched = branches.findIndex(
      (b) =>
        b.meaning.toLowerCase().includes(needle) || needle.includes(b.meaning.toLowerCase())
    )
    if (matched >= 0) return matched
  }
  return Math.min(Math.max(0, fallbackIndex), branches.length - 1)
}
