/**
 * Portfolio optimiser.
 *
 * Screening uses an exact closed form for a constant-mix (monthly-rebalanced), pre-tax portfolio:
 * with beginning-of-month withdrawals w_t and gross portfolio returns R_t,
 *   W_T = C·Π R_t − Σ_t w_t·Π_{s≥t} R_s,
 * and once wealth is negative it can never recover, so "never depleted" ⇔ W_T ≥ 0 ⇔
 *   C ≥ PV = Σ_t w_t / Π_{s<t} R_s.
 * A real legacy of L×C additionally needs C·(G − L·CPI_T) ≥ PV·G, with G = Π R_t; if G ≤ L·CPI_T
 * the legacy is unreachable on that path at any corpus.
 * Taxes enter screening as a class-weighted drag on withdrawals; finalists are then re-run in the
 * full transaction-level tax engine, on an independent validation seed.
 *
 * Selection (training) and reporting (validation) use different seeds, and the finalists are
 * scored under three return models and two capital-market assumption sets to avoid fitting one.
 */
import { CMA_PRESETS } from './assets.ts'
import { FUND_BY_ID, fundEquityShare } from './funds.ts'
import { buildInput, makeGen, newMarket } from './analysis.ts'
import { preparePath } from './sim.ts'
import type { Holding, Plan } from './profile.ts'
import { quantile } from './rng.ts'

export const ROLE_UNIVERSE = {
  core: ['uti-nifty50', 'mo-nifty500', 'ppfas-flexi', 'hdfc-flexi', 'icici-largecap', 'icici-baf'],
  growth: ['mo-midcap150', 'uti-next50', 'kotak-midcap', 'ppfas-flexi', 'uti-mom30', 'sbi-contra'],
  diversifier: ['hdfc-gold-fof', 'nippon-goldsavings', 'icici-multiasset', 'hdfc-corpbond', 'hdfc-baf', 'bharatbond-2032-fof'],
  liquidity: ['kotak-arb', 'tata-arb', 'icici-moneymkt', 'ppfas-liquid'],
}

/** Approximate lifetime tax per rupee withdrawn, by tax class (screening only). */
export const TAX_DRAG = { equity: 0.11, other: 0.12, specified: 0.22 }

interface Bank {
  ids: string[]
  N: number
  T: number
  r: Float32Array[] // per fund: N × T gross (1 + r)
  need: Float32Array // N × T nominal need
  cpiT: Float64Array // N
}

function buildBank(plan: Plan, ids: string[], N: number, seed: number, model: Plan['model'], cma: Plan['cma']): Bank {
  // a portfolio holding every fund: preparePath computes each fund's returns once per path
  const portfolio: Holding[] = ids.map((id) => ({ fundId: id, weight: 1 / ids.length }))
  const inp = buildInput({ ...plan, portfolio, cma }, { portfolio, liquidityFundId: null, reserveMonths: null })
  const T = inp.months
  const gen = makeGen({ ...plan, cma }, T, { model, cma })
  const mkt = newMarket(T)
  const r = ids.map(() => new Float32Array(N * T))
  const need = new Float32Array(N * T)
  const cpiT = new Float64Array(N)
  for (let p = 0; p < N; p++) {
    gen.generate(seed, p, mkt)
    const prep = preparePath(inp, mkt, seed, p)
    for (let f = 0; f < ids.length; f++) for (let t = 0; t < T; t++) r[f][p * T + t] = 1 + prep.fundR[f * T + t]
    for (let t = 0; t < T; t++) need[p * T + t] = prep.need[t]
    cpiT[p] = prep.cpi[T]
  }
  return { ids, N, T, r, need, cpiT }
}

export interface FastEval { fi: number; preserve: number; legacyFeasible: number }

