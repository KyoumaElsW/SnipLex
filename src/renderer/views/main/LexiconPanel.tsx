import { useCallback, useEffect, useState } from 'react'
import { Search, Star } from 'lucide-react'
import type {
  LexiconCategory,
  LexiconEntry,
  LexiconEntryWithContexts,
  TtsAccent
} from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'
import { LexiconCard } from '@renderer/components/LexiconCard'

export interface LexiconPanelProps {
  ttsAccent: TtsAccent
}

type IgnoredFilter = 'active' | 'all' | 'ignored'

export function LexiconPanel({ ttsAccent }: LexiconPanelProps) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<LexiconCategory | 'all'>('all')
  const [onlyFavorited, setOnlyFavorited] = useState(false)
  const [ignoredFilter, setIgnoredFilter] = useState<IgnoredFilter>('all')
  const [entries, setEntries] = useState<LexiconEntryWithContexts[]>([])
  const [loading, setLoading] = useState(true)

  const loadLexicon = useCallback(async () => {
    setLoading(true)
    try {
      const result = await getSnipLexApi().queryLexicon({
        search: search.trim() || undefined,
        category: category === 'all' ? undefined : category,
        onlyFavorited: onlyFavorited || undefined,
        includeIgnored: ignoredFilter !== 'active',
        onlyIgnored: ignoredFilter === 'ignored' || undefined,
        limit: 200
      })
      setEntries(result)
    } finally {
      setLoading(false)
    }
  }, [search, category, onlyFavorited, ignoredFilter])

  useEffect(() => {
    void loadLexicon()
  }, [loadLexicon])

  const handleToggleFavorite = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      favorited: !entry.isFavorited
    })
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, ...updated } : e)))
  }

  const handleToggleIgnored = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      ignored: !entry.isIgnored
    })
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, ...updated } : e)))
  }

  const handleGenerateSvg = async (entryId: string) => {
    const res = await getSnipLexApi().generateWordSvg(entryId)
    setEntries((prev) =>
      prev.map((e) => (e.id === entryId ? { ...e, svgDiagram: res.svgDiagram } : e))
    )
  }

  return (
    <section aria-label="个人词条库" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">个人词条库</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            自动去重沉淀每个词的核心意象、演化脉络、SVG 图解与全部历史遇词原句
          </p>
        </div>

        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索词条、核心画面或释义…"
            aria-label="搜索个人词条库"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-indigo-500 dark:focus:ring-indigo-950"
          />
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', '全部分类'],
            ['polysemy', '熟词僻义 / 多义词'],
            ['phrase', '短语 / 搭配'],
            ['advanced', '高阶生词']
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setCategory(val)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              category === val
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}

        <button
          type="button"
          aria-pressed={onlyFavorited}
          onClick={() => setOnlyFavorited((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ${
            onlyFavorited
              ? 'border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300'
              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Star className={`h-3.5 w-3.5 ${onlyFavorited ? 'fill-amber-400 text-amber-500' : ''}`} />
          仅收藏
        </button>

        <select
          aria-label="已掌握状态筛选"
          value={ignoredFilter}
          onChange={(e) => setIgnoredFilter(e.target.value as IgnoredFilter)}
          className="ml-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        >
          <option value="all">显示全部状态</option>
          <option value="active">隐藏已掌握</option>
          <option value="ignored">仅看已掌握</option>
        </select>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400 dark:text-slate-500">正在加载个人词条库…</p>
      ) : entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          当前筛选条件下暂无词条记录。
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {entries.map((entry) => {
            const latestCtx = entry.contexts[0]
            return (
              <div key={entry.id} className="space-y-2">
                <LexiconCard
                  card={{
                    entry,
                    contextMeaning: latestCtx?.contextMeaning ?? '',
                    matchedBranchIndex: latestCtx?.matchedBranchIndex ?? 0,
                    contextSentence: latestCtx?.contextSentence ?? '',
                    reusedFromCache: entry.encounterCount > 1
                  }}
                  ttsAccent={ttsAccent}
                  onToggleFavorite={handleToggleFavorite}
                  onToggleIgnored={handleToggleIgnored}
                  onGenerateSvg={handleGenerateSvg}
                />

                {entry.contexts.length > 0 && (
                  <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                    <div className="font-semibold text-slate-600 dark:text-slate-400">
                      历史遇到过的原句（{entry.contexts.length}）
                    </div>
                    <ul className="mt-1.5 space-y-1.5 text-slate-700 dark:text-slate-300">
                      {entry.contexts.map((ctx, idx) => (
                        <li
                          key={`${entry.id}-${ctx.recordId}-${idx}`}
                          className="border-l-2 border-indigo-200 pl-2.5 dark:border-indigo-500/40"
                        >
                          <p className="italic text-slate-800 dark:text-slate-200">
                            “{ctx.contextSentence}”
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ctx.contextMeaning} · {new Date(ctx.createdAt).toLocaleDateString('zh-CN')}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
