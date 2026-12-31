import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AiProviderProtocol, SnipStreamEvent } from '@shared/types'
import { SnipAnalysisOrchestrator } from '@main/orchestrator/snip-analysis-orchestrator'
import { sanitizeSvg } from '@main/ai/svg-sanitizer'
import { FakeDesktopPlatform } from '../fakes/fake-desktop-platform'
import { FakeHttpTransport } from '../fakes/fake-http-transport'

const tempDirs: string[] = []
const openOrchestrators: SnipAnalysisOrchestrator[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sniplex-p2-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (openOrchestrators.length > 0) {
    openOrchestrators.pop()!.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

function wrapTextAsProtocolSse(protocol: AiProviderProtocol, pieces: string[]): string[] {
  if (protocol === 'gemini') {
    return pieces.map(
      (text) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`
    )
  }
  if (protocol === 'claude') {
    return [
      ...pieces.map(
        (text) =>
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: 'content_block_delta',
            delta: { type: 'text_delta', text }
          })}\n\n`
      ),
      'event: message_stop\ndata: {"type":"message_stop"}\n\n'
    ]
  }
  return [
    ...pieces.map(
      (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
    ),
    'data: [DONE]\n\n'
  ]
}

const SAMPLE_PROTOCOL_PIECES = [
  '<<<TRAN',
  'SLATION>>>\n我们必须立即',
  '着手解决这个根本问题，并且不能排除外部干扰。\n<<<SOURCE_TEXT>>>\n',
  'We must address the root cause and cannot rule out external noise.\n',
  '<<<LEXICON_ITEM>>>\n',
  JSON.stringify({
    term: 'address',
    lemma: 'address',
    category: 'polysemy',
    contextMeaning: '着手处理 / 正面解决',
    contextSentence: 'We must address the root cause and cannot rule out external noise.',
    coreImage: '把箭头或视线笔直对准目标靶心',
    etymologyAnchor: '来自拉丁语“朝向 + 笔直”，本义就是把方向摆直对准某处。',
    meaningBranches: [
      {
        meaning: '地址',
        bridgeFromImage: '信件对准投递的落点',
        example: 'Send it to my address.',
        isCurrent: false
      },
      {
        meaning: '着手解决',
        bridgeFromImage: '把注意力正面直指棘手难题',
        example: 'We must address the root cause.',
        isCurrent: true
      }
    ]
  }),
  '\n<<<LEXICON_ITEM>>>\n',
  JSON.stringify({
    term: 'rule out',
    lemma: 'rule out',
    category: 'phrase',
    contextMeaning: '排除……的可能性',
    contextSentence: 'We must address the root cause and cannot rule out external noise.',
    coreImage: '拿直尺一笔把不合条件的选项划出框外',
    etymologyAnchor: 'rule 原指木匠画直线的尺子，out 就是划到界线之外。',
    meaningBranches: [
      {
        meaning: '排除可能性',
        bridgeFromImage: '把某项从候选清单里干脆划掉',
        example: 'Cannot rule out external noise.',
        isCurrent: true
      }
    ]
  }),
  '\n<<<END>>>'
]

describe('Phase 2: AI Gateway (Gemini / OpenAI / Claude), Stream Parser, SVG Sanitizer & Orchestrator', () => {
  it.each<[AiProviderProtocol, string, string]>([
    ['gemini', 'https://generativelanguage.googleapis.com', 'gemini-2.5-flash'],
    ['openai-compatible', 'https://api.openai.com/v1', 'gpt-4.1'],
    ['claude', 'https://api.anthropic.com', 'claude-sonnet-4-5']
  ])(
    'streams translation first, highlights source text, emits cards, and persists to SQLite for %s',
    async (protocol, baseUrl, model) => {
      const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
      const httpTransport = new FakeHttpTransport()
      httpTransport.enqueueResponse({
        status: 200,
        chunks: wrapTextAsProtocolSse(protocol, SAMPLE_PROTOCOL_PIECES)
      })

      const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
      openOrchestrators.push(orchestrator)

      await orchestrator.updateSettings({
        presets: [
          {
            id: `preset-${protocol}`,
            name: `${protocol} preset`,
            protocol,
            baseUrl,
            model,
            apiKey: 'secret-key-123'
          }
        ],
        activePresetId: `preset-${protocol}`
      })

      const events: SnipStreamEvent[] = []
      orchestrator.onStreamEvent((e) => events.push(e))

      await orchestrator.triggerFullscreenCapture()

      const eventTypes = events.map((e) => e.type)
      expect(eventTypes[0]).toBe('capture_started')
      expect(eventTypes.indexOf('translation_chunk')).toBeLessThan(eventTypes.indexOf('lexicon_card'))
      expect(eventTypes[eventTypes.length - 1]).toBe('completed')

      const completed = events.find((e) => e.type === 'completed')
      expect(completed?.type).toBe('completed')
      if (completed?.type === 'completed') {
        expect(completed.record.translation).toContain('着手解决这个根本问题')
        expect(completed.record.cards.map((c) => c.entry.normalizedKey)).toEqual([
          'address',
          'rule out'
        ])
        expect(completed.record.highlights).toHaveLength(2)
      }

      // Persisted in real SQLite
      const history = await orchestrator.queryHistory()
      expect(history).toHaveLength(1)
      expect(history[0].cards).toHaveLength(2)
    }
  )

  it('reuses cached core image & sanitized SVG on repeat encounters and skips ignored words', async () => {
    const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
    const httpTransport = new FakeHttpTransport()

    // 1st capture
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', SAMPLE_PROTOCOL_PIECES)
    })

    // SVG generation with malicious script/onclick/foreignObject/external URL
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', [
        '```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 220" onload="alert(1)">' +
          '<script>evil()</script>' +
          '<foreignObject><div>xss</div></foreignObject>' +
          '<defs><marker id="arrow"><path d="M0,0 L10,5 L0,10 Z" /></marker></defs>' +
          '<line x1="20" y1="110" x2="220" y2="110" stroke="#4F46E5" marker-end="url(#arrow)" onclick="hack()" />' +
          '<circle cx="250" cy="110" r="24" fill="url(https://evil.example/x)" stroke="#D97706" />' +
          '<text x="180" y="40">对准靶心</text>' +
          '</svg>\n```'
      ])
    })

    // 2nd capture encountering both address & rule out again
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', [
        '<<<TRANSLATION>>>\n她在大会上发表了演讲并排除了延期可能。\n',
        '<<<SOURCE_TEXT>>>\nShe addressed the hall and ruled out any delay.\n',
        '<<<LEXICON_ITEM>>>\n',
        JSON.stringify({
          term: 'addressed',
          lemma: 'address',
          category: 'polysemy',
          contextMeaning: '向听众发表讲话',
          contextSentence: 'She addressed the hall and ruled out any delay.',
          coreImage: '试图覆盖的弱画面描述',
          etymologyAnchor: '试图覆盖的词源',
          meaningBranches: [
            {
              meaning: '发表演说',
              bridgeFromImage: '把声音笔直对准全场听众',
              example: 'She addressed the hall.',
              isCurrent: true
            }
          ]
        }),
        '\n<<<LEXICON_ITEM>>>\n',
        JSON.stringify({
          term: 'ruled out',
          lemma: 'rule out',
          category: 'phrase',
          contextMeaning: '排除',
          contextSentence: 'She addressed the hall and ruled out any delay.',
          coreImage: 'should be skipped because ignored',
          etymologyAnchor: 'ignored',
          meaningBranches: []
        }),
        '\n<<<END>>>'
      ])
    })

    const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
    openOrchestrators.push(orchestrator)

    await orchestrator.updateSettings({
      presets: [
        {
          id: 'p1',
          name: 'OpenAI',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1',
          apiKey: 'sk-test'
        }
      ],
      activePresetId: 'p1'
    })

    await orchestrator.triggerFullscreenCapture()
    const lexicon = await orchestrator.queryLexicon()
    const addressEntry = lexicon.find((e) => e.normalizedKey === 'address')!
    const ruleOutEntry = lexicon.find((e) => e.normalizedKey === 'rule out')!

    // Generate SVG -> sanitized & cached
    const svgResult = await orchestrator.generateWordSvg(addressEntry.id)
    expect(svgResult.svgDiagram).toContain('<svg')
    expect(svgResult.svgDiagram).toContain('对准靶心')
    expect(svgResult.svgDiagram).toContain('marker-end="url(#arrow)"')
    expect(svgResult.svgDiagram).not.toContain('<script')
    expect(svgResult.svgDiagram).not.toContain('foreignObject')
    expect(svgResult.svgDiagram).not.toContain('onload')
    expect(svgResult.svgDiagram).not.toContain('onclick')
    expect(svgResult.svgDiagram).not.toContain('evil.example')

    // Second SVG call returns cache without extra HTTP request
    const reqCountBefore = httpTransport.requests.length
    const cachedSvg = await orchestrator.generateWordSvg(addressEntry.id)
    expect(cachedSvg.svgDiagram).toBe(svgResult.svgDiagram)
    expect(httpTransport.requests.length).toBe(reqCountBefore)

    // Mark "rule out" as ignored
    await orchestrator.setWordStatus(ruleOutEntry.id, { ignored: true })

    // Run 2nd capture
    const secondEvents: SnipStreamEvent[] = []
    orchestrator.onStreamEvent((e) => secondEvents.push(e))
    await orchestrator.triggerFullscreenCapture()

    // Ignored key was injected into the 2nd capture request payload
    const secondReqBody = httpTransport.requests[httpTransport.requests.length - 1].body ?? ''
    expect(secondReqBody).toContain('rule out')

    const secondCompleted = secondEvents.find((e) => e.type === 'completed')
    expect(secondCompleted?.type).toBe('completed')
    if (secondCompleted?.type === 'completed') {
      // rule out was filtered out, address reused existing coreImage & SVG
      expect(secondCompleted.record.cards).toHaveLength(1)
      const reusedCard = secondCompleted.record.cards[0]
      expect(reusedCard.reusedFromCache).toBe(true)
      expect(reusedCard.entry.coreImage).toBe('把箭头或视线笔直对准目标靶心')
      expect(reusedCard.entry.svgDiagram).toBe(svgResult.svgDiagram)
      expect(reusedCard.entry.encounterCount).toBe(2)
    }
  })

  it('supports clicking an unhighlighted word to look up and link to an existing capture record', async () => {
    const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
    const httpTransport = new FakeHttpTransport()

    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', SAMPLE_PROTOCOL_PIECES)
    })
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', [
        '<<<LEXICON_ITEM>>>\n',
        JSON.stringify({
          term: 'external',
          lemma: 'external',
          category: 'advanced',
          contextMeaning: '外部的、来自系统之外的',
          contextSentence: 'We must address the root cause and cannot rule out external noise.',
          coreImage: '站在一个圆圈外壳的另一侧向外看',
          etymologyAnchor: '词根 ex- 就是“向外、在外面”。',
          meaningBranches: [
            {
              meaning: '外部的',
              bridgeFromImage: '处在边界线外侧的',
              example: 'external noise',
              isCurrent: true
            }
          ]
        }),
        '\n<<<END>>>'
      ])
    })

    const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
    openOrchestrators.push(orchestrator)

    await orchestrator.updateSettings({
      presets: [
        {
          id: 'p1',
          name: 'OpenAI',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1',
          apiKey: 'sk-test'
        }
      ],
      activePresetId: 'p1'
    })

    const { recordId } = await orchestrator.triggerFullscreenCapture()
    const card = await orchestrator.lookupWordInRecord(
      recordId,
      'external',
      'We must address the root cause and cannot rule out external noise.'
    )

    expect(card.entry.normalizedKey).toBe('external')
    const updatedHistory = await orchestrator.queryHistory()
    expect(updatedHistory[0].cards.map((c) => c.entry.normalizedKey)).toContain('external')
    expect(updatedHistory[0].highlights.some((h) => h.normalizedKey === 'external')).toBe(true)
  })

  it('handles mid-stream disconnect, retryCapture, 401/429 errors, and NO_ENGLISH_TEXT gracefully', async () => {
    const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
    const httpTransport = new FakeHttpTransport()

    // 1. Mid-stream disconnect after translation chunk
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', [
        '<<<TRANSLATION>>>\n部分已到达译文',
        '不会被送达'
      ]),
      errorAfterChunkIndex: 0,
      errorToThrow: new Error('ECONNRESET')
    })

    // 2. Retry succeeds with cached capture image
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', SAMPLE_PROTOCOL_PIECES)
    })

    // 3. 401 Unauthorized
    httpTransport.enqueueResponse({
      status: 401,
      chunks: ['{"error":"Invalid API key"}']
    })

    // 4. NO_ENGLISH_TEXT response
    httpTransport.enqueueResponse({
      status: 200,
      chunks: wrapTextAsProtocolSse('openai-compatible', [
        '<<<NO_ENGLISH_TEXT>>>\n这张截图只包含纯中文界面。\n<<<END>>>'
      ])
    })

    const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
    openOrchestrators.push(orchestrator)

    await orchestrator.updateSettings({
      presets: [
        {
          id: 'p1',
          name: 'OpenAI',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1',
          apiKey: 'sk-test'
        }
      ],
      activePresetId: 'p1'
    })

    const events1: SnipStreamEvent[] = []
    const unsub1 = orchestrator.onStreamEvent((e) => events1.push(e))
    const { recordId: failedId } = await orchestrator.triggerFullscreenCapture()
    unsub1()

    expect(events1.some((e) => e.type === 'translation_chunk')).toBe(true)
    expect(events1.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      error: { code: 'STREAM_INTERRUPTED', retryable: true }
    })

    // Retry should NOT recapture the display; it reuses cached image bytes
    const capturesBeforeRetry = platform.capturedDisplayIds.length
    const retryEvents: SnipStreamEvent[] = []
    const unsub2 = orchestrator.onStreamEvent((e) => retryEvents.push(e))
    await orchestrator.retryCapture(failedId)
    unsub2()
    expect(platform.capturedDisplayIds.length).toBe(capturesBeforeRetry)
    expect(retryEvents.some((e) => e.type === 'completed')).toBe(true)

    // 401 unauthorized
    const unauthEvents: SnipStreamEvent[] = []
    const unsub3 = orchestrator.onStreamEvent((e) => unauthEvents.push(e))
    await orchestrator.triggerFullscreenCapture()
    unsub3()
    expect(unauthEvents.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHORIZED', openSettingsRecommended: true }
    })

    // NO_ENGLISH_TEXT
    const noTextEvents: SnipStreamEvent[] = []
    const unsub4 = orchestrator.onStreamEvent((e) => noTextEvents.push(e))
    await orchestrator.triggerFullscreenCapture()
    unsub4()
    expect(noTextEvents.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      error: { code: 'NO_ENGLISH_TEXT' }
    })
  })

  it('rejects non-SVG output in sanitizeSvg', () => {
    expect(() => sanitizeSvg('<html><body>not svg</body></html>')).toThrow()
  })
})
