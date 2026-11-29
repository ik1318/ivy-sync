import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient } from '@supabase/supabase-js'
import { blank } from '../src/defaults'
import { decide, recentCorrections, type HistoryItem } from '../src/ingest/learn'
import { parseOcbcAlert, type ParsedAlert } from '../src/ingest/parse'
import { SUPABASE_KEY, SUPABASE_URL } from '../src/supabase'

/**
 * POST /api/ingest — called by the Gmail Apps Script for each OCBC alert email.
 *
 *  Authorization: Bearer <ingest key>   (generated in Settings; only its hash is stored)
 *  Body: { messageId, subject, body }
 *
 * 1. Facts (amount, time, merchant) come from exact parsing; unknown formats are never logged.
 * 2. Title + category: your earlier choice for the same merchant if any, else Groq AI picking
 *    from your own categories, else just the merchant name.
 * 3. Written through narrow database functions that only accept this key and only allow adding
 *    a plain income/expense to one of your accounts, once per email.
 */

type Req = IncomingMessage & { body?: unknown }
interface Ctx {
  account_id: string | null
  base_currency: string | null
  accounts: { id: string; name: string; currency: string | null }[]
  categories: { id: string; name: string }[]
  history: HistoryItem[]
  examples: { title: string; category: string | null; amount: number; hour: number }[]
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40)

