import type { HighlightSpan, LexiconCategory, MeaningBranch } from '@shared/types'
import type { LexiconItemDraft } from '@main/storage/sniplex-repository'
import { normalizeLexiconKey } from '@main/storage/normalize-key'
import { PROTOCOL_MARKERS } from './prompts'

export interface StreamParserCallbacks {
  onTranslationDelta(delta: string, fullText: string): void
  onTranslationDone(translation: string): void
  onSourceTextDone(sourceText: string): void
  onLexiconItem(item: LexiconItemDraft): void
  onNoEnglishText(reason: string): void
}

type ParserSection =
  | 'preamble'
  | 'translation'
  | 'source_text'
  | 'lexicon_item'
  | 'no_english_text'
  | 'ended'

const ALL_MARKERS = Object.values(PROTOCOL_MARKERS)
const MAX_MARKER_LEN = Math.max(...ALL_MARKERS.map((m) => m.length))

function parseLexiconItemJson(rawBlock: string): LexiconItemDraft | null {
  let cleaned = rawBlock.trim()
  if (!cleaned) return null

  // Strip accidental markdown code fences if a model emits them despite instructions
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()

  const startIdx = cleaned.indexOf('{')
  const endIdx = cleaned.lastIndexOf('}')
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return null
  }

  try {
    const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as Record<string, unknown>
    const term = String(parsed.term ?? '').trim()
    if (!term) return null

    const rawCategory = String(parsed.category ?? 'polysemy')
    const category: LexiconCategory =
      rawCategory === 'phrase' || rawCategory === 'advanced' ? rawCategory : 'polysemy'

    const rawBranches = Array.isArray(parsed.meaningBranches)
      ? parsed.meaningBranches
      : Array.isArray(parsed.meaning_branches)
        ? parsed.meaning_branches
        : []

    const meaningBranches: MeaningBranch[] = rawBranches
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((item) => ({
        meaning: String(item.meaning ?? '').trim(),
        bridgeFromImage: String(item.bridgeFromImage ?? item.bridge_from_image ?? '').trim(),
        example: String(item.example ?? '').trim(),
        isCurrent: Boolean(item.isCurrent ?? item.is_current ?? false)
      }))
      .filter((b) => b.meaning.length > 0)

    if (meaningBranches.length > 0 && !meaningBranches.some((b) => b.isCurrent)) {
      meaningBranches[0].isCurrent = true
    }

    return {
      term,
      lemma: String(parsed.lemma ?? term).trim(),
      category,
      contextMeaning: String(parsed.contextMeaning ?? parsed.context_meaning ?? '').trim(),
      contextSentence: String(parsed.contextSentence ?? parsed.context_sentence ?? '').trim(),
      coreImage: String(parsed.coreImage ?? parsed.core_image ?? '').trim(),
      etymologyAnchor: String(parsed.etymologyAnchor ?? parsed.etymology_anchor ?? '').trim(),
      meaningBranches
    }
  } catch {
    return null
  }
}

export class StructuredStreamParser {
  private readonly callbacks: StreamParserCallbacks
  private section: ParserSection = 'preamble'
  private buffer = ''
  private translationFull = ''
  private translationEmittedDone = false
  private sectionContent = ''

  constructor(callbacks: StreamParserCallbacks) {
    this.callbacks = callbacks
  }

  getSection(): ParserSection {
    return this.section
  }

  getTranslation(): string {
    return this.translationFull
  }

  feed(chunk: string): void {
    if (!chunk || this.section === 'ended') return
    this.buffer += chunk
    this.drain(false)
  }

  finish(): void {
    this.drain(true)
    this.finalizeCurrentSection()
    this.section = 'ended'
  }

