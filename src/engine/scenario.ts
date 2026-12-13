/**
 * Market scenario generators. Each produces, for one path, monthly simple returns for every asset
 * class (gross index total returns, nominal INR) and monthly CPI inflation.
 *
 *  gaussian   correlated lognormal, constant correlations
 *  studentT   multivariate Student-t shocks (ν configurable) — fat tails and joint crashes
 *  regime     three-state Markov (bull / normal / bear); bear has negative drift, 1.6× volatility
 *             and crisis correlations — produces volatility clustering and long bad stretches
 *  bootstrap  historical block bootstrap of imported annual data (blocks of whole years)
 *  replay     historical sequence replay: path p starts in the p-th year of the data
 *
 * All paths draw their long-run expected returns once (parameter uncertainty), separately from
 * month-to-month volatility. Inflation is an AR(1) process with its own uncertain mean, correlated
 * with equity shocks in the short run and passed through into nominal returns in the long run.
 */
import { ASSETS, K, type CMA } from './assets.ts'
import { Rng, cholesky } from './rng.ts'

export type ScenarioModel = 'gaussian' | 'studentT' | 'regime' | 'bootstrap' | 'replay'

export interface HistoryRow {
  year: number
  inLarge?: number
  inMidSmall?: number
  intlEq?: number
  gold?: number
  debt?: number
  cash?: number
  cpi?: number
}

export interface ScenarioConfig {
  model: ScenarioModel
  cma: CMA
  months: number
  tDf: number
  blockYears: number
  history: HistoryRow[]
  /** Subtracted from historical equity returns in bootstrap/replay (valuation adjustment). */
  historyEquityHaircut: number
  /** Turn off parameter uncertainty (for validation). */
  noParamUncertainty?: boolean
  /** Deterministic mode: zero volatility (for validation / closed-form checks). */
  deterministic?: boolean
}

export interface PathMarket {
  r: Float64Array // months × K, simple monthly returns
  infl: Float64Array // months, simple monthly CPI inflation
}

const EQ = [0, 1, 2] // indices of equity assets in ASSETS
const BONDS = [4, 5]
const GOLD = 3

export class ScenarioGen {
  cfg: ScenarioConfig
  L: number[][]
  Lc: number[][]
  vol: number[]
  regime: { P: number[][]; pi: number[]; off: number[]; mult: number[][] }

  constructor(cfg: ScenarioConfig) {
    this.cfg = cfg
    this.L = cholesky(cfg.cma.corr)
    this.Lc = cholesky(cfg.cma.crisisCorr)
    this.vol = ASSETS.map((a) => cfg.cma.assets[a].vol)
    this.regime = calibrateRegime(this.vol)
    if ((cfg.model === 'bootstrap' || cfg.model === 'replay') && cfg.history.length < 3)
      throw new Error('Historical models need imported annual data (at least 3 years). Import a verified dataset in Methodology & Sources.')
  }

  /** Number of distinct paths a model can produce (replay is limited by the data). */
  maxPaths(): number {
    return this.cfg.model === 'replay' ? this.cfg.history.length : Infinity
  }

