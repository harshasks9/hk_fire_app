/**
 * Accumulation (road to the retirement date), inflation tables, the sequence-risk illustration
 * and the plan variants used by the sensitivity tornado and the risk heatmap.
 */
import { CMA_PRESETS, cloneCMA, ASSETS } from './assets.ts'
import { FUND_BY_ID } from './funds.ts'
import { monthsBetween, timeline, targetToday, type Plan } from './profile.ts'
import { Rng, quantile } from './rng.ts'
import { taxShock } from './tax.ts'
import { ScenarioGen } from './scenario.ts'

// ------------------------------------------------------------------ inflation reality

export function inflationTable(plan: Plan, ages = [42, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]) {
  const tl = timeline(plan)
  const base = targetToday(plan, tl)
  const infl = plan.cma.inflation.mean
  const ageNow = monthsBetween(new Date(plan.dob + 'T00:00:00'), new Date(plan.today + 'T00:00:00')) / 12
  const totalShare = plan.categories.reduce((s, c) => s + c.share, 0) || 1
  return ages.map((age) => {
    const yearsFromNow = Math.max(0, age - ageNow)
    let monthly = 0
    for (const c of plan.categories) {
      if (age < c.fromAge || age >= c.toAge) continue
      monthly += ((base * c.share) / totalShare) * Math.pow(1 + infl, yearsFromNow) * Math.pow(1 + c.premium, Math.max(0, age - tl.startAge))
    }
    return { age, year: Math.round(new Date(plan.dob).getFullYear() + age), monthly, annual: monthly * 12, multiple: monthly / base }
  })
}

// ------------------------------------------------------------------ sequence risk illustration

export interface SequenceDemo {
  returns: number[]
  cagr: number
  good: { age: number; value: number }[]
  bad: { age: number; value: number }[]
  goodEnd: number
  badEnd: number
  badDepletedAge: number | null
}

/**
 * Same set of 30 annual returns, applied best-years-first and worst-years-first, with inflation-
 * linked withdrawals at the plan's target from a given corpus (pre-tax, for clarity). Returns are
 * one simulated path of the plan's portfolio from the current return model.
 */
export function sequenceDemo(plan: Plan, corpus: number, years = 30): SequenceDemo {
  const tl = timeline(plan)
  const gen = new ScenarioGen({ model: plan.model, cma: plan.cma, months: years * 12, tDf: plan.tDf, blockYears: plan.blockYears, history: [], historyEquityHaircut: 0 })
  const mkt = { r: new Float64Array(years * 12 * ASSETS.length), infl: new Float64Array(years * 12) }
  // choose the path (among the first 200) whose CAGR is closest to the median, for a typical example
  const paths: number[][] = []
  for (let p = 0; p < 200; p++) {
    gen.generate(plan.seed + 7, p, mkt)
    const ann: number[] = []
    for (let y = 0; y < years; y++) {
      let g = 1
      for (let m = 0; m < 12; m++) {
        const t = y * 12 + m
        let r = 0
        for (const h of plan.portfolio) {
          const f = FUND_BY_ID[h.fundId]
          ASSETS.forEach((a, k) => (r += h.weight * (f.weights[a] ?? 0) * mkt.r[t * ASSETS.length + k]))
          r -= (h.weight * f.ter) / 12
        }
        g *= 1 + r
      }
      ann.push(g - 1)
    }
    paths.push(ann)
  }
  const cagr = (a: number[]) => Math.pow(a.reduce((g, r) => g * (1 + r), 1), 1 / a.length) - 1
  const cs = paths.map(cagr)
  const med = quantile(Float64Array.from(cs).sort(), 0.5)
  let bi = 0
  cs.forEach((c, i) => { if (Math.abs(c - med) < Math.abs(cs[bi] - med)) bi = i })
  const returns = paths[bi]
  const infl = plan.cma.inflation.mean
  const w0 = 12 * targetToday(plan, tl) * tl.preFactor
  const run = (seq: number[]) => {
    let v = corpus
    let dep: number | null = null
    const out = [{ age: tl.startAge, value: v }]
    seq.forEach((r, y) => {
      const w = w0 * Math.pow(1 + infl, y)
      v = (v - w) * (1 + r)
      if (v <= 0 && dep === null) dep = tl.startAge + y + 1
      if (v < 0) v = 0
      out.push({ age: tl.startAge + y + 1, value: v })
    })
    return { out, dep }
  }
  const good = run([...returns].sort((a, b) => b - a))
  const bad = run([...returns].sort((a, b) => a - b))
  return { returns, cagr: cagr(returns), good: good.out, bad: bad.out, goodEnd: good.out[good.out.length - 1].value, badEnd: bad.out[bad.out.length - 1].value, badDepletedAge: bad.dep }
}

