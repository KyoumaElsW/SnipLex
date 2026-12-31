import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const isWindows = process.platform === 'win32'
const electronBin = resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  isWindows ? 'electron.cmd' : 'electron'
)
const tempUserData = mkdtempSync(join(tmpdir(), 'sniplex-electron-smoke-'))

const child = spawn(electronBin, ['.', `--user-data-dir=${tempUserData}`], {
  cwd: process.cwd(),
  shell: isWindows,
  env: {
    ...process.env,
    SNIPLEX_SMOKE_TEST: '1'
  },
  stdio: ['ignore', 'pipe', 'pipe']
})

let stdout = ''
let stderr = ''
child.stdout.on('data', (d) => {
  stdout += d.toString()
})
child.stderr.on('data', (d) => {
  stderr += d.toString()
})

const timeout = setTimeout(() => {
  child.kill()
  console.error('Electron smoke test timed out after 30s')
  console.error('STDOUT:', stdout)
  console.error('STDERR:', stderr)
  process.exit(1)
}, 30_000)

child.on('exit', (code) => {
  clearTimeout(timeout)
  try {
    rmSync(tempUserData, { recursive: true, force: true })
  } catch {
    // ignore cleanup errors on Windows
  }

  if (code !== 0) {
    console.error(`Electron smoke test failed with exit code ${code}`)
    console.error('STDOUT:', stdout)
    console.error('STDERR:', stderr)
    process.exit(code ?? 1)
  }

  console.log(stdout.trim())
  process.exit(0)
})
