import { useState, type ReactNode } from 'react'
import { argb } from './calc'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  )
}

export function Dot({ color }: { color: number | null | undefined }) {
  return <span className="dot" style={{ background: argb(color) }} />
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label>{label}</label>
      {children}
    </div>
  )
}

/** Runs an async action, tracks busy state and shows the error. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export const COLORS = [
  -15414114, -14575885, -16537100, -10453621, -769226, -1086464, -2937041, -6543440, -10011977,
  -16121,
]

export function ColorPicker({ value, onChange }: { value: number; onChange: (c: number) => void }) {
  return (
    <div className="row wrap">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          style={{
            width: 28, height: 28, borderRadius: '50%', background: argb(c), padding: 0,
            border: c === value ? '3px solid #fff' : '3px solid transparent',
          }}
        />
      ))}
    </div>
  )
}

export function dateInput(ms: number | null | undefined): string {
  if (ms == null) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export const fromDateInput = (s: string): number | null => (s ? new Date(s).getTime() : null)

/** Copy text, falling back to the older copy command when the browser blocks the Clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { ok = false }
    ta.remove()
    return ok
  }
}
