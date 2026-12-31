import { useMemo, useState } from 'react'
import { CheckCircle2, Eye, Loader2, Sparkles, Star, Volume2 } from 'lucide-react'
import type { LexiconCategory, LexiconEntry, ResolvedLexiconCard, TtsAccent } from '@shared/types'
import { LEXICON_CATEGORY_LABELS } from '@shared/types'
import { sanitizeSvgSafe } from '@shared/svg-sanitizer'
import { speakEnglish } from '@renderer/utils/speech'

export interface LexiconCardProps {
  card: ResolvedLexiconCard
  ttsAccent?: TtsAccent
  compact?: boolean
  isHighlighted?: boolean
  onToggleFavorite(entry: LexiconEntry): Promise<void> | void
  onToggleIgnored(entry: LexiconEntry): Promise<void> | void
  onGenerateSvg(entryId: string): Promise<string | void> | void
}

const CATEGORY_META: Record<
  LexiconCategory,
  { label: string; imageTitle: string; badgeClass: string; borderClass: string }
> = {
  polysemy: {
    label: LEXICON_CATEGORY_LABELS.polysemy,
    imageTitle: '一秒脑海画面',
    badgeClass:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/35',
    borderClass: 'border-l-amber-400 dark:border-l-amber-400'
  },
  phrase: {
    label: LEXICON_CATEGORY_LABELS.phrase,
    imageTitle: '字面画面 → 整体引申',
    badgeClass:
      'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-500/35',
    borderClass: 'border-l-indigo-400 dark:border-l-indigo-400'
  },
  advanced: {
    label: LEXICON_CATEGORY_LABELS.advanced,
    imageTitle: '一秒脑海画面',
    badgeClass:
      'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/35',
    borderClass: 'border-l-emerald-400 dark:border-l-emerald-400'
  }
}

