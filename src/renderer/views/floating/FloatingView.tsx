import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Moon,
  Pin,
  RefreshCw,
  Settings,
  Sun,
  X
} from 'lucide-react'
import type {
  HighlightSpan,
  LexiconCategory,
  LexiconEntry,
  ResolvedLexiconCard,
  SnipErrorInfo,
  SnipStreamEvent,
  ThemeMode,
  TtsAccent
} from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'
import { HighlightedSourceText } from '@renderer/components/HighlightedSourceText'
import { LexiconCard } from '@renderer/components/LexiconCard'
import { readCachedTheme, useThemeSync, writeCachedTheme } from '@renderer/utils/theme'

const CHIP_STYLE: Record<LexiconCategory, string> = {
  polysemy:
    'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300',
  phrase:
    'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300',
  advanced:
    'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300'
}

const CHIP_SHORT_LABEL: Record<LexiconCategory, string> = {
  polysemy: '多义词',
  phrase: '短语',
  advanced: '生词'
}

export function FloatingView() {
  const [pinned, setPinned] = useState(true)
  const [recordId, setRecordId] = useState<string | null>(null)
  const [isStreaming, setIsStreaming] = useState(false)
  const [translation, setTranslation] = useState('')
  const [sourceText, setSourceText] = useState('')
  const [highlights, setHighlights] = useState<HighlightSpan[]>([])
  const [cards, setCards] = useState<ResolvedLexiconCard[]>([])
  const [lookingUpWord, setLookingUpWord] = useState<string | null>(null)
  const [errorInfo, setErrorInfo] = useState<SnipErrorInfo | null>(null)
  const [activeHighlightKey, setActiveHighlightKey] = useState<string | null>(null)
  const [copiedType, setCopiedType] = useState<'translation' | 'source' | null>(null)
  const [ttsAccent, setTtsAccent] = useState<TtsAccent>('en-US')
  const [theme, setTheme] = useState<ThemeMode>(() => readCachedTheme())

  const { isDark } = useThemeSync(theme)
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  useEffect(() => {
    const api = getSnipLexApi()
    void api
      .getSettings()
      .then((s) => {
        setTtsAccent(s.ttsAccent)
        setTheme(s.theme)
        writeCachedTheme(s.theme)
      })
      .catch(() => {})

    const unsubSettings = api.onSettingsUpdated?.((updated) => {
      setTtsAccent(updated.ttsAccent)
      setTheme(updated.theme)
      writeCachedTheme(updated.theme)
    })

    const unsubStream = api.onStreamEvent((event: SnipStreamEvent) => {
      switch (event.type) {
        case 'capture_started':
          setRecordId(event.recordId)
          setIsStreaming(true)
          setTranslation('')
          setSourceText('')
          setHighlights([])
          setCards([])
          setLookingUpWord(null)
          setErrorInfo(null)
          break
        case 'translation_chunk':
          setTranslation(event.fullText)
          break
        case 'translation_done':
          setTranslation(event.translation)
          break
        case 'source_text_done':
          setSourceText(event.sourceText)
          setHighlights(event.highlights)
          break
        case 'lexicon_card':
          setCards((prev) => {
            if (prev.some((c) => c.entry.id === event.card.entry.id)) return prev
            return [...prev, event.card]
          })
          break
        case 'word_lookup_started':
          setLookingUpWord(event.word)
          break
        case 'word_lookup_done':
          setLookingUpWord(null)
          setCards((prev) => {
            const exists = prev.some((c) => c.entry.id === event.card.entry.id)
            if (exists) {
              return prev.map((c) => (c.entry.id === event.card.entry.id ? event.card : c))
            }
            return [...prev, event.card]
          })
          break
        case 'completed':
          setIsStreaming(false)
          setRecordId(event.record.id)
          setTranslation(event.record.translation)
          setSourceText(event.record.sourceText)
          setHighlights(event.record.highlights)
          setCards(event.record.cards)
          break
        case 'error':
          setIsStreaming(false)
          setErrorInfo(event.error)
          break
      }
    })

    return () => {
      unsubStream()
      unsubSettings?.()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void getSnipLexApi().closeFloatingWindow()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const toggleTheme = async () => {
    const next: ThemeMode = isDark ? 'light' : 'dark'
    setTheme(next)
    writeCachedTheme(next)
    await getSnipLexApi().updateSettings({ theme: next })
  }

  const togglePin = async () => {
    const next = !pinned
    setPinned(next)
    await getSnipLexApi().setFloatingPinned(next)
  }

  const copyText = async (type: 'translation' | 'source', text: string) => {
    if (!text) return
    try {
      await navigator.clipboard?.writeText(text)
    } catch {
      // ignore clipboard permissions in test jsdom
    }
    setCopiedType(type)
    setTimeout(() => setCopiedType((curr) => (curr === type ? null : curr)), 1500)
  }

  const handleSelectHighlight = (normalizedKey: string) => {
    setActiveHighlightKey(normalizedKey)
    const el = cardRefs.current.get(normalizedKey)
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }

  const handleLookupWord = async (word: string, contextSentence: string) => {
    if (!recordId) return
    setLookingUpWord(word)
    try {
      const card = await getSnipLexApi().lookupWordInRecord(recordId, word, contextSentence)
      setCards((prev) => {
        if (prev.some((c) => c.entry.id === card.entry.id)) return prev
        return [...prev, card]
      })
      setActiveHighlightKey(card.entry.normalizedKey)
    } catch (error) {
      setErrorInfo({
        code: 'UNKNOWN',
        message: error instanceof Error ? error.message : `补查「${word}」失败`,
        retryable: false
      })
    } finally {
      setLookingUpWord(null)
    }
  }

  const handleToggleFavorite = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      favorited: !entry.isFavorited
    })
    setCards((prev) =>
      prev.map((c) => (c.entry.id === entry.id ? { ...c, entry: updated } : c))
    )
  }

  const handleToggleIgnored = async (entry: LexiconEntry) => {
    const updated = await getSnipLexApi().setWordStatus(entry.id, {
      ignored: !entry.isIgnored
    })
    setCards((prev) =>
      prev.map((c) => (c.entry.id === entry.id ? { ...c, entry: updated } : c))
    )
  }

  const handleGenerateSvg = async (entryId: string) => {
    const result = await getSnipLexApi().generateWordSvg(entryId)
    setCards((prev) =>
      prev.map((c) =>
        c.entry.id === entryId
          ? { ...c, entry: { ...c.entry, svgDiagram: result.svgDiagram } }
          : c
      )
    )
    return result.svgDiagram
  }

  const handleRetry = async () => {
    if (recordId) {
      await getSnipLexApi().retryCapture(recordId)
    } else {
      await getSnipLexApi().triggerFullscreenCapture()
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-50/95 shadow-2xl ring-1 ring-black/5 backdrop-blur-xl dark:border-slate-700/70 dark:bg-slate-950/95 dark:ring-white/10">
      {/* Sleek draggable top bar */}
      <header
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        className="flex items-center justify-between border-b border-slate-200/70 bg-white/80 px-3 py-2 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/85"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 to-indigo-600 text-[11px] font-bold text-white shadow-xs">
            S
          </span>
          <span className="text-xs font-semibold tracking-tight text-slate-800 dark:text-slate-100">
            SnipLex
          </span>
          {isStreaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10.5px] font-medium text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              流式解析中
            </span>
          )}
        </div>

        <div
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="flex items-center gap-1"
        >
          {(translation || sourceText) && (
            <div className="mr-1 flex items-center rounded-lg border border-slate-200/80 bg-slate-100/75 p-0.5 dark:border-slate-700/80 dark:bg-slate-800/80">
              {translation && (
                <button
                  type="button"
                  aria-label="复制中文译文"
                  title="复制中文译文"
                  onClick={() => void copyText('translation', translation)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                >
                  {copiedType === 'translation' ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3 opacity-75" />
                  )}
                  {copiedType === 'translation' ? '已复制' : '译文'}
                </button>
              )}
              {sourceText && (
                <button
                  type="button"
                  aria-label="复制识别原文"
                  title="复制识别原文"
                  onClick={() => void copyText('source', sourceText)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                >
                  {copiedType === 'source' ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3 opacity-75" />
                  )}
                  {copiedType === 'source' ? '已复制' : '原文'}
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            aria-label={isDark ? '切换为日间模式' : '切换为夜间模式'}
            title={isDark ? '切换为日间模式' : '切换为夜间模式'}
            onClick={() => void toggleTheme()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-amber-300"
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            aria-label="重新解析"
            title="重新解析"
            onClick={() => void handleRetry()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-indigo-300"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={pinned ? '取消置顶' : '图钉置顶'}
            aria-pressed={pinned}
            title={pinned ? '取消置顶' : '图钉置顶（常驻最前）'}
            onClick={() => void togglePin()}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              pinned
                ? 'bg-indigo-500/15 text-indigo-600 ring-1 ring-indigo-500/30 dark:bg-indigo-500/25 dark:text-indigo-300'
                : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
            }`}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="关闭悬浮卡"
            title="关闭 (Esc · Alt+3 复原)"
            onClick={() => void getSnipLexApi().closeFloatingWindow()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/20 dark:hover:text-rose-400"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Scrollable reading flow */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {/* Error Banner */}
        {errorInfo && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-200"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div className="flex-1">
                <p className="font-medium leading-relaxed">{errorInfo.message}</p>
                <div className="mt-2 flex items-center gap-2">
                  {errorInfo.retryable && (
                    <button
                      type="button"
                      onClick={() => void handleRetry()}
                      className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-700"
                    >
                      <RefreshCw className="h-3 w-3" />
                      重试
                    </button>
                  )}
                  {errorInfo.code === 'PERMISSION_DENIED' && (
                    <button
                      type="button"
                      onClick={() => void getSnipLexApi().openScreenPermissionSettings()}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                    >
                      前往系统设置授权
                    </button>
                  )}
                  {errorInfo.openSettingsRecommended && errorInfo.code !== 'PERMISSION_DENIED' && (
                    <button
                      type="button"
                      onClick={() => void getSnipLexApi().openMainWindow('settings')}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-rose-900/40"
                    >
                      <Settings className="h-3 w-3" />
                      前往模型设置
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 1. Natural Chinese Translation */}
        {translation ? (
          <section
            aria-label="中文译文"
            className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-1 text-[11px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
              自然中文意译
            </div>
            <p className="whitespace-pre-wrap text-[14.5px] font-medium leading-relaxed text-slate-900 dark:text-slate-100">
              {translation}
              {isStreaming && !sourceText && (
                <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-indigo-500 align-middle" />
              )}
            </p>
          </section>
        ) : !errorInfo ? (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
            正在读取截图并流式生成译文…
          </div>
        ) : null}

        {/* 2. Highlighted English Source Text */}
        {sourceText && (
          <section
            aria-label="识别原文"
            className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400 dark:text-slate-500">
                识别原文 · 点击任意单词可即时补查
              </span>
              <div className="flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  多义词
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-indigo-400" />
                  短语
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  生词
                </span>
              </div>
            </div>
            <HighlightedSourceText
              sourceText={sourceText}
              highlights={highlights}
              onSelectHighlight={handleSelectHighlight}
              onLookupWord={(word, sentence) => void handleLookupWord(word, sentence)}
            />

            {/* Quick-jump overview chips so all extracted phrases & words are visible immediately */}
            {cards.length > 0 && (
              <div
                aria-label="已提取词条速览"
                className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800"
              >
                {cards.map((card) => (
                  <button
                    key={`chip-${card.entry.id}`}
                    type="button"
                    onClick={() => handleSelectHighlight(card.entry.normalizedKey)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                      CHIP_STYLE[card.entry.category]
                    }`}
                  >
                    <span>{card.entry.displayTerm}</span>
                    <span className="opacity-70">· {CHIP_SHORT_LABEL[card.entry.category]}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 3. Default-Expanded Compact Core Image Lexicon Cards */}
        {(cards.length > 0 || lookingUpWord) && (
          <section aria-label="核心意象词条" className="space-y-2.5">
            {cards.map((card) => (
              <div
                key={card.entry.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(card.entry.normalizedKey, el)
                  else cardRefs.current.delete(card.entry.normalizedKey)
                }}
              >
                <LexiconCard
                  card={card}
                  compact
                  ttsAccent={ttsAccent}
                  isHighlighted={activeHighlightKey === card.entry.normalizedKey}
                  onToggleFavorite={handleToggleFavorite}
                  onToggleIgnored={handleToggleIgnored}
                  onGenerateSvg={handleGenerateSvg}
                />
              </div>
            ))}

            {lookingUpWord && (
              <div
                data-testid="word-lookup-loading"
                className="flex items-center gap-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 p-3 text-xs text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-950/50 dark:text-indigo-300"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在补查「{lookingUpWord}」的核心意象…
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
