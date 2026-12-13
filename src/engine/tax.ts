/**
 * Indian capital-gains tax for an individual redeeming mutual-fund units.
 *
 * Rules (FY 2026-27, Income-tax Act 2025 in force from 1 Apr 2026; rates carried over from
 * Finance (No.2) Act 2024 and unchanged by Finance Act 2026, per research/tax-rules.json):
 *  - Equity-oriented funds (>=65% domestic equity, incl. arbitrage): STCG 20% (<=12m), LTCG 12.5%
 *    above ₹1.25 L per FY.
 *  - Specified mutual funds (>65% debt / money market; FoFs of such): gains at slab rates regardless
 *    of holding period (units bought on/after 1 Apr 2023).
 *  - Other funds (gold FoF, international FoF, hybrids with 35–65% equity): LTCG 12.5% after 24m
 *    (12m for listed ETFs), STCG at slab.
 *  - Surcharge 10/15/25% above ₹50 L / ₹1 Cr / ₹2 Cr total income (new regime max 25%), capped
 *    at 15% on special-rate capital gains. Cess 4% on tax + surcharge.
 *  - STCL sets off against any capital gain, LTCL only against LTCG; unabsorbed losses carry forward.
 *
 * Everything here is an assumption object: every number is editable per scenario, and adverse
 * tax-policy scenarios are produced by overriding fields from a given financial year onward.
 */

export type TaxClass = 'equity' | 'specified' | 'other'
export type Residency = 'resident' | 'nri'

export interface Slab { upTo: number; rate: number }

export interface TaxRules {
  label: string
  slabs: Slab[]
  rebateLimit: number // income up to which 87A-style rebate applies (resident only)
  rebateMax: number
  eqSTCG: number
  eqLTCG: number
  eqExemption: number
  eqLTMonths: number
  otherLTCG: number
  otherLTMonths: number
  surcharge: { above: number; rate: number }[]
  cgSurchargeCap: number
  cess: number
  sttEquityRedemption: number
  stampDutyPurchase: number
  residency: Residency
  /** Scenario: capital gains on MF units exempt in India under a treaty (contested; off by default). */
  treatyExemptGains: boolean
}

export const DEFAULT_RULES: TaxRules = {
  label: 'FY 2026-27 rules (new regime) carried forward',
  slabs: [
    { upTo: 4e5, rate: 0 },
    { upTo: 8e5, rate: 0.05 },
    { upTo: 12e5, rate: 0.1 },
    { upTo: 16e5, rate: 0.15 },
    { upTo: 20e5, rate: 0.2 },
    { upTo: 24e5, rate: 0.25 },
    { upTo: Infinity, rate: 0.3 },
  ],
  rebateLimit: 12e5,
  rebateMax: 60000,
  eqSTCG: 0.2,
  eqLTCG: 0.125,
  eqExemption: 125000,
  eqLTMonths: 12,
  otherLTCG: 0.125,
  otherLTMonths: 24,
  surcharge: [
    { above: 50e5, rate: 0.1 },
    { above: 1e7, rate: 0.15 },
    { above: 2e7, rate: 0.25 },
  ],
  cgSurchargeCap: 0.15,
  cess: 0.04,
  sttEquityRedemption: 0.00001,
  stampDutyPurchase: 0.00005,
  residency: 'resident',
  treatyExemptGains: false,
}

/** Adverse tax-policy scenario: higher rates, exemption removed. */
export function taxShock(base: TaxRules, severity = 1): TaxRules {
  return {
    ...base,
    label: 'Tax shock',
    eqSTCG: base.eqSTCG + 0.1 * severity,
    eqLTCG: base.eqLTCG + 0.075 * severity,
    otherLTCG: base.otherLTCG + 0.075 * severity,
    eqExemption: 0,
    cgSurchargeCap: Math.max(base.cgSurchargeCap, 0.25),
  }
}

/** Taxable amounts in one financial year, before loss set-off. Signed. */
export interface FyGains {
  stSlab: number // specified-MF gains (any holding) + short-term gains of 'other' funds
  st111A: number // equity STCG
  lt112A: number // equity LTCG
  lt112: number // other LTCG
}

export interface LossCF { st: number; lt: number }