export function LexiconCard({
  card,
  ttsAccent = 'en-US',
  compact = false,
  isHighlighted = false,
  onToggleFavorite,
  onToggleIgnored,
  onGenerateSvg
}: LexiconCardProps) {
  const { entry } = card
  const meta = CATEGORY_META[entry.category]
  const [svgLoading, setSvgLoading] = useState(false)
  const [svgError, setSvgError] = useState<string | null>(null)
  const safeSvgDiagram = useMemo(() => sanitizeSvgSafe(entry.svgDiagram), [entry.svgDiagram])

  const handleGenerateSvg = async () => {
    setSvgLoading(true)
    setSvgError(null)
    try {
      await onGenerateSvg(entry.id)
    } catch (error) {
      setSvgError(error instanceof Error ? error.message : '生成意象图失败')
    } finally {
      setSvgLoading(false)
    }
  }

  return (
    <article
      data-testid={`lexicon-card-${entry.normalizedKey}`}
      className={`rounded-xl border border-l-4 border-slate-200 bg-white shadow-sm transition dark:border-slate-800 dark:bg-slate-900 ${
        compact ? 'p-3' : 'p-3.5'
      } ${meta.borderClass} ${
        isHighlighted
          ? 'ring-2 ring-indigo-400 ring-offset-1 dark:ring-indigo-400 dark:ring-offset-slate-950'
          : ''
      } ${entry.isIgnored ? 'opacity-65' : ''}`}
    >
      {/* Card Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">
              {entry.displayTerm}
            </h3>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
            >
              {meta.label}
            </span>
            {card.reusedFromCache && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                复用本地意象 · 第 {entry.encounterCount} 次
              </span>
            )}
          </div>
          {card.contextMeaning && (
            <p className="mt-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              当前语境：{card.contextMeaning}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={`朗读 ${entry.displayTerm}`}
            title="系统离线发音"
            onClick={() => speakEnglish(entry.displayTerm, ttsAccent)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-indigo-300"
          >
            <Volume2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={
              entry.isFavorited ? `取消收藏 ${entry.displayTerm}` : `收藏 ${entry.displayTerm}`
            }
            aria-pressed={entry.isFavorited}
            title={entry.isFavorited ? '取消收藏' : '收藏词条'}
            onClick={() => void onToggleFavorite(entry)}
            className={`rounded-md p-1.5 transition ${
              entry.isFavorited
                ? 'bg-amber-50 text-amber-500 hover:bg-amber-100 dark:bg-amber-500/20 dark:text-amber-300'
                : 'text-slate-400 hover:bg-slate-100 hover:text-amber-500 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-amber-300'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${entry.isFavorited ? 'fill-amber-400' : ''}`} />
          </button>
          <button
            type="button"
            aria-label={
              entry.isIgnored
                ? `恢复提示 ${entry.displayTerm}`
                : `标记已掌握 ${entry.displayTerm}`
            }
            aria-pressed={entry.isIgnored}
            onClick={() => void onToggleIgnored(entry)}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
              entry.isIgnored
                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {entry.isIgnored ? '已掌握' : '已掌握 / 跳过'}
          </button>
        </div>
      </div>

      {/* Default-Expanded Origin & Core Image Root Node */}
      <div
        className={`rounded-lg border border-indigo-200/80 bg-indigo-50/75 dark:border-indigo-800/70 dark:bg-indigo-950/55 ${
          compact ? 'mt-2 px-2.5 py-2' : 'mt-3 p-2.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-indigo-800 dark:text-indigo-300">
          <span className="inline-flex items-center gap-1.5">
            <Eye className="h-3.5 w-3.5" />
            {meta.imageTitle}
          </span>
          <span className="rounded bg-indigo-100/90 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-300">
            起源根画面
          </span>
        </div>
        <p className="mt-1 text-[13px] font-medium leading-relaxed text-slate-900 dark:text-slate-100">
          {entry.coreImage}
        </p>
        {entry.etymologyAnchor && (
          <p className="mt-1.5 border-t border-indigo-200/60 pt-1.5 text-[11.5px] leading-relaxed text-slate-600 dark:border-indigo-800/50 dark:text-slate-300">
            <span className="font-semibold text-indigo-700 dark:text-indigo-300">词源起源：</span>
            {entry.etymologyAnchor}
          </p>
        )}
      </div>

      {/* Tree-Connected Meaning Evolution Branches sprouting from Origin Root */}
      {entry.meaningBranches.length > 0 && (
        <div className={compact ? 'mt-2' : 'mt-3'}>
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>{entry.category === 'phrase' ? '语境与对比用法' : '从起源分岔出的多义演变'}</span>
          </div>
          <ul className="relative ml-2.5 space-y-1.5 border-l-2 border-indigo-200 pl-3.5 dark:border-indigo-800/80">
            {entry.meaningBranches.map((branch, idx) => {
              const isActive = idx === card.matchedBranchIndex
              return (
                <li
                  key={`${entry.id}-branch-${idx}`}
                  data-current-branch={isActive ? 'true' : 'false'}
                  className={`relative rounded-lg border text-xs ${compact ? 'px-2.5 py-1.5' : 'px-2.5 py-2'} ${
                    isActive
                      ? 'border-indigo-300 bg-indigo-50/85 text-slate-900 dark:border-indigo-500/60 dark:bg-indigo-950/65 dark:text-slate-100'
                      : 'border-slate-100 bg-slate-50/80 text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300'
                  }`}
                >
                  {/* Horizontal branch stem connecting from the vertical origin trunk */}
                  <span
                    aria-hidden="true"
                    className={`absolute top-3.5 -left-3.5 h-0.5 w-3.5 ${
                      isActive
                        ? 'bg-indigo-500 dark:bg-indigo-400'
                        : 'bg-indigo-200 dark:bg-indigo-800/80'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`absolute top-2.5 -left-[19px] h-2.5 w-2.5 rounded-full border-2 ${
                      isActive
                        ? 'border-indigo-500 bg-indigo-500 dark:border-indigo-400 dark:bg-indigo-400'
                        : 'border-indigo-300 bg-white dark:border-indigo-700 dark:bg-slate-900'
                    }`}
                  />

                  {branch.bridgeFromImage && (
                    <div className="mb-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                      ↳ {branch.bridgeFromImage}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                    <span>{branch.meaning}</span>
                    {isActive && (
                      <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-medium text-white dark:bg-indigo-500">
                        当前语境
                      </span>
                    )}
                  </div>
                  {branch.example && (
                    <p className="mt-0.5 italic text-slate-500 dark:text-slate-400">
                      “{branch.example}”
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Optional On-demand SVG Origin-to-Branches Diagram */}
      <div className={`${compact ? 'mt-2 pt-2' : 'mt-3 pt-2.5'} border-t border-slate-100 dark:border-slate-800`}>
        {safeSvgDiagram ? (
          <div
            data-testid={`svg-diagram-${entry.normalizedKey}`}
            className={`overflow-hidden rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-700 dark:bg-slate-100 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:w-full ${
              compact ? '[&_svg]:max-h-56' : '[&_svg]:max-h-64'
            }`}
            dangerouslySetInnerHTML={{ __html: safeSvgDiagram }}
          />
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={svgLoading}
              onClick={() => void handleGenerateSvg()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/60 px-2.5 py-1 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-60 dark:border-indigo-500/40 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
            >
              {svgLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {svgLoading ? '正在绘制意象图…' : '画意象图'}
            </button>
            {svgError && <span className="text-xs text-rose-600 dark:text-rose-400">{svgError}</span>}
          </div>
        )}
      </div>
    </article>
  )
}
