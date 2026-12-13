/**
 * Seeded, reproducible random numbers. sfc32 core (fast, passes PractRand to large sizes),
 * seeded through splitmix32 so that (seed, stream) pairs give independent-looking streams.
 *
 * Common random numbers: every path p of a run uses stream `p` of the run seed, so two
 * portfolios / strategies / corpus levels evaluated with the same seed see the same markets.
 */

function splitmix32(a: number): () => number {
  return () => {
    a |= 0
    a = (a + 0x9e3779b9) | 0
    let t = a ^ (a >>> 16)
    t = Math.imul(t, 0x21f0aaad)
    t = t ^ (t >>> 15)
    t = Math.imul(t, 0x735a2d97)
    return (t ^ (t >>> 15)) >>> 0
  }
}

export class Rng {
  private a: number
  private b: number
  private c: number
  private d: number
  private spare: number
  private hasSpare: boolean

  constructor(seed: number, stream = 0) {
    const sm = splitmix32((seed * 0x85ebca6b) ^ Math.imul(stream + 1, 0xc2b2ae35))
    this.a = sm()
    this.b = sm()
    this.c = sm()
    this.d = sm()
    this.spare = 0
    this.hasSpare = false
    for (let i = 0; i < 12; i++) this.nextU32()
  }

  nextU32(): number {
    let a = this.a, b = this.b, c = this.c, d = this.d
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    this.a = a; this.b = b; this.c = c; this.d = d
    return t >>> 0
  }

  /** Uniform on (0,1), never exactly 0. */
  uniform(): number {
    return (this.nextU32() + 0.5) / 4294967296
  }

  int(n: number): number {
    return Math.floor(this.uniform() * n)
  }

  normal(): number {
    if (this.hasSpare) {
      this.hasSpare = false
      return this.spare
    }
    const u = this.uniform()
    const v = this.uniform()
    const r = Math.sqrt(-2 * Math.log(u))
    const th = 2 * Math.PI * v
    this.spare = r * Math.sin(th)
    this.hasSpare = true
    return r * Math.cos(th)
  }

  /** Chi-square with integer degrees of freedom. */
  chi2(df: number): number {
    let s = 0
    for (let i = 0; i < df; i++) {
      const z = this.normal()
      s += z * z
    }
    return s
  }
}

/** Cholesky factor (lower) of a symmetric matrix; nudges the diagonal if not positive-definite. */
export function cholesky(m: number[][]): number[][] {
  const n = m.length
  for (let attempt = 0; attempt < 8; attempt++) {
    const jitter = attempt === 0 ? 0 : 1e-6 * Math.pow(10, attempt)
    const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0))
    let ok = true
    for (let i = 0; i < n && ok; i++) {
      for (let j = 0; j <= i; j++) {
        let s = m[i][j] + (i === j ? jitter : 0)
        for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]
        if (i === j) {
          if (s <= 0) { ok = false; break }
          L[i][i] = Math.sqrt(s)
        } else L[i][j] = s / L[j][j]
      }
    }
    if (ok) return L
  }
  throw new Error('Correlation matrix is not positive semi-definite')
}

/** Wilson score interval for a binomial proportion. */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1]
  const p = successes / n
  const denom = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length
  if (n === 0) return NaN
  const pos = (n - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

export function sortedCopy(a: ArrayLike<number>): Float64Array {
  const s = Float64Array.from(a as ArrayLike<number>)
  s.sort()
  return s
}