export function slabTax(income: number, slabs: Slab[]): number {
  let tax = 0
  let lower = 0
  for (const s of slabs) {
    if (income <= lower) break
    const top = Math.min(income, s.upTo)
    tax += (top - lower) * s.rate
    lower = s.upTo
  }
  return tax
}

function surchargeRate(totalIncome: number, rules: TaxRules): number {
  let r = 0
  for (const b of rules.surcharge) if (totalIncome > b.above) r = b.rate
  return r
}

export interface TaxBreakdown {
  slabTax: number
  specialTax: number
  surcharge: number
  cess: number
  total: number
  /** Net taxable gains after set-off, by bucket. */
  net: FyGains
  carryForward: LossCF
}

/**
 * Total income-tax for a financial year on `otherIncome` (slab-rate income from outside the
 * portfolio) plus portfolio gains `g`, after setting off current-year and brought-forward losses.
 * Marginal relief on surcharge is applied at the threshold crossed.
 */
export function fyTax(otherIncome: number, g: FyGains, bf: LossCF, rules: TaxRules): TaxBreakdown {
  // --- loss set-off (taxpayer-favourable order: highest-taxed buckets first) ---
  let stSlab = g.stSlab, st111A = g.st111A, lt112A = g.lt112A, lt112 = g.lt112
  let stLoss = bf.st, ltLoss = bf.lt
  if (stSlab < 0) { stLoss += -stSlab; stSlab = 0 }
  if (st111A < 0) { stLoss += -st111A; st111A = 0 }
  if (lt112A < 0) { ltLoss += -lt112A; lt112A = 0 }
  if (lt112 < 0) { ltLoss += -lt112; lt112 = 0 }
  // LT losses only against LT gains: 112 first (no exemption), then 112A
  let use = Math.min(ltLoss, lt112); lt112 -= use; ltLoss -= use
  use = Math.min(ltLoss, lt112A); lt112A -= use; ltLoss -= use
  // ST losses against anything: slab first, then 111A, 112, 112A
  use = Math.min(stLoss, stSlab); stSlab -= use; stLoss -= use
  use = Math.min(stLoss, st111A); st111A -= use; stLoss -= use
  use = Math.min(stLoss, lt112); lt112 -= use; stLoss -= use
  use = Math.min(stLoss, lt112A); lt112A -= use; stLoss -= use

  if (rules.treatyExemptGains) {
    stSlab = 0; st111A = 0; lt112A = 0; lt112 = 0
  }

  const normal = Math.max(0, otherIncome) + stSlab
  let a111A = st111A, a112A = Math.max(0, lt112A - rules.eqExemption), a112 = lt112
  // Residents may absorb unused basic exemption against special-rate gains; NRIs may not.
  if (rules.residency === 'resident') {
    let unused = Math.max(0, rules.slabs[0].upTo - normal)
    let u = Math.min(unused, a111A); a111A -= u; unused -= u
    u = Math.min(unused, a112); a112 -= u; unused -= u
    u = Math.min(unused, a112A); a112A -= u; unused -= u
  }
  const total = normal + st111A + lt112A + lt112

  const compute = (rateOverride?: number) => {
    let st = slabTax(normal, rules.slabs)
    if (rules.residency === 'resident' && total <= rules.rebateLimit) st = Math.max(0, st - rules.rebateMax)
    const sp = a111A * rules.eqSTCG + a112A * rules.eqLTCG + a112 * rules.otherLTCG
    const r = rateOverride ?? surchargeRate(total, rules)
    const sc = st * r + sp * Math.min(r, rules.cgSurchargeCap)
    return { st, sp, sc }
  }
  let { st, sp, sc } = compute()
  // Marginal relief: tax+surcharge may not exceed tax at the threshold plus the income above it.
  for (let i = rules.surcharge.length - 1; i >= 0; i--) {
    const b = rules.surcharge[i]
    if (total > b.above) {
      const lowerRate = i === 0 ? 0 : rules.surcharge[i - 1].rate
      const atLower = compute(lowerRate)
      const cap = atLower.st + atLower.sp + atLower.sc + (total - b.above)
      if (st + sp + sc > cap) sc = Math.max(0, cap - st - sp)
      break
    }
  }
  const cess = (st + sp + sc) * rules.cess
  return {
    slabTax: st,
    specialTax: sp,
    surcharge: sc,
    cess,
    total: st + sp + sc + cess,
    net: { stSlab, st111A, lt112A, lt112 },
    carryForward: { st: stLoss, lt: ltLoss },
  }
}

