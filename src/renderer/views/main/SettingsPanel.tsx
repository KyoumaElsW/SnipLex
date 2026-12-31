import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Download,
  FolderOpen,
  FolderSync,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  Wifi
} from 'lucide-react'
import type {
  AiModelPreset,
  AiModelPresetInput,
  AiProviderProtocol,
  AppSettings,
  ConnectionTestResult,
  ProxyMode,
  ThemeMode,
  TtsAccent
} from '@shared/types'
import { DEFAULT_SHORTCUTS } from '@shared/types'
import { getSnipLexApi } from '@renderer/api/sniplex-client'

export interface SettingsPanelProps {
  settings: AppSettings
  onSettingsChanged(next: AppSettings): void
}

const PROTOCOL_DEFAULTS: Record<AiProviderProtocol, { label: string; baseUrl: string; model: string }> = {
  gemini: {
    label: 'Gemini 原生',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash'
  },
  'openai-compatible': {
    label: 'OpenAI 及兼容中转',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1'
  },
  claude: {
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5'
  }
}

export function SettingsPanel({ settings, onSettingsChanged }: SettingsPanelProps) {
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null)
  const [newProtocol, setNewProtocol] = useState<AiProviderProtocol>('gemini')
  const [newName, setNewName] = useState('Gemini 2.5 Flash')
  const [newBaseUrl, setNewBaseUrl] = useState(PROTOCOL_DEFAULTS.gemini.baseUrl)
  const [newModel, setNewModel] = useState(PROTOCOL_DEFAULTS.gemini.model)
  const [newApiKey, setNewApiKey] = useState('')

  const [proxyMode, setProxyMode] = useState<ProxyMode>(settings.proxy.mode)
  const [proxyUrl, setProxyUrl] = useState(settings.proxy.url ?? 'http://127.0.0.1:7890')

  const [fullscreenKey, setFullscreenKey] = useState(settings.shortcuts.fullscreen)
  const [regionKey, setRegionKey] = useState(settings.shortcuts.region)
  const [toggleFloatingKey, setToggleFloatingKey] = useState(
    settings.shortcuts.toggleFloating ?? DEFAULT_SHORTCUTS.toggleFloating ?? 'Alt+3'
  )

  const [targetDataDir, setTargetDataDir] = useState(settings.dataDir)
  const [migrateData, setMigrateData] = useState(true)

  const [exportOnlyFav, setExportOnlyFav] = useState(false)
  const [exportIncludeHistory, setExportIncludeHistory] = useState(true)
  const [exportIncludeLexicon, setExportIncludeLexicon] = useState(true)
  const [exportFromDate, setExportFromDate] = useState('')
  const [exportToDate, setExportToDate] = useState('')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [testingPresetId, setTestingPresetId] = useState<string | null>(null)
  const [connectionResult, setConnectionResult] = useState<ConnectionTestResult | null>(null)

  useEffect(() => {
    setProxyMode(settings.proxy.mode)
    setProxyUrl(settings.proxy.url ?? '')
    setFullscreenKey(settings.shortcuts.fullscreen)
    setRegionKey(settings.shortcuts.region)
    setToggleFloatingKey(
      settings.shortcuts.toggleFloating ?? DEFAULT_SHORTCUTS.toggleFloating ?? 'Alt+3'
    )
    setTargetDataDir(settings.dataDir)
  }, [settings])

  const resetPresetForm = () => {
    setEditingPresetId(null)
    setNewProtocol('gemini')
    setNewName('Gemini 2.5 Flash')
    setNewBaseUrl(PROTOCOL_DEFAULTS.gemini.baseUrl)
    setNewModel(PROTOCOL_DEFAULTS.gemini.model)
    setNewApiKey('')
  }

  const handleStartEditPreset = (preset: AiModelPreset) => {
    setEditingPresetId(preset.id)
    setNewProtocol(preset.protocol)
    setNewName(preset.name)
    setNewBaseUrl(preset.baseUrl)
    setNewModel(preset.model)
    setNewApiKey('')
  }

  const handleProtocolChange = (protocol: AiProviderProtocol) => {
    setNewProtocol(protocol)
    if (!editingPresetId) {
      setNewBaseUrl(PROTOCOL_DEFAULTS[protocol].baseUrl)
      setNewModel(PROTOCOL_DEFAULTS[protocol].model)
      setNewName(`${PROTOCOL_DEFAULTS[protocol].label} 预设`)
    }
  }

  const handleAddPreset = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!newName.trim() || !newBaseUrl.trim() || !newModel.trim()) return

    const existingInputs: AiModelPresetInput[] = settings.presets.map((p) => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      model: p.model
    }))

    let nextPresets: AiModelPresetInput[]
    let nextActiveId = settings.activePresetId

    if (editingPresetId) {
      nextPresets = existingInputs.map((p) =>
        p.id === editingPresetId
          ? {
              id: editingPresetId,
              name: newName.trim(),
              protocol: newProtocol,
              baseUrl: newBaseUrl.trim(),
              model: newModel.trim(),
              apiKey: newApiKey.trim() || undefined
            }
          : p
      )
    } else {
      const createdId = `preset-${Date.now()}`
      nextPresets = [
        ...existingInputs,
        {
          id: createdId,
          name: newName.trim(),
          protocol: newProtocol,
          baseUrl: newBaseUrl.trim(),
          model: newModel.trim(),
          apiKey: newApiKey.trim() || undefined
        }
      ]
      nextActiveId = settings.activePresetId ?? createdId
    }

    const updated = await getSnipLexApi().updateSettings({
      presets: nextPresets,
      activePresetId: nextActiveId
    })
    onSettingsChanged(updated)
    const savedName = newName.trim()
    if (editingPresetId) {
      resetPresetForm()
      setStatusMessage(`已更新模型预设「${savedName}」`)
    } else {
      setNewApiKey('')
      setStatusMessage(`已添加并加密保存模型预设「${savedName}」`)
    }
  }

  const handleActivatePreset = async (presetId: string) => {
    const updated = await getSnipLexApi().updateSettings({ activePresetId: presetId })
    onSettingsChanged(updated)
  }

  const handleDeletePreset = async (presetId: string) => {
    const remaining: AiModelPresetInput[] = settings.presets
      .filter((p) => p.id !== presetId)
      .map((p) => ({
        id: p.id,
        name: p.name,
        protocol: p.protocol,
        baseUrl: p.baseUrl,
        model: p.model
      }))
    const updated = await getSnipLexApi().updateSettings({
      presets: remaining,
      activePresetId:
        settings.activePresetId === presetId ? (remaining[0]?.id ?? null) : settings.activePresetId
    })
    onSettingsChanged(updated)
  }

  const handleTestConnection = async (presetId?: string) => {
    setTestingPresetId(presetId ?? 'active')
    setConnectionResult(null)
    try {
      const res = await getSnipLexApi().testConnection(presetId)
      setConnectionResult(res)
    } finally {
      setTestingPresetId(null)
    }
  }

  const handleSaveProxy = async () => {
    const updated = await getSnipLexApi().updateSettings({
      proxy: {
        mode: proxyMode,
        url: proxyMode === 'manual' ? proxyUrl.trim() : undefined
      }
    })
    onSettingsChanged(updated)
    setStatusMessage('网络代理设置已保存')
  }

  const handleSaveShortcuts = async (
    nextFull = fullscreenKey,
    nextRegion = regionKey,
    nextToggle = toggleFloatingKey
  ) => {
    const updated = await getSnipLexApi().updateSettings({
      shortcuts: {
        fullscreen: nextFull.trim(),
        region: nextRegion.trim(),
        toggleFloating: nextToggle.trim() || undefined
      }
    })
    onSettingsChanged(updated)
    setStatusMessage(
      `全局快捷键已更新：全屏 ${updated.shortcuts.fullscreen} / 区域 ${updated.shortcuts.region} / 复原 ${updated.shortcuts.toggleFloating ?? 'Alt+3'}`
    )
  }

  const handlePickDataDir = async () => {
    const picked = await getSnipLexApi().pickDataDirectory?.()
    if (picked) {
      setTargetDataDir(picked)
    }
  }

  const handleSwitchDataDir = async () => {
    if (!targetDataDir.trim()) return
    const result = await getSnipLexApi().switchDataDirectory(targetDataDir.trim(), migrateData)
    const refreshed = await getSnipLexApi().getSettings()
    onSettingsChanged(refreshed)
    setStatusMessage(`数据存储目录已切换至：${result.dataDir}`)
  }

  const handleExport = async (format: 'markdown' | 'json') => {
    const result = await getSnipLexApi().exportData(format, {
      onlyFavorited: exportOnlyFav,
      includeHistory: exportIncludeHistory,
      includeLexicon: exportIncludeLexicon,
      fromDate: exportFromDate ? `${exportFromDate}T00:00:00.000Z` : undefined,
      toDate: exportToDate ? `${exportToDate}T23:59:59.999Z` : undefined
    })
    setStatusMessage(
      `已导出 ${format.toUpperCase()}（${result.recordCount} 条记录 / ${result.lexiconCount} 个词条）：${result.filePath}`
    )
  }

  const handleToggleStartup = async (enabled: boolean) => {
    const updated = await getSnipLexApi().updateSettings({ launchAtStartup: enabled })
    onSettingsChanged(updated)
    setStatusMessage(
      enabled
        ? '已开启开机自启动（登录后将静默常驻右下角托盘，不弹窗打扰）'
        : '已关闭开机自启动'
    )
  }

  const handleToggleAutoHideOnBlur = async (enabled: boolean) => {
    const updated = await getSnipLexApi().updateSettings({ floatingAutoHideOnBlur: enabled })
    onSettingsChanged(updated)
  }

  const handleAccentChange = async (ttsAccent: TtsAccent) => {
    const updated = await getSnipLexApi().updateSettings({ ttsAccent })
    onSettingsChanged(updated)
  }

  const handleThemeChange = async (theme: ThemeMode) => {
    const updated = await getSnipLexApi().updateSettings({ theme })
    onSettingsChanged(updated)
  }

  const inputClass =
    'mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'

  const shortcutConflicts = [
    settings.shortcutStatus?.fullscreen,
    settings.shortcutStatus?.region,
    settings.shortcutStatus?.toggleFloating
  ].filter((item): item is NonNullable<typeof item> => Boolean(item && !item.registered))

  return (
    <section aria-label="设置" className="max-w-3xl space-y-6 pb-8">
      <div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">设置</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          配置多模态模型预设、网络代理、全局快捷键、外观主题、本地数据目录与导出备份
        </p>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* 0. System Startup & General Preferences (Front and Center) */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            开机自启动与常规偏好
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            控制开机静默托盘常驻、悬浮卡行为、日夜间外观与离线发音
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              开机自动启动 SnipLex
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              登录系统后自动在后台静默启动并常驻托盘，全局快捷键随时可用
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              aria-label="开机自启动"
              checked={settings.launchAtStartup}
              onChange={(e) => void handleToggleStartup(e.target.checked)}
              className="h-4 w-4 accent-indigo-600"
            />
            <span>{settings.launchAtStartup ? '已开启' : '已关闭'}</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={settings.floatingAutoHideOnBlur}
              onChange={(e) => void handleToggleAutoHideOnBlur(e.target.checked)}
              className="h-3.5 w-3.5 accent-indigo-600"
            />
            点击悬浮卡外部自动隐藏（未置顶时）
          </label>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">外观主题：</span>
              <select
                aria-label="外观主题"
                value={settings.theme}
                onChange={(e) => void handleThemeChange(e.target.value as ThemeMode)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="system">跟随系统</option>
                <option value="light">日间模式</option>
                <option value="dark">夜间模式</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">离线发音口音：</span>
              <select
                aria-label="离线发音口音"
                value={settings.ttsAccent}
                onChange={(e) => void handleAccentChange(e.target.value as TtsAccent)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="en-US">美式英语 (en-US)</option>
                <option value="en-GB">英式英语 (en-GB)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
          <span>
            当前记忆悬浮卡：尺寸 {settings.floatingSize.width} × {settings.floatingSize.height}
            {settings.floatingPosition
              ? ` · 位置 (${settings.floatingPosition.x}, ${settings.floatingPosition.y})`
              : ' · 位置跟随选区自动避让'}
          </span>
          {settings.floatingPosition && (
            <button
              type="button"
              onClick={() =>
                void getSnipLexApi()
                  .updateSettings({ floatingPosition: null })
                  .then((next) => onSettingsChanged(next))
              }
              className="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              恢复自动位置
            </button>
          )}
        </div>
      </div>

      {/* 1. Multimodal AI Presets */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              多模态 AI 模型预设
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              内置 Gemini 原生、OpenAI 及兼容中转、Claude 三套协议；API Key 通过系统级 safeStorage 加密保存
            </p>
          </div>
          <KeyRound className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
        </div>

        {settings.presets.length > 0 && (
          <div className="space-y-2">
            {settings.presets.map((preset) => {
              const isActive = settings.activePresetId === preset.id
              return (
                <div
                  key={preset.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-50/50 dark:border-indigo-500/60 dark:bg-indigo-950/40'
                      : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/50'
                  }`}
                >
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="radio"
                      name="activePreset"
                      checked={isActive}
                      onChange={() => void handleActivatePreset(preset.id)}
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {preset.name}{' '}
                        <span className="ml-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {PROTOCOL_DEFAULTS[preset.protocol].label}
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {preset.model} · {preset.baseUrl} ·{' '}
                        {preset.hasApiKey ? 'Key 已加密保存' : '未配置 Key'}
                      </div>
                    </div>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={testingPresetId !== null}
                      onClick={() => void handleTestConnection(preset.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      {testingPresetId === preset.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wifi className="h-3 w-3" />
                      )}
                      测试连接
                    </button>
                    <button
                      type="button"
                      aria-label={`编辑预设 ${preset.name}`}
                      title="编辑预设"
                      onClick={() => handleStartEditPreset(preset)}
                      className="rounded-md p-1 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600 dark:text-slate-500 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-400"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除预设 ${preset.name}`}
                      onClick={() => void handleDeletePreset(preset.id)}
                      className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {connectionResult && (
          <div
            role="status"
            className={`rounded-lg border px-3 py-2 text-xs ${
              connectionResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-300'
            }`}
          >
            {connectionResult.ok ? '✓ ' : '✕ '}
            {connectionResult.message}
          </div>
        )}

        {/* Add Preset Form */}
        <form
          onSubmit={(e) => void handleAddPreset(e)}
          className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800"
        >
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="preset-protocol"
            >
              接口协议
            </label>
            <select
              id="preset-protocol"
              value={newProtocol}
              onChange={(e) => handleProtocolChange(e.target.value as AiProviderProtocol)}
              className={inputClass}
            >
              <option value="gemini">Gemini 原生</option>
              <option value="openai-compatible">OpenAI 及兼容中转</option>
              <option value="claude">Anthropic Claude</option>
            </select>
          </div>

          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="preset-name"
            >
              预设名称
            </label>
            <input
              id="preset-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="sm:col-span-2">
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="preset-baseurl"
            >
              Base URL
            </label>
            <input
              id="preset-baseurl"
              type="url"
              value={newBaseUrl}
              onChange={(e) => setNewBaseUrl(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="preset-model"
            >
              模型名称
            </label>
            <input
              id="preset-model"
              type="text"
              value={newModel}
              onChange={(e) => setNewModel(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="preset-apikey"
            >
              API Key（本机加密存储）
            </label>
            <input
              id="preset-apikey"
              type="password"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder={
                editingPresetId ? '留空则保留当前已加密保存的 Key' : '输入 API Key…'
              }
              className={inputClass}
            />
          </div>

          <div className="flex items-center gap-2 sm:col-span-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
            >
              {editingPresetId ? (
                <>
                  <Save className="h-3.5 w-3.5" />
                  保存预设修改
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  保存并添加预设
                </>
              )}
            </button>
            {editingPresetId && (
              <button
                type="button"
                onClick={resetPresetForm}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                取消编辑
              </button>
            )}
          </div>
        </form>
      </div>

      {/* 2. Network Proxy */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">网络代理</h3>
        <div className="flex flex-wrap gap-3 text-xs text-slate-700 dark:text-slate-300">
          {(
            [
              ['system', '跟随系统代理'],
              ['direct', '直连'],
              ['manual', '手动配置 HTTP / SOCKS5']
            ] as const
          ).map(([mode, label]) => (
            <label key={mode} className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="proxyMode"
                checked={proxyMode === mode}
                onChange={() => setProxyMode(mode)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {proxyMode === 'manual' && (
          <input
            type="text"
            aria-label="代理地址"
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:1080"
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSaveProxy()}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            保存代理设置
          </button>
          <button
            type="button"
            disabled={testingPresetId !== null}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Wifi className="h-3.5 w-3.5" />
            测试当前预设连接
          </button>
        </div>
      </div>

      {/* 3. Global Shortcuts */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">全局快捷键</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              默认避开 PixPin (Ctrl+1) 与微信 (Alt+A)；如使用 JetBrains IDE，可一键切换为 Alt+X
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setFullscreenKey('Alt+X')
              setRegionKey('Alt+Shift+X')
              void handleSaveShortcuts('Alt+X', 'Alt+Shift+X')
            }}
            className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-950/60 dark:text-indigo-300"
          >
            切换为 Alt+X 方案
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="shortcut-full"
            >
              全屏截图快捷键
            </label>
            <input
              id="shortcut-full"
              type="text"
              value={fullscreenKey}
              onChange={(e) => setFullscreenKey(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="shortcut-region"
            >
              区域框选快捷键
            </label>
            <input
              id="shortcut-region"
              type="text"
              value={regionKey}
              onChange={(e) => setRegionKey(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              htmlFor="shortcut-toggle"
            >
              复原 / 隐藏悬浮卡
            </label>
            <input
              id="shortcut-toggle"
              type="text"
              value={toggleFloatingKey}
              onChange={(e) => setToggleFloatingKey(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
        </div>

        {shortcutConflicts.length > 0 && (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-200"
          >
            <div className="font-semibold">检测到全局快捷键冲突：</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {shortcutConflicts.map((item) => (
                <li key={item.accelerator}>
                  {item.conflictReason ?? `快捷键 ${item.accelerator} 注册失败`}
                </li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleSaveShortcuts()}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
        >
          保存快捷键
        </button>
      </div>

      {/* 4. Data Directory & Export */}
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <FolderSync className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              本地数据目录与同步盘
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            可将目录指向 iCloud / OneDrive / Dropbox 实现 Windows 与 macOS 双端共享。注意避免两台设备同一时刻并发写入同一 SQLite 数据库。
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              aria-label="数据存储目录"
              value={targetDataDir}
              onChange={(e) => setTargetDataDir(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => void handlePickDataDir()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              选择文件夹
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={migrateData}
                onChange={(e) => setMigrateData(e.target.checked)}
              />
              切换时自动迁移现有 SQLite 数据库与截图原图
            </label>
            <button
              type="button"
              onClick={() => void handleSwitchDataDir()}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              应用目录
            </button>
          </div>
        </div>

        <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">数据导出</h3>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="export-from-date"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                开始日期（可选）
              </label>
              <input
                id="export-from-date"
                aria-label="导出开始日期"
                type="date"
                value={exportFromDate}
                onChange={(e) => setExportFromDate(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label
                htmlFor="export-to-date"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                结束日期（可选）
              </label>
              <input
                id="export-to-date"
                aria-label="导出结束日期"
                type="date"
                value={exportToDate}
                onChange={(e) => setExportToDate(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={exportIncludeHistory}
                onChange={(e) => setExportIncludeHistory(e.target.checked)}
              />
              包含截图历史
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={exportIncludeLexicon}
                onChange={(e) => setExportIncludeLexicon(e.target.checked)}
              />
              包含个人词条库
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={exportOnlyFav}
                onChange={(e) => setExportOnlyFav(e.target.checked)}
              />
              仅导出已收藏词条及相关记录
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleExport('markdown')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              导出为 Markdown
            </button>
            <button
              type="button"
              onClick={() => void handleExport('json')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              导出为 JSON
            </button>
          </div>
        </div>
      </div>

    </section>
  )
}
