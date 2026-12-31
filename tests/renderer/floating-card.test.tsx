import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ResolvedLexiconCard } from '@shared/types'
import { App } from '@renderer/App'
import { FakeSnipLexApi } from '../fakes/fake-sniplex-api'

const SAMPLE_CARD: ResolvedLexiconCard = {
  entry: {
    id: 'entry-address',
    normalizedKey: 'address',
    displayTerm: 'address',
    category: 'polysemy',
    coreImage: '把箭头和视线笔直对准靶心',
    etymologyAnchor: '源自拉丁语 ad + directus（朝向并摆直）。',
    meaningBranches: [
      {
        meaning: '地址',
        bridgeFromImage: '信件对准投递的落点',
        example: 'Home address.',
        isCurrent: false
      },
      {
        meaning: '着手解决',
        bridgeFromImage: '把注意力正面直指棘手问题',
        example: 'Address the root cause.',
        isCurrent: true
      }
    ],
    svgDiagram: null,
    isFavorited: false,
    isIgnored: false,
    firstSeenAt: '2026-12-30T10:00:00.000Z',
    lastSeenAt: '2026-12-30T10:00:00.000Z',
    encounterCount: 1
  },
  contextMeaning: '着手解决',
  matchedBranchIndex: 1,
  contextSentence: 'We must address the root cause quickly.',
  reusedFromCache: false
}