/** "2026-11-26 13:05 (Thursday)" in Singapore time. */
function sgtStamp(ms: number): string {
  const d = new Date(ms + 8 * 3600_000)
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} (${day})`
}

let lastAiError: string | null = null
let lastModel: string | null = null
let cachedModel: string | null = null

const GROQ = 'https://api.groq.com/openai/v1'
const NOT_CHAT = /whisper|tts|guard|orpheus|distil|embed|transcri|speech|playground/i
// Best-first preferences; the first one Groq currently offers is used.
const PREFER = [/llama-3.3-70b/, /gpt-oss-120b/, /llama-4-maverick/, /llama-4-scout/, /qwen.*(32b|3-)/, /gpt-oss-20b/, /llama-3.1-8b/]

/** Groq retires models over time, so choose from what the account can use right now. */
async function pickModel(key: string, signal: AbortSignal): Promise<string | null> {
  if (process.env.GROQ_MODEL) return process.env.GROQ_MODEL
  if (cachedModel) return cachedModel
  const r = await fetch(GROQ + '/models', { headers: { Authorization: 'Bearer ' + key }, signal })
  if (!r.ok) { lastAiError = 'Could not list Groq models: ' + r.status; return null }
  const ids = ((await r.json()) as { data?: { id: string }[] }).data?.map((m) => m.id).filter((id) => !NOT_CHAT.test(id)) ?? []
  for (const re of PREFER) { const hit = ids.find((id) => re.test(id)); if (hit) return (cachedModel = hit) }
  return (cachedModel = ids[0] ?? null)
}

async function askGroq(p: ParsedAlert, ctx: Ctx, related: HistoryItem[], lockedCategory: string | null): Promise<{ title: string; category: string | null } | null> {
  lastAiError = null
  const key = process.env.GROQ_API_KEY
  if (!key) { lastAiError = 'GROQ_API_KEY is not set in this deployment'; return null }
  const prompt = {
    task: 'Name and categorise one bank transaction the way this person does.',
    rules: [
      'Return JSON {"title": string, "category": string|null}.',
      'title: 1-3 words describing what it most likely was (e.g. "Lunch", "Groceries", "Grab ride", "Rent"), not the raw merchant code.',
      'category: exactly one name from categories, or null if none fits.',
      'Use the time of day and amount (e.g. ~$5-15 food place around 11:00-15:00 is Lunch).',
      'Follow the style of the examples.',
      'yourCorrections are times the person rejected a suggestion and chose something else: treat them as the strongest guide and do not repeat those mistakes.',
      'If lockedCategory is present, category must be exactly that value; only choose the title.',
      'For an incoming deposit with merchant "Deposit" (no sender known), the title must be "Deposit"; do not guess interest or salary.',
      'For a deposit, category: null unless the merchant text clearly implies one.',
    ],
    categories: ctx.categories.map((c) => c.name),
    examples: ctx.examples.slice(0, 40),
    yourCorrections: recentCorrections(ctx.history),
    earlierEntriesForThisMerchant: related.slice(0, 5).map((h) => ({ title: h.title, category: h.category, hourSGT: h.hour, amount: h.amount })),
    ...(lockedCategory ? { lockedCategory } : {}),
    // Only these four facts about the transaction are sent: merchant, amount, date and time (Singapore time).
    transaction: { merchant: p.merchant, amount: p.amount, currency: p.currency, dateTimeSGT: sgtStamp(p.time ?? Date.now()), method: p.kind === 'card' ? 'card' : p.kind === 'deposit' ? 'incoming deposit' : p.kind === 'nets' ? 'NETS QR payment' : 'PayNow transfer' },
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 9000)
  try {
    const chat = async (model: string) => fetch(GROQ + '/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You categorise personal finance transactions. Reply with JSON only.' },
          { role: 'user', content: JSON.stringify(prompt) },
        ],
      }),
    })
    let model = await pickModel(key, ctrl.signal)
    if (!model) return null
    let r = await chat(model)
    if (r.status === 404 && !process.env.GROQ_MODEL) { cachedModel = null; model = await pickModel(key, ctrl.signal); if (model) r = await chat(model) }
    lastModel = model
    if (!r.ok) {
      const detail = await r.text().catch(() => '')
      lastAiError = `Groq answered ${r.status}: ${detail.replace(/gsk_[A-Za-z0-9]+/g, '***').slice(0, 200)}`
      return null
    }
    const j = await r.json() as { choices?: { message?: { content?: string } }[] }
    const out = JSON.parse(j.choices?.[0]?.message?.content ?? '{}') as { title?: unknown; category?: unknown }
    const t = typeof out.title === 'string' ? out.title.trim().slice(0, 40) : ''
    if (!t) lastAiError = 'Groq returned no title'
    return t ? { title: t, category: typeof out.category === 'string' ? out.category : null } : null
  } catch (e) {
    lastAiError = 'Groq call failed: ' + (e instanceof Error ? e.name : 'error')
    return null
  } finally {
    clearTimeout(timer)
  }
}

export default async function handler(req: Req, res: ServerResponse) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' })
  const auth = req.headers.authorization ?? ''
  const key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!/^ivy_[0-9a-f]{64}$/.test(key)) return send(res, 401, { error: 'bad_key' })

  const b = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as { messageId?: unknown; subject?: unknown; body?: unknown; dryRun?: unknown; receivedAt?: unknown } | undefined
  const dryRun = b?.dryRun === true
  const messageId = typeof b?.messageId === 'string' ? b.messageId : ''
  const subject = typeof b?.subject === 'string' ? b.subject.slice(0, 500) : ''
  const body = typeof b?.body === 'string' ? b.body.slice(0, 20_000) : ''
  if (!messageId || !body) return send(res, 400, { error: 'missing_fields' })

  const receivedAt = typeof b?.receivedAt === 'number' && b.receivedAt > 0 ? b.receivedAt : Date.now()
  let parsed: ParsedAlert | null
  try { parsed = parseOcbcAlert(subject, body) } catch { parsed = null }
  if (!parsed) return send(res, 422, { status: 'unrecognized' })

  // Alerts that only carry a time of day (deposits): take the date from when the email arrived.
  // If that puts the time in the future, it was sent just after midnight, so use the day before.
  if (parsed.time == null && parsed.clock) {
    const sg = new Date(receivedAt + 8 * 3600_000)
    let t = Date.UTC(sg.getUTCFullYear(), sg.getUTCMonth(), sg.getUTCDate(), parsed.clock.h - 8, parsed.clock.m)
    if (t > receivedAt + 10 * 60_000) t -= 24 * 3600_000
    parsed = { ...parsed, time: t }
  }
  if (parsed.time == null) return send(res, 422, { status: 'unrecognized' })
  const eventTime: number = parsed.time

  const db = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: ctxData, error: ctxErr } = await db.rpc('ingest_context', { p_key: key })
  if (ctxErr) return send(res, ctxErr.message.includes('Invalid ingest key') ? 401 : 502, { error: 'context_failed' })
  const ctx = ctxData as Ctx

  const account = ctx.accounts.find((a) => a.id === ctx.account_id) ?? ctx.accounts.find((a) => a.name.toLowerCase() === 'ocbc')
  if (!account) return send(res, 409, { status: 'no_account', message: 'Choose the account for OCBC alerts in Settings.' })
  const accCurrency = (account.currency || ctx.base_currency || 'SGD').toUpperCase()
  if (parsed.currency !== accCurrency) return send(res, 422, { status: 'currency_mismatch', currency: parsed.currency })

  // Title and category: reuse what you settled for this merchant (a correction, or the same filing twice),
  // otherwise let the AI decide with your corrections as guidance, otherwise use the merchant name.
  const hour = new Date(eventTime + 8 * 3600_000).getUTCHours()
  const decision = decide(ctx.history, parsed.merchant, hour)
  const validCategory = (id: string | null | undefined) => (id && ctx.categories.some((c) => c.id === id) ? id : null)
  let chosenTitle: string | null = null
  let categoryId: string | null = null
  let source = 'fallback'
  if (decision.mode === 'memory' && validCategory(decision.categoryId)) {
    chosenTitle = decision.title ?? null
    categoryId = validCategory(decision.categoryId)
    source = 'memory'
  } else {
    const lockedName = decision.mode === 'locked' ? ctx.categories.find((c) => c.id === decision.categoryId)?.name ?? null : null
    const ai = await askGroq(parsed, ctx, decision.related, lockedName)
    if (ai) {
      chosenTitle = ai.title
      categoryId = lockedName ? validCategory(decision.categoryId) : ctx.categories.find((c) => c.name.toLowerCase() === ai.category?.toLowerCase())?.id ?? null
      source = lockedName ? 'ai+locked' : 'ai'
    } else if (decision.mode === 'locked') {
      categoryId = validCategory(decision.categoryId)
    }
  }

  const row = blank('transactions', {
    accountId: account.id,
    type: parsed.type,
    amount: parsed.amount,
    dateTime: eventTime,
    categoryId,
    title: chosenTitle || title(parsed.merchant),
    description: `Auto · ${parsed.kind === 'card' ? 'Card' : parsed.kind === 'deposit' ? 'Deposit' : parsed.kind === 'nets' ? 'NETS' : 'PayNow'} · ${parsed.merchant}`,
  })
  const categoryName = ctx.categories.find((c) => c.id === categoryId)?.name ?? null
  if (dryRun) {
    return send(res, 200, { status: 'dry_run', source, title: row.title, amount: row.amount, time: new Date(row.dateTime!).toISOString(), aiError: source.startsWith('ai') || source === 'memory' ? null : lastAiError, model: source.startsWith('ai') ? lastModel : undefined, decision: decision.mode, category: categoryName, account: account.name, description: row.description })
  }
  const { data, error } = await db.rpc('ingest_transaction', {
    p_key: key, p_message_id: messageId, p_row: row,
    // what we chose, so a later edit in the app counts as a correction
    p_meta: { merchant: parsed.merchant, suggested_title: row.title, suggested_category_id: categoryId },
  })
  if (error) return send(res, 502, { error: 'write_failed' })
  const status = (data as { status: string }).status
  return send(res, 200, {
    status, source, title: row.title, amount: row.amount,
    category: categoryName,
  })
}