/** Required corpus at confidence c for a weight vector over bank funds (sparse). */
export function fastEval(b: Bank, idx: number[], w: number[], c: number, legacy: number): FastEval {
  const { N, T } = b
  let drag = 0
  for (let j = 0; j < idx.length; j++) drag += w[j] * TAX_DRAG[FUND_BY_ID[b.ids[idx[j]]].taxClass]
  const gross = 1 / (1 - drag)
  const fi = new Float64Array(N), pr = new Float64Array(N)
  let feas = 0
  const arrs = idx.map((i) => b.r[i])
  for (let p = 0; p < N; p++) {
    let D = 1, pv = 0
    const o = p * T
    for (let t = 0; t < T; t++) {
      pv += b.need[o + t] / D
      let R = 0
      for (let j = 0; j < arrs.length; j++) R += w[j] * arrs[j][o + t]
      D *= R
    }
    pv *= gross
    fi[p] = pv
    const G = D, cT = b.cpiT[p]
    pr[p] = G > 1 * cT ? (pv * G) / (G - cT) : Infinity
    if (G > legacy * cT) feas++
  }
  fi.sort(); pr.sort()
  return { fi: quantile(fi, c), preserve: quantile(pr, c), legacyFeasible: feas / N }
}

export interface OptCandidate { holdings: Holding[]; train: number; trainPreserve: number; valid?: number; robust?: number; scenarios?: number[]; equity: number; reserveMonths: number }

export interface OptResult {
  combosScreened: number
  weightSetsScreened: number
  topCombos: { ids: string[]; train: number }[]
  finalists: OptCandidate[]
  chosen: OptCandidate
  /** Best screened mix if the objective were real-capital preservation instead. */
  preserveBest: OptCandidate
  scenarioLabels: string[]
  note: string
}

function equityOf(ids: string[], w: number[]) {
  return ids.reduce((s, id, j) => s + w[j] * fundEquityShare(FUND_BY_ID[id]), 0)
}

/** Policy caps: gold's long-run real return is highly uncertain, so a single gold fund is capped. */
export const GOLD_CAP = 0.2
export const DIVERSIFIER_CAP = 0.5
export const MAX_RESERVE_MONTHS = 60
/** Reference corpus for converting liquidity weight to months of withdrawals during screening (30× annual need). */
export const REF_MULTIPLE = 30

