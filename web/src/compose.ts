import { useSyncExternalStore } from 'react'
import { ALL_TIME, currentPeriodMonth, monthRange, type Range } from './calc'
import { usePrefs } from './prefs'
import type { Transaction, TxType } from './types'

/** Tiny global state shared by every screen (like the phone's app-wide period and "+" button). */
function createState<T>(initial: T) {
  let value = initial
  const subs = new Set<() => void>()
  return {
    get: () => value,
    set: (v: T) => {
      value = v
      subs.forEach((s) => s())
    },
    use: () =>
      useSyncExternalStore(
        (fn) => {
          subs.add(fn)
          return () => subs.delete(fn)
        },
        () => value,
      ),
  }
}

// ---- transaction composer ----

export interface ComposeRequest {
  tx?: Transaction
  type?: TxType
  accountId?: string
  categoryId?: string
  planned?: boolean
}

const composer = createState<ComposeRequest | null>(null)
export const openComposer = (req: ComposeRequest = {}) => composer.set(req)
export const closeComposer = () => composer.set(null)
export const useComposer = composer.use

// ---- selected period (month or all time), shared like on the phone ----

interface Period { y: number; m: number; all: boolean }
const period = createState<Period>({ ...currentPeriodMonth(), all: false })

export function usePeriod(): { range: Range; shift: (n: number) => void; toggleAll: () => void; all: boolean; reset: () => void } {
  const p = period.use()
  usePrefs() // re-render when the month start day changes
  const range = p.all ? ALL_TIME : monthRange(p.y, p.m)
  return {
    range,
    all: p.all,
    shift: (n) => {
      const d = new Date(p.y, p.m + n, 1)
      period.set({ y: d.getFullYear(), m: d.getMonth(), all: false })
    },
    toggleAll: () => period.set({ ...p, all: !p.all }),
    reset: () => period.set({ ...currentPeriodMonth(), all: false }),
  }
}
