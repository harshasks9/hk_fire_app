/**
 * Analyses built on the path simulator. All of them use common random numbers: path p of a run is
 * generated from (seed, p) whatever the portfolio, strategy or corpus being evaluated.
 */
import { FUND_BY_ID } from './funds.ts'
import { ScenarioGen, applyStress, type PathMarket, type StressSpec } from './scenario.ts'
import { K } from './assets.ts'
import { Simulator, preparePath, type SimInput, type SimResult, type StrategyCfg } from './sim.ts'
import { taxShock } from './tax.ts'
import { timeline, targetToday, type Holding, type Plan } from './profile.ts'
import { quantile, sortedCopy, wilson } from './rng.ts'

export const CONFIDENCES = [0.8, 0.9, 0.95, 0.975, 0.99]
export const PCTS = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99]

export interface RunOpts {
  portfolio?: Holding[]
  liquidityFundId?: string | null
  reserveMonths?: number | null
  strategy?: StrategyCfg
  stress?: StressSpec | null
  months?: number
  seed?: number
  /** Retirement delayed by this many months (shorter horizon, later start age). */
  delayMonths?: number
  targetScale?: number
  model?: Plan['model']
  cma?: Plan['cma']
}

export function buildInput(plan: Plan, o: RunOpts = {}): SimInput {
  const tl = timeline(plan)
  const delay = o.delayMonths ?? 0
  const portfolio = o.portfolio ?? plan.portfolio
  const funds = portfolio.map((h) => {
    const f = FUND_BY_ID[h.fundId]
    if (!f) throw new Error(`Unknown fund ${h.fundId}`)
    const ov = plan.fundOverrides?.[h.fundId]
    return ov ? { ...f, ...ov } : f
  })
  const wsum = portfolio.reduce((s, h) => s + h.weight, 0)
  const weights = portfolio.map((h) => h.weight / (wsum || 1))
  const liqId = o.liquidityFundId !== undefined ? o.liquidityFundId : plan.liquidityFundId
  const liquidityIndex = liqId ? portfolio.findIndex((h) => h.fundId === liqId) : -1
  const stress = o.stress ?? null
  const preFactor = tl.preFactor * Math.pow(1 + plan.preRetInflation, delay / 12)
  const startAge = tl.startAge + delay / 12
  const months = o.months ?? Math.max(12, Math.round((plan.horizonAge - startAge) * 12))
  let managerFailure: SimInput['managerFailure'] = null
  if (stress?.managerFailure) {
    // the largest active fund by weight
    let best = -1, bw = -1
    funds.forEach((f, i) => { if (f.active && weights[i] > bw) { bw = weights[i]; best = i } })
    if (best >= 0) managerFailure = { fundIndex: best, months: stress.managerFailure.months, annual: stress.managerFailure.annualShortfall }
  }
  const rules = { ...plan.rules, residency: plan.residency }
  return {
    months,
    startAge,
    preFactor,
    targetToday: targetToday(plan, tl) * (o.targetScale ?? 1),
    categories: plan.categories,
    incomes: plan.incomes,
    oneTimes: [...plan.oneTimes, ...(stress?.oneTimes ?? [])],
    otherIncomeToday: plan.otherIncomeToday,
    funds,
    weights,
    liquidityIndex,
    reserveMonths: o.reserveMonths !== undefined ? o.reserveMonths : plan.reserveMonths,
    strategy: o.strategy ?? plan.strategy,
    rules,
    shockRules: stress?.taxShock ? taxShock(rules, stress.taxShock.severity) : null,
    shockFromMonth: stress?.taxShock?.fromMonth ?? 0,
    basisFraction: plan.basisFraction,
    basisHeldMonths: plan.basisHeldMonths,
    existingLots: null,
    bom: plan.bom,
    managerFailure,
    extraMonthly: stress?.extraMonthly ?? [],
  }
}

export function makeGen(plan: Plan, months: number, o: RunOpts = {}): ScenarioGen {
  return new ScenarioGen({
    model: o.model ?? plan.model,
    cma: o.cma ?? plan.cma,
    months,
    tDf: plan.tDf,
    blockYears: plan.blockYears,
    history: historyStore.rows,
    historyEquityHaircut: plan.historyEquityHaircut,
  })
}

/** Imported, user-verified annual history (set by the UI / worker). */
export const historyStore: { rows: import('./scenario.ts').HistoryRow[]; label: string } = { rows: [], label: '' }