export function optimise(plan: Plan, N = 400, progress?: (msg: string, frac: number) => void): OptResult {
  const c = plan.confidence
  const allIds = Array.from(new Set([...ROLE_UNIVERSE.core, ...ROLE_UNIVERSE.growth, ...ROLE_UNIVERSE.diversifier, ...ROLE_UNIVERSE.liquidity])).filter((id) => FUND_BY_ID[id]?.openForLumpSum)
  const pos = (id: string) => allIds.indexOf(id)
  const trainSeed = plan.seed + 101
  const validSeed = plan.seed + 202
  progress?.('Generating training paths', 0)
  const train = buildBank(plan, allIds, N, trainSeed, plan.model, plan.cma)
  // ---- stage 1: fund choice with neutral role weights
  const baseW = [0.5, 0.2, 0.2, 0.1]
  const combos: { ids: string[]; train: number }[] = []
  const R = ROLE_UNIVERSE
  const total = R.core.length * R.growth.length * R.diversifier.length * R.liquidity.length
  let k = 0
  for (const a of R.core) for (const g of R.growth) for (const d of R.diversifier) for (const l of R.liquidity) {
    k++
    const ids = [a, g, d, l]
    if (new Set(ids).size < 4 || ids.some((id) => pos(id) < 0)) continue
    const e = fastEval(train, ids.map(pos), baseW, c, plan.legacyMultiple)
    combos.push({ ids, train: e.fi })
    if (k % 40 === 0) progress?.('Screening fund combinations', 0.05 + (0.4 * k) / total)
  }
  combos.sort((x, y) => x.train - y.train)
  const top = combos.slice(0, 6)
  // ---- stage 2: weights for the top combinations
  const sets: OptCandidate[] = []
  let ws = 0
  for (let ci = 0; ci < top.length; ci++) {
    const ids = top[ci].ids
    const dCap = FUND_BY_ID[ids[2]].weights.gold ? GOLD_CAP : DIVERSIFIER_CAP
    const lMax = MAX_RESERVE_MONTHS / (12 * REF_MULTIPLE)
    for (let a = 0.2; a <= 0.901; a += 0.05) for (let g = 0.05; g <= 0.401; g += 0.05) for (let d = 0.05; d <= dCap + 0.001; d += 0.05) {
      const l = 1 - a - g - d
      if (l < 0.025 - 1e-9 || l > lMax + 1e-9) continue
      const w = [a, g, d, l]
      const eq = equityOf(ids, w)
      if (eq < 0.3 || eq > 0.95) continue
      ws++
      const e = fastEval(train, ids.map(pos), w, c, plan.legacyMultiple)
      sets.push({ holdings: ids.map((id, j) => ({ fundId: id, weight: Math.round(w[j] * 1000) / 1000 })), train: e.fi, trainPreserve: e.preserve, equity: eq, reserveMonths: Math.round(l * 12 * REF_MULTIPLE) })
    }
    progress?.('Optimising weights', 0.45 + (0.3 * (ci + 1)) / top.length)
  }
  const preserveBest = [...sets].sort((x, y) => x.trainPreserve - y.trainPreserve)[0]
  sets.sort((x, y) => x.train - y.train)
  // keep diverse finalists: best 8, at most 3 per fund combination
  const finalists: OptCandidate[] = []
  const perCombo: Record<string, number> = {}
  for (const s of sets) {
    const key = s.holdings.map((h) => h.fundId).join('|')
    if ((perCombo[key] ?? 0) >= 3) continue
    perCombo[key] = (perCombo[key] ?? 0) + 1
    finalists.push(s)
    if (finalists.length >= 8) break
  }
  // ---- stage 3: out-of-sample robustness across models and CMA sets (validation seed)
  const scen: { label: string; model: Plan['model']; cma: Plan['cma'] }[] = [
    { label: 'Student-t · base', model: 'studentT', cma: plan.cma },
    { label: 'Gaussian · base', model: 'gaussian', cma: plan.cma },
    { label: 'Regime · base', model: 'regime', cma: plan.cma },
    { label: 'Student-t · conservative', model: 'studentT', cma: CMA_PRESETS.conservative },
    { label: 'Regime · conservative', model: 'regime', cma: CMA_PRESETS.conservative },
  ]
  const finIds = Array.from(new Set(finalists.flatMap((f) => f.holdings.map((h) => h.fundId))))
  const best = scen.map(() => Infinity)
  for (let si = 0; si < scen.length; si++) {
    progress?.(`Validating out of sample: ${scen[si].label}`, 0.75 + (0.25 * si) / scen.length)
    const bank = buildBank(plan, finIds, Math.round(N * 0.8), validSeed, scen[si].model, scen[si].cma)
    for (const f of finalists) {
      const v = fastEval(bank, f.holdings.map((h) => finIds.indexOf(h.fundId)), f.holdings.map((h) => h.weight), c, plan.legacyMultiple).fi
      ;(f.scenarios ??= []).push(v)
      if (si === 0) f.valid = v
      if (v < best[si]) best[si] = v
    }
  }
  // robust score: worst ratio to the best candidate in each scenario (minimax regret)
  for (const f of finalists) f.robust = Math.max(...f.scenarios!.map((v, i) => v / best[i]))
  finalists.sort((x, y) => x.robust! - y.robust! || x.valid! - y.valid!)
  progress?.('Done', 1)
  return {
    combosScreened: combos.length,
    weightSetsScreened: ws,
    topCombos: top,
    finalists,
    chosen: finalists[0],
    preserveBest,
    scenarioLabels: scen.map((s) => s.label),
    note: 'Screening uses a fast pre-tax constant-mix closed form with a class-based tax drag. Its corpus figures rank portfolios; they are not the plan’s required corpus. Run the full-engine comparison above (it includes F once the optimiser has run) for figures with the full tax engine.',
  }
}
