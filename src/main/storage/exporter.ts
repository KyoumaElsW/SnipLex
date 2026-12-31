import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  CaptureRecord,
  ExportFilter,
  ExportFormat,
  ExportResult,
  LexiconEntryWithContexts
} from '@shared/types'
import type { SnipLexRepository } from './sniplex-repository'

const CATEGORY_LABELS: Record<string, string> = {
  polysemy: '熟词僻义 / 多义词',
  phrase: '短语 / 地道搭配',
  advanced: '高阶生词'
}

function filterRecords(records: CaptureRecord[], filter?: ExportFilter): CaptureRecord[] {
  return records.filter((record) => {
    if (filter?.fromDate && record.createdAt < filter.fromDate) return false
    if (filter?.toDate && record.createdAt > filter.toDate) return false
    if (filter?.onlyFavorited) {
      return record.cards.some((c) => c.entry.isFavorited)
    }
    return true
  })
}

function filterLexicon(
  entries: LexiconEntryWithContexts[],
  filter?: ExportFilter
): LexiconEntryWithContexts[] {
  return entries.filter((entry) => {
    if (filter?.onlyFavorited && !entry.isFavorited) return false
    if (filter?.fromDate && entry.lastSeenAt < filter.fromDate) return false
    if (filter?.toDate && entry.firstSeenAt > filter.toDate) return false
    return true
  })
}

export function renderExportMarkdown(
  records: CaptureRecord[],
  lexicon: LexiconEntryWithContexts[]
): string {
  const lines: string[] = []
  lines.push('# SnipLex 个人词库与阅读记录导出')
  lines.push('')
  lines.push(`- 导出时间：${new Date().toISOString()}`)
  lines.push(`- 词条数量：${lexicon.length}`)
  lines.push(`- 截图记录数量：${records.length}`)
  lines.push('')

  if (lexicon.length > 0) {
    lines.push('## 个人词条库（核心意象）')
    lines.push('')
    for (const entry of lexicon) {
      const badges = [
        CATEGORY_LABELS[entry.category] ?? entry.category,
        entry.isFavorited ? '★ 收藏' : null,
        entry.isIgnored ? '✓ 已掌握' : null,
        `遇到 ${entry.encounterCount} 次`
      ]
        .filter(Boolean)
        .join(' · ')

      lines.push(`### ${entry.displayTerm}`)
      lines.push(`> ${badges}`)
      lines.push('')
      lines.push(`- **核心画面**：${entry.coreImage}`)
      lines.push(`- **词源锚点**：${entry.etymologyAnchor}`)
      if (entry.meaningBranches.length > 0) {
        lines.push('- **含义演化脉络**：')
        for (const branch of entry.meaningBranches) {
          lines.push(
            `  - **${branch.meaning}** — ${branch.bridgeFromImage}（例：*${branch.example}*）`
          )
        }
      }
      if (entry.contexts.length > 0) {
        lines.push('- **遇到过的原句**：')
        for (const ctx of entry.contexts) {
          lines.push(`  - "${ctx.contextSentence}" — ${ctx.contextMeaning}`)
        }
      }
      lines.push('')
    }
  }

  if (records.length > 0) {
    lines.push('## 截图历史记录')
    lines.push('')
    for (const record of records) {
      lines.push(`### ${record.createdAt} (${record.captureMode})`)
      lines.push('')
      lines.push(`**中文译文**：${record.translation}`)
      lines.push('')
      lines.push(`**识别原文**：`)
      lines.push(`> ${record.sourceText}`)
      lines.push('')
      if (record.cards.length > 0) {
        lines.push(
          `**关联词条**：${record.cards
            .map((c) => `\`${c.entry.displayTerm}\`（${c.contextMeaning}）`)
            .join('、')}`
        )
        lines.push('')
      }
    }
  }

  return lines.join('\n')
}

export function exportSnipLexData(
  repository: SnipLexRepository,
  format: ExportFormat,
  filter?: ExportFilter
): ExportResult {
  const includeHistory = filter?.includeHistory ?? true
  const includeLexicon = filter?.includeLexicon ?? true

  const rawRecords = includeHistory ? repository.queryHistory({ limit: 10_000 }) : []
  const rawLexicon = includeLexicon
    ? repository.queryLexicon({ includeIgnored: true, limit: 10_000 })
    : []

  const records = filterRecords(rawRecords, filter).map((r) => ({
    ...r,
    // Omit bulky base64 dataUrl from export payload; keep imageRelPath reference
    imageDataUrl: undefined
  }))
  const lexicon = filterLexicon(rawLexicon, filter)

  const ext = format === 'markdown' ? 'md' : 'json'
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const filePath =
    filter?.outputPath ?? join(repository.getDataDir(), 'exports', `sniplex-export-${timestamp}.${ext}`)

  mkdirSync(dirname(filePath), { recursive: true })

  if (format === 'markdown') {
    const markdown = renderExportMarkdown(records, lexicon)
    writeFileSync(filePath, markdown, 'utf8')
  } else {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      records,
      lexicon
    }
    writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8')
  }

  return {
    filePath,
    format,
    recordCount: records.length,
    lexiconCount: lexicon.length
  }
}