export function newMarket(months: number): PathMarket {
  return { r: new Float64Array(months * K), infl: new Float64Array(months) }
}

type Progress = (done: number, total: number) => void

// --------------------------------------------------------------------------- raw per-path runs (parallelisable)
//
// Every analysis is split into a RAW step over a path range [p0, p1) — which a Web Worker can run —
// and a FINALISE step over the concatenated raw arrays. Path p always uses stream (seed, p), so the
// split does not change the result: N paths on 1 worker ≡ N paths on 8 workers.

export interface RawSingle {
  kind: 'single'
  n: number
  years: number
  full: Uint8Array
  depleted: Uint8Array
  depMonth: Float64Array
  termRealToday: Float64Array
  termPTToday: Float64Array
  termNom: Float64Array
  termRatio: Float64Array // terminal real (Jan-29 rupees) / corpus
  dd: Float64Array
  rec: Float64Array
  minRealToday: Float64Array
  minRatio: Float64Array
  avgRatio: Float64Array
  taxRatio: Float64Array // lifetime tax on withdrawals / gross withdrawals (rebalancing tax excluded)
  realYear: Float32Array // n × (years+1)
  nomYear: Float32Array
  sums: Float64Array // tax, taxW, rebal, taxToday, gross, net, netToday, prin, gain, cost, fyG, fyN, fyT
}

export function rawSingle(plan: Plan, corpus: number, o: RunOpts, p0: number, p1: number): RawSingle {
  const inp = buildInput(plan, o)
  const T = inp.months
  const gen = makeGen(plan, T, o)
  p1 = Math.min(p1, gen.maxPaths())
  const n = Math.max(0, p1 - p0)
  const seed = o.seed ?? plan.seed
  const sim = new Simulator(inp)
  const mkt = newMarket(T)
  const years = Math.ceil(T / 12)
  const Y = years + 1
  const R: RawSingle = {
    kind: 'single', n, years,
    full: new Uint8Array(n), depleted: new Uint8Array(n), depMonth: new Float64Array(n),
    termRealToday: new Float64Array(n), termPTToday: new Float64Array(n), termNom: new Float64Array(n), termRatio: new Float64Array(n),
    dd: new Float64Array(n), rec: new Float64Array(n), minRealToday: new Float64Array(n), minRatio: new Float64Array(n), avgRatio: new Float64Array(n), taxRatio: new Float64Array(n),
    realYear: new Float32Array(n * Y), nomYear: new Float32Array(n * Y), sums: new Float64Array(13),
  }
  for (let i = 0; i < n; i++) {
    const p = p0 + i
    gen.generate(seed, p, mkt)
    if (o.stress) applyStress(o.stress, mkt, T)
    const prep = preparePath(inp, mkt, seed, p)
    const r = sim.run(prep, corpus, true)
    R.full[i] = r.fullSuccess ? 1 : 0
    R.depleted[i] = r.depleted ? 1 : 0
    R.depMonth[i] = r.depletionMonth
    R.termRealToday[i] = r.terminalRealToday
    R.termPTToday[i] = r.terminalPostTaxReal / inp.preFactor
    R.termNom[i] = r.terminalSigned
    R.termRatio[i] = r.terminalReal / corpus
    R.dd[i] = r.maxDrawdown
    R.rec[i] = r.longestRecovery
    R.minRealToday[i] = r.minReal / inp.preFactor
    R.minRatio[i] = r.minIncomeRatio
    R.avgRatio[i] = r.avgIncomeRatio
    R.taxRatio[i] = r.totalGross > 0 ? (r.totalTax - r.totalTaxRebal) / r.totalGross : 0
    R.realYear[i * Y] = corpus / inp.preFactor
    R.nomYear[i * Y] = corpus
    const s = r.series!
    for (let y = 0; y < s.length && y < years; y++) {
      R.realYear[i * Y + y + 1] = s[y].real / inp.preFactor
      R.nomYear[i * Y + y + 1] = s[y].value
    }
    const cpiT = prep.cpi[T]
    const S = R.sums
    S[0] += r.totalTax
    S[1] += r.totalTax - r.totalTaxRebal
    S[2] += r.totalTaxRebal
    S[3] += r.totalTax / Math.sqrt(cpiT) / inp.preFactor
    S[4] += r.totalGross
    S[5] += r.totalNet
    S[6] += r.totalNetReal / inp.preFactor
    S[7] += r.totalPrincipal
    S[8] += r.totalGains
    S[9] += r.totalCosts
    S[10] += r.firstYearGross
    S[11] += r.firstYearNet
    S[12] += r.firstYearTax
  }
  return R
}

