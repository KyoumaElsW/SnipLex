import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BootstrapConfigStore } from './bootstrap-config'
import { SnipLexRepository } from './sniplex-repository'

export class DataDirManager {
  private readonly bootstrapStore: BootstrapConfigStore
  private repository: SnipLexRepository

  constructor(options: { bootstrapDir: string; defaultDataDir: string; initialDataDir?: string }) {
    this.bootstrapStore = new BootstrapConfigStore(options.bootstrapDir)
    const persisted = this.bootstrapStore.read()
    const resolvedDir = resolve(options.initialDataDir ?? persisted.dataDir ?? options.defaultDataDir)
    this.repository = new SnipLexRepository(resolvedDir)
  }

  getRepository(): SnipLexRepository {
    return this.repository
  }

  getCurrentDataDir(): string {
    return this.repository.getDataDir()
  }

  /**
   * Safely closes SQLite (flushing WAL), optionally migrates sniplex.db and images/
   * to targetPath, updates bootstrap.json, and reopens the repository at targetPath.
   */
  switchDataDirectory(targetPath: string, migrate: boolean): { dataDir: string } {
    const nextDir = resolve(targetPath)
    const prevDir = this.repository.getDataDir()

    if (nextDir === prevDir) {
      return { dataDir: prevDir }
    }

    // Flush WAL and release file locks before copying
    this.repository.checkpointAndClose()
    try {
      mkdirSync(nextDir, { recursive: true })

      if (migrate) {
        const prevDb = join(prevDir, 'sniplex.db')
        const nextDb = join(nextDir, 'sniplex.db')

        // Remove any stale WAL/SHM files at destination so copied DB opens cleanly
        for (const suffix of ['-wal', '-shm']) {
          const staleFile = `${nextDb}${suffix}`
          if (existsSync(staleFile)) {
            rmSync(staleFile, { force: true })
          }
        }

        if (existsSync(prevDb)) {
          cpSync(prevDb, nextDb, { force: true })
        }

        const prevImagesDir = join(prevDir, 'images')
        const nextImagesDir = join(nextDir, 'images')
        if (existsSync(prevImagesDir)) {
          cpSync(prevImagesDir, nextImagesDir, { recursive: true, force: true })
        }
      }

      const nextRepo = new SnipLexRepository(nextDir)
      this.bootstrapStore.write({ dataDir: nextDir })
      this.repository = nextRepo
      return { dataDir: nextDir }
    } catch (error) {
      // Roll back to original repository so the app never gets stuck with a closed DB
      this.repository = new SnipLexRepository(prevDir)
      throw error
    }
  }

  close(): void {
    this.repository.checkpointAndClose()
  }
}
