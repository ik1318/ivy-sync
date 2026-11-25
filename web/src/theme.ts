import { useEffect, useState } from 'react'

export type ThemeMode = 'LIGHT' | 'DARK'
const KEY = 'ivy-theme-v2'

const systemMode = (): ThemeMode =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'DARK' : 'LIGHT'

/** Light or Dark (Dark is the phone's AMOLED black). First visit follows the system; the choice is remembered. */
export function useTheme(): [ThemeMode, (m: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(() => (localStorage.getItem(KEY) as ThemeMode) || systemMode())

  useEffect(() => {
    localStorage.setItem(KEY, mode)
    document.documentElement.dataset.theme = mode === 'DARK' ? 'amoled' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'DARK' ? '#000000' : '#fafafa')
  }, [mode])

  return [mode, setMode]
}