// ------------------------------------------------------------------ sensitivity tornado variants

export interface Variant { key: string; label: string; low: { label: string; plan: Plan }; high: { label: string; plan: Plan } }

function withCMA(plan: Plan, fn: (c: Plan['cma']) => void): Plan {
  const cma = cloneCMA(plan.cma)
  fn(cma)
  return { ...plan, cma, cmaPreset: 'custom' }
}

export function sensitivityVariants(plan: Plan): Variant[] {
  const shiftEq = (d: number) => (c: Plan['cma']) => { c.assets.inLarge.ret += d; c.assets.inMidSmall.ret += d; c.assets.intlEq.ret += d }
  const shiftBond = (d: number) => (c: Plan['cma']) => { c.assets.debt.ret += d; c.assets.cash.ret += d }
  const volX = (x: number) => (c: Plan['cma']) => { for (const a of ASSETS) c.assets[a].vol *= x }
  return [
    { key: 'infl', label: 'Inflation (long-run mean)', low: { label: '−1 pp', plan: withCMA(plan, (c) => (c.inflation.mean -= 0.01)) }, high: { label: '+1 pp', plan: withCMA(plan, (c) => (c.inflation.mean += 0.01)) } },
    { key: 'eq', label: 'Equity returns', low: { label: '−1.5 pp', plan: withCMA(plan, shiftEq(-0.015)) }, high: { label: '+1.5 pp', plan: withCMA(plan, shiftEq(0.015)) } },
    { key: 'bond', label: 'Bond & cash returns', low: { label: '−1 pp', plan: withCMA(plan, shiftBond(-0.01)) }, high: { label: '+1 pp', plan: withCMA(plan, shiftBond(0.01)) } },
    { key: 'vol', label: 'Volatility', low: { label: '×0.75', plan: withCMA(plan, volX(0.75)) }, high: { label: '×1.25', plan: withCMA(plan, volX(1.25)) } },
    { key: 'spend', label: 'Monthly spending', low: { label: '−10%', plan: { ...plan, targetMonthly: plan.targetMonthly * 0.9 } }, high: { label: '+10%', plan: { ...plan, targetMonthly: plan.targetMonthly * 1.1 } } },
    { key: 'horizon', label: 'Planning horizon', low: { label: 'to 95', plan: { ...plan, horizonAge: 95 } }, high: { label: 'to 105', plan: { ...plan, horizonAge: 105 } } },
    { key: 'tax', label: 'Capital-gains tax', low: { label: 'no CG tax', plan: { ...plan, rules: { ...plan.rules, treatyExemptGains: true } } }, high: { label: 'tax shock', plan: { ...plan, rules: taxShock(plan.rules) } } },
    { key: 'unc', label: 'Return-assumption uncertainty', low: { label: 'none', plan: withCMA(plan, (c) => (c.uncertainty = { equity: 0, bonds: 0, gold: 0, inflation: 0 })) }, high: { label: '×2', plan: withCMA(plan, (c) => { c.uncertainty.equity *= 2; c.uncertainty.bonds *= 2; c.uncertainty.gold *= 2; c.uncertainty.inflation *= 2 }) } },
    { key: 'valuation', label: 'Starting valuations', low: { label: 'no haircut', plan: withCMA(plan, (c) => (c.valuationHaircut = { amount: 0, years: 10 })) }, high: { label: '−2 pp for 10 y', plan: withCMA(plan, (c) => (c.valuationHaircut = { amount: 0.02, years: 10 })) } },
    { key: 'cma', label: 'Capital-market assumption set', low: { label: 'optimistic', plan: { ...plan, cma: cloneCMA(CMA_PRESETS.optimistic), cmaPreset: 'optimistic' } }, high: { label: 'conservative', plan: { ...plan, cma: cloneCMA(CMA_PRESETS.conservative), cmaPreset: 'conservative' } } },
  ]
}

