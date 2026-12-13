/**
 * Monthly, transaction-level SWP simulator for one market path.
 *
 * Every month: decide the nominal net cash needed; choose which funds to redeem (strategy);
 * gross the redemption up so that, after the INCREMENTAL tax it triggers (computed exactly against
 * the financial-year running totals, FIFO lots, holding periods, exemption, surcharge, cess, loss
 * set-off), STT and exit loads, the net cash equals the need; sell lots FIFO; then apply the
 * month's fund returns and inflation.
 *
 * Because each redemption is charged Tax(FY totals after) − Tax(FY totals before), the sum over the
 * year equals the exact FY liability (telescoping) — the annual reconciliation is built in and
 * checked in tests. Rebalancing sales are taxed the same way.
 *
 * If the portfolio cannot meet a month's need it is sold out, the month is recorded as a shortfall
 * and further unmet needs accumulate as a notional debt growing at the cash rate. The signed
 * terminal value (assets − debt) is continuous and monotone in the starting corpus, which lets the
 * solver interpolate each path's exact break-even corpus between grid points.
 */
import { K } from './assets.ts'
import type { FundModel } from './funds.ts'
import { fyTax, fyTaxTotal, type FyGains, type LossCF, type TaxRules } from './tax.ts'
import type { PathMarket } from './scenario.ts'
import { Rng } from './rng.ts'

export type SourceRule = 'proRata' | 'liquidityFirst' | 'overweight' | 'taxAware'
export type RefillRule = 'none' | 'annual' | 'threshold'
export type SpendRule = 'fixedReal' | 'guardrails' | 'skipInflation' | 'flexDrawdown' | 'fixedPct'
export type RebalanceRule = 'annual' | 'none' | 'band'

export interface StrategyCfg {
  source: SourceRule
  refill: RefillRule
  spend: SpendRule
  rebalance: RebalanceRule
  band: number
  harvest: boolean
  guard: { upper: number; lower: number; cut: number; raise: number; maxFactor: number }
  flex: { trigger: number; cut: number; months: number }
  /** For fixedPct: annual % of portfolio; null = the initial net withdrawal rate. */
  fixedPct: number | null
}

export interface SpendCategory { id: string; label: string; share: number; premium: number; fromAge: number; toAge: number }
export interface IncomeStream { label: string; monthlyToday: number; fromAge: number; toAge: number; inflationLinked: boolean; taxRate: number }
export interface OneTime { label: string; age: number; amountToday: number }
export interface ExistingLot { fundIndex: number; value: number; cost: number; heldMonths: number }

export interface SimInput {
  months: number
  startAge: number
  /** Price level of Jan 2029 relative to today (today's money → Jan-2029 rupees). */
  preFactor: number
  /** Net monthly target, in TODAY's money. */
  targetToday: number
  categories: SpendCategory[]
  incomes: IncomeStream[]
  oneTimes: OneTime[]
  /** Other slab-rate income per year, today's money (inflated with CPI). */
  otherIncomeToday: number
  funds: FundModel[]
  weights: number[] // target weights, sum 1
  liquidityIndex: number // -1 = none
  /** If set, the liquidity fund is sized to this many months of need, other weights rescaled. */
  reserveMonths: number | null
  strategy: StrategyCfg
  rules: TaxRules
  shockRules: TaxRules | null
  shockFromMonth: number
  /** Cost basis of the starting corpus as a fraction of value, and months already held. */
  basisFraction: number
  basisHeldMonths: number
  existingLots: ExistingLot[] | null
  bom: boolean
  /** Fund index whose alpha is shifted (manager failure stress). */
  managerFailure: { fundIndex: number; months: number; annual: number } | null
  /** Extra monthly needs (today's money) by age — e.g. parental support. */
  extraMonthly: { fromAge: number; toAge: number; monthlyToday: number }[]
}

export interface PathPrep {
  fundR: Float64Array // F × T
  cpi: Float64Array // T + 1, CPI index, cpi[0] = 1 at Jan 2029
  need: Float64Array // T: full nominal need (spending + extras − other income + one-offs)
  spendPart: Float64Array // T: the flexible (regular spending) part of need, nominal
  otherIncome: Float64Array // T: annual other income for the FY containing t (nominal)
  eqIdx: Float64Array // T + 1: large-cap equity index (drawdown trigger)
  cash: Float64Array // T: cash asset monthly return (debt carry)
}

export interface YearPoint { value: number; real: number; income: number; tax: number }