function concatTyped<T extends Float64Array | Float32Array | Uint8Array>(parts: T[]): T {
  const len = parts.reduce((s, a) => s + a.length, 0)
  const C = parts[0].constructor as { new (n: number): T }
  const out = new C(len)
  let o = 0
  for (const a of parts) { out.set(a as never, o); o += a.length }
  return out
}

export function mergeRaw<T extends object>(parts: T[]): T {
  const out: Record<string, unknown> = { ...(parts[0] as Record<string, unknown>) }
  for (const k of Object.keys(out)) {
    const v = out[k]
    if (k === 'sums' || k === 'lim') {
      const s = new Float64Array((v as Float64Array).length)
      for (const p of parts) (p as Record<string, Float64Array>)[k].forEach((x, i) => (s[i] += x))
      out[k] = s
    } else if (k === 'per') {
      const arrs = (v as Float64Array[]).map((_, j) => concatTyped(parts.map((p) => (p as Record<string, Float64Array[]>)[k][j])))
      out[k] = arrs
    } else if (ArrayBuffer.isView(v)) {
      out[k] = concatTyped(parts.map((p) => (p as Record<string, Float64Array>)[k]))
    } else if (k === 'n') {
      out[k] = parts.reduce((s, p) => s + (p as { n: number }).n, 0)
    }
  }
  return out as T
}

// --------------------------------------------------------------------------- single-corpus analysis

export interface SingleStats {
  corpus: number
  paths: number
  probFull: number
  probFullCI: [number, number]
  probSurvive: number
  probPreserve: number
  probPreserveCI: [number, number]
  probDouble: number
  probLegacy: number
  terminalRealToday: number[] // PCTS
  terminalPostTaxToday: number[]
  terminalNominal: number[]
  medianTerminalRealCI: [number, number]
  depletionAgeMean: number | null
  depletionAgeMedian: number | null
  failByAge: { age: number; p: number }[]
  fan: { age: number; real: number[]; nominal: number[] }[] // [p5,p10,p25,p50,p75,p90,p95]
  worstDrawdown: { median: number; p95: number }
  longestRecovery: { median: number; p95: number }
  meanTotalTax: number
  meanTotalTaxToday: number
  meanRebalTax: number
  meanTotalGross: number
  meanTotalNet: number
  meanTotalNetToday: number
  effectiveTaxRate: number // median across paths of lifetime withdrawal tax / gross withdrawals
  initialGrossRate: number
  initialNetRate: number
  firstYear: { gross: number; net: number; tax: number }
  waterfall: { gross: number; principal: number; gains: number; tax: number; costs: number; net: number }
  minRealToday: { median: number; p5: number }
  legacyHistogram: { edges: number[]; counts: number[] }
  avgIncomeRatio: number
  minIncomeRatioP5: number
  startAge: number
  preFactor: number
  monthlyNeedJan: number
}

