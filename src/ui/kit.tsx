import { useEffect, useState, type ReactNode } from 'react'
import { inr, parseInr, pct } from '../engine/format.ts'
import { usePlan } from '../state.tsx'

export function Stat({ label, value, sub, accent, xl, title }: { label: ReactNode; value: ReactNode; sub?: ReactNode; accent?: boolean; xl?: boolean; title?: string }) {
  return (
    <div className={`stat${accent ? ' accent' : ''}`} title={title}>
      <div className="label">{label}</div>
      <div className={`value${xl ? ' xl' : ''}`}>{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  )
}

export function Block({ id, eyebrow, title, intro, children, tools }: { id?: string; eyebrow?: string; title: ReactNode; intro?: ReactNode; children: ReactNode; tools?: ReactNode }) {
  return (
    <section className="block" id={id}>
      <header>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <h2>{title}</h2>
          {tools}
        </div>
        {intro && <div style={{ marginTop: 8 }}>{typeof intro === 'string' ? <p>{intro}</p> : intro}</div>}
      </header>
      {children}
    </section>
  )
}

export function PageHead({ n, title, lede }: { n: string; title: string; lede?: ReactNode }) {
  return (
    <header style={{ marginBottom: 8 }}>
      <div className="eyebrow">{n}</div>
      <h1 style={{ fontSize: 'clamp(32px,4.5vw,46px)' }}>{title}</h1>
      {lede && <p className="lede" style={{ marginTop: 12 }}>{lede}</p>}
    </header>
  )
}

export function Note({ kind, children }: { kind?: 'warn' | 'bad' | 'good'; children: ReactNode }) {
  return <div className={`note ${kind ?? ''}`}>{children}</div>
}

export function Badge({ kind, children, title }: { kind?: 'good' | 'warn' | 'bad' | 'info'; children: ReactNode; title?: string }) {
  return <span className={`badge ${kind ?? ''}`} title={title}>{children}</span>
}

export function Progress({ value }: { value: number }) {
  return <div className="progress"><div style={{ width: `${Math.round(value * 100)}%` }} /></div>
}

/** INR input that accepts "42.5 Cr", "10 L", "1,25,00,000". */
export function InrField({ label, value, onChange, unit = 'cr', hint, min = 0 }: { label: ReactNode; value: number; onChange: (v: number) => void; unit?: 'cr' | 'l' | 'rs'; hint?: ReactNode; min?: number }) {
  const fmt = (v: number) => (unit === 'cr' ? `${+(v / 1e7).toFixed(2)} Cr` : unit === 'l' ? `${+(v / 1e5).toFixed(2)} L` : String(Math.round(v)))
  const [text, setText] = useState(fmt(value))
  const [focus, setFocus] = useState(false)
  useEffect(() => { if (!focus) setText(fmt(value)) }, [value, focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const v = parseInr(text, unit)
    if (v !== null && v >= min) onChange(v)
    else setText(fmt(value))
  }
  return (
    <label className="field">
      <span>{label}</span>
      <input type="text" inputMode="decimal" value={text} onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); commit() }} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function NumField({ label, value, onChange, step = 1, min, max, suffix, hint }: { label: ReactNode; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; hint?: ReactNode }) {
  const [text, setText] = useState(String(value))
  const [focus, setFocus] = useState(false)
  useEffect(() => { if (!focus) setText(String(value)) }, [value, focus])
  const commit = () => {
    let v = parseFloat(text)
    if (!Number.isFinite(v)) { setText(String(value)); return }
    if (min !== undefined) v = Math.max(min, v)
    if (max !== undefined) v = Math.min(max, v)
    onChange(v)
  }
  return (
    <label className="field">
      <span>{label}{suffix ? ` (${suffix})` : ''}</span>
      <input type="number" step={step} min={min} max={max} value={text} onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); commit() }} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

/** Percent input stored as a decimal. */
export function PctField({ label, value, onChange, step = 0.1, min, max, hint }: { label: ReactNode; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; hint?: ReactNode }) {
  return <NumField label={label} suffix="%" value={+(value * 100).toFixed(4)} step={step} min={min} max={max} hint={hint} onChange={(v) => onChange(v / 100)} />
}

export function Slider({ label, value, min, max, step, onChange, format }: { label: ReactNode; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <label className="field">
      <span style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><strong style={{ color: 'var(--ink)' }}>{format(v)}</strong></span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(+e.target.value)} onMouseUp={() => onChange(v)} onTouchEnd={() => onChange(v)} onKeyUp={() => onChange(v)} />
    </label>
  )
}

export function Select<T extends string>({ label, value, options, onChange, hint }: { label: ReactNode; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => <button key={String(o.value)} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} type="button">{o.label}</button>)}
    </div>
  )
}

export function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (b: boolean) => void; children: ReactNode }) {
  return <label className="toggle"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {children}</label>
}

/** Run button + progress + stale marker for an on-demand job. */
export function RunBar({ job, label, cost }: { job: { running: boolean; progress: number; msg?: string; stale: boolean; data: unknown; error: string | null; run: () => void }; label: string; cost?: string }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0 14px' }}>
      <button className="btn primary" onClick={job.run} disabled={job.running}>{job.running ? 'Running…' : job.data ? (job.stale ? `Re-run ${label.toLowerCase()}` : `Re-run`) : label}</button>
      {job.running && <><Progress value={job.progress} /><small>{job.msg}</small></>}
      {!job.running && job.stale && <Badge kind="warn">Stale — assumptions changed since this ran</Badge>}
      {!job.running && !job.data && cost && <small>{cost}</small>}
      {job.error && <Badge kind="bad">{job.error}</Badge>}
    </div>
  )
}

/** Value in today's money or nominal, following the global toggle. */
export function useMoney() {
  const { plan } = usePlan()
  return { real: plan.realView, tag: plan.realView ? "today's money" : 'nominal ₹' }
}

export function ProbCell({ p, ci }: { p: number; ci?: [number, number] }) {
  return <span title={ci ? `95% CI ${pct(ci[0])} – ${pct(ci[1])}` : undefined}>{pct(p)}</span>
}

export const money = inr

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function download(name: string, text: string, type = 'text/csv') {
  const blob = new Blob([text], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : String(c))).join(',')).join('\n')
}
