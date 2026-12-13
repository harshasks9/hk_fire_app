/**
 * Independent checks of the engine against closed-form results and invariants. Run by
 * `npm test` (tests/validation.test.ts) and live on the site's Methodology › Validation page.
 */
import { K, CMA_BASE, cloneCMA, ASSETS } from './assets.ts'
import { FUNDS, type FundModel } from './funds.ts'
import { DEFAULT_RULES, fyTax, fyTaxTotal, type TaxRules } from './tax.ts'
import { Simulator, Lots, sellUnits, type PathPrep, type SimInput, type SaleOut } from './sim.ts'
import { ScenarioGen, type PathMarket } from './scenario.ts'
import { DEFAULT_PLAN, DEFAULT_STRATEGY, type Plan } from './profile.ts'
import { analyseCorpus, buildInput, mergeRaw, rawSingle, rootFromGrid, finaliseSingle, newMarket } from './analysis.ts'
import { CANDIDATES } from './library.ts'
import { Rng } from './rng.ts'

export interface Check { id: number; area: string; name: string; passed: boolean; detail: string }

const NO_TAX: TaxRules = { ...DEFAULT_RULES, treatyExemptGains: true, sttEquityRedemption: 0, stampDutyPurchase: 0 }

const testFund = (o: Partial<FundModel> = {}): FundModel => ({
  id: 'test', name: 'Test fund', short: 'Test', category: 'test', roles: ['core'], ter: 0, terSource: 'assumed',
  weights: { cash: 1 }, lookThrough: 'assumed', taxClass: 'equity', ltMonths: 12, exitLoad: { rate: 0, days: 0 },
  active: false, alpha: 0, alphaSd: 0, te: 0, openForLumpSum: true, replacement: 'test', note: '', ...o,
})

function input(o: Partial<SimInput> = {}): SimInput {
  return {
    months: 120, startAge: 42, preFactor: 1, targetToday: 1e5,
    categories: [{ id: 'a', label: 'a', share: 1, premium: 0, fromAge: 0, toAge: 200 }],
    incomes: [], oneTimes: [], otherIncomeToday: 0,
    funds: [testFund()], weights: [1], liquidityIndex: -1, reserveMonths: null,
    strategy: { ...DEFAULT_STRATEGY, refill: 'none', rebalance: 'none', harvest: false, source: 'proRata' },
    rules: NO_TAX, shockRules: null, shockFromMonth: 0, basisFraction: 1, basisHeldMonths: 0, existingLots: null,
    bom: true, managerFailure: null, extraMonthly: [], ...o,
  }
}

/** A deterministic prep: every fund earns `r` per month, CPI grows `i` per month. */
function prep(inp: SimInput, r: number, i: number): PathPrep {
  const T = inp.months, F = inp.funds.length
  const fundR = new Float64Array(F * T).fill(r)
  for (let f = 0; f < F; f++) for (let t = 0; t < T; t++) fundR[f * T + t] = r - inp.funds[f].ter / 12
  const cpi = new Float64Array(T + 1)
  cpi[0] = 1
  for (let t = 0; t < T; t++) cpi[t + 1] = cpi[t] * (1 + i)
  const need = new Float64Array(T), spend = new Float64Array(T)
  for (let t = 0; t < T; t++) { need[t] = inp.targetToday * inp.preFactor * cpi[t]; spend[t] = need[t] }
  return { fundR, cpi, need, spendPart: spend, otherIncome: new Float64Array(T), eqIdx: new Float64Array(T + 1).fill(1), cash: new Float64Array(T).fill(r) }
}

const close = (a: number, b: number, rel = 1e-6, abs = 1e-3) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)))