/** Heatmap cell: plan with inflation mean `infl` and all asset returns shifted so the portfolio's expected nominal return (net of TER) is `ret`. */
export function heatmapPlan(plan: Plan, infl: number, ret: number): Plan {
  const cma = cloneCMA(plan.cma)
  let cur = 0
  for (const h of plan.portfolio) {
    const f = FUND_BY_ID[h.fundId]
    let fr = -f.ter + f.alpha
    for (const a of ASSETS) fr += (f.weights[a] ?? 0) * cma.assets[a].ret
    cur += h.weight * fr
  }
  const d = ret - cur
  for (const a of ASSETS) cma.assets[a].ret += d
  cma.inflation.mean = infl
  cma.inflationPassThrough = { equity: 0, bonds: 0, gold: 0 }
  return { ...plan, cma, cmaPreset: 'custom' }
}

export function portfolioExpectedReturn(plan: Plan): number {
  let cur = 0
  for (const h of plan.portfolio) {
    const f = FUND_BY_ID[h.fundId]
    let fr = -f.ter + f.alpha
    for (const a of ASSETS) fr += (f.weights[a] ?? 0) * plan.cma.assets[a].ret
    cur += h.weight * fr
  }
  return cur
}

// ------------------------------------------------------------------ accumulation planner

const pad = (n: number) => String(n).padStart(2, '0')
/** Local-calendar ISO strings (toISOString would shift dates across the UTC boundary). */
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const ym = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

export interface AccumInputs {
  mfValue: number
  mfCost: number
  inEquity: number
  inEquityCost: number
  usEquityUsd: number
  usEquityCostUsd: number
  rsuVestedUsd: number
  rsuVestedCostUsd: number
  futureRsus: { date: string; usd: number }[]
  cash: number
  otherLiquid: number
  realEstate: { amount: number; date: string; include: boolean }
  liabilities: number
  bonusAnnual: number
  bonusMonth: number // 0-11
  monthlySip: number
  sipStepUp: number // annual
  usdInr: number
  inrDepreciation: number
  taxRates: { inEquity: number; foreign: number; rsuAtVest: number; cash: number }
  returns: { inEquity: number; usEquity: number; debt: number }
  vols: { inEquity: number; usEquity: number }
  /** Share of new money invested in Indian equity (rest in debt/arbitrage). */
  equityShareNew: number
}

export const DEFAULT_ACCUM: AccumInputs = {
  mfValue: 0,
  mfCost: 0,
  inEquity: 0,
  inEquityCost: 0,
  usEquityUsd: 0,
  usEquityCostUsd: 0,
  rsuVestedUsd: 0,
  rsuVestedCostUsd: 0,
  futureRsus: [],
  cash: 0,
  otherLiquid: 0,
  realEstate: { amount: 0, date: '2028-06-01', include: false },
  liabilities: 0,
  bonusAnnual: 0,
  bonusMonth: 2,
  monthlySip: 0,
  sipStepUp: 0.1,
  usdInr: 85,
  inrDepreciation: 0.025,
  taxRates: { inEquity: 0.1495, foreign: 0.1495, rsuAtVest: 0.39, cash: 0 },
  returns: { inEquity: 0.11, usEquity: 0.095, debt: 0.065 },
  vols: { inEquity: 0.18, usEquity: 0.16 },
  equityShareNew: 0.6,
}

export interface AccumResult {
  contributionMonths: number
  firstContribution: string
  lastContribution: string
  investableNow: number
  liquidationTax: number
  projectedMedian: number
  projectedP10: number
  projectedP90: number
  probReach: number
  required: number
  gap: number
  lumpSumToday: number
  requiredSip: number
  requiredAnnual: number
  requiredReturn: number | null
  returnFlag: 'ok' | 'aggressive' | 'unrealistic' | 'impossible'
  scenarios: { label: string; annual: number; corpus: number }[]
  earliestFI: string | null
  path: { date: string; median: number; p10: number; p90: number }[]
}

