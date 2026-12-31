import { useEffect, useState } from 'react'
import { BookOpen, Camera, Clock, Crop, Monitor, Moon, Settings, Sun } from 'lucide-react'
import type { AppSettings, ThemeMode } from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'
import { readCachedTheme, useThemeSync, writeCachedTheme } from '@renderer/utils/theme'
import { HistoryPanel } from './HistoryPanel'
import { LexiconPanel } from './LexiconPanel'
import { SettingsPanel } from './SettingsPanel'

type MainTab = 'history' | 'lexicon' | 'settings'

export interface MainViewProps {
  initialTab?: MainTab
}

export function MainView({ initialTab = 'history' }: MainViewProps) {
  const [activeTab, setActiveTab] = useState<MainTab>(initialTab)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [theme, setTheme] = useState<ThemeMode>(() => readCachedTheme())

  useThemeSync(theme)

  useEffect(() => {
    let active = true
    const api = getSnipLexApi()
    void api.getSettings().then((loaded) => {
      if (active) {
        setSettings(loaded)
        setTheme(loaded.theme)
        writeCachedTheme(loaded.theme)
      }
    })

    const unsub = api.onSettingsUpdated?.((updated) => {
      if (active) {
        setSettings(updated)
        setTheme(updated.theme)
        writeCachedTheme(updated.theme)
      }
    })

    return () => {
      active = false
      unsub?.()
    }
  }, [])

  const handleQuickThemeChange = async (nextTheme: ThemeMode) => {
    setTheme(nextTheme)
    writeCachedTheme(nextTheme)
    const updated = await getSnipLexApi().updateSettings({ theme: nextTheme })
    setSettings(updated)
  }

  const ttsAccent = settings?.ttsAccent ?? 'en-US'
  const currentTheme = theme

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Seamless integrated native title bar drag region (no default Windows white bar or File/Edit menu) */}
      <div
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        className="flex h-9 shrink-0 items-center border-b border-slate-200/70 bg-white/90 px-4 pr-36 select-none dark:border-slate-800/80 dark:bg-slate-900/95"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 to-indigo-600 text-[11px] font-bold text-white shadow-xs">
            S
          </span>
          <span className="text-xs font-semibold tracking-tight text-slate-800 dark:text-slate-100">
            SnipLex
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">· 核心意象截图词典</span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 px-2">
          <h1 className="sr-only">SnipLex</h1>
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
            工作台
          </p>
        </div>

        <nav className="flex flex-1 flex-col gap-1" aria-label="主导航">
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === 'history'
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Clock className="h-4 w-4" />
            截图历史
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('lexicon')}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === 'lexicon'
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            个人词条库
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
              activeTab === 'settings'
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Settings className="h-4 w-4" />
            设置
          </button>
        </nav>

        {/* Quick Day / Night / System theme switcher */}
        <div
          role="group"
          aria-label="外观模式切换"
          className="mb-3 grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 text-[11px] dark:border-slate-700 dark:bg-slate-800"
        >
          {(
            [
              ['light', '日间', Sun],
              ['dark', '夜间', Moon],
              ['system', '系统', Monitor]
            ] as const
          ).map(([mode, label, Icon]) => {
            const active = currentTheme === mode
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => void handleQuickThemeChange(mode)}
                className={`flex items-center justify-center gap-1 rounded-md py-1 font-medium transition ${
                  active
                    ? 'bg-white text-indigo-600 shadow-xs dark:bg-slate-700 dark:text-indigo-300'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            )
          })}
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => void getSnipLexApi().triggerFullscreenCapture()}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <Camera className="h-3.5 w-3.5" />
            立即全屏截词
          </button>
          <button
            type="button"
            onClick={() => void getSnipLexApi().startRegionCapture()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Crop className="h-3.5 w-3.5" />
            区域框选截词
          </button>
          {settings && (
            <p className="pt-1 text-center text-[11px] text-slate-400 dark:text-slate-500">
              全屏 {settings.shortcuts.fullscreen} · 区域 {settings.shortcuts.region} · 复原{' '}
              {settings.shortcuts.toggleFloating ?? 'Alt+3'}
            </p>
          )}
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        {activeTab === 'history' && <HistoryPanel ttsAccent={ttsAccent} />}
        {activeTab === 'lexicon' && <LexiconPanel ttsAccent={ttsAccent} />}
        {activeTab === 'settings' && settings && (
          <SettingsPanel settings={settings} onSettingsChanged={setSettings} />
        )}
      </main>
      </div>
    </div>
  )
}
