import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface BootstrapConfig {
  dataDir?: string
}

export class BootstrapConfigStore {
  private readonly filePath: string

  constructor(bootstrapDir: string) {
    this.filePath = join(bootstrapDir, 'bootstrap.json')
  }

  read(): BootstrapConfig {
    if (!existsSync(this.filePath)) {
      return {}
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as BootstrapConfig
      return typeof parsed === 'object' && parsed !== null ? parsed : {}
    } catch {
      return {}
    }
  }

  write(config: BootstrapConfig): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(config, null, 2), 'utf8')
  }
}
