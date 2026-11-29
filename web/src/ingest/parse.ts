/**
 * Exact parsers for OCBC alert emails. Amounts, times and merchants come only from these
 * patterns; if an email doesn't match a known format it is NOT logged (it gets flagged for review).
 */

export interface ParsedAlert {
  kind: 'paynow_out' | 'card' | 'deposit' | 'nets'
  type: 'EXPENSE' | 'INCOME'
  amount: number
  currency: string
  /** epoch ms (Singapore time); null when the email only has a time of day (see clock) */
  time: number | null
  /** time of day (SGT) when the email has no date, e.g. deposit alerts */
  clock?: { h: number; m: number }
  /** who was paid / who paid; the only detail kept besides amount and time (no reference or account numbers) */
  merchant: string
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }

/** Singapore is UTC+8 all year. */
function sgt(y: number, mo: number, d: number, h: number, mi: number): number {
  return Date.UTC(y, mo, d, h - 8, mi)
}

function money(s: string): number {
  const n = Number(s.replace(/,/g, ''))
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) throw new Error('Bad amount')
  return Math.round(n * 100) / 100
}

/** OCBC writes times like "17:20 PM SGT" (24h clock with a redundant AM/PM) or "05:20 PM SGT". */
function clock(hh: string, mm: string, ampm?: string): [number, number] {
  let h = Number(hh)
  const m = Number(mm)
  if (ampm && h <= 12) {
    const pm = ampm.toUpperCase() === 'PM'
    if (pm && h < 12) h += 12
    if (!pm && h === 12) h = 0
  }
  if (h > 23 || m > 59) throw new Error('Bad time')
  return [h, m]
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()

export function parseOcbcAlert(subject: string, body: string): ParsedAlert | null {
  const text = body.replace(/\r/g, '')
  // Gmail hands the script text that is hard-wrapped in the middle of sentences, so sentence-style alerts
  // (PayNow, card) are matched on a flattened copy: all whitespace becomes single spaces.
  const flat = text.replace(/\s+/g, ' ')

  // "Deposit in your account": no date in the email, only "Time of deposit: 5:32 AM".
  if (/deposit in your account/i.test(subject) || /A deposit was made in your account/i.test(text)) {
    const t = text.match(/Time of deposit\s*:\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i)
    const amt = text.match(/Amount\s*:\s*([A-Z]{3})\s*([\d,]+\.\d{2})/i)
    const ref = text.match(/Reference\s*:[ \t]*([^\n]*)/i)
    if (!t || !amt) return null
    const [h, m] = clock(t[1], t[2], t[3])
    // A deposit has no merchant; its free-text note is used only when it reads like words (not an id number).
    const note = clean(ref?.[1] ?? '')
    return {
      kind: 'deposit', type: 'INCOME', currency: amt[1].toUpperCase(), amount: money(amt[2]),
      time: null, clock: { h, m }, merchant: /[A-Za-z]{3}/.test(note) && !/\d{6,}/.test(note) ? note : 'Deposit',
    }
  }

  // "PayNow transfer made": table with Date / Time / Amount rows.
  if (/paynow transfer (has been )?made/i.test(subject) || /PayNow transfer has been made to/i.test(flat)) {
    const to = flat.match(/PayNow transfer has been made to\s+(.+?)(?:\s+using (?:their|his\/her|his|her)\b|\.\s)/i)
    const date = flat.match(/Date\s*\|?\s*:\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/i)
    const time = flat.match(/Time\s*\|?\s*:\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i)
    const amt = flat.match(/Amount\s*\|?\s*:\s*([A-Z]{3})\s*([\d,]+\.\d{2})/i)
    if (!to || !date || !time || !amt) return null
    const mo = MONTHS[date[2].toLowerCase()]
    if (mo === undefined) return null
    const [h, m] = clock(time[1], time[2], time[3])
    return {
      kind: 'paynow_out', type: 'EXPENSE', currency: amt[1].toUpperCase(), amount: money(amt[2]),
      time: sgt(Number(date[3]), mo, Number(date[1]), h, m), merchant: clean(to[1]),
    }
  }

  // "NETS QR payment made": table with Date / Time / Amount / To rows ("Time : 06:37am SGT").
  if (/NETS QR payment/i.test(subject) || /NETS QR payment has been made/i.test(flat)) {
    const to = flat.match(/\bTo\s*\|?\s*:\s*(.+?)\s*(?:\|\s*)?(?:NETS merchant ID|\||$)/i)
    const date = flat.match(/Date\s*\|?\s*:\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/i)
    const time = flat.match(/Time\s*\|?\s*:\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i)
    const amt = flat.match(/Amount\s*\|?\s*:\s*([A-Z]{3})\s*([\d,]+\.\d{2})/i)
    if (!to || !date || !time || !amt || !clean(to[1])) return null
    const mo = MONTHS[date[2].toLowerCase()]
    if (mo === undefined) return null
    const [h, m] = clock(time[1], time[2], time[3])
    return {
      kind: 'nets', type: 'EXPENSE', currency: amt[1].toUpperCase(), amount: money(amt[2]),
      time: sgt(Number(date[3]), mo, Number(date[1]), h, m), merchant: clean(to[1]),
    }
  }

  // "Card Transaction Alert": "SGD14.36 was charged at 15:30 on 10-Feb-25 to your card (-0000) at SAMPLE STORE."
  const card = flat.match(/([A-Z]{3})\s?([\d,]+\.\d{2}) was charged at (\d{1,2}):(\d{2})\s*(AM|PM)? on (\d{1,2})-([A-Za-z]{3})-(\d{2,4}) to your card\s*\(-?\d{3,4}\) at (.+?)\.\s*(?:Did not|If you|Please|$)/i)
  if (card) {
    const mo = MONTHS[card[7].toLowerCase()]
    if (mo === undefined) return null
    const year = card[8].length === 2 ? 2000 + Number(card[8]) : Number(card[8])
    const [h, m] = clock(card[3], card[4], card[5])
    return {
      kind: 'card', type: 'EXPENSE', currency: card[1].toUpperCase(), amount: money(card[2]),
      time: sgt(year, mo, Number(card[6]), h, m), merchant: clean(card[9]),
    }
  }
  return null
}
