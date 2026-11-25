import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { accountBalance, accountCurrency, convert, inRange, monthRange, splitIds, type Ctx, type Range } from '../calc'
import { blank } from '../defaults'
import type { Store } from '../store'
import { deleteRule, pay, saveRule, skip } from '../planned'
import { deleteLoan, deleteLoanRecord, syncLoanTransaction } from '../loans'
import type { Account, Category, Loan, LoanRecord, PlannedPaymentRule, Tag, Transaction } from '../types'

/**
 * Every AI tool (read and write) for Ivy data. Shared by the local MCP server (mcp/) and the
 * online one (web/api/mcp.ts). `getStore` returns a store bound to the signed-in user; all
 * access goes through that user's row-level security, never an admin key.
 */
export function registerTools(server: McpServer, getStore: () => Promise<Store>) {
  let store: Store

  /** Load the latest data before every call. */
  async function fresh() {
    store = await getStore()
    await store.pull()
    if (store.error) throw new Error(`Could not load data: ${store.error}`)
    const m = store.maps
    const settings = [...m.settings.values()][0]
    const base = settings?.currency || 'SGD'
    const ctx: Ctx = { base, rates: [...m.exchange_rates.values()] }
    return {
      m, ctx, settings,
      accounts: [...m.accounts.values()],
      categories: [...m.categories.values()],
      txs: [...m.transactions.values()],
    }
  }

  // ---------- helpers ----------

  const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 2) }] })
  const fail = (msg: string) => ({ content: [{ type: 'text' as const, text: msg }], isError: true as const })
  const round = (n: number) => Math.round(n * 100) / 100
  const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString())
  const parseDate = (s: string | undefined | null): number | null => {
    if (!s) return null
    const t = new Date(s).getTime()
    if (Number.isNaN(t)) throw new Error(`Invalid date: ${s}`)
    return t
  }

  function findByIdOrName<T extends { id: string; name: string }>(list: T[], key: string, what: string): T {
    const k = key.trim().toLowerCase()
    const hit = list.find((x) => x.id === key) ?? list.find((x) => x.name.toLowerCase() === k)
    if (!hit) throw new Error(`No ${what} matches "${key}". Available: ${list.map((x) => x.name).join(', ')}`)
    return hit
  }

  const toBase = (amount: number, accountId: string, accs: Map<string, Account>, ctx: Ctx) =>
    convert(amount, accountCurrency(accs.get(accountId), ctx), ctx.base, ctx)

  function tagsOf(id: string): string[] {
    if (!store) return []
    const names: string[] = []
    for (const a of store.maps.tags_association.values()) {
      if (a.associatedId === id) {
        const tag = store.maps.tags.get(a.tagId)
        if (tag) names.push(tag.name)
      }
    }
    return names
  }

  function txView(t: Transaction, accs: Map<string, Account>, cats: Map<string, Category>) {
    const tags = tagsOf(t.id)
    return {
      ...(tags.length ? { tags } : {}),
      ...(t.loanId ? { loanId: t.loanId } : {}),
      id: t.id,
      type: t.type,
      amount: t.amount,
      account: accs.get(t.accountId)?.name,
      toAccount: t.toAccountId ? accs.get(t.toAccountId)?.name : undefined,
      toAmount: t.toAmount ?? undefined,
      category: t.categoryId ? cats.get(t.categoryId)?.name : undefined,
      title: t.title,
      description: t.description,
      date: iso(t.dateTime),
      planned: t.dateTime == null,
      dueDate: iso(t.dueDate),
    }
  }

  function rangeFrom(from?: string, to?: string): Range {
    return { from: parseDate(from) ?? -Infinity, to: parseDate(to) ?? Infinity, label: '' }
  }

  function loanTotals(loanId: string, amount: number, recs: { loanId: string; interest: number; convertedAmount: number | null; amount: number; loanRecordType: string }[]) {
    let paid = 0
    let total = amount
    for (const r of recs) {
      if (r.loanId !== loanId || r.interest) continue
      const v = r.convertedAmount ?? r.amount
      if (r.loanRecordType === 'DECREASE') paid += v
      else total += v
    }
    return { paid: round(paid), total: round(total), left: round(total - paid) }
  }

  const TX_TYPE = z.enum(['INCOME', 'EXPENSE', 'TRANSFER'])
  const INTERVAL = z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR'])

  // ---------- server ----------


  type Handler<A> = (args: A) => Promise<{ content: { type: 'text'; text: string }[]; isError?: true }>
  function safe<A>(fn: (args: A) => Promise<unknown>): Handler<A> {
    return async (args) => {
      try {
        const out = await fn(args)
        return out && typeof out === 'object' && 'content' in (out as object) ? (out as never) : json(out)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
  }

  // ----- read -----

  server.tool('get_overview', 'Total balance, every account balance, and this month\'s income/expense in the base currency.', {}, safe(async () => {
    const { ctx, accounts, txs, m } = await fresh()
    const now = new Date()
    const r = monthRange(now.getFullYear(), now.getMonth())
    let income = 0, expense = 0, total = 0
    const missing = new Set<string>()
    for (const a of accounts) {
      const cur = accountCurrency(a, ctx)
      const v = convert(accountBalance(a, txs), cur, ctx.base, ctx)
      if (a.includeInBalance) { if (v == null) missing.add(cur); else total += v }
    }
    for (const t of txs) {
      if (t.type === 'TRANSFER' || !inRange(t, r)) continue
      const v = toBase(t.amount, t.accountId, m.accounts, ctx)
      if (v == null) { missing.add(accountCurrency(m.accounts.get(t.accountId), ctx)); continue }
      if (t.type === 'INCOME') income += v; else expense += v
    }
    return {
      baseCurrency: ctx.base,
      totalBalance: round(total),
      thisMonth: { label: r.label, income: round(income), expense: round(expense), net: round(income - expense) },
      accounts: accounts.map((a) => ({ id: a.id, name: a.name, currency: accountCurrency(a, ctx), balance: round(accountBalance(a, txs)), includedInTotal: !!a.includeInBalance })),
      missingExchangeRates: [...missing],
    }
  }))

  server.tool('list_accounts', 'All accounts with IDs, currency and balance.', {}, safe(async () => {
    const { ctx, accounts, txs } = await fresh()
    return accounts.map((a) => ({ id: a.id, name: a.name, currency: accountCurrency(a, ctx), balance: round(accountBalance(a, txs)), includeInBalance: !!a.includeInBalance }))
  }))

  server.tool('list_categories', 'All categories with IDs.', {}, safe(async () => {
    const { categories } = await fresh()
    return categories.map((c) => ({ id: c.id, name: c.name }))
  }))

  server.tool('list_transactions', 'Search and list transactions, newest first. Dates are ISO strings. Account/category accept a name or ID.', {
    from: z.string().optional(), to: z.string().optional(),
    account: z.string().optional(), category: z.string().optional(), type: TX_TYPE.optional(),
    search: z.string().optional().describe('matches title, description, category, account, amount'),
    planned: z.boolean().optional().describe('true = only upcoming planned, false = only done'),
    tag: z.string().optional().describe('tag name or ID'),
    limit: z.number().int().min(1).max(500).default(50), offset: z.number().int().min(0).default(0),
  }, safe(async (a) => {
    const { m, accounts, categories, txs } = await fresh()
    const acc = a.account ? findByIdOrName(accounts, a.account, 'account') : null
    const cat = a.category ? findByIdOrName(categories, a.category, 'category') : null
    const tag = a.tag ? findByIdOrName([...m.tags.values()], a.tag, 'tag') : null
    const tagged = tag ? new Set([...m.tags_association.values()].filter((x) => x.tagId === tag.id).map((x) => x.associatedId)) : null
    const r = rangeFrom(a.from, a.to)
    const s = a.search?.toLowerCase()
    const rows = txs.filter((t) => {
      if (a.planned === true && t.dateTime != null) return false
      if (a.planned === false && t.dateTime == null) return false
      if ((a.from || a.to) && !inRange(t, r)) return false
      if (acc && t.accountId !== acc.id && t.toAccountId !== acc.id) return false
      if (cat && t.categoryId !== cat.id) return false
      if (a.type && t.type !== a.type) return false
      if (tagged && !tagged.has(t.id)) return false
      if (s) {
        const hay = [t.title, t.description, t.categoryId ? m.categories.get(t.categoryId)?.name : '', m.accounts.get(t.accountId)?.name, String(t.amount)]
        if (!hay.some((x) => x?.toLowerCase().includes(s))) return false
      }
      return true
    }).sort((x, y) => (y.dateTime ?? y.dueDate ?? 0) - (x.dateTime ?? x.dueDate ?? 0))
    return { total: rows.length, transactions: rows.slice(a.offset, a.offset + a.limit).map((t) => txView(t, m.accounts, m.categories)) }
  }))

  server.tool('spending_summary', 'Income/expense totals and a per-category breakdown over a period, converted to the base currency.', {
    from: z.string().optional(), to: z.string().optional(), type: z.enum(['INCOME', 'EXPENSE']).default('EXPENSE'),
  }, safe(async (a) => {
    const { m, ctx, txs } = await fresh()
    const r = rangeFrom(a.from, a.to)
    const by = new Map<string, number>()
    let income = 0, expense = 0
    const missing = new Set<string>()
    for (const t of txs) {
      if (t.type === 'TRANSFER' || t.dateTime == null || !inRange(t, r)) continue
      const v = toBase(t.amount, t.accountId, m.accounts, ctx)
      if (v == null) { missing.add(accountCurrency(m.accounts.get(t.accountId), ctx)); continue }
      if (t.type === 'INCOME') income += v; else expense += v
      if (t.type === a.type) {
        const k = t.categoryId ? m.categories.get(t.categoryId)?.name ?? 'Unknown' : 'Uncategorized'
        by.set(k, (by.get(k) ?? 0) + v)
      }
    }
    const total = a.type === 'INCOME' ? income : expense
    return {
      baseCurrency: ctx.base, income: round(income), expense: round(expense), net: round(income - expense),
      byCategory: [...by.entries()].sort((x, y) => y[1] - x[1]).map(([name, v]) => ({ category: name, amount: round(v), percent: total ? round((v / total) * 100) : 0 })),
      missingExchangeRates: [...missing],
    }
  }))

  server.tool('list_budgets', 'Budgets with how much has been spent this month.', {}, safe(async () => {
    const { m, ctx, txs } = await fresh()
    const now = new Date()
    const r = monthRange(now.getFullYear(), now.getMonth())
    return [...m.budgets.values()].map((b) => {
      const cats = splitIds(b.categoryIdsSerialized), accs = splitIds(b.accountIdsSerialized)
      let spent = 0
      for (const t of txs) {
        if (t.type !== 'EXPENSE' || !inRange(t, r)) continue
        if (cats.length && !(t.categoryId && cats.includes(t.categoryId))) continue
        if (accs.length && !accs.includes(t.accountId)) continue
        spent += toBase(t.amount, t.accountId, m.accounts, ctx) ?? 0
      }
      return {
        id: b.id, name: b.name, limit: b.amount, spent: round(spent), left: round(b.amount - spent), currency: ctx.base,
        categories: cats.map((id) => m.categories.get(id)?.name ?? id), accounts: accs.map((id) => m.accounts.get(id)?.name ?? id),
      }
    })
  }))

  server.tool('list_planned_payments', 'Planned payment rules and planned (upcoming) transactions.', {}, safe(async () => {
    const { m, txs } = await fresh()
    return {
      rules: [...m.planned_payment_rules.values()].map((p) => ({
        id: p.id, title: p.title, type: p.type, amount: p.amount, account: m.accounts.get(p.accountId)?.name,
        category: p.categoryId ? m.categories.get(p.categoryId)?.name : undefined, startDate: iso(p.startDate),
        oneTime: !!p.oneTime, every: p.oneTime ? undefined : `${p.intervalN} ${p.intervalType}`,
      })),
      upcomingTransactions: txs.filter((t) => t.dateTime == null).map((t) => txView(t, m.accounts, m.categories)),
    }
  }))

  server.tool('list_loans', 'Loans with paid/total/left amounts and their records.', {}, safe(async () => {
    const { m } = await fresh()
    const recs = [...m.loan_records.values()]
    return [...m.loans.values()].map((l) => ({
      id: l.id, name: l.name, type: l.type === 'BORROW' ? 'I owe' : 'I am owed', ...loanTotals(l.id, l.amount, recs),
      note: l.note, account: l.accountId ? m.accounts.get(l.accountId)?.name : undefined,
      records: recs.filter((r) => r.loanId === l.id).sort((a, b) => b.dateTime - a.dateTime).map((r) => ({
        id: r.id, type: r.loanRecordType === 'DECREASE' ? 'payment' : 'increase', amount: r.amount, interest: !!r.interest, note: r.note, date: iso(r.dateTime),
      })),
    }))
  }))

  server.tool('get_settings', 'Base currency, display name and exchange rates (1 base = rate X).', {}, safe(async () => {
    const { ctx, settings } = await fresh()
    return { name: settings?.name, baseCurrency: ctx.base, exchangeRates: ctx.rates.map((r) => ({ currency: r.currency, rate: r.rate })) }
  }))

  // ----- write: transactions -----

  const txFields = {
    account: z.string().describe('account name or ID'),
    type: TX_TYPE, amount: z.number().positive(),
    toAccount: z.string().optional().describe('transfers only'),
    toAmount: z.number().positive().optional().describe('transfers between currencies: amount received'),
    category: z.string().optional().describe('category name or ID (not for transfers)'),
    title: z.string().optional(), description: z.string().optional(),
    date: z.string().optional().describe('ISO date-time; defaults to now. For planned payments this is the due date.'),
    planned: z.boolean().default(false).describe('true = upcoming payment, not counted in balances until paid'),
  }

  server.tool('create_transaction', 'Add an income, expense or transfer.', txFields, safe(async (a) => {
    const { accounts, categories, m } = await fresh()
    const acc = findByIdOrName(accounts, a.account, 'account')
    const to = a.type === 'TRANSFER' ? findByIdOrName(accounts, a.toAccount ?? '', 'destination account') : null
    if (to && to.id === acc.id) throw new Error('Source and destination accounts must differ')
    const cat = a.category && a.type !== 'TRANSFER' ? findByIdOrName(categories, a.category, 'category') : null
    const when = parseDate(a.date) ?? Date.now()
    const row = blank('transactions', {
      accountId: acc.id, type: a.type, amount: a.amount, toAccountId: to?.id ?? null,
      toAmount: to ? a.toAmount ?? a.amount : null, categoryId: cat?.id ?? null,
      title: a.title ?? null, description: a.description ?? null,
      dateTime: a.planned ? null : when, dueDate: a.planned ? when : null,
    })
    await store.save('transactions', row)
    return { created: txView(row, m.accounts, m.categories) }
  }))

  server.tool('update_transaction', 'Change fields of an existing transaction. Only the fields you pass are changed.', {
    id: z.string(),
    account: txFields.account.optional(), type: TX_TYPE.optional(), amount: z.number().positive().optional(),
    toAccount: txFields.toAccount, toAmount: txFields.toAmount,
    category: z.string().nullable().optional().describe('name or ID; null clears it'),
    title: z.string().nullable().optional(), description: z.string().nullable().optional(),
    date: txFields.date, planned: z.boolean().optional(),
  }, safe(async (a) => {
    const { m, accounts, categories } = await fresh()
    const t = m.transactions.get(a.id)
    if (!t) throw new Error(`No transaction with id ${a.id}`)
    const next: Transaction = { ...t }
    if (a.account) next.accountId = findByIdOrName(accounts, a.account, 'account').id
    if (a.type) next.type = a.type
    if (a.amount != null) next.amount = a.amount
    if (a.toAccount) next.toAccountId = findByIdOrName(accounts, a.toAccount, 'destination account').id
    if (a.toAmount != null) next.toAmount = a.toAmount
    if (a.category !== undefined) next.categoryId = a.category ? findByIdOrName(categories, a.category, 'category').id : null
    if (a.title !== undefined) next.title = a.title
    if (a.description !== undefined) next.description = a.description
    if (a.date || a.planned !== undefined) {
      const when = parseDate(a.date) ?? t.dateTime ?? t.dueDate ?? Date.now()
      const planned = a.planned ?? t.dateTime == null
      next.dateTime = planned ? null : when
      next.dueDate = planned ? when : null
    }
    if (next.type !== 'TRANSFER') { next.toAccountId = null; next.toAmount = null }
    await store.save('transactions', next)
    return { updated: txView(next, m.accounts, m.categories) }
  }))

  server.tool('delete_transaction', 'Permanently delete a transaction.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    if (!m.transactions.has(a.id)) throw new Error(`No transaction with id ${a.id}`)
    await store.remove('transactions', a.id)
    return { deleted: a.id }
  }))

  // ----- write: accounts & categories -----

  server.tool('create_account', 'Create an account.', {
    name: z.string(), currency: z.string().optional().describe('e.g. SGD; defaults to the base currency'),
    includeInBalance: z.boolean().default(true), color: z.number().int().optional().describe('ARGB color as a signed 32-bit int'),
    icon: z.string().optional().describe("Ivy icon name, e.g. 'cash', 'bank', 'wallet'"),
  }, safe(async (a) => {
    const { accounts, ctx } = await fresh()
    const row = blank('accounts', { name: a.name, currency: (a.currency ?? ctx.base).toUpperCase(), includeInBalance: a.includeInBalance ? 1 : 0, orderNum: accounts.length, icon: a.icon ?? null, ...(a.color != null ? { color: a.color } : {}) })
    await store.save('accounts', row)
    return { created: { id: row.id, name: row.name, currency: row.currency } }
  }))

  server.tool('update_account', 'Rename or change an account.', {
    account: z.string(), name: z.string().optional(), currency: z.string().optional(), includeInBalance: z.boolean().optional(), color: z.number().int().optional(),
    icon: z.string().nullable().optional(),
  }, safe(async (a) => {
    const { accounts } = await fresh()
    const acc = findByIdOrName(accounts, a.account, 'account')
    const next: Account = { ...acc }
    if (a.name) next.name = a.name
    if (a.currency) next.currency = a.currency.toUpperCase()
    if (a.includeInBalance !== undefined) next.includeInBalance = a.includeInBalance ? 1 : 0
    if (a.color != null) next.color = a.color
    if (a.icon !== undefined) next.icon = a.icon
    await store.save('accounts', next)
    return { updated: { id: next.id, name: next.name, currency: next.currency } }
  }))

  server.tool('delete_account', 'Delete an account AND all its transactions. Irreversible: confirm with the user first.', { account: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { accounts, txs } = await fresh()
    const acc = findByIdOrName(accounts, a.account, 'account')
    const used = txs.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id)
    for (const t of used) await store.remove('transactions', t.id)
    await store.remove('accounts', acc.id)
    return { deleted: acc.name, transactionsDeleted: used.length }
  }))

  server.tool('create_category', 'Create a category.', { name: z.string(), color: z.number().int().optional(), icon: z.string().optional() }, safe(async (a) => {
    const { categories } = await fresh()
    const row = blank('categories', { name: a.name, orderNum: categories.length, icon: a.icon ?? null, ...(a.color != null ? { color: a.color } : {}) })
    await store.save('categories', row)
    return { created: { id: row.id, name: row.name } }
  }))

  server.tool('update_category', 'Rename, recolor or change the icon of a category.', { category: z.string(), name: z.string().optional(), color: z.number().int().optional(), icon: z.string().nullable().optional() }, safe(async (a) => {
    const { categories } = await fresh()
    const c = findByIdOrName(categories, a.category, 'category')
    const next: Category = { ...c, name: a.name ?? c.name, color: a.color ?? c.color, icon: a.icon !== undefined ? a.icon : c.icon }
    await store.save('categories', next)
    return { updated: { id: next.id, name: next.name } }
  }))

  server.tool('delete_category', 'Delete a category. Its transactions stay but become uncategorized.', { category: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { categories, txs } = await fresh()
    const c = findByIdOrName(categories, a.category, 'category')
    for (const t of txs) if (t.categoryId === c.id) await store.save('transactions', { ...t, categoryId: null })
    await store.remove('categories', c.id)
    return { deleted: c.name }
  }))

  // ----- write: budgets -----

  server.tool('create_budget', 'Create a monthly budget in the base currency.', {
    name: z.string(), amount: z.number().positive(),
    categories: z.array(z.string()).default([]).describe('names/IDs; empty = all'), accounts: z.array(z.string()).default([]).describe('names/IDs; empty = all'),
  }, safe(async (a) => {
    const { m, accounts, categories } = await fresh()
    const cats = a.categories.map((c) => findByIdOrName(categories, c, 'category').id)
    const accs = a.accounts.map((c) => findByIdOrName(accounts, c, 'account').id)
    const row = blank('budgets', { name: a.name, amount: a.amount, orderId: m.budgets.size, categoryIdsSerialized: cats.length ? cats.join(',') : null, accountIdsSerialized: accs.length ? accs.join(',') : null })
    await store.save('budgets', row)
    return { created: { id: row.id, name: row.name } }
  }))

  server.tool('update_budget', 'Change a budget (pass only what changes).', {
    id: z.string(), name: z.string().optional(), amount: z.number().positive().optional(),
    categories: z.array(z.string()).optional(), accounts: z.array(z.string()).optional(),
  }, safe(async (a) => {
    const { m, accounts, categories } = await fresh()
    const b = m.budgets.get(a.id)
    if (!b) throw new Error(`No budget with id ${a.id}`)
    const next = { ...b }
    if (a.name) next.name = a.name
    if (a.amount != null) next.amount = a.amount
    if (a.categories) { const ids = a.categories.map((c) => findByIdOrName(categories, c, 'category').id); next.categoryIdsSerialized = ids.length ? ids.join(',') : null }
    if (a.accounts) { const ids = a.accounts.map((c) => findByIdOrName(accounts, c, 'account').id); next.accountIdsSerialized = ids.length ? ids.join(',') : null }
    await store.save('budgets', next)
    return { updated: { id: next.id, name: next.name } }
  }))

  server.tool('delete_budget', 'Delete a budget.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    if (!m.budgets.has(a.id)) throw new Error(`No budget with id ${a.id}`)
    await store.remove('budgets', a.id)
    return { deleted: a.id }
  }))

  // ----- write: planned payments -----

  server.tool('create_planned_payment', 'Create a planned payment rule (one-time or recurring). Like the phone, this also creates its upcoming planned transactions.', {
    account: z.string(), type: z.enum(['INCOME', 'EXPENSE']), amount: z.number().positive(),
    category: z.string().optional(), title: z.string().optional(), startDate: z.string().describe('ISO date-time of the first occurrence'),
    oneTime: z.boolean().default(false), every: z.number().int().min(1).default(1), unit: INTERVAL.default('MONTH'),
  }, safe(async (a) => {
    const { accounts, categories } = await fresh()
    const row = blank('planned_payment_rules', {
      accountId: findByIdOrName(accounts, a.account, 'account').id, type: a.type, amount: a.amount,
      categoryId: a.category ? findByIdOrName(categories, a.category, 'category').id : null, title: a.title ?? null,
      startDate: parseDate(a.startDate), oneTime: a.oneTime ? 1 : 0,
      intervalN: a.oneTime ? null : a.every, intervalType: a.oneTime ? null : a.unit,
    })
    await saveRule(row, store)
    return { created: { id: row.id, title: row.title } }
  }))

  server.tool('update_planned_payment', 'Change a planned payment rule (pass only what changes).', {
    id: z.string(), amount: z.number().positive().optional(), title: z.string().nullable().optional(), startDate: z.string().optional(),
    every: z.number().int().min(1).optional(), unit: INTERVAL.optional(), category: z.string().nullable().optional(), account: z.string().optional(),
  }, safe(async (a) => {
    const { m, accounts, categories } = await fresh()
    const r = m.planned_payment_rules.get(a.id)
    if (!r) throw new Error(`No planned payment with id ${a.id}`)
    const next: PlannedPaymentRule = { ...r }
    if (a.amount != null) next.amount = a.amount
    if (a.title !== undefined) next.title = a.title
    if (a.startDate) next.startDate = parseDate(a.startDate)
    if (a.every != null) next.intervalN = a.every
    if (a.unit) next.intervalType = a.unit
    if (a.category !== undefined) next.categoryId = a.category ? findByIdOrName(categories, a.category, 'category').id : null
    if (a.account) next.accountId = findByIdOrName(accounts, a.account, 'account').id
    await saveRule(next, store)
    return { updated: { id: next.id, title: next.title } }
  }))

  server.tool('delete_planned_payment', 'Delete a planned payment rule and its unpaid planned transactions.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    const r = m.planned_payment_rules.get(a.id)
    if (!r) throw new Error(`No planned payment with id ${a.id}`)
    await deleteRule(r, store)
    return { deleted: a.id }
  }))

  server.tool('pay_planned_transaction', 'Pay an upcoming/overdue planned transaction (find ids with list_transactions planned=true). It becomes a normal transaction dated now.', {
    id: z.string(),
  }, safe(async (a) => {
    const { m } = await fresh()
    const t = m.transactions.get(a.id)
    if (!t || t.dateTime != null) throw new Error(`No unpaid planned transaction with id ${a.id}`)
    await pay(t, store)
    return { paid: txView({ ...t, dateTime: Date.now(), dueDate: null }, m.accounts, m.categories) }
  }))

  server.tool('skip_planned_transaction', 'Skip (delete) one upcoming/overdue planned transaction without paying it.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    const t = m.transactions.get(a.id)
    if (!t || t.dateTime != null) throw new Error(`No unpaid planned transaction with id ${a.id}`)
    await skip(t, store)
    return { skipped: a.id }
  }))

  // ----- write: loans -----

  server.tool('create_loan', 'Create a loan. BORROW = money I owe; LEND = money owed to me.', {
    name: z.string(), type: z.enum(['BORROW', 'LEND']), amount: z.number().positive(),
    account: z.string().optional(), note: z.string().optional(), date: z.string().optional(),
    createTransaction: z.boolean().default(false).describe('Also add the money to/from the account as a transaction (needs account), like the phone option'),
  }, safe(async (a) => {
    const { m, accounts } = await fresh()
    if (a.createTransaction && !a.account) throw new Error('createTransaction needs an account')
    const row = blank('loans', {
      name: a.name, type: a.type, amount: a.amount, orderNum: m.loans.size, note: a.note ?? null,
      accountId: a.account ? findByIdOrName(accounts, a.account, 'account').id : null, dateTime: parseDate(a.date) ?? Date.now(),
    })
    await store.save('loans', row)
    const tx = await syncLoanTransaction({ loan: row, create: a.createTransaction, accountId: row.accountId, amount: row.amount, time: row.dateTime ?? Date.now() }, store)
    return { created: { id: row.id, name: row.name }, transaction: tx ? txView(tx, m.accounts, m.categories) : undefined }
  }))

  server.tool('update_loan', 'Change a loan (pass only what changes).', {
    id: z.string(), name: z.string().optional(), amount: z.number().positive().optional(), note: z.string().nullable().optional(),
    type: z.enum(['BORROW', 'LEND']).optional(), account: z.string().nullable().optional(), date: z.string().optional(),
    createTransaction: z.boolean().optional().describe('true = keep a linked transaction in the account, false = remove it'),
  }, safe(async (a) => {
    const { m, accounts } = await fresh()
    const l = m.loans.get(a.id)
    if (!l) throw new Error(`No loan with id ${a.id}`)
    const next: Loan = {
      ...l, name: a.name ?? l.name, amount: a.amount ?? l.amount, note: a.note !== undefined ? a.note : l.note, type: a.type ?? l.type,
      accountId: a.account === undefined ? l.accountId : a.account ? findByIdOrName(accounts, a.account, 'account').id : null,
      dateTime: a.date ? parseDate(a.date) : l.dateTime,
    }
    await store.save('loans', next)
    const hasTx = [...m.transactions.values()].some((t) => t.loanId === l.id && !t.loanRecordId)
    const create = a.createTransaction ?? hasTx
    if (create || hasTx) await syncLoanTransaction({ loan: next, create, accountId: next.accountId, amount: next.amount, time: next.dateTime ?? Date.now() }, store)
    return { updated: { id: next.id, name: next.name } }
  }))

  server.tool('delete_loan', 'Delete a loan, its records and their linked transactions.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    const l = m.loans.get(a.id)
    if (!l) throw new Error(`No loan with id ${a.id}`)
    await deleteLoan(l, store)
    return { deleted: a.id }
  }))

  server.tool('add_loan_record', 'Record a payment (DECREASE) or an increase on a loan.', {
    loanId: z.string(), amount: z.number().positive(), recordType: z.enum(['DECREASE', 'INCREASE']).default('DECREASE'),
    interest: z.boolean().default(false), note: z.string().optional(), date: z.string().optional(),
    account: z.string().optional().describe("defaults to the loan's account"),
    createTransaction: z.boolean().default(false).describe('Also move the money in the account as a transaction, like the phone option'),
  }, safe(async (a) => {
    const { m, accounts } = await fresh()
    const l = m.loans.get(a.loanId)
    if (!l) throw new Error(`No loan with id ${a.loanId}`)
    const accountId = a.account ? findByIdOrName(accounts, a.account, 'account').id : l.accountId
    if (a.createTransaction && !accountId) throw new Error('createTransaction needs an account')
    const row = blank('loan_records', {
      loanId: l.id, amount: a.amount, loanRecordType: a.recordType, interest: a.interest ? 1 : 0,
      note: a.note ?? null, dateTime: parseDate(a.date) ?? Date.now(), accountId,
    })
    await store.save('loan_records', row)
    await syncLoanTransaction({ loan: l, record: row, create: a.createTransaction, accountId, amount: row.amount, time: row.dateTime, title: row.note }, store)
    return { created: { id: row.id }, loan: loanTotals(l.id, l.amount, [...m.loan_records.values()]) }
  }))

  server.tool('update_loan_record', 'Change a loan record (pass only what changes).', {
    id: z.string(), amount: z.number().positive().optional(), recordType: z.enum(['DECREASE', 'INCREASE']).optional(),
    interest: z.boolean().optional(), note: z.string().nullable().optional(), date: z.string().optional(), account: z.string().nullable().optional(),
    createTransaction: z.boolean().optional().describe('true = keep a linked transaction, false = remove it'),
  }, safe(async (a) => {
    const { m, accounts } = await fresh()
    const r = m.loan_records.get(a.id)
    if (!r) throw new Error(`No loan record with id ${a.id}`)
    const l = m.loans.get(r.loanId)
    if (!l) throw new Error('This record belongs to a loan that no longer exists')
    const next: LoanRecord = {
      ...r, amount: a.amount ?? r.amount, loanRecordType: a.recordType ?? r.loanRecordType,
      interest: a.interest === undefined ? r.interest : a.interest ? 1 : 0, note: a.note !== undefined ? a.note : r.note,
      dateTime: a.date ? parseDate(a.date) ?? r.dateTime : r.dateTime,
      accountId: a.account === undefined ? r.accountId : a.account ? findByIdOrName(accounts, a.account, 'account').id : null,
    }
    await store.save('loan_records', next)
    const hasTx = [...m.transactions.values()].some((t) => t.loanRecordId === r.id)
    const create = a.createTransaction ?? hasTx
    if (create || hasTx) await syncLoanTransaction({ loan: l, record: next, create, accountId: next.accountId, amount: next.amount, time: next.dateTime, title: next.note }, store)
    return { updated: { id: next.id }, loan: loanTotals(l.id, l.amount, [...m.loan_records.values()]) }
  }))

  server.tool('delete_loan_record', 'Delete one loan record and its linked transaction.', { id: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    const r = m.loan_records.get(a.id)
    if (!r) throw new Error(`No loan record with id ${a.id}`)
    await deleteLoanRecord(r, store)
    return { deleted: a.id }
  }))

  // ----- tags -----

  server.tool('list_tags', 'All tags with how many transactions use each.', {}, safe(async () => {
    const { m } = await fresh()
    const counts = new Map<string, number>()
    for (const x of m.tags_association.values()) counts.set(x.tagId, (counts.get(x.tagId) ?? 0) + 1)
    return [...m.tags.values()].sort((x, y) => x.orderNum - y.orderNum)
      .map((t) => ({ id: t.id, name: t.name, description: t.description, transactions: counts.get(t.id) ?? 0 }))
  }))

  server.tool('create_tag', 'Create a tag.', { name: z.string(), description: z.string().optional(), color: z.number().int().optional() }, safe(async (a) => {
    const { m } = await fresh()
    const row = blank('tags', { name: a.name, description: a.description ?? null, orderNum: m.tags.size, dateTime: Date.now(), lastSyncedTime: Date.now(), ...(a.color != null ? { color: a.color } : {}) })
    await store.save('tags', row)
    return { created: { id: row.id, name: row.name } }
  }))

  server.tool('update_tag', 'Rename or change a tag.', { tag: z.string(), name: z.string().optional(), description: z.string().nullable().optional(), color: z.number().int().optional() }, safe(async (a) => {
    const { m } = await fresh()
    const t = findByIdOrName([...m.tags.values()], a.tag, 'tag')
    const next: Tag = { ...t, name: a.name ?? t.name, description: a.description !== undefined ? a.description : t.description, color: a.color ?? t.color }
    await store.save('tags', next)
    return { updated: { id: next.id, name: next.name } }
  }))

  server.tool('delete_tag', 'Delete a tag (transactions stay, they just lose the tag).', { tag: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { m } = await fresh()
    const t = findByIdOrName([...m.tags.values()], a.tag, 'tag')
    const links = [...m.tags_association.values()].filter((x) => x.tagId === t.id).map((x) => `${x.tagId}|${x.associatedId}`)
    await store.removeMany('tags_association', links)
    await store.remove('tags', t.id)
    return { deleted: t.name, untagged: links.length }
  }))

  server.tool('tag_transaction', 'Add a tag to a transaction (creates the tag if it does not exist).', { transactionId: z.string(), tag: z.string() }, safe(async (a) => {
    const { m } = await fresh()
    if (!m.transactions.has(a.transactionId)) throw new Error(`No transaction with id ${a.transactionId}`)
    let t = [...m.tags.values()].find((x) => x.id === a.tag || x.name.toLowerCase() === a.tag.trim().toLowerCase())
    if (!t) {
      t = blank('tags', { name: a.tag.trim(), orderNum: m.tags.size, dateTime: Date.now(), lastSyncedTime: Date.now() })
      await store.save('tags', t)
    }
    await store.save('tags_association', blank('tags_association', { tagId: t.id, associatedId: a.transactionId, lastSyncedTime: Date.now() }))
    return { tagged: a.transactionId, tag: t.name }
  }))

  server.tool('untag_transaction', 'Remove a tag from a transaction.', { transactionId: z.string(), tag: z.string() }, safe(async (a) => {
    const { m } = await fresh()
    const t = findByIdOrName([...m.tags.values()], a.tag, 'tag')
    await store.remove('tags_association', `${t.id}|${a.transactionId}`)
    return { untagged: a.transactionId, tag: t.name }
  }))

  // ----- ordering -----

  server.tool('reorder', 'Set the display order of accounts, categories, budgets or loans (list names or IDs, first = top).', {
    kind: z.enum(['accounts', 'categories', 'budgets', 'loans']), order: z.array(z.string()).min(1),
  }, safe(async (a) => {
    const { m } = await fresh()
    const list = [...(m[a.kind] as Map<string, { id: string; name: string }>).values()]
    const ordered = a.order.map((k) => findByIdOrName(list, k, a.kind.slice(0, -1)))
    const rows = ordered.map((x, i) => (a.kind === 'budgets' ? { ...x, orderId: i } : { ...x, orderNum: i }))
    await store.saveMany(a.kind, rows as never)
    return { order: ordered.map((x) => x.name) }
  }))

  // ----- write: settings & rates -----

  server.tool('set_exchange_rate', 'Set a manual rate: 1 base currency = rate units of `currency`.', { currency: z.string(), rate: z.number().positive() }, safe(async (a) => {
    const { ctx } = await fresh()
    await store.save('exchange_rates', blank('exchange_rates', { baseCurrency: ctx.base, currency: a.currency.toUpperCase(), rate: a.rate, manualOverride: 1 }))
    return { set: `1 ${ctx.base} = ${a.rate} ${a.currency.toUpperCase()}` }
  }))

  server.tool('delete_exchange_rate', 'Remove a stored exchange rate.', { currency: z.string(), confirm: z.literal(true).describe('Set true only after the user explicitly confirmed this deletion in the conversation') }, safe(async (a) => {
    const { ctx } = await fresh()
    await store.remove('exchange_rates', `${ctx.base}|${a.currency.toUpperCase()}`)
    return { deleted: a.currency.toUpperCase() }
  }))

  server.tool('update_settings', 'Change the base currency or display name.', { name: z.string().optional(), baseCurrency: z.string().optional() }, safe(async (a) => {
    const { settings } = await fresh()
    const next = blank('settings', { ...(settings ?? {}), ...(a.name !== undefined ? { name: a.name } : {}), ...(a.baseCurrency ? { currency: a.baseCurrency.toUpperCase() } : {}) })
    await store.save('settings', next)
    return { name: next.name, baseCurrency: next.currency }
  }))

}
