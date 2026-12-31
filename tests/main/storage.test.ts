import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DataDirManager } from '@main/storage/data-dir-manager'
import { exportSnipLexData } from '@main/storage/exporter'
import { SnipLexRepository } from '@main/storage/sniplex-repository'

const createdDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore Windows transient lock cleanup
    }
  }
})

describe('Phase 1: Local SQLite (WAL + FTS5), Image Store, Migration & Export', () => {
  it('persists capture records, images, deduplicated lexicon entries, and preserves core image + SVG on repeat encounter', () => {
    const dataDir = makeTempDir('sniplex-repo-')
    const repo = new SnipLexRepository(dataDir)

    try {
      const img1Path = repo.saveCaptureImage(
        'rec-1',
        {
          bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
          mimeType: 'image/png',
          width: 800,
          height: 200,
          displayId: 'd1'
        },
        '2026-12-01T10:00:00.000Z'
      )

      const firstCard = repo.upsertLexiconCard(
        {
          term: 'address',
          lemma: 'address',
          category: 'polysemy',
          contextMeaning: '着手解决',
          coreImage: '把箭或视线笔直对准一个靶心',
          etymologyAnchor: '源自拉丁语 ad（朝向）+ directus（笔直），本义就是“摆直对准”。',
          meaningBranches: [
            {
              meaning: '地址',
              bridgeFromImage: '信件对准投递的那个点',
              example: 'Write down your home address.',
              isCurrent: false
            },
            {
              meaning: '着手处理 / 解决',
              bridgeFromImage: '把全部注意力对准棘手问题正面迎击',
              example: 'We must address the root cause.',
              isCurrent: true
            }
          ],
          contextSentence: 'We must address the root cause immediately.'
        },
        '2026-12-01T10:00:00.000Z'
      )

      expect(firstCard.reusedFromCache).toBe(false)
      expect(firstCard.entry.encounterCount).toBe(1)

      // Save an SVG diagram & favorite flag on the first entry
      repo.saveWordSvg(firstCard.entry.id, '<svg viewBox="0 0 120 80"><circle cx="60" cy="40" r="20"/></svg>')
      repo.setWordStatus(firstCard.entry.id, { favorited: true })

      repo.saveCaptureRecord({
        id: 'rec-1',
        createdAt: '2026-12-01T10:00:00.000Z',
        captureMode: 'region',
        imageRelPath: img1Path,
        sourceText: 'We must address the root cause immediately.',
        translation: '我们必须立即着手解决根本原因。',
        highlights: [
          {
            term: 'address',
            normalizedKey: 'address',
            category: 'polysemy',
            start: 8,
            end: 15
          }
        ],
        modelUsed: 'Gemini Pro',
        cards: [firstCard]
      })

      // Second encounter with different casing & different LLM coreImage wording:
      // must reuse existing coreImage, SVG, favorited flag, and increment encounterCount
      const secondCard = repo.upsertLexiconCard(
        {
          term: 'Addressing',
          lemma: '  ADDRESS ',
          category: 'polysemy',
          contextMeaning: '发表演说',
          coreImage: '不同的新描述不应覆盖旧核心意象',
          etymologyAnchor: '新词源不应覆盖旧词源',
          meaningBranches: [
            {
              meaning: '演说',
              bridgeFromImage: '面向听众发声',
              example: 'She addressed the crowd.',
              isCurrent: true
            }
          ],
          contextSentence: 'She is addressing the summit tomorrow.'
        },
        '2026-12-02T12:00:00.000Z'
      )

      expect(secondCard.reusedFromCache).toBe(true)
      expect(secondCard.entry.id).toBe(firstCard.entry.id)
      expect(secondCard.entry.coreImage).toBe('把箭或视线笔直对准一个靶心')
      expect(secondCard.entry.svgDiagram).toContain('<svg viewBox="0 0 120 80">')
      expect(secondCard.entry.isFavorited).toBe(true)
      expect(secondCard.entry.encounterCount).toBe(2)

      const img2Path = repo.saveCaptureImage(
        'rec-2',
        {
          bytes: new Uint8Array([137, 80, 78, 71, 4, 5, 6]),
          mimeType: 'image/png',
          width: 800,
          height: 200,
          displayId: 'd1'
        },
        '2026-12-02T12:00:00.000Z'
      )
      repo.saveCaptureRecord({
        id: 'rec-2',
        createdAt: '2026-12-02T12:00:00.000Z',
        captureMode: 'fullscreen',
        imageRelPath: img2Path,
        sourceText: 'She is addressing the summit tomorrow.',
        translation: '她明天将在峰会上发表演讲。',
        highlights: [],
        modelUsed: 'Gemini Pro',
        cards: [secondCard]
      })

      // History queries: reverse chronological + English FTS + Chinese substring search
      const allHistory = repo.queryHistory()
      expect(allHistory.map((r) => r.id)).toEqual(['rec-2', 'rec-1'])
      expect(allHistory[0].imageDataUrl).toMatch(/^data:image\/png;base64,/)

      expect(repo.queryHistory({ search: 'summit' }).map((r) => r.id)).toEqual(['rec-2'])
      expect(repo.queryHistory({ search: '根本原因' }).map((r) => r.id)).toEqual(['rec-1'])

      // Lexicon deduplication + full context history
      const lexicon = repo.queryLexicon({ onlyFavorited: true })
      expect(lexicon).toHaveLength(1)
      expect(lexicon[0].encounterCount).toBe(2)
      expect(lexicon[0].contexts.map((c) => c.recordId)).toEqual(['rec-2', 'rec-1'])

      // Mark ignored and verify ignored key list + filter
      repo.setWordStatus(firstCard.entry.id, { ignored: true })
      expect(repo.getIgnoredNormalizedKeys()).toEqual(['address'])
      expect(repo.queryLexicon({ includeIgnored: false })).toHaveLength(0)
      expect(repo.queryLexicon({ onlyIgnored: true })).toHaveLength(1)

      // Deleting a history record removes DB row, FTS entry, and image file on disk
      const img1FullPath = join(dataDir, img1Path)
      expect(existsSync(img1FullPath)).toBe(true)
      expect(repo.deleteHistoryRecord('rec-1')).toBe(true)
      expect(existsSync(img1FullPath)).toBe(false)
      expect(repo.queryHistory({ search: '根本原因' })).toHaveLength(0)
    } finally {
      repo.checkpointAndClose()
    }
  })

  it('migrates SQLite database and images cleanly when switching dataDir and persists choice across restarts', () => {
    const bootstrapDir = makeTempDir('sniplex-boot-')
    const initialDir = makeTempDir('sniplex-data-a-')
    const targetDir = makeTempDir('sniplex-data-b-')

    const manager = new DataDirManager({
      bootstrapDir,
      defaultDataDir: initialDir
    })

    const repo = manager.getRepository()
    const imageRelPath = repo.saveCaptureImage(
      'rec-migrate',
      {
        bytes: new Uint8Array([1, 2, 3, 4, 5]),
        mimeType: 'image/png',
        width: 300,
        height: 100,
        displayId: 'd1'
      },
      '2026-12-15T08:00:00.000Z'
    )
    const card = repo.upsertLexiconCard(
      {
        term: 'rule out',
        category: 'phrase',
        contextMeaning: '排除……的可能性',
        coreImage: '拿尺子画一条横线把某选项划掉移出清单',
        etymologyAnchor: 'rule 本义是直尺/划定边界，rule out 就是划到界外。',
        meaningBranches: [
          {
            meaning: '排除可能性',
            bridgeFromImage: '把不符合条件的选项直接划出候选框',
            example: 'Police did not rule out foul play.',
            isCurrent: true
          }
        ],
        contextSentence: 'We cannot rule out a hardware failure.'
      },
      '2026-12-15T08:00:00.000Z'
    )
    repo.saveCaptureRecord({
      id: 'rec-migrate',
      createdAt: '2026-12-15T08:00:00.000Z',
      captureMode: 'region',
      imageRelPath,
      sourceText: 'We cannot rule out a hardware failure.',
      translation: '我们不能排除硬件故障的可能。',
      highlights: [],
      modelUsed: 'Claude',
      cards: [card]
    })

    const switched = manager.switchDataDirectory(targetDir, true)
    expect(switched.dataDir).toBe(targetDir)

    const migratedHistory = manager.getRepository().queryHistory()
    expect(migratedHistory).toHaveLength(1)
    expect(migratedHistory[0].id).toBe('rec-migrate')
    expect(existsSync(join(targetDir, imageRelPath))).toBe(true)

    manager.close()

    // Reopen a fresh DataDirManager with same bootstrapDir -> must automatically open targetDir
    const reopened = new DataDirManager({
      bootstrapDir,
      defaultDataDir: initialDir
    })
    try {
      expect(reopened.getCurrentDataDir()).toBe(targetDir)
      expect(reopened.getRepository().queryLexicon()).toHaveLength(1)
    } finally {
      reopened.close()
    }
  })

  it('exports structured Markdown and full JSON with filtering support', () => {
    const dataDir = makeTempDir('sniplex-export-')
    const repo = new SnipLexRepository(dataDir)

    try {
      const favCard = repo.upsertLexiconCard(
        {
          term: 'yield',
          category: 'polysemy',
          contextMeaning: '产出 / 产生',
          coreImage: '弯腰让出空间，或者把手里攒的东西交出来',
          etymologyAnchor: '古英语 gieldan 本义是“偿还、交付”。',
          meaningBranches: [
            {
              meaning: '产出 / 收益',
              bridgeFromImage: '土地或投资把成果交出来',
              example: 'The experiment yielded surprising results.',
              isCurrent: true
            }
          ],
          contextSentence: 'The experiment yielded surprising results.'
        },
        '2026-12-20T09:00:00.000Z'
      )
      repo.setWordStatus(favCard.entry.id, { favorited: true })

      const normalCard = repo.upsertLexiconCard(
        {
          term: 'ubiquitous',
          category: 'advanced',
          contextMeaning: '无处不在的',
          coreImage: '抬头低头四面八方全是它的影子',
          etymologyAnchor: '拉丁语 ubique 表示“处处”。',
          meaningBranches: [
            {
              meaning: '无处不在的',
              bridgeFromImage: '到处都能撞见',
              example: 'Smartphones have become ubiquitous.',
              isCurrent: true
            }
          ],
          contextSentence: 'Smartphones have become ubiquitous.'
        },
        '2026-12-20T09:05:00.000Z'
      )

      repo.saveCaptureRecord({
        id: 'rec-exp-1',
        createdAt: '2026-12-20T09:00:00.000Z',
        captureMode: 'region',
        imageRelPath: '',
        sourceText: 'The experiment yielded surprising results.',
        translation: '这项实验产出了令人惊讶的结果。',
        highlights: [],
        modelUsed: 'OpenAI',
        cards: [favCard]
      })

      repo.saveCaptureRecord({
        id: 'rec-exp-2',
        createdAt: '2026-12-20T09:05:00.000Z',
        captureMode: 'region',
        imageRelPath: '',
        sourceText: 'Smartphones have become ubiquitous.',
        translation: '智能手机已经无处不在。',
        highlights: [],
        modelUsed: 'OpenAI',
        cards: [normalCard]
      })

      const mdResult = exportSnipLexData(repo, 'markdown', { onlyFavorited: true })
      expect(mdResult.lexiconCount).toBe(1)
      expect(mdResult.recordCount).toBe(1)
      const mdContent = readFileSync(mdResult.filePath, 'utf8')
      expect(mdContent).toContain('### yield')
      expect(mdContent).toContain('弯腰让出空间')
      expect(mdContent).not.toContain('### ubiquitous')

      const jsonResult = exportSnipLexData(repo, 'json')
      expect(jsonResult.lexiconCount).toBe(2)
      expect(jsonResult.recordCount).toBe(2)
      const parsed = JSON.parse(readFileSync(jsonResult.filePath, 'utf8')) as {
        records: unknown[]
        lexicon: unknown[]
      }
      expect(parsed.records).toHaveLength(2)
      expect(parsed.lexicon).toHaveLength(2)
    } finally {
      repo.checkpointAndClose()
    }
  })

  it('rolls back and reopens original repository if switchDataDirectory fails mid-operation', async () => {
    const bootstrapDir = makeTempDir('sniplex-boot-rb-')
    const initialDir = makeTempDir('sniplex-data-rb-')
    const blockingFile = join(makeTempDir('sniplex-block-'), 'not-a-dir')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(blockingFile, 'blocker', 'utf8')

    const manager = new DataDirManager({
      bootstrapDir,
      defaultDataDir: initialDir
    })

    try {
      manager.getRepository().upsertLexiconCard(
        {
          term: 'yield',
          category: 'polysemy',
          contextMeaning: '产出',
          coreImage: '弯腰交出成果',
          etymologyAnchor: '古英语交付。',
          meaningBranches: [],
          contextSentence: 'It yields results.'
        },
        '2026-12-20T09:00:00.000Z'
      )

      expect(() => manager.switchDataDirectory(blockingFile, true)).toThrow()

      // Original repository must still be open and readable!
      expect(manager.getCurrentDataDir()).toBe(initialDir)
      expect(manager.getRepository().queryLexicon()).toHaveLength(1)
    } finally {
      manager.close()
    }
  })
})
