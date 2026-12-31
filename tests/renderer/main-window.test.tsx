import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@renderer/App'
import { FakeSnipLexApi } from '../fakes/fake-sniplex-api'

describe('Phase 5 UI: Main Window (History, Personal Lexicon, Settings)', () => {
  let fakeApi: FakeSnipLexApi

  beforeEach(() => {
    fakeApi = new FakeSnipLexApi()
    fakeApi.history = [
      {
        id: 'rec-1',
        createdAt: '2026-12-30T10:00:00.000Z',
        captureMode: 'region',
        imageRelPath: 'images/2026-12/rec-1.png',
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        sourceText: 'We must address the bottleneck.',
        translation: '我们必须解决这个瓶颈。',
        highlights: [],
        modelUsed: 'Gemini 2.5 Flash',
        cards: []
      },
      {
        id: 'rec-2',
        createdAt: '2026-12-29T10:00:00.000Z',
        captureMode: 'fullscreen',
        imageRelPath: 'images/2026-12/rec-2.png',
        sourceText: 'We cannot rule out latency spikes.',
        translation: '我们不能排除延迟尖峰的可能。',
        highlights: [],
        modelUsed: 'Claude',
        cards: []
      }
    ]
    fakeApi.lexicon = [
      {
        id: 'lex-1',
        normalizedKey: 'address',
        displayTerm: 'address',
        category: 'polysemy',
        coreImage: '把视线笔直对准靶心',
        etymologyAnchor: '拉丁语朝向 + 笔直。',
        meaningBranches: [
          {
            meaning: '着手解决',
            bridgeFromImage: '直面难题',
            example: 'Address the bottleneck.',
            isCurrent: true
          }
        ],
        svgDiagram: null,
        isFavorited: true,
        isIgnored: false,
        firstSeenAt: '2026-12-28T10:00:00.000Z',
        lastSeenAt: '2026-12-30T10:00:00.000Z',
        encounterCount: 2,
        contexts: [
          {
            recordId: 'rec-1',
            createdAt: '2026-12-30T10:00:00.000Z',
            contextMeaning: '着手解决',
            matchedBranchIndex: 0,
            contextSentence: 'We must address the bottleneck.'
          }
        ]
      },
      {
        id: 'lex-2',
        normalizedKey: 'rule out',
        displayTerm: 'rule out',
        category: 'phrase',
        coreImage: '用直尺把选项划出界外',
        etymologyAnchor: 'rule 原指木匠画线的直尺。',
        meaningBranches: [
          {
            meaning: '排除可能性',
            bridgeFromImage: '把选项划出候选清单',
            example: 'Rule out latency spikes.',
            isCurrent: true
          }
        ],
        svgDiagram: null,
        isFavorited: false,
        isIgnored: true,
        firstSeenAt: '2026-12-29T10:00:00.000Z',
        lastSeenAt: '2026-12-29T10:00:00.000Z',
        encounterCount: 1,
        contexts: [
          {
            recordId: 'rec-2',
            createdAt: '2026-12-29T10:00:00.000Z',
            contextMeaning: '排除',
            matchedBranchIndex: 0,
            contextSentence: 'We cannot rule out latency spikes.'
          }
        ]
      }
    ]
    window.sniplex = fakeApi
  })

  afterEach(() => {
    cleanup()
  })

  it('searches and deletes capture records in HistoryPanel', async () => {
    const user = userEvent.setup()
    render(<App role="main" initialTab="history" />)

    expect(await screen.findByText('我们必须解决这个瓶颈。')).toBeInTheDocument()
    expect(screen.getByText('我们不能排除延迟尖峰的可能。')).toBeInTheDocument()

    await user.type(screen.getByLabelText('搜索截图历史'), '瓶颈')
    expect(await screen.findByText('我们必须解决这个瓶颈。')).toBeInTheDocument()
    expect(screen.queryByText('我们不能排除延迟尖峰的可能。')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除记录 rec-1' }))
    expect(screen.queryByText('我们必须解决这个瓶颈。')).not.toBeInTheDocument()
  })

  it('filters personal lexicon by category, favorite, and mastered status with encounter sentences', async () => {
    const user = userEvent.setup()
    render(<App role="main" initialTab="lexicon" />)

    expect(await screen.findByText('把视线笔直对准靶心')).toBeInTheDocument()
    expect(screen.getByText('用直尺把选项划出界外')).toBeInTheDocument()
    expect(screen.getByText(/We must address the bottleneck/)).toBeInTheDocument()

    // Filter to favorites only
    await user.click(screen.getByRole('button', { name: '仅收藏' }))
    expect(await screen.findByText('把视线笔直对准靶心')).toBeInTheDocument()
    expect(screen.queryByText('用直尺把选项划出界外')).not.toBeInTheDocument()

    // Reset favorite filter & filter by phrase category
    await user.click(screen.getByRole('button', { name: '仅收藏' }))
    await user.click(screen.getByRole('button', { name: '短语 / 搭配' }))
    expect(await screen.findByText('用直尺把选项划出界外')).toBeInTheDocument()
    expect(screen.queryByText('把视线笔直对准靶心')).not.toBeInTheDocument()
  })

  it('manages AI presets, tests connection, switches shortcuts, migrates dataDir, exports data, and displays macOS permission guide', async () => {
    const user = userEvent.setup()
    fakeApi.screenPermission = 'denied'
    render(<App role="main" initialTab="settings" />)

    // macOS permission card appears when denied
    expect(await screen.findByText(/需要授予屏幕录制权限/)).toBeInTheDocument()

    // Add a Claude preset
    await user.selectOptions(screen.getByLabelText('接口协议'), 'claude')
    await user.type(screen.getByLabelText(/API Key/), 'sk-ant-demo')
    await user.click(screen.getByRole('button', { name: '保存并添加预设' }))

    expect(await screen.findByText(/Key 已加密保存/)).toBeInTheDocument()

    // Test connection
    await user.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText(/连接成功 \(42ms\)/)).toBeInTheDocument()

    // Switch to JetBrains-friendly Alt+X shortcuts
    await user.click(screen.getByRole('button', { name: '切换为 Alt+X 方案' }))
    expect(fakeApi.settings.shortcuts).toMatchObject({
      fullscreen: 'Alt+X',
      region: 'Alt+Shift+X'
    })

    // Switch data directory with migration
    const dirInput = screen.getByLabelText('数据存储目录')
    await user.clear(dirInput)
    await user.type(dirInput, 'D:/OneDrive/SnipLex')
    await user.click(screen.getByRole('button', { name: '应用目录' }))
    expect(fakeApi.switchedDirs).toEqual([{ targetPath: 'D:/OneDrive/SnipLex', migrate: true }])

    // Export Markdown & JSON
    await user.click(screen.getByRole('button', { name: '导出为 Markdown' }))
    await user.click(screen.getByRole('button', { name: '导出为 JSON' }))
    expect(fakeApi.exportCalls.map((c) => c.format)).toEqual(['markdown', 'json'])
  })

  it('shows macOS screen permission banner on initial history tab and surfaces shortcut conflicts in settings', async () => {
    fakeApi.screenPermission = 'not-determined'
    fakeApi.settings.shortcutStatus = {
      fullscreen: {
        accelerator: 'Alt+1',
        registered: false,
        conflictReason: '快捷键 Alt+1 已被其他应用占用'
      },
      region: {
        accelerator: 'Alt+2',
        registered: true
      }
    }

    const user = userEvent.setup()
    render(<App role="main" initialTab="history" />)

    // Permission banner visible right away on history tab
    expect(await screen.findByText(/需要授予屏幕录制权限/)).toBeInTheDocument()

    // Switch to settings tab -> shortcut conflict warning is surfaced
    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByText(/快捷键 Alt\+1 已被其他应用占用/)).toBeInTheDocument()
  })

  it('supports editing an existing preset in place, picking a data folder, and exporting with date-range and scope filters', async () => {
    fakeApi.settings.presets = [
      {
        id: 'preset-ds',
        name: 'DeepSeek Flash',
        protocol: 'claude',
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-flash',
        hasApiKey: true
      }
    ]
    fakeApi.settings.activePresetId = 'preset-ds'
    fakeApi.pickedDirectoryPath = 'E:/SyncDrive/SnipLex'

    const user = userEvent.setup()
    render(<App role="main" initialTab="settings" />)

    // 1. Edit preset in place without overwriting stored API key
    await user.click(await screen.findByRole('button', { name: '编辑预设 DeepSeek Flash' }))
    const modelInput = screen.getByLabelText('模型名称')
    await user.clear(modelInput)
    await user.type(modelInput, 'deepseek-chat')
    await user.click(screen.getByRole('button', { name: '保存预设修改' }))

    expect(fakeApi.settings.presets).toHaveLength(1)
    expect(fakeApi.settings.presets[0]).toMatchObject({
      id: 'preset-ds',
      model: 'deepseek-chat',
      hasApiKey: true
    })

    // 2. Pick data directory via native folder picker button
    await user.click(screen.getByRole('button', { name: '选择文件夹' }))
    expect(screen.getByLabelText('数据存储目录')).toHaveValue('E:/SyncDrive/SnipLex')

    // 3. Export with date range and scope filters
    await user.type(screen.getByLabelText('导出开始日期'), '2026-12-01')
    await user.type(screen.getByLabelText('导出结束日期'), '2026-12-31')
    await user.click(screen.getByLabelText('包含截图历史'))
    await user.click(screen.getByRole('button', { name: '导出为 Markdown' }))

    expect(fakeApi.exportCalls[0]).toEqual({
      format: 'markdown',
      filter: {
        onlyFavorited: false,
        includeHistory: false,
        includeLexicon: true,
        fromDate: '2026-12-01T00:00:00.000Z',
        toDate: '2026-12-31T23:59:59.999Z'
      }
    })
  })
})
