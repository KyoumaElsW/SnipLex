import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface SecretsFileShape {
  presets: Record<string, string>
}

/**
 * Machine-local credential store living in userData (bootstrapDir), outside any
 * cloud-synced dataDir. Holds OS-encrypted safeStorage ciphertexts keyed by preset ID.
 */
export class LocalSecretsStore {
  private readonly filePath: string

  constructor(bootstrapDir: string) {
    this.filePath = join(bootstrapDir, 'secrets.json')
  }

  private readAll(): SecretsFileShape {
    if (!existsSync(this.filePath)) {
      return { presets: {} }
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<SecretsFileShape>
      const presets =
        parsed && typeof parsed.presets === 'object' && parsed.presets !== null
          ? parsed.presets
          : {}
      return { presets: { ...presets } }
    } catch {
      return { presets: {} }
    }
  }

  private writeAll(data: SecretsFileShape): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
  }

  getPresetKey(presetId: string): string | null {
    return this.readAll().presets[presetId] ?? null
  }

  hasPresetKey(presetId: string): boolean {
    return Boolean(this.getPresetKey(presetId))
  }

  setPresetKey(presetId: string, encryptedValue: string): void {
    const data = this.readAll()
    data.presets[presetId] = encryptedValue
    this.writeAll(data)
  }

  pruneToPresetIds(validIds: Set<string>): void {
    const data = this.readAll()
    let changed = false
    for (const id of Object.keys(data.presets)) {
      if (!validIds.has(id)) {
        delete data.presets[id]
        changed = true
      }
    }
    if (changed) {
      this.writeAll(data)
    }
  }
}