/** Deterministic projection at a constant annual return for all buckets; used for solving. */
function project(a: AccumInputs, today: Date, retire: Date, ret: number | null, sipOverride?: number, lump = 0): number {
  const months = monthsBetween(today, retire)
  const rIn = ret ?? a.returns.inEquity
  const rUs = ret ?? a.returns.usEquity + a.inrDepreciation
  const rDebt = ret ?? a.returns.debt
  const m = (r: number) => Math.pow(1 + r, 1 / 12) - 1
  let inEq = a.mfValue + a.inEquity + lump
  let us = (a.usEquityUsd + a.rsuVestedUsd) * a.usdInr
  let debt = a.cash + a.otherLiquid - a.liabilities
  let sip = sipOverride ?? a.monthlySip
  for (let t = 1; t <= months; t++) {
    inEq *= 1 + m(rIn)
    us *= 1 + m(rUs)
    debt *= 1 + m(rDebt)
    const d = new Date(today.getFullYear(), today.getMonth() + t, 1)
    if (d >= retire) break
    if (t > 1 && d.getMonth() === today.getMonth()) sip *= 1 + a.sipStepUp
    let add = sip
    if (d.getMonth() === a.bonusMonth) add += a.bonusAnnual
    for (const r of a.futureRsus) {
      const rd = new Date(r.date + 'T00:00:00')
      if (rd.getFullYear() === d.getFullYear() && rd.getMonth() === d.getMonth()) add += r.usd * a.usdInr * Math.pow(1 + a.inrDepreciation, t / 12) * (1 - a.taxRates.rsuAtVest)
    }
    if (a.realEstate.include) {
      const rd = new Date(a.realEstate.date + 'T00:00:00')
      if (rd.getFullYear() === d.getFullYear() && rd.getMonth() === d.getMonth()) add += a.realEstate.amount
    }
    inEq += add * a.equityShareNew
    debt += add * (1 - a.equityShareNew)
  }
  return inEq + us + debt
}

function liquidationTax(a: AccumInputs): number {
  const inGain = Math.max(0, a.mfValue - a.mfCost) + Math.max(0, a.inEquity - a.inEquityCost)
  const usGain = Math.max(0, (a.usEquityUsd - a.usEquityCostUsd) * a.usdInr) + Math.max(0, (a.rsuVestedUsd - a.rsuVestedCostUsd) * a.usdInr)
  return inGain * a.taxRates.inEquity + usGain * a.taxRates.foreign
}

