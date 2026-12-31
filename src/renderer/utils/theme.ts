import { useEffect, useState } from 'react'
import type { ThemeMode } from '@shared/types'

const THEME_STORAGE_KEY = 'sniplex:theme'

export function readCachedTheme(): ThemeMode {
  try {
    const raw = window.localStorage?.getItem(THEME_STORAGE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw
    }
  } catch {
    // ignore storage access errors
  }
  return 'system'
}

export function writeCachedTheme(mode: ThemeMode): void {
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    // ignore storage access errors
  }
}

export function resolveEffectiveDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true
  if (mode === 'light') return false
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

export function applyThemeToDocument(mode: ThemeMode): boolean {
  const isDark = resolveEffectiveDark(mode)
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', isDark)
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light'
  }
  return isDark
}

export function useThemeSync(mode: ThemeMode): { isDark: boolean } {
  const [isDark, setIsDark] = useState(() => applyThemeToDocument(mode))

  useEffect(() => {
    setIsDark(applyThemeToDocument(mode))

    if (mode !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }

    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      setIsDark(applyThemeToDocument('system'))
    }
    media.addEventListener?.('change', onChange)
    return () => {
      media.removeEventListener?.('change', onChange)
    }
  }, [mode])

  return { isDark }
}
