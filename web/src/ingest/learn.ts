/**
 * Learning from your corrections. Every auto entry remembers what the AI suggested; if you later
 * change the title or category in the app, that difference is a correction and shapes the next entries.
 *
 * No training happens: past entries and corrections are simply shown to the AI as examples, and for
 * merchants you have settled (corrected, or filed the same way twice) the answer is reused directly.
 */

export interface HistoryItem {
  merchant: string
  title: string | null
  categoryId: string | null
  category: string | null
  hour: number
  amount: number
  suggestedTitle: string | null
  suggestedCategoryId: string | null
  suggestedCategory: string | null
  at: number
}

/**
 * Same merchant despite changing codes: "GRAB*A-8KD2" and "GRAB*Z-77Q1" -> "GRAB";
 * "NTUC FAIRPRICE JURONG" and "NTUC FAIRPRICE BEDOK" -> "NTUC FAIRPRICE".
 */
export function merchantKey(merchant: string): string {
  const base = merchant.toUpperCase().split('*')[0]
  const tokens = base
    .replace(/[^A-Z0-9.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/\d/.test(t.replace(/\.COM$/, '')))
  return tokens.slice(0, 2).join(' ') || base.trim()
}

/** You changed the suggested title or category after it was logged. */
export function wasCorrected(h: HistoryItem): boolean {
  if (h.suggestedTitle == null && h.suggestedCategoryId == null) return false // not an AI/memory suggestion
  return (h.title ?? '') !== (h.suggestedTitle ?? '') || (h.categoryId ?? null) !== (h.suggestedCategoryId ?? null)
}

const hourGap = (a: number, b: number) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b))

export interface Decision {
  /** memory: reuse title + category. locked: keep the category, let the AI word the title. ai: AI decides. */
  mode: 'memory' | 'locked' | 'ai'
  title?: string | null
  categoryId?: string | null
  /** earlier entries for this merchant, newest first (given to the AI as context) */
  related: HistoryItem[]
}

/** history must be newest first. */
export function decide(history: HistoryItem[], merchant: string, hour: number): Decision {
  const key = merchantKey(merchant)
  const related = history.filter((h) => merchantKey(h.merchant) === key).slice(0, 6)

  let anchor: HistoryItem | undefined
  const [a, b] = related
  if (a && wasCorrected(a)) anchor = a // you set this yourself most recently
  else if (a && b && a.categoryId && a.categoryId === b.categoryId) anchor = a // filed the same way twice
  else anchor = related.find(wasCorrected) // an older correction still beats a bare AI guess

  if (!anchor || !anchor.categoryId) return { mode: 'ai', related }
  if (hourGap(anchor.hour, hour) <= 3) return { mode: 'memory', title: anchor.title, categoryId: anchor.categoryId, related }
  return { mode: 'locked', categoryId: anchor.categoryId, related }
}

/** The most recent times you overrode a suggestion, for the AI to learn from. */
export function recentCorrections(history: HistoryItem[], n = 12) {
  return history.filter(wasCorrected).slice(0, n).map((h) => ({
    merchant: h.merchant,
    hourSGT: h.hour,
    amount: h.amount,
    aiSuggested: { title: h.suggestedTitle, category: h.suggestedCategory },
    youChose: { title: h.title, category: h.category },
  }))
}
