/** Indian number formatting: lakh / crore grouping and short forms. */

export const LAKH = 1e5
export const CRORE = 1e7

/** ₹1,25,00,000 — full Indian digit grouping. */
export function inrFull(x: number): string {
  if (!Number.isFinite(x)) return '—'
  const neg = x < 0
  const s = Math.round(Math.abs(x)).toString()
  let out: string
  if (s.length <= 3) out = s
  else {
    const last3 = s.slice(-3)
    let rest = s.slice(0, -3)
    const parts: string[] = []
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2))
      rest = rest.slice(0, -2)
    }
    if (rest) parts.unshift(rest)
    out = parts.join(',') + ',' + last3
  }
  return (neg ? '−₹' : '₹') + out
}

/** ₹42.5 Cr, ₹10.0 L, ₹45,000 — compact form. */
export function inr(x: number, digits?: number): string {
  if (!Number.isFinite(x)) return '—'
  const neg = x < 0
  const a = Math.abs(x)
  const sign = neg ? '−' : ''
  if (a >= CRORE) {
    const v = a / CRORE
    const d = digits ?? (v >= 100 ? 0 : v >= 10 ? 1 : 2)
    return `${sign}₹${v >= 1000 ? Number(v.toFixed(d)).toLocaleString('en-IN', { maximumFractionDigits: d }) : v.toFixed(d)} Cr`
  }
  if (a >= LAKH) {
    const v = a / LAKH
    const d = digits ?? (v >= 10 ? 1 : 2)
    return `${sign}₹${v.toFixed(d)} L`
  }
  return sign + inrFull(a)
}

export const cr = (x: number) => inr(x)
export const perMonth = (x: number) => `${inr(x)}/month`
export const perYear = (x: number) => `${inr(x)}/year`

export function pct(x: number, digits = 1): string {
  if (!Number.isFinite(x)) return '—'
  return `${(x * 100).toFixed(digits)}%`
}

/** Probability, clamped for display: never shows 100.0% for a finite sample unless every path passed. */
export function prob(x: number, digits = 1): string {
  if (!Number.isFinite(x)) return '—'
  return `${(x * 100).toFixed(digits)}%`
}

export function num(x: number, digits = 0): string {
  if (!Number.isFinite(x)) return '—'
  return x.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

/** Parses user input like "42.5 Cr", "10L", "1,25,00,000", "35" (assumed unit). */
export function parseInr(text: string, defaultUnit: 'cr' | 'l' | 'rs' = 'rs'): number | null {
  const t = text.trim().toLowerCase().replace(/[₹,\s]/g, '')
  const m = t.match(/^(-?[0-9]*\.?[0-9]+)(cr|crore|crores|l|lakh|lakhs|lac|k)?$/)
  if (!m) return null
  const v = parseFloat(m[1])
  const unit = m[2] ?? defaultUnit
  if (unit.startsWith('cr')) return v * CRORE
  if (unit === 'l' || unit.startsWith('la')) return v * LAKH
  if (unit === 'k') return v * 1e3
  return v
}