describe('Phase 4 UI: Streaming Floating Result Card', () => {
  let fakeApi: FakeSnipLexApi

  beforeEach(() => {
    fakeApi = new FakeSnipLexApi()
    fakeApi.lexicon.push({ ...SAMPLE_CARD.entry, contexts: [] })
    window.sniplex = fakeApi
  })

  afterEach(() => {
    cleanup()
  })

  it('streams translation first, expands lexicon cards by default, supports word lookup, SVG generation, favorite & ignore', async () => {
    const user = userEvent.setup()
    render(<App role="floating" />)

    act(() => {
      fakeApi.emitStreamEvent({
        type: 'capture_started',
        recordId: 'rec-flow',
        captureMode: 'region',
        startedAt: '2026-12-30T10:00:00.000Z'
      })
      fakeApi.emitStreamEvent({
        type: 'translation_chunk',
        recordId: 'rec-flow',
        delta: '我们必须迅速着手解决根本原因。',
        fullText: '我们必须迅速着手解决根本原因。'
      })
      fakeApi.emitStreamEvent({
        type: 'source_text_done',
        recordId: 'rec-flow',
        sourceText: 'We must address the root cause quickly.',
        highlights: [
          {
            term: 'address',
            normalizedKey: 'address',
            category: 'polysemy',
            start: 8,
            end: 15
          }
        ]
      })
      fakeApi.emitStreamEvent({
        type: 'lexicon_card',
        recordId: 'rec-flow',
        card: SAMPLE_CARD
      })
    })

    // Translation + default-expanded core image, etymology, and branches visible immediately
    expect(screen.getByText('我们必须迅速着手解决根本原因。')).toBeInTheDocument()
    expect(screen.getByText('把箭头和视线笔直对准靶心')).toBeInTheDocument()
    expect(screen.getByText(/源自拉丁语/)).toBeInTheDocument()
    expect(screen.getByText('当前语境')).toBeInTheDocument()

    // Click an unhighlighted word ("quickly") in source text to trigger on-demand lookup
    await user.click(screen.getByRole('button', { name: 'quickly' }))
    expect(fakeApi.lookupCalls).toHaveLength(1)
    expect(fakeApi.lookupCalls[0]).toMatchObject({
      recordId: 'rec-flow',
      word: 'quickly'
    })
    expect(await screen.findByText('核心意象画面：quickly')).toBeInTheDocument()

    // Generate SVG core-image diagram on "address" card
    const svgButtons = screen.getAllByRole('button', { name: '画意象图' })
    await user.click(svgButtons[0])
    expect(fakeApi.svgRequests).toContain('entry-address')
    const svgContainer = await screen.findByTestId('svg-diagram-address')
    expect(svgContainer.querySelector('svg')).not.toBeNull()

    // Favorite & Ignore actions
    await user.click(screen.getByRole('button', { name: '收藏 address' }))
    await user.click(screen.getByRole('button', { name: '标记已掌握 address' }))
    expect(fakeApi.statusUpdates).toEqual([
      { entryId: 'entry-address', patch: { favorited: true } },
      { entryId: 'entry-address', patch: { ignored: true } }
    ])

    // Esc closes floating card
    await user.keyboard('{Escape}')
    expect(fakeApi.floatingClosedCount).toBe(1)
  })

  it('toggles Day/Night theme from FloatingView toolbar and persists setting', async () => {
    const user = userEvent.setup()
    fakeApi.settings.theme = 'light'
    render(<App role="floating" />)

    const toggleBtn = await screen.findByRole('button', { name: '切换为夜间模式' })
    await user.click(toggleBtn)
    expect(fakeApi.settings.theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    const lightBtn = await screen.findByRole('button', { name: '切换为日间模式' })
    await user.click(lightBtn)
    expect(fakeApi.settings.theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('retains partial streamed translation on error and provides Retry and Open Settings actions', async () => {
    const user = userEvent.setup()
    render(<App role="floating" />)

    act(() => {
      fakeApi.emitStreamEvent({
        type: 'capture_started',
        recordId: 'rec-err',
        captureMode: 'fullscreen',
        startedAt: '2026-12-30T10:00:00.000Z'
      })
      fakeApi.emitStreamEvent({
        type: 'translation_chunk',
        recordId: 'rec-err',
        delta: '已流式到达的部分译文',
        fullText: '已流式到达的部分译文'
      })
      fakeApi.emitStreamEvent({
        type: 'error',
        recordId: 'rec-err',
        error: {
          code: 'PROXY_ERROR',
          message: '代理连接失败，请检查代理地址与端口配置',
          retryable: true,
          openSettingsRecommended: true
        }
      })
    })

    expect(screen.getByText('已流式到达的部分译文')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('代理连接失败')

    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(fakeApi.retriedRecordIds).toEqual(['rec-err'])

    await user.click(screen.getByRole('button', { name: '前往模型设置' }))
    expect(fakeApi.openedMainTabs).toEqual(['settings'])
  })

  it('sanitizes untrusted SVG diagrams on the renderer side before injecting into DOM', () => {
    render(<App role="floating" />)

    const hostileCard: ResolvedLexiconCard = {
      ...SAMPLE_CARD,
      entry: {
        ...SAMPLE_CARD.entry,
        svgDiagram:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" class="fixed inset-0" onload="alert(1)">' +
          '<script>window.__xss = 1</script >' +
          '<circle cx="60" cy="40" r="20" fill="&#117;rl(https://evil.example/x)" stroke="#4F46E5" />' +
          '</svg>'
      }
    }

    act(() => {
      fakeApi.emitStreamEvent({
        type: 'capture_started',
        recordId: 'rec-xss',
        captureMode: 'region',
        startedAt: '2026-12-30T10:00:00.000Z'
      })
      fakeApi.emitStreamEvent({
        type: 'lexicon_card',
        recordId: 'rec-xss',
        card: hostileCard
      })
    })

    const container = screen.getByTestId('svg-diagram-address')
    expect(container.querySelector('script')).toBeNull()
    expect(container.innerHTML).not.toContain('onload')
    expect(container.innerHTML).not.toContain('evil.example')
    expect(container.innerHTML).not.toContain('fixed inset-0')
    expect(container.querySelector('circle')).not.toBeNull()
  })

  it('defaults floating pin button to pinned (Option A), renders only matchedBranchIndex as current branch, and exposes OS settings button on PERMISSION_DENIED', async () => {
    const user = userEvent.setup()
    render(<App role="floating" />)

    // Pin button starts pressed (pinned) and clicking toggles to unpinned
    const pinBtn = screen.getByRole('button', { name: '取消置顶' })
    expect(pinBtn).toHaveAttribute('aria-pressed', 'true')
    await user.click(pinBtn)
    expect(fakeApi.floatingPinned).toBe(false)
    expect(screen.getByRole('button', { name: '图钉置顶' })).toHaveAttribute('aria-pressed', 'false')

    // Reused card where branch[1].isCurrent was true from first encounter, but new encounter matches branch[0]
    const reusedCard: ResolvedLexiconCard = {
      ...SAMPLE_CARD,
      contextMeaning: '地址',
      matchedBranchIndex: 0,
      reusedFromCache: true
    }

    act(() => {
      fakeApi.emitStreamEvent({
        type: 'capture_started',
        recordId: 'rec-branch',
        captureMode: 'region',
        startedAt: '2026-12-31T10:00:00.000Z'
      })
      fakeApi.emitStreamEvent({
        type: 'lexicon_card',
        recordId: 'rec-branch',
        card: reusedCard
      })
    })

    // Only ONE branch should display "当前语境", matching index 0
    expect(screen.getAllByText('当前语境')).toHaveLength(1)

    // PERMISSION_DENIED error exposes direct OS screen recording settings button
    act(() => {
      fakeApi.emitStreamEvent({
        type: 'error',
        recordId: 'rec-branch',
        error: {
          code: 'PERMISSION_DENIED',
          message: '缺少屏幕录制权限',
          retryable: true,
          openSettingsRecommended: true
        }
      })
    })

    await user.click(screen.getByRole('button', { name: '前往系统设置授权' }))
    expect(fakeApi.openPermissionSettingsCount).toBe(1)
  })
})