/** Tax on the portfolio's gains only: total minus the tax the other income would bear alone. */
export function incrementalTax(otherIncome: number, g: FyGains, bf: LossCF, rules: TaxRules): number {
  const base = fyTax(otherIncome, { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }, { st: 0, lt: 0 }, rules).total
  return fyTax(otherIncome, g, bf, rules).total - base
}

/** NRI tax deducted at source on redemption (rates before surcharge/cess), for cash-flow display. */
export function nriTdsRate(cls: TaxClass, longTerm: boolean, rules: TaxRules): number {
  const base = cls === 'specified' ? 0.3 : cls === 'equity' ? (longTerm ? rules.eqLTCG : rules.eqSTCG) : longTerm ? rules.otherLTCG : 0.3
  return base * (1 + rules.cgSurchargeCap) * (1 + rules.cess)
}

/**
 * Allocation-free total tax — the same computation as fyTax(...).total, used in the simulator's
 * inner loop. Tested for equality with fyTax.
 */
export function fyTaxTotal(otherIncome: number, gSlab: number, g111A: number, g112A: number, g112: number, bfSt: number, bfLt: number, rules: TaxRules): number {
  let stSlab = gSlab, st111A = g111A, lt112A = g112A, lt112 = g112
  let stLoss = bfSt, ltLoss = bfLt
  if (stSlab < 0) { stLoss -= stSlab; stSlab = 0 }
  if (st111A < 0) { stLoss -= st111A; st111A = 0 }
  if (lt112A < 0) { ltLoss -= lt112A; lt112A = 0 }
  if (lt112 < 0) { ltLoss -= lt112; lt112 = 0 }
  let use = ltLoss < lt112 ? ltLoss : lt112; lt112 -= use; ltLoss -= use
  use = ltLoss < lt112A ? ltLoss : lt112A; lt112A -= use; ltLoss -= use
  use = stLoss < stSlab ? stLoss : stSlab; stSlab -= use; stLoss -= use
  use = stLoss < st111A ? stLoss : st111A; st111A -= use; stLoss -= use
  use = stLoss < lt112 ? stLoss : lt112; lt112 -= use; stLoss -= use
  use = stLoss < lt112A ? stLoss : lt112A; lt112A -= use; stLoss -= use
  if (rules.treatyExemptGains) { stSlab = 0; st111A = 0; lt112A = 0; lt112 = 0 }
  const normal = (otherIncome > 0 ? otherIncome : 0) + stSlab
  let a111A = st111A, a112A = lt112A - rules.eqExemption, a112 = lt112
  if (a112A < 0) a112A = 0
  if (rules.residency === 'resident') {
    let unused = rules.slabs[0].upTo - normal
    if (unused > 0) {
      let u = unused < a111A ? unused : a111A; a111A -= u; unused -= u
      u = unused < a112 ? unused : a112; a112 -= u; unused -= u
      u = unused < a112A ? unused : a112A; a112A -= u
    }
  }
  const total = normal + st111A + lt112A + lt112
  let st = slabTax(normal, rules.slabs)
  if (rules.residency === 'resident' && total <= rules.rebateLimit) st = st > rules.rebateMax ? st - rules.rebateMax : 0
  const sp = a111A * rules.eqSTCG + a112A * rules.eqLTCG + a112 * rules.otherLTCG
  const sur = rules.surcharge
  let bi = -1
  for (let i = 0; i < sur.length; i++) if (total > sur[i].above) bi = i
  let sc = 0
  if (bi >= 0) {
    const r = sur[bi].rate
    const cap = rules.cgSurchargeCap
    sc = st * r + sp * (r < cap ? r : cap)
    const lr = bi === 0 ? 0 : sur[bi - 1].rate
    const lim = st + sp + st * lr + sp * (lr < cap ? lr : cap) + (total - sur[bi].above)
    if (st + sp + sc > lim) sc = lim - st - sp > 0 ? lim - st - sp : 0
  }
  return (st + sp + sc) * (1 + rules.cess)
}