export function runValidation(): Check[] {
  const out: Check[] = []
  const add = (area: string, name: string, passed: boolean, detail: string) => out.push({ id: out.length + 1, area, name, passed, detail })

  // 1. zero return, zero inflation
  {
    const inp = input({ months: 120 })
    const r = new Simulator(inp).run(prep(inp, 0, 0), 120 * 1e5, false)
    const inp2 = input({ months: 121 })
    const r2 = new Simulator(inp2).run(prep(inp2, 0, 0), 120 * 1e5, false)
    add('Cash flows', 'Zero return, zero inflation: ₹1.2 Cr at ₹1 L/month lasts exactly 120 months',
      !r.depleted && close(r.terminalNominal, 0) && r2.depleted && r2.depletionMonth === 120,
      `120-month run: depleted=${r.depleted}, terminal=${r.terminalNominal.toFixed(2)}; 121-month run: shortfall first at month ${r2.depletionMonth}`)
  }
  // 2. constant-return annuity (beginning of month)
  {
    const m = 0.008, n = 240, W = 1e5
    const pv = (W * (1 - Math.pow(1 + m, -n)) / m) * (1 + m)
    const inp = input({ months: n })
    const r = new Simulator(inp).run(prep(inp, m, 0), pv, false)
    add('Cash flows', 'Constant-return annuity (annuity-due): PV = W·(1−(1+r)^−n)/r·(1+r) exhausts exactly', !r.depleted && Math.abs(r.terminalNominal) < 1e-6 * pv,
      `PV ₹${(pv / 1e7).toFixed(4)} Cr; terminal ₹${r.terminalNominal.toFixed(4)}`)
  }
  // 3. inflation-adjusted perpetuity
  {
    const m = 0.009, i = 0.005, W = 1e5
    const C = (W * (1 + m)) / (m - i)
    const inp = input({ months: 600 })
    const r = new Simulator(inp).run(prep(inp, m, i), C, false)
    add('Cash flows', 'Growing perpetuity: C = W·(1+r)/(r−i) keeps real wealth exactly constant', close(r.terminalReal, C, 1e-9), `C ₹${(C / 1e7).toFixed(3)} Cr; real terminal ₹${(r.terminalReal / 1e7).toFixed(6)} Cr after 50 years`)
  }
  // 4. monthly vs annual compounding (generator)
  {
    const cma = cloneCMA(CMA_BASE)
    const gen = new ScenarioGen({ model: 'gaussian', cma, months: 120, tDf: 5, blockYears: 5, history: [], historyEquityHaircut: 0, deterministic: true })
    const mk = newMarket(120)
    gen.generate(1, 0, mk)
    let g = 1
    for (let t = 0; t < 120; t++) g *= 1 + mk.r[t * K]
    const ann = Math.pow(g, 1 / 10) - 1
    add('Compounding', 'Monthly steps compound to the stated annual (geometric) return', close(ann, cma.assets.inLarge.ret, 1e-9), `assumed ${(cma.assets.inLarge.ret * 100).toFixed(2)}%, realised ${(ann * 100).toFixed(6)}% over 10 years of monthly steps`)
  }
  // 5. beginning vs end of month
  {
    const m = 0.008, n = 240, W = 1e5
    const pvEnd = (W * (1 - Math.pow(1 + m, -n))) / m
    const inp = input({ months: n, bom: false })
    const r = new Simulator(inp).run(prep(inp, m, 0), pvEnd, false)
    const inpB = input({ months: n, bom: true })
    const rB = new Simulator(inpB).run(prep(inpB, m, 0), pvEnd, false)
    add('Cash flows', 'End-of-month withdrawals need W·(1−(1+r)^−n)/r; beginning-of-month needs (1+r)× more', !r.depleted && Math.abs(r.terminalNominal) < 1e-6 * pvEnd && rB.depleted,
      `EOM terminal ₹${r.terminalNominal.toFixed(4)}; the same corpus with BOM withdrawals runs short (month ${rB.depletionMonth})`)
  }
  // 6. FIFO
  {
    const lots = new Lots()
    lots.add(100, 10, -24)
    lots.add(100, 20, -6)
    const so: SaleOut = { g: { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }, costs: 0, principal: 0, gain: 0 }
    sellUnits(lots, testFund(), 150, 30, 0, DEFAULT_RULES, true, so)
    add('Tax', 'FIFO: oldest lot sold first, holding period per lot', close(so.g.lt112A, 2000) && close(so.g.st111A, 500) && close(lots.total, 50),
      `sold 150 units @30 from lots 100@10 (24m) and 100@20 (6m): LTCG ${so.g.lt112A}, STCG ${so.g.st111A}, units left ${lots.total}`)
  }
  // 7. partial gains
  {
    const lots = new Lots()
    lots.add(1000, 50, -36)
    const so: SaleOut = { g: { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }, costs: 0, principal: 0, gain: 0 }
    sellUnits(lots, testFund(), 1000, 100, 0, DEFAULT_RULES, true, so)
    add('Tax', 'Only the gain portion of a redemption is taxable (principal returned tax-free)', close(so.principal, 50000) && close(so.gain, 50000),
      `₹1,00,000 redeemed at 50% embedded gain: principal ₹${so.principal}, taxable gain ₹${so.gain}`)
  }
  // 8. exemption
  {
    const r1 = fyTax(5e5, { stSlab: 0, st111A: 0, lt112A: 1.25e5, lt112: 0 }, { st: 0, lt: 0 }, DEFAULT_RULES).total - fyTax(5e5, { stSlab: 0, st111A: 0, lt112A: 0, lt112: 0 }, { st: 0, lt: 0 }, DEFAULT_RULES).total
    const r2 = fyTax(5e5, { stSlab: 0, st111A: 0, lt112A: 2.25e5, lt112: 0 }, { st: 0, lt: 0 }, DEFAULT_RULES).total
    add('Tax', '₹1.25 L equity LTCG exemption: ₹1.25 L of gains → no tax; ₹2.25 L → 12.5% × ₹1 L + 4% cess', close(r1, 0) && close(r2, 13000),
      `incremental tax at ₹1.25 L: ₹${r1.toFixed(0)}; total tax with ₹5 L other income and ₹2.25 L LTCG: ₹${r2.toFixed(0)} (slab tax rebated under s.87A)`)
  }
  // 9. rebalancing tax
  {
    const f1 = testFund({ id: 'g' }), f2 = testFund({ id: 'c', weights: { cash: 1 } })
    const base = input({ months: 36, funds: [f1, f2], weights: [0.5, 0.5], rules: { ...DEFAULT_RULES }, targetToday: 1 })
    const p = prep(base, 0, 0)
    for (let t = 0; t < 36; t++) p.fundR[t] = 0.02 // fund 1 grows
    const a = new Simulator({ ...base, strategy: { ...base.strategy, rebalance: 'annual' } }).run(p, 1e8, false)
    const b = new Simulator({ ...base, strategy: { ...base.strategy, rebalance: 'none' } }).run(p, 1e8, false)
    add('Tax', 'Rebalancing sales are taxed and the tax is paid from the portfolio', a.totalTaxRebal > 0 && b.totalTaxRebal === 0 && a.terminalNominal < b.terminalNominal,
      `annual rebalancing tax ₹${(a.totalTaxRebal / 1e5).toFixed(2)} L vs none without rebalancing; terminal ₹${(a.terminalNominal / 1e7).toFixed(3)} Cr vs ₹${(b.terminalNominal / 1e7).toFixed(3)} Cr`)
  }
  // 10. depletion & failure
  {
    const inp = input({ months: 60 })
    const r = new Simulator(inp).run(prep(inp, 0, 0), 30.5e5, false)
    add('Cash flows', 'Depletion detected in the first month the need cannot be met; later needs accrue as shortfall', r.depleted && r.depletionMonth === 30 && r.shortfallMonths === 30 && r.terminalSigned < 0,
      `₹30.5 L at ₹1 L/month: first shortfall month ${r.depletionMonth}, shortfall months ${r.shortfallMonths}, signed terminal ₹${(r.terminalSigned / 1e5).toFixed(2)} L`)
  }
  // 11. historical replay
  {
    const history = [
      { year: 2001, inLarge: 0.1, inMidSmall: 0.1, intlEq: 0.1, gold: 0.1, debt: 0.1, cash: 0.1, cpi: 0.05 },
      { year: 2002, inLarge: -0.2, inMidSmall: -0.2, intlEq: -0.2, gold: 0, debt: 0.05, cash: 0.05, cpi: 0.03 },
      { year: 2003, inLarge: 0.5, inMidSmall: 0.6, intlEq: 0.2, gold: 0.1, debt: 0.06, cash: 0.05, cpi: 0.04 },
    ]
    const gen = new ScenarioGen({ model: 'replay', cma: CMA_BASE, months: 48, tDf: 5, blockYears: 5, history, historyEquityHaircut: 0 })
    const mk = newMarket(48)
    gen.generate(1, 1, mk)
    const yr = (y: number) => { let g = 1; for (let t = y * 12; t < y * 12 + 12; t++) g *= 1 + mk.r[t * K]; return g - 1 }
    const ok = close(yr(0), -0.2, 1e-9) && close(yr(1), 0.5, 1e-9) && close(yr(2), 0.1, 1e-9) && close(yr(3), -0.2, 1e-9)
    add('History', 'Historical replay reproduces each calendar year exactly and wraps at the end of the data', ok,
      `path starting 2002: years compound to ${[0, 1, 2, 3].map((y) => (yr(y) * 100).toFixed(1) + '%').join(', ')} (2002, 2003, wrap to 2001, 2002)`)
  }
  // 12. reproducibility
  {
    const plan: Plan = { ...DEFAULT_PLAN, today: '2026-12-13' }
    const a = rawSingle(plan, 50e7, {}, 0, 40)
    const b = mergeRaw([rawSingle(plan, 50e7, {}, 0, 17), rawSingle(plan, 50e7, {}, 17, 40)])
    const c = rawSingle({ ...plan, seed: plan.seed + 1 }, 50e7, {}, 0, 40)
    const same = a.termNom.every((v, i) => v === b.termNom[i])
    const diff = a.termNom.some((v, i) => v !== c.termNom[i])
    add('Monte Carlo', 'Same seed ⇒ identical results, however the paths are split across workers; new seed ⇒ new paths', same && diff, `40 paths: split-run identical=${same}; different seed differs=${diff}`)
  }
  // 13. weights
  {
    const sums = [DEFAULT_PLAN.portfolio, ...CANDIDATES.map((c) => c.holdings)].map((h) => h.reduce((s, x) => s + x.weight, 0))
    const fundSums = FUNDS.map((f) => Object.values(f.weights).reduce((s, x) => s + (x ?? 0), 0))
    const inp = buildInput({ ...DEFAULT_PLAN, portfolio: [{ fundId: 'uti-nifty50', weight: 3 }, { fundId: 'kotak-arb', weight: 1 }, { fundId: 'hdfc-gold-fof', weight: 1 }, { fundId: 'ppfas-flexi', weight: 1 }] })
    const ok = sums.every((s) => close(s, 1, 1e-9)) && fundSums.every((s) => close(s, 1, 1e-9)) && close(inp.weights.reduce((a, b) => a + b, 0), 1, 1e-12)
    add('Portfolio', 'Portfolio weights and every fund’s look-through weights sum to 100%', ok, `${sums.length} portfolios, ${fundSums.length} funds checked; unnormalised input normalised to ${inp.weights.reduce((a, b) => a + b, 0)}`)
  }
  // 14. nominal vs real
  {
    const i = 0.005, m = 0.01
    const inp = input({ months: 120, targetToday: 0 })
    const r = new Simulator(inp).run(prep(inp, m, i), 1e7, false)
    const expectNom = 1e7 * Math.pow(1 + m, 120), expectReal = expectNom / Math.pow(1 + i, 120)
    add('Conversions', 'Real value = nominal ÷ cumulative CPI; today’s money = Jan-2029 rupees ÷ pre-retirement inflation', close(r.terminalNominal, expectNom, 1e-9) && close(r.terminalReal, expectReal, 1e-9),
      `nominal ₹${(r.terminalNominal / 1e7).toFixed(4)} Cr, real ₹${(r.terminalReal / 1e7).toFixed(4)} Cr (expected ₹${(expectReal / 1e7).toFixed(4)} Cr)`)
  }
  // 15. fees counted once
  {
    const inp = input({ months: 12, targetToday: 0, funds: [testFund({ ter: 0.012 })] })
    const r = new Simulator(inp).run(prep(inp, 0, 0), 1e7, false)
    const expect = 1e7 * Math.pow(1 - 0.012 / 12, 12)
    add('Fees', 'Expense ratio deducted once, monthly, from gross index returns (no double count)', close(r.terminalNominal, expect, 1e-9), `1.2% TER on a flat market: ₹1 Cr → ₹${(r.terminalNominal / 1e5).toFixed(3)} L (expected ₹${(expect / 1e5).toFixed(3)} L)`)
  }
  // 16. FY reconciliation & no double tax
  {
    const plan: Plan = { ...DEFAULT_PLAN, today: '2026-12-13' }
    const inp = buildInput(plan)
    const gen = new ScenarioGen({ model: 'studentT', cma: plan.cma, months: inp.months, tDf: 5, blockYears: 5, history: [], historyEquityHaircut: 0 })
    const mk = newMarket(inp.months)
    let maxErr = 0, fys = 0
    for (let p = 0; p < 5; p++) {
      gen.generate(plan.seed, p, mk)
      const sim = new Simulator(inp)
      sim.fyLog = []
      const { preparePath } = simModule
      sim.run(preparePath(inp, mk, plan.seed, p), 40e7, false)
      for (const e of sim.fyLog) { maxErr = Math.max(maxErr, Math.abs(e.charged - e.exact)); fys++ }
    }
    let fastMax = 0
    const rng = new Rng(5, 5)
    for (let k = 0; k < 2000; k++) {
      const g = { stSlab: (rng.uniform() - 0.3) * 4e7, st111A: (rng.uniform() - 0.3) * 4e7, lt112A: (rng.uniform() - 0.3) * 6e7, lt112: (rng.uniform() - 0.3) * 2e7 }
      const oi = rng.uniform() * 3e7
      const bf = { st: rng.uniform() * 1e6, lt: rng.uniform() * 1e6 }
      const rules = { ...DEFAULT_RULES, residency: rng.uniform() < 0.5 ? ('resident' as const) : ('nri' as const) }
      fastMax = Math.max(fastMax, Math.abs(fyTax(oi, g, bf, rules).total - fyTaxTotal(oi, g.stSlab, g.st111A, g.lt112A, g.lt112, bf.st, bf.lt, rules)))
    }
    add('Tax', 'Tax charged redemption-by-redemption reconciles exactly to each financial year’s liability', maxErr < 1 && fastMax < 1e-6,
      `${fys} financial years across 5 paths: max difference ₹${maxErr.toFixed(4)}; fast vs reference tax function over 2,000 random cases: max diff ₹${fastMax.toExponential(1)}`)
  }
  // 17. selection vs validation independence
  {
    const gen = new ScenarioGen({ model: 'studentT', cma: CMA_BASE, months: 600, tDf: 5, blockYears: 5, history: [], historyEquityHaircut: 0 })
    const a = newMarket(600), b = newMarket(600)
    gen.generate(DEFAULT_PLAN.seed + 101, 0, a)
    gen.generate(DEFAULT_PLAN.seed + 202, 0, b)
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
    const n = 600
    for (let t = 0; t < n; t++) { const x = a.r[t * K], y = b.r[t * K]; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y }
    const corr = (sxy - (sx * sy) / n) / Math.sqrt((sxx - (sx * sx) / n) * (syy - (sy * sy) / n))
    add('Optimisation', 'Portfolio selection (training seed) and reported results (validation seed) use independent paths', Math.abs(corr) < 0.15, `correlation of equity returns between training and validation path 0: ${corr.toFixed(3)}`)
  }
  // 18. infeasible legacy
  {
    const grid = [1, 2, 3, 4]
    const hDecreasing = [-1, -1.5, -2, -2.5]
    const hFlat = [-1, -0.8, -0.6, -0.4]
    const rootNaN = rootFromGrid(grid, hDecreasing)
    const rootInf = rootFromGrid(grid, hFlat)
    // engine-level: real return 0 ⇒ a 2× real legacy is unreachable at any corpus
    const inp = input({ months: 120 })
    const p = prep(inp, 0.005, 0.005)
    const sim = new Simulator(inp)
    const hs = [1e7, 1e8, 1e9].map((C) => sim.run(p, C, false).terminalReal - 2 * C)
    add('Objectives', 'Legacy targets that no corpus can reach are reported as infeasible, not as a very large number', Number.isNaN(rootNaN) && rootInf === Infinity && hs[2] < hs[1] && hs[1] < hs[0],
      `margin falling with corpus ⇒ infeasible (root=${rootNaN}); rising but short ⇒ "beyond range" (root=${rootInf}); zero real return: margin ${hs.map((h) => (h / 1e7).toFixed(1)).join(' > ')} Cr`)
  }
  // 19. closed form vs engine
  {
    const plan: Plan = { ...DEFAULT_PLAN, today: '2026-12-13', model: 'studentT', rules: NO_TAX, portfolio: [{ fundId: 'uti-nifty50', weight: 1 }], liquidityFundId: null, strategy: { ...DEFAULT_STRATEGY, refill: 'none', rebalance: 'none', harvest: false } }
    const inp = buildInput(plan)
    const gen = new ScenarioGen({ model: 'studentT', cma: plan.cma, months: inp.months, tDf: 5, blockYears: 5, history: [], historyEquityHaircut: 0 })
    const mk = newMarket(inp.months)
    let maxRel = 0
    for (let path = 0; path < 6; path++) {
      gen.generate(plan.seed, path, mk)
      const pp = simModule.preparePath(inp, mk, plan.seed, path)
      let D = 1, pv = 0
      for (let t = 0; t < inp.months; t++) { pv += pp.need[t] / D; D *= 1 + pp.fundR[t] }
      const r1 = new Simulator(inp).run(pp, pv * 1.000001, false)
      const r2 = new Simulator(inp).run(pp, pv * 0.999, false)
      // the 1e-6 excess corpus compounds to 1e-6·PV·Π(1+r) by the end
      maxRel = Math.max(maxRel, Math.abs(r1.terminalSigned - pv * 1e-6 * D) / (pv * 1e-6 * D))
      if (r1.depleted || !r2.depleted) maxRel = Infinity
    }
    add('Monte Carlo', 'Closed-form present value of withdrawals equals the simulator’s break-even corpus on random paths (tax-free, single fund)', maxRel < 1e-3, `6 stochastic paths: corpus = PV survives, 0.1% less fails; terminal equals the compounded 1e-6 excess to within ${(maxRel * 100).toFixed(3)}%`)
  }
  // 20. distribution moments
  {
    const cma = cloneCMA(CMA_BASE)
    cma.uncertainty = { equity: 0, bonds: 0, gold: 0, inflation: 0 }
    const results: string[] = []
    let ok = true
    for (const model of ['gaussian', 'studentT', 'regime'] as const) {
      const gen = new ScenarioGen({ model, cma, months: 1200, tDf: 5, blockYears: 5, history: [], historyEquityHaircut: 0 })
      const mk = newMarket(1200)
      let s = 0, ss = 0, n = 0, c = 0, sx = 0, sy = 0, sxx = 0, syy = 0
      for (let p = 0; p < 40; p++) {
        gen.generate(7, p, mk)
        for (let t = 0; t < 1200; t++) {
          const x = Math.log(1 + mk.r[t * K]), y = Math.log(1 + mk.r[t * K + 1])
          s += x; ss += x * x; n++; c += x * y; sx += x; sy += y; sxx += x * x; syy += y * y
        }
      }
      const vol = Math.sqrt((ss / n - (s / n) ** 2) * 12)
      const corr = (c / n - (sx / n) * (sy / n)) / Math.sqrt((sxx / n - (sx / n) ** 2) * (syy / n - (sy / n) ** 2))
      results.push(`${model}: vol ${(vol * 100).toFixed(1)}%, ρ(large,mid) ${corr.toFixed(2)}`)
      if (Math.abs(vol - cma.assets.inLarge.vol) > 0.02 || Math.abs(corr - cma.corr[0][1]) > 0.06) ok = false
    }
    add('Monte Carlo', 'Generated volatility and correlation match the assumptions (all three stochastic models)', ok, `target vol ${(cma.assets.inLarge.vol * 100).toFixed(0)}%, ρ ${cma.corr[0][1]}. ${results.join('; ')}`)
  }
  // 21. single analysis sanity: deterministic engine success matches PV
  {
    const plan: Plan = { ...DEFAULT_PLAN, today: '2026-12-13', paths: 50 }
    const s = analyseCorpus(plan, 1e12, 30)
    add('Objectives', 'An enormous corpus always funds the withdrawals (probability 100%)', s.probFull === 1, `₹1,00,000 Cr corpus: probability ${s.probFull}`)
    void finaliseSingle
  }
  void ASSETS
  return out
}

import * as simModule from './sim.ts'
export type { PathMarket }