export function accumulate(a: AccumInputs, plan: Plan, requiredAtRetire: number, requiredFor?: (delayMonths: number) => number): AccumResult {
  const today = new Date(plan.today + 'T00:00:00')
  const retire = new Date(plan.retireDate + 'T00:00:00')
  // contributions on the 1st of each month strictly after today and before the retirement date
  const first = new Date(today.getFullYear(), today.getMonth() + 1, 1)
  let n = 0
  for (let d = new Date(first); d < retire; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) n++
  const last = new Date(retire.getFullYear(), retire.getMonth() - 1, 1)
  const investable = a.mfValue + a.inEquity + (a.usEquityUsd + a.rsuVestedUsd) * a.usdInr + a.cash + a.otherLiquid - a.liabilities
  const lt = liquidationTax(a)
  const det = project(a, today, retire, null) - lt
  // Monte Carlo of the accumulation (equity buckets lognormal, correlated 0.4)
  const M = monthsBetween(today, retire)
  const rng = new Rng(plan.seed + 909, 0)
  const sims = 4000
  const ends = new Float64Array(sims)
  const pathQ: Float64Array[] = Array.from({ length: M + 1 }, () => new Float64Array(sims))
  for (let s = 0; s < sims; s++) {
    let inEq = a.mfValue + a.inEquity
    let us = (a.usEquityUsd + a.rsuVestedUsd) * a.usdInr
    let debt = a.cash + a.otherLiquid - a.liabilities
    let sip = a.monthlySip
    pathQ[0][s] = inEq + us + debt
    for (let t = 1; t <= M; t++) {
      const z1 = rng.normal(), z2 = 0.4 * z1 + Math.sqrt(1 - 0.16) * rng.normal()
      inEq *= Math.exp(Math.log(1 + a.returns.inEquity) / 12 + (a.vols.inEquity / Math.sqrt(12)) * z1)
      us *= Math.exp(Math.log(1 + a.returns.usEquity + a.inrDepreciation) / 12 + (a.vols.usEquity / Math.sqrt(12)) * z2)
      debt *= Math.pow(1 + a.returns.debt, 1 / 12)
      const d = new Date(today.getFullYear(), today.getMonth() + t, 1)
      if (d < retire) {
        if (t > 1 && d.getMonth() === today.getMonth()) sip *= 1 + a.sipStepUp
        let add = sip + (d.getMonth() === a.bonusMonth ? a.bonusAnnual : 0)
        for (const r of a.futureRsus) {
          const rd = new Date(r.date + 'T00:00:00')
          if (rd.getFullYear() === d.getFullYear() && rd.getMonth() === d.getMonth()) add += r.usd * a.usdInr * Math.pow(1 + a.inrDepreciation, t / 12) * (1 - a.taxRates.rsuAtVest)
        }
        if (a.realEstate.include) {
          const rd = new Date(a.realEstate.date + 'T00:00:00')
          if (rd.getFullYear() === d.getFullYear() && rd.getMonth() === d.getMonth()) add += a.realEstate.amount
        }
        inEq += add * a.equityShareNew
        debt += add * (1 - a.equityShareNew)
      }
      pathQ[t][s] = inEq + us + debt - lt
    }
    ends[s] = inEq + us + debt - lt
  }
  const se = Float64Array.from(ends).sort()
  let reach = 0
  for (const v of ends) if (v >= requiredAtRetire) reach++
  const path = pathQ.map((col, t) => {
    const s = Float64Array.from(col).sort()
    const d = new Date(today.getFullYear(), today.getMonth() + t, 1)
    return { date: ym(d), median: quantile(s, 0.5), p10: quantile(s, 0.1), p90: quantile(s, 0.9) }
  })
  const gap = Math.max(0, requiredAtRetire - det)
  // required lump sum today (invested in Indian equity at expected return)
  const lumpSum = gap > 0 ? gap / Math.pow(1 + a.returns.inEquity, M / 12) : 0
  // required SIP by bisection
  const solve = (fn: (x: number) => number, lo: number, hi: number) => {
    if (fn(hi) < 0) return null
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (fn(mid) >= 0) hi = mid; else lo = mid }
    return hi
  }
  const requiredSip = gap > 0 ? solve((x) => project(a, today, retire, null, x) - lt - requiredAtRetire, 0, 5e8) ?? Infinity : a.monthlySip
  const months = Math.max(1, n)
  const requiredAnnual = gap > 0 ? (requiredSip === Infinity ? Infinity : (requiredSip - a.monthlySip) * 12 + a.monthlySip * 12) : a.monthlySip * 12
  const requiredReturn = solve((r) => project(a, today, retire, r) - lt - requiredAtRetire, -0.5, 3)
  const flag: AccumResult['returnFlag'] = requiredReturn === null ? 'impossible' : requiredReturn > 0.25 ? 'unrealistic' : requiredReturn > 0.14 ? 'aggressive' : 'ok'
  const scenarios = [-0.1, -0.05, 0, 0.04, 0.08, 0.12, 0.15].map((r) => ({ label: `${(r * 100).toFixed(0)}% a year`, annual: r, corpus: project(a, today, retire, r) - lt }))
  // earliest FI: first month-end where the median projected corpus (continuing contributions) meets the requirement for that start date
  let earliest: string | null = null
  if (requiredFor) {
    for (let dm = -24; dm <= 120; dm += 6) {
      const rd = new Date(retire.getFullYear(), retire.getMonth() + dm, 1)
      if (rd <= today) continue
      const proj = project(a, today, rd, null) - lt
      if (proj >= requiredFor(dm)) { earliest = ym(rd); break }
    }
  }
  void months
  return {
    contributionMonths: n,
    firstContribution: ymd(first),
    lastContribution: ymd(last),
    investableNow: investable,
    liquidationTax: lt,
    projectedMedian: quantile(se, 0.5),
    projectedP10: quantile(se, 0.1),
    projectedP90: quantile(se, 0.9),
    probReach: reach / sims,
    required: requiredAtRetire,
    gap,
    lumpSumToday: lumpSum,
    requiredSip,
    requiredAnnual,
    requiredReturn,
    returnFlag: flag,
    scenarios,
    earliestFI: earliest,
    path,
  }
}
