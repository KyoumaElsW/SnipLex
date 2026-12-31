import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SnipStreamEvent } from '@shared/types'
import { SnipAnalysisOrchestrator } from '@main/orchestrator/snip-analysis-orchestrator'
import { FakeDesktopPlatform } from '../fakes/fake-desktop-platform'
import { FakeHttpTransport } from '../fakes/fake-http-transport'

const tempDirs: string[] = []
const openOrchestrators: SnipAnalysisOrchestrator[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sniplex-seam1-'))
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

describe('Testing Seam #1: SnipAnalysisOrchestrator + Platform/HTTP Fakes', () => {
  it('captures only the display containing the cursor and reports missing preset cleanly', async () => {
    const platform = new FakeDesktopPlatform({
      displays: [
        {
          id: 'left-screen',
          label: 'Left',
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          scaleFactor: 1,
          isPrimary: true
        },
        {
          id: 'right-retina',
          label: 'Right Retina',
          bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
          workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
          scaleFactor: 2,
          isPrimary: false
        }
      ],
      cursorPoint: { x: 2100, y: 500 },
      defaultDataDir: makeTempDir()
    })
    const httpTransport = new FakeHttpTransport()
    const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
    openOrchestrators.push(orchestrator)

    const events: SnipStreamEvent[] = []
    orchestrator.onStreamEvent((event) => events.push(event))

    const { recordId } = await orchestrator.triggerFullscreenCapture()

    expect(platform.capturedDisplayIds).toEqual(['right-retina'])
    expect(events[0]).toMatchObject({
      type: 'capture_started',
      recordId,
      captureMode: 'fullscreen'
    })
    expect(events[1]).toMatchObject({
      type: 'error',
      recordId,
      error: {
        code: 'NO_ACTIVE_PRESET',
        openSettingsRecommended: true
      }
    })
  })

  it('scales logical region coordinates by display scaleFactor on region capture', async () => {
    const platform = new FakeDesktopPlatform({
      displays: [
        {
          id: 'hidpi',
          label: 'HiDPI',
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
          workArea: { x: 0, y: 0, width: 1920, height: 1040 },
          scaleFactor: 1.5,
          isPrimary: true
        }
      ],
      defaultDataDir: makeTempDir()
    })
    const orchestrator = new SnipAnalysisOrchestrator({
      platform,
      httpTransport: new FakeHttpTransport()
    })
    openOrchestrators.push(orchestrator)

    await orchestrator.submitRegionCapture({
      displayId: 'hidpi',
      region: { x: 100, y: 200, width: 400, height: 120 }
    })

    expect(platform.cropHistory).toEqual([
      {
        displayId: 'hidpi',
        logicalRegion: { x: 100, y: 200, width: 400, height: 120 },
        scaleFactor: 1.5,
        physicalRegion: { x: 150, y: 300, width: 600, height: 180 }
      }
    ])
  })

  it('reuses frozen region frame captured in prepareRegionCapture without recapturing display', async () => {
    const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
    const orchestrator = new SnipAnalysisOrchestrator({
      platform,
      httpTransport: new FakeHttpTransport()
    })
    openOrchestrators.push(orchestrator)

    const session = await orchestrator.prepareRegionCapture()
    expect(platform.capturedDisplayIds).toHaveLength(1)

    await orchestrator.submitRegionCapture({
      displayId: session.display.id,
      region: { x: 10, y: 20, width: 200, height: 100 }
    })
    // Still only 1 captureDisplay call — zero redundant recapture!
    expect(platform.capturedDisplayIds).toHaveLength(1)
    expect(platform.cropHistory).toHaveLength(1)
  })

  it('persists floating window size and auto-hide-on-blur preference in settings', async () => {
    const dataDir = makeTempDir()
    const platform = new FakeDesktopPlatform({ defaultDataDir: dataDir })
    const orchestrator = new SnipAnalysisOrchestrator({
      platform,
      httpTransport: new FakeHttpTransport()
    })
    openOrchestrators.push(orchestrator)

    const initial = await orchestrator.getSettings()
    expect(initial.floatingAutoHideOnBlur).toBe(false)
    expect(initial.floatingSize).toEqual({ width: 460, height: 640 })
    expect(initial.floatingPosition).toBeNull()

    const updated = await orchestrator.updateSettings({
      floatingSize: { width: 580, height: 760 },
      floatingPosition: { x: 1850, y: 120 },
      floatingAutoHideOnBlur: true
    })
    expect(updated.floatingSize).toEqual({ width: 580, height: 760 })
    expect(updated.floatingPosition).toEqual({ x: 1850, y: 120 })
    expect(updated.floatingAutoHideOnBlur).toBe(true)
  })

  it('encrypts API keys via DesktopPlatformPort and tests connection through HttpTransportPort', async () => {
    const platform = new FakeDesktopPlatform({ defaultDataDir: makeTempDir() })
    const httpTransport = new FakeHttpTransport()
    httpTransport.enqueueResponse({
      status: 200,
      chunks: ['data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n']
    })

    const orchestrator = new SnipAnalysisOrchestrator({ platform, httpTransport })
    openOrchestrators.push(orchestrator)

    const updated = await orchestrator.updateSettings({
      presets: [
        {
          id: 'openai-main',
          name: 'OpenAI GPT',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.example.com/v1',
          model: 'gpt-4.1',
          apiKey: 'sk-super-secret'
        }
      ],
      activePresetId: 'openai-main',
      proxy: { mode: 'manual', url: 'http://127.0.0.1:7890' }
    })

    expect(platform.encryptedSecrets).toHaveLength(1)
    expect(platform.encryptedSecrets[0]).not.toContain('sk-super-secret')
    expect(updated.presets[0]).toMatchObject({ id: 'openai-main', hasApiKey: true })
    expect(JSON.stringify(updated)).not.toContain('sk-super-secret')

    const result = await orchestrator.testConnection()
    expect(result.ok).toBe(true)
    expect(httpTransport.requests).toHaveLength(1)
    expect(httpTransport.requests[0].headers.authorization).toBe('Bearer sk-super-secret')
    expect(httpTransport.requests[0].proxy).toEqual({
      mode: 'manual',
      url: 'http://127.0.0.1:7890'
    })
  })
})