export function finaliseSingle(plan: Plan, corpus: number, o: RunOpts, R: RawSingle): SingleStats {
  const inp = buildInput(plan, o)
  const N = R.n
  const Y = R.years + 1
  let full = 0, surv = 0, pres = 0, dbl = 0, leg = 0
  const depAges: number[] = []
  const failCount = new Float64Array(Y)
  for (let i = 0; i < N; i++) {
    const L = R.termRatio[i]
    if (R.full[i]) { full++; if (L >= 1) pres++; if (L >= 2) dbl++; if (L >= plan.legacyMultiple) leg++ }
    if (!R.depleted[i]) surv++
    else {
      depAges.push(inp.startAge + R.depMonth[i] / 12)
      for (let y = Math.floor(R.depMonth[i] / 12); y < Y; y++) failCount[y]++
    }
  }
  const fanQ = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]
  const fan: SingleStats['fan'] = []
  const colR = new Float64Array(N), colN = new Float64Array(N)
  for (let y = 0; y < Y; y++) {
    for (let i = 0; i < N; i++) { colR[i] = R.realYear[i * Y + y]; colN[i] = R.nomYear[i * Y + y] }
    const sr = sortedCopy(colR), sn = sortedCopy(colN)
    fan.push({ age: inp.startAge + y, real: fanQ.map((q) => quantile(sr, q)), nominal: fanQ.map((q) => quantile(sn, q)) })
  }
  const sR = sortedCopy(R.termRealToday), sPT = sortedCopy(R.termPTToday), sN = sortedCopy(R.termNom)
  const z = 1.96
  const lo = Math.max(0, Math.floor(N / 2 - (z * Math.sqrt(N)) / 2)), hi = Math.min(N - 1, Math.ceil(N / 2 + (z * Math.sqrt(N)) / 2))
  depAges.sort((a, b) => a - b)
  const failByAge = Array.from({ length: Y }, (_, y) => ({ age: inp.startAge + y + 1, p: failCount[y] / N }))
  const top = Math.max(1, quantile(sR, 0.99))
  const bins = 24
  const edges = Array.from({ length: bins + 1 }, (_, i) => (top * i) / bins)
  const counts = new Array(bins).fill(0)
  for (let i = 0; i < N; i++) {
    const v = R.termRealToday[i]
    counts[v <= 0 ? 0 : Math.min(bins - 1, Math.floor((v / top) * bins))]++
  }
  const S = R.sums
  return {
    corpus,
    paths: N,
    probFull: full / N,
    probFullCI: wilson(full, N),
    probSurvive: surv / N,
    probPreserve: pres / N,
    probPreserveCI: wilson(pres, N),
    probDouble: dbl / N,
    probLegacy: leg / N,
    terminalRealToday: PCTS.map((q) => quantile(sR, q)),
    terminalPostTaxToday: PCTS.map((q) => quantile(sPT, q)),
    terminalNominal: PCTS.map((q) => quantile(sN, q)),
    medianTerminalRealCI: [sR[lo], sR[hi]],
    depletionAgeMean: depAges.length ? depAges.reduce((a, b) => a + b, 0) / depAges.length : null,
    depletionAgeMedian: depAges.length ? depAges[Math.floor(depAges.length / 2)] : null,
    failByAge,
    fan,
    worstDrawdown: { median: quantile(sortedCopy(R.dd), 0.5), p95: quantile(sortedCopy(R.dd), 0.95) },
    longestRecovery: { median: quantile(sortedCopy(R.rec), 0.5), p95: quantile(sortedCopy(R.rec), 0.95) },
    meanTotalTax: S[0] / N,
    meanTotalTaxToday: S[3] / N,
    meanRebalTax: S[2] / N,
    meanTotalGross: S[4] / N,
    meanTotalNet: S[5] / N,
    meanTotalNetToday: S[6] / N,
    effectiveTaxRate: quantile(sortedCopy(R.taxRatio), 0.5),
    initialGrossRate: S[10] / N / corpus,
    initialNetRate: S[11] / N / corpus,
    firstYear: { gross: S[10] / N, net: S[11] / N, tax: S[12] / N },
    waterfall: { gross: S[4] / N, principal: S[7] / N, gains: S[8] / N, tax: S[1] / N, costs: S[9] / N, net: S[5] / N },
    minRealToday: { median: quantile(sortedCopy(R.minRealToday), 0.5), p5: quantile(sortedCopy(R.minRealToday), 0.05) },
    legacyHistogram: { edges, counts },
    avgIncomeRatio: R.avgRatio.reduce((a, b) => a + b, 0) / N,
    minIncomeRatioP5: quantile(sortedCopy(R.minRatio), 0.05),
    startAge: inp.startAge,
    preFactor: inp.preFactor,
    monthlyNeedJan: inp.targetToday * inp.preFactor,
  }
}

export function analyseCorpus(plan: Plan, corpus: number, N: number, o: RunOpts = {}): SingleStats {
  return finaliseSingle(plan, corpus, o, rawSingle(plan, corpus, o, 0, N))
}

// --------------------------------------------------------------------------- required corpus (grid + per-path interpolation)

export interface ObjectiveReq {
  key: 'fi' | 'preserve' | 'legacy'
  label: string
  multiple: number
  atConfidence: { c: number; corpus: number; status: 'ok' | 'beyond' | 'infeasible' }[]
  limitProb: number // probability of meeting the legacy multiple as withdrawals → 0
}

export interface GridResult {
  paths: number
  grid: number[]
  objectives: ObjectiveReq[]
  curve: { corpus: number; fi: number; preserve: number; legacy: number }[]
  knee: number | null
  annualNeedJan: number
  preFactor: number
}