  generate(seed: number, path: number, out: PathMarket): void {
    const { cfg } = this
    const T = cfg.months
    const rng = new Rng(seed, path)
    const u = cfg.cma.uncertainty
    const pu = cfg.noParamUncertainty || cfg.deterministic ? 0 : 1
    const dE = pu * u.equity * rng.normal()
    const dB = pu * u.bonds * rng.normal()
    const dG = pu * u.gold * rng.normal()
    const dI = pu * u.inflation * rng.normal()
    const pt = cfg.cma.inflationPassThrough
    const inf = cfg.cma.inflation
    const muInfl = inf.mean + dI
    // monthly log means
    const mu = new Float64Array(K)
    const muLate = new Float64Array(K)
    for (let k = 0; k < K; k++) {
      const a = cfg.cma.assets[ASSETS[k]]
      let g = a.ret
      if (k <= 1) g += dE + pt.equity * dI
      else if (k === 2) g += 0.7 * dE + pt.equity * dI
      else if (k === GOLD) g += dG + pt.gold * dI
      else g += dB + pt.bonds * dI
      muLate[k] = Math.log(1 + g) / 12
      const hc = k <= 2 ? cfg.cma.valuationHaircut.amount : 0
      mu[k] = Math.log(1 + g - hc) / 12
    }
    const haircutMonths = cfg.cma.valuationHaircut.years * 12
    const sd = this.vol.map((v) => (cfg.deterministic ? 0 : v / Math.sqrt(12)))
    const phi = inf.persistence
    const innov = cfg.deterministic ? 0 : inf.sd * Math.sqrt(1 - phi * phi)
    const rho = inf.equityShockCorr
    let x = muInfl // annualised inflation rate state

    if (cfg.model === 'bootstrap' || cfg.model === 'replay') {
      this.historical(rng, path, out, mu, sd, muInfl)
      return
    }

    const z = new Float64Array(K)
    const e = new Float64Array(K)
    let state = 1
    if (cfg.model === 'regime') {
      const v = rng.uniform()
      state = v < this.regime.pi[0] ? 0 : v < this.regime.pi[0] + this.regime.pi[1] ? 1 : 2
    }
    for (let t = 0; t < T; t++) {
      for (let k = 0; k < K; k++) e[k] = rng.normal()
      let scale = 1
      if (cfg.model === 'studentT') scale = Math.sqrt((cfg.tDf - 2) / rng.chi2(cfg.tDf))
      const L = cfg.model === 'regime' && state === 2 ? this.Lc : this.L
      for (let i = 0; i < K; i++) {
        let s = 0
        const Li = L[i]
        for (let j = 0; j <= i; j++) s += Li[j] * e[j]
        z[i] = s * scale
      }
      const m = t < haircutMonths ? mu : muLate
      for (let k = 0; k < K; k++) {
        let lr = m[k] + sd[k] * z[k]
        if (cfg.model === 'regime') {
          lr = m[k] + this.regime.off[state] * (k <= 2 ? this.vol[k] / this.vol[0] : 0) + sd[k] * this.regime.mult[state][k] * z[k]
        }
        out.r[t * K + k] = Math.exp(lr) - 1
      }
      // inflation
      const eps = rho * z[0] + Math.sqrt(1 - rho * rho) * rng.normal()
      x = muInfl + phi * (x - muInfl) + innov * eps
      if (x < -0.05) x = -0.05
      out.infl[t] = Math.pow(1 + x, 1 / 12) - 1
      if (cfg.model === 'regime') {
        const v = rng.uniform()
        const row = this.regime.P[state]
        state = v < row[0] ? 0 : v < row[0] + row[1] ? 1 : 2
      }
    }
  }

  private historical(rng: Rng, path: number, out: PathMarket, mu: Float64Array, sd: number[], muInfl: number) {
    const { cfg } = this
    const H = cfg.history
    const n = H.length
    const T = cfg.months
    const years = Math.ceil(T / 12)
    const seq: number[] = []
    if (cfg.model === 'replay') {
      for (let y = 0; y < years; y++) seq.push((path + y) % n)
    } else {
      const B = Math.max(1, Math.round(cfg.blockYears))
      while (seq.length < years) {
        const s = rng.int(n)
        for (let b = 0; b < B && seq.length < years; b++) seq.push((s + b) % n)
      }
    }
    let x = muInfl
    const phi = cfg.cma.inflation.persistence
    const innov = cfg.cma.inflation.sd * Math.sqrt(1 - phi * phi)
    for (let t = 0; t < T; t++) {
      const row = H[seq[Math.floor(t / 12)]]
      for (let k = 0; k < K; k++) {
        const v = row[ASSETS[k] as keyof HistoryRow] as number | undefined
        if (v === undefined || v === null || !Number.isFinite(v)) {
          // gap in the data: fill from the forward-looking model (flagged in the UI)
          out.r[t * K + k] = Math.exp(mu[k] + sd[k] * rng.normal()) - 1
        } else {
          const adj = EQ.includes(k) ? v - cfg.historyEquityHaircut : v
          out.r[t * K + k] = Math.pow(1 + Math.max(adj, -0.99), 1 / 12) - 1
        }
      }
      if (row.cpi !== undefined && Number.isFinite(row.cpi)) out.infl[t] = Math.pow(1 + row.cpi, 1 / 12) - 1
      else {
        x = muInfl + phi * (x - muInfl) + innov * rng.normal()
        out.infl[t] = Math.pow(1 + Math.max(x, -0.05), 1 / 12) - 1
      }
    }
  }
}

/**
 * Regime model calibration. Transition matrix gives average durations of ~33 months (bull),
 * ~25 months (normal) and ~12 months (bear). Equity drift offsets (annual, log) are +6% bull,
 * −30% bear, and the normal-state offset is solved so the stationary mean equals the CMA mean.
 * Volatility multipliers are rescaled so the unconditional monthly variance matches the CMA.
 */
