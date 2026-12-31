import type { HighlightSpan, LexiconCategory } from '@shared/types'

export interface HighlightedSourceTextProps {
  sourceText: string
  highlights: HighlightSpan[]
  onSelectHighlight?: (normalizedKey: string) => void
  onLookupWord?: (word: string, contextSentence: string) => void
}

const CATEGORY_HIGHLIGHT_STYLE: Record<LexiconCategory, string> = {
  polysemy:
    'bg-amber-100/90 text-amber-950 border-b-2 border-amber-400 hover:bg-amber-200/90 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-400 dark:hover:bg-amber-500/30',
  phrase:
    'bg-indigo-100/90 text-indigo-950 border-b-2 border-indigo-400 hover:bg-indigo-200/90 dark:bg-indigo-500/25 dark:text-indigo-200 dark:border-indigo-400 dark:hover:bg-indigo-500/35',
  advanced:
    'bg-emerald-100/90 text-emerald-950 border-b-2 border-emerald-400 hover:bg-emerald-200/90 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-400 dark:hover:bg-emerald-500/30'
}

export function extractSentenceAtOffset(text: string, offset: number): string {
  const safeOffset = Math.max(0, Math.min(offset, text.length))
  let start = safeOffset
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) {
    start -= 1
  }
  let end = safeOffset
  while (end < text.length && !/[.!?\n]/.test(text[end])) {
    end += 1
  }
  if (end < text.length && /[.!?]/.test(text[end])) {
    end += 1
  }
  return text.slice(start, end).trim() || text.trim()
}

function renderPlainSegment(
  segment: string,
  baseOffset: number,
  fullText: string,
  onLookupWord?: (word: string, contextSentence: string) => void
) {
  if (!onLookupWord) {
    return segment
  }

  const parts: React.ReactNode[] = []
  const wordRegex = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g
  let lastIdx = 0
  let match: RegExpExecArray | null

  while ((match = wordRegex.exec(segment)) !== null) {
    if (match.index > lastIdx) {
      parts.push(segment.slice(lastIdx, match.index))
    }
    const word = match[0]
    const absoluteOffset = baseOffset + match.index
    parts.push(
      <button
        key={`${absoluteOffset}-${word}`}
        type="button"
        onClick={() => onLookupWord(word, extractSentenceAtOffset(fullText, absoluteOffset))}
        title={`点击补查「${word}」的核心意象`}
        className="inline cursor-pointer rounded px-0.5 text-inherit decoration-slate-400 decoration-dotted underline-offset-4 hover:bg-slate-200/70 hover:underline dark:decoration-slate-500 dark:hover:bg-slate-700/70"
      >
        {word}
      </button>
    )
    lastIdx = match.index + word.length
  }

  if (lastIdx < segment.length) {
    parts.push(segment.slice(lastIdx))
  }
  return parts
}

export function HighlightedSourceText({
  sourceText,
  highlights,
  onSelectHighlight,
  onLookupWord
}: HighlightedSourceTextProps) {
  const sorted = [...highlights]
    .filter((h) => h.start >= 0 && h.end <= sourceText.length && h.start < h.end)
    .sort((a, b) => a.start - b.start)

  const nodes: React.ReactNode[] = []
  let cursor = 0

  for (const span of sorted) {
    if (span.start < cursor) continue
    if (span.start > cursor) {
      nodes.push(
        <span key={`plain-${cursor}`}>
          {renderPlainSegment(
            sourceText.slice(cursor, span.start),
            cursor,
            sourceText,
            onLookupWord
          )}
        </span>
      )
    }

    const matchedText = sourceText.slice(span.start, span.end)
    nodes.push(
      <button
        key={`hl-${span.start}-${span.end}`}
        type="button"
        data-highlight-category={span.category}
        onClick={() => onSelectHighlight?.(span.normalizedKey)}
        className={`inline cursor-pointer rounded-sm px-1 font-medium transition ${CATEGORY_HIGHLIGHT_STYLE[span.category]}`}
      >
        {matchedText}
      </button>
    )
    cursor = span.end
  }

  if (cursor < sourceText.length) {
    nodes.push(
      <span key={`plain-tail-${cursor}`}>
        {renderPlainSegment(sourceText.slice(cursor), cursor, sourceText, onLookupWord)}
      </span>
    )
  }

  return (
    <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
      {nodes}
    </p>
  )
}