export interface RawGrid { kind: 'grid'; n: number; per: Float64Array[]; lim: Float64Array }

export function corpusGrid(annualNeed: number): number[] {
  const rates = [0.12, 0.08, 0.06, 0.05, 0.042, 0.035, 0.029, 0.024, 0.019, 0.014, 0.01, 0.007, 0.0045]
  return rates.map((r) => annualNeed / r)
}

/** h(C) = signed terminal real wealth − L × C. Success iff h ≥ 0. Interpolate the root per path. */
export function rootFromGrid(grid: number[], h: ArrayLike<number>): number {
  const n = grid.length
  if (h[0] >= 0) {
    const s = (h[1] - h[0]) / (grid[1] - grid[0])
    return s > 0 ? Math.max(0, grid[0] - h[0] / s) : grid[0]
  }
  for (let i = 1; i < n; i++) {
    if (h[i] >= 0) {
      const c0 = grid[i - 1], c1 = grid[i]
      return c0 + ((c1 - c0) * -h[i - 1]) / (h[i] - h[i - 1])
    }
  }
  const s = (h[n - 1] - h[n - 2]) / (grid[n - 1] - grid[n - 2])
  return s <= 1e-9 ? NaN : Infinity
}

export function rawGrid(plan: Plan, o: RunOpts, p0: number, p1: number): RawGrid {
  const inp = buildInput(plan, o)
  const T = inp.months
  const gen = makeGen(plan, T, o)
  p1 = Math.min(p1, gen.maxPaths())
  const n = Math.max(0, p1 - p0)
  const seed = o.seed ?? plan.seed
  const sim = new Simulator(inp)
  const mkt = newMarket(T)
  const grid = corpusGrid(12 * inp.targetToday * inp.preFactor)
  const G = grid.length
  const mults = [0, 1, plan.legacyMultiple]
  const per = mults.map(() => new Float64Array(n))
  const h = mults.map(() => new Float64Array(G))
  const lim = new Float64Array(3)
  for (let i = 0; i < n; i++) {
    const p = p0 + i
    gen.generate(seed, p, mkt)
    if (o.stress) applyStress(o.stress, mkt, T)
    const prep = preparePath(inp, mkt, seed, p)
    for (let g = 0; g < G; g++) {
      const r = sim.run(prep, grid[g], false)
      h[0][g] = r.terminalSigned
      h[1][g] = r.terminalReal - grid[g]
      h[2][g] = r.terminalReal - plan.legacyMultiple * grid[g]
    }
    for (let j = 0; j < 3; j++) per[j][i] = rootFromGrid(grid, h[j])
    // limiting case: no withdrawals, pre-tax, constant-mix
    let gr = 1
    for (let t = 0; t < T; t++) {
      let m = 0
      for (let f = 0; f < inp.funds.length; f++) m += inp.weights[f] * (1 + prep.fundR[f * T + t])
      gr *= m
    }
    const real = gr / prep.cpi[T]
    for (let j = 0; j < 3; j++) if (real >= mults[j]) lim[j]++
  }
  return { kind: 'grid', n, per, lim }
}

export function finaliseGrid(plan: Plan, o: RunOpts, R: RawGrid): GridResult {
  const inp = buildInput(plan, o)
  const N = R.n
  const grid = corpusGrid(12 * inp.targetToday * inp.preFactor)
  const G = grid.length
  const mults = [0, 1, plan.legacyMultiple]
  const labels = ['Financial independence', 'Wealth preservation', 'Generational wealth']
  const keys = ['fi', 'preserve', 'legacy'] as const
  const sorted = R.per.map((arr) => Float64Array.from(arr, (v) => (Number.isNaN(v) ? Infinity : v)).sort())
  const objectives: ObjectiveReq[] = sorted.map((s, j) => {
    const limitP = j === 0 ? 1 : R.lim[j] / N
    const atConfidence = CONFIDENCES.map((c) => {
      const v = s[Math.min(N - 1, Math.max(0, Math.ceil(c * N) - 1))]
      let status: 'ok' | 'beyond' | 'infeasible' = 'ok'
      if (!Number.isFinite(v)) status = c > limitP ? 'infeasible' : 'beyond'
      return { c, corpus: v, status }
    })
    return { key: keys[j], label: labels[j], multiple: mults[j], atConfidence, limitProb: limitP }
  })
  const lo = grid[0] * 0.6, hi = grid[G - 1]
  const cdf = (s: Float64Array, c: number) => {
    let a = 0, b = s.length
    while (a < b) { const m = (a + b) >> 1; if (s[m] <= c) a = m + 1; else b = m }
    return a / s.length
  }
  const curve: GridResult['curve'] = []
  const steps = 90
  for (let i = 0; i <= steps; i++) {
    const c = lo * Math.pow(hi / lo, i / steps)
    curve.push({ corpus: c, fi: cdf(sorted[0], c), preserve: cdf(sorted[1], c), legacy: cdf(sorted[2], c) })
  }
  let knee: number | null = null
  for (let i = 1; i < curve.length; i++) {
    const dC = (curve[i].corpus - curve[i - 1].corpus) / 1e7
    const slope = ((curve[i].fi - curve[i - 1].fi) * 100) / dC
    if (curve[i].fi >= 0.8 && slope < 0.25) { knee = curve[i].corpus; break }
  }
  return { paths: N, grid, objectives, curve, knee, annualNeedJan: 12 * inp.targetToday * inp.preFactor, preFactor: inp.preFactor }
}