export function calibrateRegime(vol: number[]) {
  const P = [
    [0.97, 0.025, 0.005],
    [0.02, 0.96, 0.02],
    [0.01, 0.07, 0.92],
  ]
  // stationary distribution by power iteration
  let pi = [1 / 3, 1 / 3, 1 / 3]
  for (let it = 0; it < 2000; it++) {
    const nx = [0, 0, 0]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) nx[j] += pi[i] * P[i][j]
    pi = nx
  }
  const offA = [0.06, 0, -0.3]
  offA[1] = -(pi[0] * offA[0] + pi[2] * offA[2]) / pi[1]
  const off = offA.map((o) => o / 12)
  const baseMult = [0.8, 1.0, 1.6]
  const mult: number[][] = [[], [], []]
  for (let k = 0; k < vol.length; k++) {
    const s2 = (vol[k] * vol[k]) / 12
    const isEq = k <= 2
    if (!isEq) {
      for (let s = 0; s < 3; s++) mult[s][k] = 1
      continue
    }
    const rel = vol[k] / vol[0]
    let driftVar = 0
    for (let s = 0; s < 3; s++) driftVar += pi[s] * (off[s] * rel) * (off[s] * rel)
    const target = Math.max(s2 - driftVar, s2 * 0.5)
    let m2 = 0
    for (let s = 0; s < 3; s++) m2 += pi[s] * baseMult[s] * baseMult[s]
    const c = Math.sqrt(target / (s2 * m2))
    for (let s = 0; s < 3; s++) mult[s][k] = c * baseMult[s]
  }
  return { P, pi, off, mult }
}

// ---------------------------------------------------------------- stress overlays

export interface EquityPhase { months: number; totalReturn: number }

export interface StressSpec {
  id: string
  label: string
  description: string
  /** Deterministic equity path for the first months (crash, then recovery). */
  equityPhases?: EquityPhase[]
  /** Recover to the pre-crash level over this many months after the phases (0 = no forced recovery). */
  recoveryMonths?: number
  /** Shift equity returns in a window so the window compounds at `annual` (noise preserved). */
  equityWindow?: { from: number; months: number; annual: number }
  inflationFixed?: { from: number; months: number; annual: number }
  bondAdd?: { from: number; months: number; annual: number }
  taxShock?: { fromMonth: number; severity: number }
  managerFailure?: { months: number; annualShortfall: number }
  oneTimes?: { label: string; age: number; amountToday: number }[]
  extraMonthly?: { label: string; fromAge: number; toAge: number; monthlyToday: number }[]
}

const DEPTH = [1, 1.25, 0.5] // relative crash depth (in log terms) for large, mid/small, international

export function applyStress(s: StressSpec, m: PathMarket, months: number) {
  if (s.equityPhases) {
    let t = 0
    let cum = 0 // log level of large-cap relative to start
    for (const ph of s.equityPhases) {
      const lm = Math.log(1 + ph.totalReturn) / ph.months
      for (let i = 0; i < ph.months && t < months; i++, t++) {
        for (const k of EQ) m.r[t * K + k] = Math.exp(lm * DEPTH[k]) - 1
        cum += lm
      }
    }
    if (s.recoveryMonths && cum < 0) {
      const lm = -cum / s.recoveryMonths
      for (let i = 0; i < s.recoveryMonths && t < months; i++, t++) {
        for (const k of EQ) m.r[t * K + k] = Math.exp(lm * DEPTH[k]) - 1
      }
    }
  }
  if (s.equityWindow) {
    const { from, annual } = s.equityWindow
    const n = Math.min(s.equityWindow.months, months - from)
    for (const k of EQ) {
      let sum = 0
      for (let t = from; t < from + n; t++) sum += Math.log(1 + m.r[t * K + k])
      const shift = Math.log(1 + annual) / 12 - sum / n
      for (let t = from; t < from + n; t++) m.r[t * K + k] = Math.exp(Math.log(1 + m.r[t * K + k]) + shift) - 1
    }
  }
  if (s.inflationFixed) {
    const { from, months: n, annual } = s.inflationFixed
    const mi = Math.pow(1 + annual, 1 / 12) - 1
    for (let t = from; t < Math.min(months, from + n); t++) m.infl[t] = mi
  }
  if (s.bondAdd) {
    const { from, months: n, annual } = s.bondAdd
    for (let t = from; t < Math.min(months, from + n); t++) for (const k of BONDS) m.r[t * K + k] += annual / 12
  }
}