  private drain(isFinal: boolean): void {
    while (this.buffer.length > 0 && this.section !== 'ended') {
      const nextMarker = this.findEarliestMarker(this.buffer)

      if (nextMarker) {
        const before = this.buffer.slice(0, nextMarker.index)
        this.appendToCurrentSection(before)
        this.finalizeCurrentSection()

        this.buffer = this.buffer.slice(nextMarker.index + nextMarker.marker.length)
        // Strip single leading newline right after a marker
        if (this.buffer.startsWith('\r\n')) {
          this.buffer = this.buffer.slice(2)
        } else if (this.buffer.startsWith('\n')) {
          this.buffer = this.buffer.slice(1)
        }

        this.enterSection(nextMarker.marker)
        continue
      }

      if (isFinal) {
        this.appendToCurrentSection(this.buffer)
        this.buffer = ''
        break
      }

      // Hold back only from the earliest possible partial marker prefix (starting with '<')
      // within the trailing window, so normal translation tokens stream with zero lag.
      const tailStart = Math.max(0, this.buffer.length - (MAX_MARKER_LEN - 1))
      const potentialMarkerStart = this.buffer.indexOf('<', tailStart)
      const safeLength =
        potentialMarkerStart === -1 ? this.buffer.length : potentialMarkerStart

      if (safeLength === 0) {
        break
      }
      const safeChunk = this.buffer.slice(0, safeLength)
      this.buffer = this.buffer.slice(safeLength)
      this.appendToCurrentSection(safeChunk)
    }
  }

  private findEarliestMarker(text: string): { marker: string; index: number } | null {
    let earliest: { marker: string; index: number } | null = null
    for (const marker of ALL_MARKERS) {
      const index = text.indexOf(marker)
      if (index !== -1 && (earliest === null || index < earliest.index)) {
        earliest = { marker, index }
      }
    }
    return earliest
  }

  private enterSection(marker: string): void {
    this.sectionContent = ''
    switch (marker) {
      case PROTOCOL_MARKERS.TRANSLATION:
        this.section = 'translation'
        break
      case PROTOCOL_MARKERS.SOURCE_TEXT:
        this.section = 'source_text'
        break
      case PROTOCOL_MARKERS.LEXICON_ITEM:
        this.section = 'lexicon_item'
        break
      case PROTOCOL_MARKERS.NO_ENGLISH_TEXT:
        this.section = 'no_english_text'
        break
      case PROTOCOL_MARKERS.END:
        this.section = 'ended'
        break
    }
  }

  private appendToCurrentSection(text: string): void {
    if (!text) return
    if (this.section === 'translation') {
      // Avoid leading whitespace/newlines before first translation char
      const delta = this.translationFull.length === 0 ? text.replace(/^\s+/, '') : text
      if (delta.length > 0) {
        this.translationFull += delta
        this.callbacks.onTranslationDelta(delta, this.translationFull)
      }
    } else if (
      this.section === 'source_text' ||
      this.section === 'lexicon_item' ||
      this.section === 'no_english_text'
    ) {
      this.sectionContent += text
    }
  }

  private finalizeCurrentSection(): void {
    if (this.section === 'translation' && !this.translationEmittedDone) {
      this.translationFull = this.translationFull.trim()
      this.translationEmittedDone = true
      if (this.translationFull.length > 0) {
        this.callbacks.onTranslationDone(this.translationFull)
      }
    } else if (this.section === 'source_text') {
      const cleaned = this.sectionContent.trim()
      if (cleaned.length > 0) {
        this.callbacks.onSourceTextDone(cleaned)
      }
    } else if (this.section === 'lexicon_item') {
      const item = parseLexiconItemJson(this.sectionContent)
      if (item) {
        this.callbacks.onLexiconItem(item)
      }
    } else if (this.section === 'no_english_text') {
      const reason = this.sectionContent.trim() || '截图中未检测到可翻译的英文内容。'
      this.callbacks.onNoEnglishText(reason)
    }
    this.sectionContent = ''
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Computes non-overlapping highlight spans in sourceText for extracted lexicon items.
 * Prefers longer phrases first so multi-word phrases aren't broken by single-word matches.
 */
export function computeHighlightSpans(
  sourceText: string,
  items: Array<{ term: string; normalizedKey: string; category: LexiconCategory }>
): HighlightSpan[] {
  if (!sourceText || items.length === 0) return []

  const sortedItems = [...items].sort((a, b) => b.term.length - a.term.length)
  const spans: HighlightSpan[] = []

  const overlaps = (start: number, end: number): boolean =>
    spans.some((s) => start < s.end && end > s.start)

  for (const item of sortedItems) {
    const term = item.term.trim()
    if (!term) continue
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(term)}(?![A-Za-z0-9])`, 'gi')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(sourceText)) !== null) {
      const start = match.index
      const end = start + match[0].length
      if (!overlaps(start, end)) {
        spans.push({
          term: match[0],
          normalizedKey: normalizeLexiconKey(item.normalizedKey || term),
          category: item.category,
          start,
          end
        })
      }
    }
  }

  return spans.sort((a, b) => a.start - b.start)
}
