import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Search, Trash2 } from 'lucide-react'
import type { CaptureRecord, LexiconEntry, TtsAccent } from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'
import { HighlightedSourceText } from '@renderer/components/HighlightedSourceText'
import { LexiconCard } from '@renderer/components/LexiconCard'

export interface HistoryPanelProps {
  ttsAccent: TtsAccent
}

export function HistoryPanel({ ttsAccent }: HistoryPanelProps) {
  const [search, setSearch] = useState('')
  const [records, setRecords] = useState<CaptureRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedRecordIds, setExpandedRecordIds] = useState<Set<string>>(new Set())

  const loadHistory = useCallback(async (keyword: string) => {
    setLoading(true)
    try {
      const items = await getSnipLexApi().queryHistory({
        search: keyword.trim() || undefined,
        limit: 100
      })
      setRecords(items)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHistory(search)
  }, [loadHistory, search])

  useEffect(() => {
    return getSnipLexApi().onStreamEvent((event) => {
      if (event.type === 'completed') {
        void loadHistory(search)
      }
    })
  }, [loadHistory, search])

  const handleDelete = async (recordId: string) => {
    const res = await getSnipLexApi().deleteHistoryRecord(recordId)
    if (res.deleted) {
      setRecords((prev) => prev.filter((r) => r.id !== recordId))
    }
  }

  const toggleExpand = (recordId: string) => {
    setExpandedRecordIds((prev) => {
      const next = new Set(prev)
      if (next.has(recordId)) next.delete(recordId)
      else next.add(recordId)
      return next
    })
  }

  const handleToggleFavorite = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      favorited: !entry.isFavorited
    })
    setRecords((prev) =>
      prev.map((rec) => ({
        ...rec,
        cards: rec.cards.map((c) => (c.entry.id === entry.id ? { ...c, entry: updated } : c))
      }))
    )
  }

  const handleToggleIgnored = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      ignored: !entry.isIgnored
    })
    setRecords((prev) =>
      prev.map((rec) => ({
        ...rec,
        cards: rec.cards.map((c) => (c.entry.id === entry.id ? { ...c, entry: updated } : c))
      }))
    )
  }

  const handleGenerateSvg = async (entryId: string) => {
    const res = await getSnipLexApi().generateWordSvg(entryId)
    setRecords((prev) =>
      prev.map((rec) => ({
        ...rec,
        cards: rec.cards.map((c) =>
          c.entry.id === entryId
            ? { ...c, entry: { ...c.entry, svgDiagram: res.svgDiagram } }
            : c
        )
      }))
    )
  }

  return (
    <section aria-label="截图历史" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">截图历史</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            按时间倒序沉淀全部截图原图、原文、译文与关联词条
          </p>
        </div>

        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索英文单词、中文译文或关键词…"
            aria-label="搜索截图历史"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-indigo-500 dark:focus:ring-indigo-950"
          />
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400 dark:text-slate-500">正在加载截图历史…</p>
      ) : records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          {search.trim()
            ? `未找到包含「${search.trim()}」的截图记录。`
            : '尚未有截图解析记录。按下全局快捷键截屏后，翻译与核心意象词条将自动保存在这里。'}
        </div>
      ) : (
        <div className="space-y-4">
          {records.map((record) => {
            const isExpanded = expandedRecordIds.has(record.id)
            return (
              <article
                key={record.id}
                data-testid={`history-record-${record.id}`}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-1 gap-4">
                    {record.imageDataUrl && (
                      <img
                        src={record.imageDataUrl}
                        alt="截图缩略图"
                        className="h-24 w-36 shrink-0 rounded-lg border border-slate-200 bg-slate-100 object-cover dark:border-slate-700 dark:bg-slate-800"
                      />
                    )}

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>{new Date(record.createdAt).toLocaleString('zh-CN')}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {record.captureMode === 'region' ? '区域截图' : '全屏截图'}
                        </span>
                        {record.modelUsed && (
                          <span className="text-slate-400 dark:text-slate-500">
                            {record.modelUsed}
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-medium leading-relaxed text-slate-900 dark:text-slate-100">
                        {record.translation}
                      </p>

                      <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-950/70">
                        <HighlightedSourceText
                          sourceText={record.sourceText}
                          highlights={record.highlights}
                        />
                      </div>

                      {record.cards.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {record.cards.map((card) => (
                            <span
                              key={card.entry.id}
                              className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                            >
                              {card.entry.displayTerm}
                              {card.contextMeaning ? ` · ${card.contextMeaning}` : ''}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => toggleExpand(record.id)}
                            className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300"
                          >
                            {isExpanded ? (
                              <>
                                收起词条详情 <ChevronUp className="h-3.5 w-3.5" />
                              </>
                            ) : (
                              <>
                                查看 {record.cards.length} 张词条卡{' '}
                                <ChevronDown className="h-3.5 w-3.5" />
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`删除记录 ${record.id}`}
                    title="删除单条记录"
                    onClick={() => void handleDelete(record.id)}
                    className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {isExpanded && record.cards.length > 0 && (
                  <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-2 dark:border-slate-800">
                    {record.cards.map((card) => (
                      <LexiconCard
                        key={card.entry.id}
                        card={card}
                        ttsAccent={ttsAccent}
                        onToggleFavorite={handleToggleFavorite}
                        onToggleIgnored={handleToggleIgnored}
                        onGenerateSvg={handleGenerateSvg}
                      />
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