export interface SimResult {
  depleted: boolean
  depletionMonth: number
  fullSuccess: boolean
  shortfallMonths: number
  minIncomeRatio: number
  avgIncomeRatio: number
  terminalNominal: number
  terminalSigned: number // assets − notional debt
  terminalReal: number // Jan-2029 rupees
  terminalRealToday: number
  terminalPostTaxReal: number // Jan-2029 rupees, if all liquidated at the end
  minReal: number
  totalTax: number
  /** Part of totalTax triggered by rebalancing / refills / harvesting rather than by withdrawals. */
  totalTaxRebal: number
  totalGross: number
  totalNet: number
  totalNetReal: number
  totalPrincipal: number
  totalGains: number
  totalCosts: number
  maxDrawdown: number // of the portfolio's real return index
  longestRecovery: number // months under water, real return index
  series: YearPoint[] | null
  firstYearGross: number
  firstYearNet: number
  firstYearTax: number
}

// --------------------------------------------------------------------------- path preparation

export function hashStr(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function preparePath(inp: SimInput, m: PathMarket, seed: number, path: number): PathPrep {
  const T = inp.months
  const F = inp.funds.length
  const fundR = new Float64Array(F * T)
  for (let f = 0; f < F; f++) {
    const fd = inp.funds[f]
    // fund-specific noise uses a fund-keyed stream: the same fund sees the same luck in every portfolio
    const rng = new Rng(seed ^ hashStr(fd.id), path)
    const alpha = fd.alpha + fd.alphaSd * rng.normal()
    const w = [fd.weights.inLarge ?? 0, fd.weights.inMidSmall ?? 0, fd.weights.intlEq ?? 0, fd.weights.gold ?? 0, fd.weights.debt ?? 0, fd.weights.cash ?? 0]
    const teM = fd.te / Math.sqrt(12)
    for (let t = 0; t < T; t++) {
      let r = 0
      for (let k = 0; k < K; k++) r += w[k] * m.r[t * K + k]
      let a = alpha - fd.ter
      if (inp.managerFailure && inp.managerFailure.fundIndex === f && t < inp.managerFailure.months) a += inp.managerFailure.annual
      r += a / 12 + teM * rng.normal()
      fundR[f * T + t] = r < -0.95 ? -0.95 : r
    }
  }
  const cpi = new Float64Array(T + 1)
  cpi[0] = 1
  for (let t = 0; t < T; t++) cpi[t + 1] = cpi[t] * (1 + m.infl[t])
  const eqIdx = new Float64Array(T + 1)
  eqIdx[0] = 1
  const cash = new Float64Array(T)
  for (let t = 0; t < T; t++) {
    eqIdx[t + 1] = eqIdx[t] * (1 + m.r[t * K])
    cash[t] = m.r[t * K + 5]
  }
  // spending categories with their own inflation premia
  const need = new Float64Array(T)
  const spendPart = new Float64Array(T)
  const otherIncome = new Float64Array(T)
  const base = inp.targetToday * inp.preFactor
  const totalShare = inp.categories.reduce((s, c) => s + c.share, 0) || 1
  const catIdx = inp.categories.map(() => 1)
  for (let t = 0; t < T; t++) {
    const age = inp.startAge + t / 12
    let spend = 0
    for (let c = 0; c < inp.categories.length; c++) {
      const cat = inp.categories[c]
      if (t > 0) catIdx[c] *= (1 + m.infl[t - 1]) * Math.pow(1 + cat.premium, 1 / 12)
      if (age >= cat.fromAge && age < cat.toAge) spend += (base * cat.share) / totalShare * catIdx[c]
    }
    let extra = 0
    for (const e of inp.extraMonthly) if (age >= e.fromAge && age < e.toAge) extra += e.monthlyToday * inp.preFactor * cpi[t]
    let inc = 0
    for (const s of inp.incomes) {
      if (age >= s.fromAge && age < s.toAge) inc += s.monthlyToday * inp.preFactor * (s.inflationLinked ? cpi[t] : 1) * (1 - s.taxRate)
    }
    let one = 0
    for (const o of inp.oneTimes) if (Math.round((o.age - inp.startAge) * 12) === t) one += o.amountToday * inp.preFactor * cpi[t]
    spendPart[t] = spend
    need[t] = Math.max(0, spend + extra - inc) + one
    otherIncome[t] = inp.otherIncomeToday * inp.preFactor * cpi[t]
  }
  return { fundR, cpi, need, spendPart, otherIncome, eqIdx, cash }
}

// --------------------------------------------------------------------------- tax lots

export class Lots {
  units: Float64Array
  cost: Float64Array // per unit
  when: Float64Array // month bought (negative = before Jan 2029)
  head = 0
  n = 0
  total = 0
  constructor(cap = 256) {
    this.units = new Float64Array(cap)
    this.cost = new Float64Array(cap)
    this.when = new Float64Array(cap)
  }
  reset() {
    this.head = 0
    this.n = 0
    this.total = 0
  }
  add(units: number, costPerUnit: number, t: number) {
    if (units <= 0) return
    if (this.n === this.units.length) {
      // compact or grow
      const live = this.n - this.head
      if (this.head > 0 && live < this.units.length / 2) {
        this.units.copyWithin(0, this.head, this.n)
        this.cost.copyWithin(0, this.head, this.n)
        this.when.copyWithin(0, this.head, this.n)
      } else {
        const cap = this.units.length * 2
        const u = new Float64Array(cap), c = new Float64Array(cap), w = new Float64Array(cap)
        u.set(this.units.subarray(this.head, this.n)); c.set(this.cost.subarray(this.head, this.n)); w.set(this.when.subarray(this.head, this.n))
        this.units = u; this.cost = c; this.when = w
      }
      this.n = live
      this.head = 0
    }
    this.units[this.n] = units
    this.cost[this.n] = costPerUnit
    this.when[this.n] = t
    this.n++
    this.total += units
  }
}

export interface SaleOut {
  g: FyGains // gain deltas by bucket
  costs: number // STT + exit load
  principal: number
  gain: number
}

/** FIFO sale of `units` from a fund. `commit` = false previews without changing lots. */
export function sellUnits(lots: Lots, fund: FundModel, units: number, nav: number, t: number, rules: TaxRules, commit: boolean, out: SaleOut) {
  let rem = units
  let i = lots.head
  const isEq = fund.taxClass === 'equity'
  const ltM = fund.taxClass === 'equity' ? rules.eqLTMonths : fund.ltMonths
  const loadDays = fund.exitLoad.days
  while (rem > 1e-12 && i < lots.n) {
    const avail = lots.units[i]
    const u = avail < rem ? avail : rem
    const proceeds = u * nav
    const costBasis = u * lots.cost[i]
    const gain = proceeds - costBasis
    const held = t - lots.when[i]
    const lt = held > ltM // "more than" 12/24 months at monthly resolution
    if (fund.taxClass === 'equity') {
      if (lt) out.g.lt112A += gain
      else out.g.st111A += gain
    } else if (fund.taxClass === 'specified' && lots.when[i] >= -69) {
      out.g.stSlab += gain // s.50AA: deemed short-term, slab rate (units bought on/after Apr 2023)
    } else {
      if (lt) out.g.lt112 += gain
      else out.g.stSlab += gain
    }
    if (loadDays > 0 && held * 30.44 < loadDays) out.costs += proceeds * fund.exitLoad.rate
    if (isEq) out.costs += proceeds * rules.sttEquityRedemption
    out.principal += costBasis
    out.gain += gain
    if (commit) {
      lots.units[i] -= u
      lots.total -= u
      if (lots.units[i] <= 1e-12) {
        lots.units[i] = 0
        lots.head = i + 1
      }
    }
    rem -= u
    i++
  }
}

interface Acc { tax: number; taxRebal: number; gross: number; principal: number; gain: number; costs: number }

// --------------------------------------------------------------------------- simulator

export class Simulator {
  inp: SimInput
  F: number
  lots: Lots[]
  nav: Float64Array
  target: number[]
  private sale: SaleOut = { g: { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }, costs: 0, principal: 0, gain: 0 }
  private amt: Float64Array
  // FY state
  private fy: FyGains = { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }
  private bf: LossCF = { st: 0, lt: 0 }
  private fyOther = 0
  private fyBaseTax = 0
  private fyRules: TaxRules
  private fyTaxSoFar = 0
  private estRate = 0.03

  constructor(inp: SimInput) {
    this.inp = inp
    this.F = inp.funds.length
    this.lots = inp.funds.map(() => new Lots())
    this.nav = new Float64Array(this.F)
    this.amt = new Float64Array(this.F)
    this.target = inp.weights.slice()
    this.fyRules = inp.rules
  }

  private value(f: number) {
    return this.lots[f].total * this.nav[f]
  }
  private totalValue() {
    let s = 0
    for (let f = 0; f < this.F; f++) s += this.value(f)
    return s
  }

  private rulesAt(t: number): TaxRules {
    return this.inp.shockRules && t >= this.inp.shockFromMonth ? this.inp.shockRules : this.inp.rules
  }

  private openFY(t: number, other: number) {
    this.fy = { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }
    this.fyRules = this.rulesAt(t)
    this.fyOther = other
    this.fyBaseTax = fyTax(other, this.fy, { st: 0, lt: 0 }, this.fyRules).total
    this.fyTaxSoFar = 0
  }
  /** Per-FY reconciliation: tax charged redemption-by-redemption vs. the FY liability recomputed from totals. */
  fyLog: { charged: number; exact: number }[] | null = null
  private closeFY() {
    const b = fyTax(this.fyOther, this.fy, this.bf, this.fyRules)
    if (this.fyLog) this.fyLog.push({ charged: this.fyTaxSoFar, exact: b.total - this.fyBaseTax })
    this.bf = b.carryForward
  }
  /** Tax the portfolio owes for the FY if gains `g` were added to the running totals. */
  private taxWith(dg: FyGains): number {
    const g = this.fy
    const tot = fyTaxTotal(this.fyOther, g.stSlab + dg.stSlab, g.st111A + dg.st111A, g.lt112A + dg.lt112A, g.lt112 + dg.lt112, this.bf.st, this.bf.lt, this.fyRules)
    return tot - this.fyBaseTax
  }

  private resetSale() {
    const s = this.sale
    s.g.stSlab = 0; s.g.st111A = 0; s.g.lt112A = 0; s.g.lt112 = 0
    s.costs = 0; s.principal = 0; s.gain = 0
  }

  /** Preview or execute sales of rupee amounts `amt[f]`; returns incremental tax. */
  private sell(amt: Float64Array, t: number, commit: boolean): number {
    this.resetSale()
    for (let f = 0; f < this.F; f++) {
      if (amt[f] <= 0) continue
      const units = Math.min(amt[f] / this.nav[f], this.lots[f].total)
      sellUnits(this.lots[f], this.inp.funds[f], units, this.nav[f], t, this.fyRules, commit, this.sale)
    }
    const newTax = this.taxWith(this.sale.g)
    const dTax = newTax - this.fyTaxSoFar
    if (commit) {
      const g = this.fy, d = this.sale.g
      g.stSlab += d.stSlab; g.st111A += d.st111A; g.lt112A += d.lt112A; g.lt112 += d.lt112
      this.fyTaxSoFar = newTax
    }
    return dTax
  }

  private buy(f: number, amount: number, t: number) {
    if (amount <= 0) return
    const net = amount * (1 - this.fyRules.stampDutyPurchase)
    this.lots[f].add(net / this.nav[f], amount / (net / this.nav[f]), t)
  }

  /** Split a gross redemption G across funds according to the strategy. Writes this.amt. */
  private vals = new Float64Array(8)
  private allocate(G: number, t: number) {
    const F = this.F, amt = this.amt, inp = this.inp
    const vals = this.vals
    let tot = 0
    for (let f = 0; f < F; f++) { vals[f] = this.value(f); tot += vals[f]; amt[f] = 0 }
    if (tot <= 0) return
    let rem = Math.min(G, tot)
    const takeProRata = (exclude: number) => {
      let base = 0
      for (let f = 0; f < F; f++) if (f !== exclude) base += vals[f] - amt[f]
      if (base <= 0) return
      const r = rem
      for (let f = 0; f < F; f++) if (f !== exclude) amt[f] += (r * (vals[f] - amt[f])) / base
      rem = 0
    }
    const src = inp.strategy.source
    const L = inp.liquidityIndex
    if ((src === 'liquidityFirst' || inp.strategy.refill !== 'none') && L >= 0) {
      const a = Math.min(rem, vals[L])
      amt[L] += a
      rem -= a
      if (rem > 1e-9) takeProRata(L)
      return
    }
    if (src === 'overweight') {
      // take from funds above target first, down to target, then pro-rata
      for (let f = 0; f < F && rem > 0; f++) {
        const excess = vals[f] - this.target[f] * (tot - G)
        if (excess > 0) {
          const a = Math.min(excess, rem)
          amt[f] += a
          rem -= a
        }
      }
      if (rem > 1e-9) takeProRata(-1)
      return
    }
    if (src === 'taxAware') {
      // cheapest tax per rupee first, within ±band of target
      const order = Array.from({ length: F }, (_, f) => f).sort((a, b) => this.taxPerRupee(a, t) - this.taxPerRupee(b, t))
      for (const f of order) {
        if (rem <= 0) break
        const floor = Math.max(0, (this.target[f] - inp.strategy.band) * (tot - G))
        const a = Math.min(rem, Math.max(0, vals[f] - floor))
        amt[f] += a
        rem -= a
      }
      if (rem > 1e-9) takeProRata(-1)
      return
    }
    takeProRata(-1)
  }

  private taxPerRupee(f: number, t: number): number {
    const lots = this.lots[f]
    if (lots.head >= lots.n) return 1
    const i = lots.head
    const gainFrac = 1 - lots.cost[i] / this.nav[f]
    if (gainFrac <= 0) return gainFrac * 0.1
    const fund = this.inp.funds[f]
    const held = t - lots.when[i]
    const r = this.fyRules
    let rate: number
    if (fund.taxClass === 'equity') rate = held > r.eqLTMonths ? (this.fy.lt112A < r.eqExemption ? 0.02 : r.eqLTCG * 1.196) : r.eqSTCG * 1.196
    else if (fund.taxClass === 'specified') rate = 0.36
    else rate = held > fund.ltMonths ? r.otherLTCG * 1.196 : 0.36
    return gainFrac * rate
  }

  /**
   * Redeem enough to deliver `net` after tax and costs. Returns delivered net cash.
   * Fixed-point gross-up on the exact incremental tax.
   */
  private withdraw(net: number, t: number, acc: Acc): number {
    if (net <= 0) return 0
    const tot = this.totalValue()
    if (tot <= 0) return 0
    let G = Math.min(tot, net / (1 - this.estRate))
    let dTax = 0
    let converged = false
    const deliveredAt = (g: number) => {
      this.allocate(g, t)
      const d = this.sell(this.amt, t, false)
      return g - d - this.sale.costs
    }
    for (let it = 0; it < 4; it++) {
      const delivered = deliveredAt(G)
      const err = net - delivered
      if (Math.abs(err) < 1e-7 * net || (err < 0 && -err < 1e-4 * net)) { converged = true; break }
      if (G >= tot && err > 0) { converged = true; break } // cannot deliver more
      const mr = Math.min(0.6, Math.max(0, (G - delivered) / G))
      G = Math.min(tot, G + err / (1 - mr))
    }
    if (!converged) {
      // bisection: net delivered is non-decreasing in G (marginal tax ≤ 100%, e.g. in a surcharge
      // marginal-relief band the fixed point above can oscillate)
      let lo = 0, hi = Math.min(tot, Math.max(G, net))
      while (hi < tot && deliveredAt(hi) < net) hi = Math.min(tot, hi * 1.5)
      for (let it = 0; it < 50 && hi - lo > 1e-7 * net; it++) {
        const mid = (lo + hi) / 2
        if (deliveredAt(mid) >= net) hi = mid
        else lo = mid
      }
      G = hi
    }
    void dTax
    this.allocate(G, t)
    dTax = this.sell(this.amt, t, true)
    const delivered = Math.min(net, G - dTax - this.sale.costs)
    if (G > 0) this.estRate = Math.min(0.5, Math.max(0, (dTax + this.sale.costs) / G))
    acc.tax += dTax
    acc.gross += G
    acc.principal += this.sale.principal
    acc.gain += this.sale.gain
    acc.costs += this.sale.costs
    // any small surplus from the last fixed-point step stays invested in the first fund with value
    const surplus = G - dTax - this.sale.costs - delivered
    if (surplus > 100) {
      for (let f = 0; f < this.F; f++) if (this.lots[f].total > 0) { this.buy(f, surplus, t); break }
    }
    return Math.max(0, delivered)
  }

  /** Sell `sellAmt` and buy `buyAmt` (rupees per fund); tax on the sales comes out of the buys. */
  private trade(sellAmt: Float64Array, buyAmt: Float64Array, t: number, acc: Acc) {
    let s = 0
    for (let f = 0; f < this.F; f++) s += sellAmt[f]
    if (s <= 1) return
    const dTax = this.sell(sellAmt, t, true)
    const cash = s - dTax - this.sale.costs
    acc.tax += dTax
    acc.taxRebal += dTax
    acc.costs += this.sale.costs
    let b = 0
    for (let f = 0; f < this.F; f++) b += buyAmt[f]
    if (b <= 0) return
    for (let f = 0; f < this.F; f++) this.buy(f, (cash * buyAmt[f]) / b, t)
  }

  private rebalanceTo(goal: Float64Array, t: number, acc: Acc) {
    const sellAmt = new Float64Array(this.F), buyAmt = new Float64Array(this.F)
    for (let f = 0; f < this.F; f++) {
      const d = this.value(f) - goal[f]
      if (d > 0) sellAmt[f] = d
      else buyAmt[f] = -d
    }
    this.trade(sellAmt, buyAmt, t, acc)
  }

  run(prep: PathPrep, corpus: number, recordSeries: boolean): SimResult {
    const inp = this.inp
    const T = inp.months
    const F = this.F
    const st = inp.strategy
    // ----- initial allocation
    let weights = inp.weights.slice()
    const L = inp.liquidityIndex
    const firstNeed = prep.need[0]
    if (inp.reserveMonths !== null && L >= 0) {
      const wl = Math.min(0.95, (inp.reserveMonths * firstNeed * 1.03) / corpus)
      const others = weights.reduce((s, w, f) => (f === L ? s : s + w), 0) || 1
      weights = weights.map((w, f) => (f === L ? wl : (w / others) * (1 - wl)))
    }
    this.target = weights
    for (let f = 0; f < F; f++) {
      this.lots[f].reset()
      this.nav[f] = 10
    }
    this.bf = { st: 0, lt: 0 }
    this.estRate = 0.03
    if (inp.existingLots && inp.existingLots.length) {
      let tv = 0
      for (const l of inp.existingLots) tv += l.value
      const scale = tv > 0 ? corpus / tv : 0
      for (const l of inp.existingLots) {
        const v = l.value * scale
        if (v <= 0) continue
        const u = v / this.nav[l.fundIndex]
        this.lots[l.fundIndex].add(u, (l.cost * scale) / u, -l.heldMonths)
      }
    } else {
      for (let f = 0; f < F; f++) {
        const v = corpus * weights[f]
        const u = v / this.nav[f]
        this.lots[f].add(u, this.nav[f] * inp.basisFraction, -inp.basisHeldMonths)
      }
    }
    // FY: Jan 2029 falls in FY 2028-29 (Apr–Mar)
    this.openFY(0, prep.otherIncome[0])

    const acc: Acc = { tax: 0, taxRebal: 0, gross: 0, principal: 0, gain: 0, costs: 0 }
    let delivered = 0, deliveredReal = 0
    let depleted = false, depletionMonth = -1, shortfallMonths = 0
    let minRatio = Infinity, sumRatio = 0
    let debt = 0
    let spendFactor = 1
    let flexUntil = -1, flexCooldown = -1
    let eqPeak = 1
    let yrStartValue = this.totalValue()
    let yrFlowAdj = 1 // product of monthly portfolio returns this calendar year
    let lastYearRet = 0
    let lastYearInfl = 0
    let initWR = (12 * prep.need[0]) / corpus
    let fixedBudget = 0
    // real return index for drawdown / recovery
    let idx = 1, idxPeak = 1, maxDD = 0, under = 0, longest = 0
    let minReal = corpus
    const series: YearPoint[] | null = recordSeries ? [] : null
    let yrIncome = 0, yrTaxStart = 0
    let firstYearGross = 0, firstYearNet = 0, firstYearTax = 0

    for (let t = 0; t < T; t++) {
      const mo = t % 12 // 0 = January
      if (mo === 3 && t > 0) {
        this.closeFY()
        this.openFY(t, prep.otherIncome[t])
      }
      if (mo === 0) {
        if (recordSeries && t > 0) {
          series!.push({ value: this.totalValue() - debt, real: (this.totalValue() - debt) / prep.cpi[t], income: yrIncome, tax: acc.tax - yrTaxStart })
          yrIncome = 0
          yrTaxStart = acc.tax
        }
        if (t > 0) {
          lastYearRet = yrFlowAdj - 1
          lastYearInfl = prep.cpi[t] / prep.cpi[t - 12] - 1
          yrFlowAdj = 1
          // spending rules evaluated once a year
          const pv = this.totalValue()
          if (st.spend === 'guardrails' && pv > 0) {
            const wr = (12 * prep.spendPart[t] * spendFactor) / pv
            if (wr > initWR * (1 + st.guard.upper)) spendFactor *= 1 - st.guard.cut
            else if (wr < initWR * (1 - st.guard.lower)) spendFactor = Math.min(st.guard.maxFactor, spendFactor * (1 + st.guard.raise))
          } else if (st.spend === 'skipInflation' && lastYearRet < 0) {
            spendFactor /= 1 + lastYearInfl
          }
          // rebalancing / refill
          this.yearlyRebalance(t, prep, spendFactor, acc)
        }
        if (st.spend === 'fixedPct') {
          const rate = st.fixedPct ?? initWR
          fixedBudget = (this.totalValue() * rate) / 12
        }
        yrStartValue = this.totalValue()
      }
      if (st.refill === 'threshold' && L >= 0) this.thresholdRefill(t, prep, spendFactor, acc, eqPeak)
      if (st.rebalance === 'band' && mo === 6) this.bandRebalance(t, acc)
      if (st.harvest && mo === 2) this.harvest(t, acc)

      // flexible spending trigger: large-cap drawdown from its running peak
      const eqDD = 1 - prep.eqIdx[t] / eqPeak
      if (st.spend === 'flexDrawdown' && eqDD >= st.flex.trigger && t >= flexCooldown) {
        flexUntil = t + st.flex.months
        flexCooldown = t + st.flex.months + 12
      }

      // ----- this month's need
      const full = prep.need[t]
      let want = full
      if (st.spend === 'fixedPct') want = fixedBudget + (full - prep.spendPart[t])
      else {
        let f = spendFactor
        if (st.spend === 'flexDrawdown' && t < flexUntil) f *= 1 - st.flex.cut
        want = full - prep.spendPart[t] * (1 - f)
      }
      if (want < 0) want = 0
      let got = 0
      if (!inp.bom) this.applyReturns(t, prep)
      if (!depleted) {
        got = this.withdraw(want, t, acc)
        if (got < want * 0.999) {
          depleted = true
          depletionMonth = t
          // sell out any dust
          debt += want - got
        }
      } else {
        debt += want
      }
      delivered += got
      deliveredReal += got / prep.cpi[t]
      if (t < 12) { firstYearGross = acc.gross; firstYearNet += got; firstYearTax = acc.tax }
      yrIncome += got
      const ratio = full > 0 ? got / full : 1
      if (ratio < 0.999) shortfallMonths++
      if (ratio < minRatio) minRatio = ratio
      sumRatio += Math.min(ratio, 2)

      // ----- markets
      const before = this.totalValue()
      if (inp.bom) this.applyReturns(t, prep)
      const after = this.totalValue()
      const pr = before > 0 ? after / before : 1
      yrFlowAdj *= pr
      debt *= 1 + prep.cash[t]
      const realR = pr / (1 + (prep.cpi[t + 1] / prep.cpi[t] - 1))
      idx *= realR
      if (idx > idxPeak) {
        idxPeak = idx
        under = 0
      } else {
        under++
        if (under > longest) longest = under
        const dd = 1 - idx / idxPeak
        if (dd > maxDD) maxDD = dd
      }
      if (prep.eqIdx[t + 1] > eqPeak) eqPeak = prep.eqIdx[t + 1]
      const realNow = (after - debt) / prep.cpi[t + 1]
      if (realNow < minReal) minReal = realNow
      void yrStartValue
    }
    this.closeFY()
    const term = this.totalValue()
    // liquidation tax at the end (heirs inherit cost basis; this is the embedded liability)
    let embedded = 0
    if (term > 0) {
      const all = new Float64Array(F)
      for (let f = 0; f < F; f++) all[f] = this.value(f)
      this.openFY(T, prep.otherIncome[T - 1])
      embedded = this.sell(all, T, false) + this.sale.costs
    }
    if (recordSeries) series!.push({ value: term - debt, real: (term - debt) / prep.cpi[T], income: yrIncome, tax: acc.tax - yrTaxStart })
    const cpiT = prep.cpi[T]
    return {
      depleted,
      depletionMonth,
      fullSuccess: shortfallMonths === 0,
      shortfallMonths,
      minIncomeRatio: minRatio === Infinity ? 1 : minRatio,
      avgIncomeRatio: sumRatio / T,
      terminalNominal: term,
      terminalSigned: term - debt,
      terminalReal: (term - debt) / cpiT,
      terminalRealToday: (term - debt) / cpiT / inp.preFactor,
      terminalPostTaxReal: (term - embedded - debt) / cpiT,
      minReal,
      totalTax: acc.tax,
      totalTaxRebal: acc.taxRebal,
      totalGross: acc.gross,
      totalNet: delivered,
      totalNetReal: deliveredReal,
      totalPrincipal: acc.principal,
      totalGains: acc.gain,
      totalCosts: acc.costs,
      maxDrawdown: maxDD,
      longestRecovery: longest,
      series,
      firstYearGross,
      firstYearNet,
      firstYearTax,
    }
  }

  private applyReturns(t: number, prep: PathPrep) {
    const T = this.inp.months
    for (let f = 0; f < this.F; f++) this.nav[f] *= 1 + prep.fundR[f * T + t]
  }

  private yearlyRebalance(t: number, prep: PathPrep, spendFactor: number, acc: Acc) {
    const st = this.inp.strategy
    const L = this.inp.liquidityIndex
    const tot = this.totalValue()
    if (tot <= 0) return
    const goal = new Float64Array(this.F)
    if (st.refill !== 'none' && L >= 0) {
      // bucket: liquidity sized in months of upcoming need; growth funds keep relative weights
      const months = this.inp.reserveMonths ?? (this.inp.weights[L] * tot) / Math.max(1, prep.need[t])
      const want = Math.min(tot, months * prep.spendPart[t] * spendFactor + (prep.need[t] - prep.spendPart[t]) * months)
      const lv = this.value(L)
      if (st.refill === 'annual') goal[L] = Math.max(lv, want)
      else goal[L] = lv // threshold handled monthly
      const growthW = this.inp.weights.reduce((s, w, f) => (f === L ? s : s + w), 0) || 1
      const rest = tot - goal[L]
      for (let f = 0; f < this.F; f++) if (f !== L) goal[f] = (rest * this.inp.weights[f]) / growthW
      if (st.rebalance === 'none') {
        // only top up liquidity, selling growth funds pro-rata
        const need = goal[L] - lv
        if (need <= 0) return
        const restV = tot - lv
        for (let f = 0; f < this.F; f++) goal[f] = f === L ? goal[L] : this.value(f) - (need * this.value(f)) / Math.max(restV, 1)
      }
    } else {
      if (st.rebalance !== 'annual') return
      for (let f = 0; f < this.F; f++) goal[f] = tot * this.target[f]
    }
    this.rebalanceTo(goal, t, acc)
  }

  private bandRebalance(t: number, acc: Acc) {
    const tot = this.totalValue()
    if (tot <= 0) return
    let breach = false
    for (let f = 0; f < this.F; f++) if (Math.abs(this.value(f) / tot - this.target[f]) > this.inp.strategy.band) breach = true
    if (!breach) return
    const goal = new Float64Array(this.F)
    for (let f = 0; f < this.F; f++) goal[f] = tot * this.target[f]
    this.rebalanceTo(goal, t, acc)
  }

  /** Refill when the reserve falls below half its target — but not while equities are >20% below peak, unless it is empty. */
  private thresholdRefill(t: number, prep: PathPrep, spendFactor: number, acc: Acc, eqPeak: number) {
    const L = this.inp.liquidityIndex
    const months = this.inp.reserveMonths ?? 12
    const want = months * prep.spendPart[t] * spendFactor
    const lv = this.value(L)
    if (lv >= 0.5 * want) return
    const dd = 1 - prep.eqIdx[t] / eqPeak
    if (dd > 0.2 && lv > prep.need[t] * 1.5) return
    const tot = this.totalValue()
    const restV = tot - lv
    if (restV <= 0) return
    const need = Math.min(want - lv, restV)
    const sellAmt = new Float64Array(this.F), buyAmt = new Float64Array(this.F)
    for (let f = 0; f < this.F; f++) if (f !== L) sellAmt[f] = (need * this.value(f)) / restV
    buyAmt[L] = 1
    this.trade(sellAmt, buyAmt, t, acc)
  }

  /** Tax-gain harvesting: realise equity LTCG up to the unused annual exemption, then rebuy. */
  private harvest(t: number, acc: Acc) {
    const r = this.fyRules
    let room = r.eqExemption - Math.max(0, this.fy.lt112A)
    if (room <= 1000) return
    for (let f = 0; f < this.F && room > 1000; f++) {
      const fund = this.inp.funds[f]
      if (fund.taxClass !== 'equity') continue
      const lots = this.lots[f]
      const nav = this.nav[f]
      let units = 0
      for (let i = lots.head; i < lots.n && room > 1000; i++) {
        if (t - lots.when[i] <= r.eqLTMonths) break
        const gpu = nav - lots.cost[i]
        if (gpu <= 0) { units += lots.units[i]; continue }
        const u = Math.min(lots.units[i], room / gpu)
        units += u
        room -= u * gpu
      }
      if (units <= 0) continue
      const sellAmt = new Float64Array(this.F), buyAmt = new Float64Array(this.F)
      sellAmt[f] = units * nav
      buyAmt[f] = 1
      this.trade(sellAmt, buyAmt, t, acc)
    }
  }
}
