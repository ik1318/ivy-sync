import { useSyncExternalStore } from 'react'

/**
 * The phone's app settings and "Advanced features" switches. On the phone these live in the app only
 * (not in the synced data), so on the web they are saved in this browser.
 */
export interface Prefs {
  hideBalance: boolean
  hideIncome: boolean
  transfersAsIncomeExpense: boolean
  /** day of the month a period starts on (1-31) */
  startDay: number
  // Advanced features (same names as the phone)
  sortCategoriesAz: boolean
  compactAccounts: boolean
  compactCategories: boolean
  titleSuggestions: boolean
  categorySearch: boolean
  hideTotalBalance: boolean
  accountColors: boolean
}

export const DEFAULT_PREFS: Prefs = {
  hideBalance: false, hideIncome: false, transfersAsIncomeExpense: false, startDay: 1,
  sortCategoriesAz: false, compactAccounts: false, compactCategories: false,
  titleSuggestions: true, categorySearch: true, hideTotalBalance: false, accountColors: false,
}

const KEY = 'ivy-prefs-v1'
const hasStorage = typeof localStorage !== 'undefined'

function load(): Prefs {
  if (!hasStorage) return DEFAULT_PREFS
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
    const p = { ...DEFAULT_PREFS, ...saved }
    p.startDay = Math.min(31, Math.max(1, Math.round(Number(p.startDay)) || 1))
    return p
  } catch {
    return DEFAULT_PREFS
  }
}

let current = load()
const subs = new Set<() => void>()

export const getPrefs = () => current

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  current = { ...current, [key]: value }
  if (hasStorage) localStorage.setItem(KEY, JSON.stringify(current))
  subs.forEach((s) => s())
}

export function usePrefs(): Prefs {
  return useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn) }, () => current)
}

/** What is shown instead of a hidden amount. */
export const HIDDEN = '•••••'