export function solveCorpus(plan: Plan, N: number, o: RunOpts = {}): GridResult {
  return finaliseGrid(plan, o, rawGrid(plan, o, 0, N))
}

/** Required corpus (FI objective) at confidence c from a grid result. */
export function reqAt(g: GridResult, key: 'fi' | 'preserve' | 'legacy', c: number) {
  const ob = g.objectives.find((x) => x.key === key)!
  return ob.atConfidence.find((x) => Math.abs(x.c - c) < 1e-9) ?? ob.atConfidence[2]
}

// --------------------------------------------------------------------------- sustainable income at a corpus

export interface IncomeResult {
  corpus: number
  atConfidence: { c: number; monthlyToday: number }[]
}

export interface RawIncome { kind: 'income'; n: number; per: Float64Array[] }

const INCOME_SCALES = [0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.3, 1.55, 1.85, 2.2, 2.7, 3.4, 4.5]

export function rawIncome(plan: Plan, corpus: number, o: RunOpts, p0: number, p1: number): RawIncome {
  const inputs = INCOME_SCALES.map((s) => buildInput(plan, { ...o, targetScale: s }))
  const sims = inputs.map((inp) => new Simulator(inp))
  const T = inputs[0].months
  const gen = makeGen(plan, T, o)
  p1 = Math.min(p1, gen.maxPaths())
  const n = Math.max(0, p1 - p0)
  const seed = o.seed ?? plan.seed
  const mkt = newMarket(T)
  const per = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const p = p0 + i
    gen.generate(seed, p, mkt)
    if (o.stress) applyStress(o.stress, mkt, T)
    // fund returns do not depend on the income level: prepare once, rescale needs
    const prep = preparePath(inputs[0], mkt, seed, p)
    const baseNeed = prep.need.slice(), baseSpend = prep.spendPart.slice()
    let prev = 0, prevS = 0, found = NaN
    for (let k = 0; k < INCOME_SCALES.length; k++) {
      const sc = INCOME_SCALES[k] / INCOME_SCALES[0]
      for (let t = 0; t < T; t++) {
        prep.spendPart[t] = baseSpend[t] * sc
        prep.need[t] = baseNeed[t] + baseSpend[t] * (sc - 1)
      }
      const h = sims[k].run(prep, corpus, false).terminalSigned
      if (h < 0) {
        found = k === 0 ? INCOME_SCALES[0] * 0.5 : prevS + ((INCOME_SCALES[k] - prevS) * prev) / (prev - h)
        break
      }
      prev = h
      prevS = INCOME_SCALES[k]
    }
    per[i] = Number.isNaN(found) ? INCOME_SCALES[INCOME_SCALES.length - 1] : found
  }
  return { kind: 'income', n, per: [per] }
}

export function finaliseIncome(plan: Plan, corpus: number, o: RunOpts, R: RawIncome): IncomeResult {
  const base = buildInput(plan, o)
  const s = Float64Array.from(R.per[0]).sort()
  return { corpus, atConfidence: CONFIDENCES.map((c) => ({ c, monthlyToday: quantile(s, 1 - c) * base.targetToday })) }
}

export function solveIncome(plan: Plan, corpus: number, N: number, o: RunOpts = {}): IncomeResult {
  return finaliseIncome(plan, corpus, o, rawIncome(plan, corpus, o, 0, N))
}

export type { SimResult }
