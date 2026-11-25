import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { rowId, TABLES, type TableMap, type TableName } from './types'

type Maps = { [T in TableName]: Map<string, TableMap[T]> }

interface ServerRecord {
  table_name: TableName
  id: string
  data: Record<string, unknown>
  deleted: boolean
  seq: number
}

const PAGE = 1000

/**
 * In-memory copy of the user's data, kept live from the `records` table:
 * a realtime event triggers a pull of everything after the last-seen sequence number.
 */
export class Store {
  /**
   * @param client Supabase client to use (the signed-in browser client, or a per-request client
   *               carrying an OAuth access token on the server).
   * @param userId Fixed user id for server use; otherwise read from the client's session.
   */
  private client: SupabaseClient
  private userId?: string
  constructor(client: SupabaseClient = supabase, userId?: string) {
    this.client = client
    this.userId = userId
  }

  maps: Maps = Object.fromEntries(TABLES.map((t) => [t, new Map()])) as unknown as Maps
  cursor = 0
  version = 0
  ready = false
  error: string | null = null
  /** Dev-only demo mode: data lives in memory, nothing is sent anywhere. */
  local = false
  private listeners = new Set<() => void>()
  private pulling: Promise<void> | null = null
  private again = false
  private channel: ReturnType<SupabaseClient['channel']> | null = null

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getVersion = () => this.version
  private emit() {
    this.version++
    this.listeners.forEach((l) => l())
  }

  async start() {
    await this.pull()
    this.ready = true
    this.emit()
    if (!this.channel) {
      this.channel = this.client
        .channel('records-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, () => {
          void this.pull()
        })
        .subscribe()
    }
  }

  /** Load rows into memory only (dev demo mode). */
  loadLocal(rows: { [T in TableName]?: TableMap[T][] }) {
    this.local = true
    for (const t of TABLES) for (const row of (rows[t] ?? []) as TableMap[typeof t][]) {
      ;(this.maps[t] as Map<string, unknown>).set(rowId(t, row as never), row)
    }
    this.ready = true
    this.emit()
  }

  stop() {
    if (this.channel) void this.client.removeChannel(this.channel)
    this.channel = null
    TABLES.forEach((t) => this.maps[t].clear())
    this.cursor = 0
    this.ready = false
    this.emit()
  }

  /** Fetch everything newer than the cursor. Overlapping calls are coalesced. */
  pull(): Promise<void> {
    if (this.pulling) {
      this.again = true
      return this.pulling
    }
    this.pulling = (async () => {
      try {
        do {
          this.again = false
          for (;;) {
            const { data, error } = await this.client
              .from('records')
              .select('table_name,id,data,deleted,seq')
              .gt('seq', this.cursor)
              .order('seq', { ascending: true })
              .limit(PAGE)
            if (error) throw error
            const page = (data ?? []) as ServerRecord[]
            for (const r of page) this.apply(r)
            if (page.length) this.cursor = page[page.length - 1].seq
            if (page.length < PAGE) break
          }
        } while (this.again)
        this.error = null
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
      } finally {
        this.pulling = null
        this.emit()
      }
    })()
    return this.pulling
  }

  private apply(r: ServerRecord) {
    const map = this.maps[r.table_name] as Map<string, unknown> | undefined
    if (!map) return
    if (r.deleted) map.delete(r.id)
    else map.set(r.id, r.data)
  }

  // ---- writes (optimistic, then sent to the server) ----

  async save<T extends TableName>(table: T, row: TableMap[T]) {
    const id = rowId(table, row)
    ;(this.maps[table] as Map<string, TableMap[T]>).set(id, row)
    this.emit()
    await this.send([{ table, id, data: row as unknown as Record<string, unknown>, deleted: false }])
  }

  async saveMany<T extends TableName>(table: T, rows: TableMap[T][]) {
    const map = this.maps[table] as Map<string, TableMap[T]>
    const recs = rows.map((row) => {
      const id = rowId(table, row)
      map.set(id, row)
      return { table, id, data: row as unknown as Record<string, unknown>, deleted: false }
    })
    this.emit()
    for (let i = 0; i < recs.length; i += 500) await this.send(recs.slice(i, i + 500))
  }

  async removeMany(table: TableName, ids: string[]) {
    if (!ids.length) return
    ids.forEach((id) => this.maps[table].delete(id))
    this.emit()
    const recs = ids.map((id) => ({ table, id, data: {}, deleted: true }))
    for (let i = 0; i < recs.length; i += 500) await this.send(recs.slice(i, i + 500))
  }

  async remove(table: TableName, id: string) {
    this.maps[table].delete(id)
    this.emit()
    await this.send([{ table, id, data: {}, deleted: true }])
  }

  private async send(
    recs: { table: TableName; id: string; data: Record<string, unknown>; deleted: boolean }[],
  ) {
    if (this.local) return
    const userId = this.userId ?? (await this.client.auth.getSession()).data.session?.user.id
    if (!userId) throw new Error('Not signed in')
    const { error } = await this.client.from('records').upsert(
      recs.map((r) => ({
        user_id: userId,
        table_name: r.table,
        id: r.id,
        data: r.data,
        deleted: r.deleted,
      })),
      { onConflict: 'user_id,table_name,id' },
    )
    if (error) {
      await this.pull() // roll the optimistic change back to server truth
      throw error
    }
  }
}

export const store = new Store()

