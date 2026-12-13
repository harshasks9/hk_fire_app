/**
 * The modelling universe: each fund is represented by a look-through mix of asset classes,
 * its expense ratio (deducted once, from gross index returns), an assumed long-run alpha and its
 * uncertainty, a tracking error, and its tax classification.
 *
 * Fund FACTS (TER, AUM, returns) come from research/funds.json — an UNVERIFIED web-search
 * snapshot, because this build environment could not reach AMC factsheets. Fund MODEL fields
 * (look-through weights for hybrids, alpha, tracking error) are assumptions, labelled as such.
 * Both can be overridden in the Four Funds section, or by importing verified factsheet data.
 */
import type { AssetId } from './assets.ts'
import type { TaxClass } from './tax.ts'

export type Role = 'core' | 'growth' | 'diversifier' | 'liquidity'

export interface FundModel {
  id: string
  name: string
  short: string
  category: string
  roles: Role[]
  ter: number // annual, decimal
  terSource: 'snapshot' | 'assumed'
  weights: Partial<Record<AssetId, number>>
  lookThrough: 'snapshot' | 'assumed' | 'by-mandate'
  taxClass: TaxClass
  ltMonths: number
  exitLoad: { rate: number; days: number }
  active: boolean
  alpha: number // assumed long-run excess over look-through index blend, before TER
  alphaSd: number // uncertainty in that alpha (per-path draw)
  te: number // annual tracking error
  openForLumpSum: boolean
  replacement: string // id of a credible substitute
  note: string
}

const ix = (o: Partial<FundModel> & Pick<FundModel, 'id' | 'name' | 'short' | 'category' | 'roles' | 'ter' | 'weights' | 'taxClass' | 'replacement'>): FundModel => ({
  terSource: 'snapshot',
  lookThrough: 'by-mandate',
  ltMonths: o.taxClass === 'equity' ? 12 : 24,
  exitLoad: { rate: 0, days: 0 },
  active: false,
  alpha: 0,
  alphaSd: 0.001,
  te: 0.002,
  openForLumpSum: true,
  note: '',
  ...o,
})

export const FUNDS: FundModel[] = [
  // ---------- Passive core ----------
  ix({ id: 'uti-nifty50', name: 'UTI Nifty 50 Index Fund', short: 'UTI Nifty 50', category: 'Index — Nifty 50', roles: ['core'], ter: 0.0025, weights: { inLarge: 1 }, taxClass: 'equity', replacement: 'hdfc-nifty50', note: 'Largest Nifty 50 index fund in the snapshot; TER sources range 0.17–0.26%.' }),
  ix({ id: 'hdfc-nifty50', name: 'HDFC Nifty 50 Index Fund', short: 'HDFC Nifty 50', category: 'Index — Nifty 50', roles: ['core'], ter: 0.0029, weights: { inLarge: 1 }, taxClass: 'equity', replacement: 'icici-nifty50' }),
  ix({ id: 'icici-nifty50', name: 'ICICI Prudential Nifty 50 Index Fund', short: 'ICICI Nifty 50', category: 'Index — Nifty 50', roles: ['core'], ter: 0.0024, weights: { inLarge: 1 }, taxClass: 'equity', replacement: 'uti-nifty50' }),
  ix({ id: 'mo-nifty500', name: 'Motilal Oswal Nifty 500 Index Fund', short: 'MO Nifty 500', category: 'Index — Nifty 500', roles: ['core'], ter: 0.0017, weights: { inLarge: 0.75, inMidSmall: 0.25 }, taxClass: 'equity', te: 0.004, replacement: 'uti-nifty50', note: 'Low-confidence snapshot (small AUM, TER undated). Nifty 500 is ~75% large / 25% mid-small by weight (approximate).' }),
  ix({ id: 'uti-next50', name: 'UTI Nifty Next 50 Index Fund', short: 'UTI Next 50', category: 'Index — Nifty Next 50', roles: ['growth'], ter: 0.0046, terSource: 'snapshot', weights: { inLarge: 0.6, inMidSmall: 0.4 }, lookThrough: 'assumed', taxClass: 'equity', te: 0.004, replacement: 'mo-midcap150', note: 'Modelled as 60/40 large/mid to reflect its higher volatility; an assumption, not a holdings look-through.' }),
  ix({ id: 'mo-midcap150', name: 'Motilal Oswal Nifty Midcap 150 Index Fund', short: 'MO Midcap 150', category: 'Index — Midcap 150', roles: ['growth'], ter: 0.0039, weights: { inMidSmall: 1 }, taxClass: 'equity', te: 0.004, replacement: 'kotak-midcap' }),
  ix({ id: 'uti-mom30', name: 'UTI Nifty200 Momentum 30 Index Fund', short: 'UTI Momentum 30', category: 'Index — Momentum factor', roles: ['growth'], ter: 0.0045, terSource: 'assumed', weights: { inLarge: 0.6, inMidSmall: 0.4 }, lookThrough: 'assumed', taxClass: 'equity', te: 0.08, alphaSd: 0.025, replacement: 'uti-next50', note: 'Factor strategy: high tracking error vs the broad market; factor premium assumed zero with wide uncertainty. TER conflicting in snapshot.' }),
  ix({ id: 'icici-lowvol30-fof', name: 'ICICI Prudential Nifty 100 Low Volatility 30 ETF FoF', short: 'ICICI Low Vol 30', category: 'FoF — Low volatility factor', roles: ['core', 'diversifier'], ter: 0.0011, weights: { inLarge: 0.85, cash: 0.15 }, lookThrough: 'assumed', taxClass: 'other', te: 0.05, alphaSd: 0.015, replacement: 'uti-nifty50', note: 'Domestic FoF: taxed as "other" (24-month LTCG), not equity. Low beta approximated as 85% equity + 15% cash. TER excludes the ETF TER.' }),
  // ---------- Active equity ----------
  ix({ id: 'ppfas-flexi', name: 'Parag Parikh Flexi Cap Fund', short: 'PPFAS Flexi Cap', category: 'Flexi Cap (active)', roles: ['core', 'growth'], ter: 0.0069, weights: { inLarge: 0.67, inMidSmall: 0.08, intlEq: 0.1, cash: 0.15 }, lookThrough: 'snapshot', taxClass: 'equity', active: true, alpha: 0, alphaSd: 0.015, te: 0.05, replacement: 'hdfc-flexi', note: 'Oct 2026 snapshot: 75.25% Indian equity, 10.07% overseas equity; remainder (debt/arbitrage/cash) modelled as cash. Indian equity split large/mid is an assumption.' }),
  ix({ id: 'hdfc-flexi', name: 'HDFC Flexi Cap Fund', short: 'HDFC Flexi Cap', category: 'Flexi Cap (active)', roles: ['core', 'growth'], ter: 0.0056, weights: { inLarge: 0.8, inMidSmall: 0.12, cash: 0.08 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.015, te: 0.05, replacement: 'kotak-flexi', note: 'TER conflicting in snapshot (0.56–0.77%).' }),
  ix({ id: 'kotak-flexi', name: 'Kotak Flexicap Fund', short: 'Kotak Flexicap', category: 'Flexi Cap (active)', roles: ['core', 'growth'], ter: 0.0066, weights: { inLarge: 0.75, inMidSmall: 0.22, cash: 0.03 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.015, te: 0.04, replacement: 'hdfc-flexi' }),
  ix({ id: 'icici-largecap', name: 'ICICI Prudential Large Cap Fund', short: 'ICICI Large Cap', category: 'Large Cap (active)', roles: ['core'], ter: 0.009, terSource: 'assumed', weights: { inLarge: 0.92, inMidSmall: 0.04, cash: 0.04 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.012, te: 0.035, replacement: 'uti-nifty50', note: 'TER not verified (direct-plan figures conflicting).' }),
  ix({ id: 'icici-value', name: 'ICICI Prudential Value Fund', short: 'ICICI Value', category: 'Value (active)', roles: ['core', 'growth'], ter: 0.0079, weights: { inLarge: 0.85, inMidSmall: 0.1, cash: 0.05 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.018, te: 0.06, replacement: 'sbi-contra' }),
  ix({ id: 'sbi-contra', name: 'SBI Contra Fund', short: 'SBI Contra', category: 'Contra (active)', roles: ['growth'], ter: 0.0087, weights: { inLarge: 0.65, inMidSmall: 0.25, cash: 0.1 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.018, te: 0.06, replacement: 'icici-value' }),
  ix({ id: 'kotak-midcap', name: 'Kotak Midcap Fund', short: 'Kotak Midcap', category: 'Mid Cap (active)', roles: ['growth'], ter: 0.005, weights: { inMidSmall: 0.9, inLarge: 0.07, cash: 0.03 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.02, te: 0.05, replacement: 'hdfc-midcap', note: 'Weak snapshot: TER 0.33–0.50% across sources.' }),
  ix({ id: 'hdfc-midcap', name: 'HDFC Mid Cap Fund', short: 'HDFC Mid Cap', category: 'Mid Cap (active)', roles: ['growth'], ter: 0.0076, weights: { inMidSmall: 0.9, inLarge: 0.07, cash: 0.03 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.02, te: 0.05, exitLoad: { rate: 0.01, days: 365 }, replacement: 'kotak-midcap', note: 'Capacity: very large AUM for a mid-cap mandate.' }),
  ix({ id: 'nippon-smallcap', name: 'Nippon India Small Cap Fund', short: 'Nippon Small Cap', category: 'Small Cap (active)', roles: ['growth'], ter: 0.0069, weights: { inMidSmall: 0.95, cash: 0.05 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.025, te: 0.07, exitLoad: { rate: 0.01, days: 365 }, openForLumpSum: false, replacement: 'mo-midcap150', note: 'Lump-sum subscriptions restricted (snapshot); excluded from the optimiser because a lump-sum corpus cannot be deployed into it.' }),
  // ---------- Hybrid ----------
  ix({ id: 'icici-baf', name: 'ICICI Prudential Balanced Advantage Fund', short: 'ICICI BAF', category: 'Balanced Advantage', roles: ['diversifier', 'core'], ter: 0.007, weights: { inLarge: 0.45, inMidSmall: 0.03, cash: 0.22, debt: 0.3 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.012, te: 0.03, replacement: 'hdfc-baf', note: 'Net equity varies with valuation model (typically ~30–80%); modelled at ~48% net equity, ~22% arbitrage (as cash), 30% debt. Assumption — verify on factsheet.' }),
  ix({ id: 'hdfc-baf', name: 'HDFC Balanced Advantage Fund', short: 'HDFC BAF', category: 'Balanced Advantage', roles: ['diversifier', 'core'], ter: 0.0077, weights: { inLarge: 0.52, inMidSmall: 0.08, cash: 0.12, debt: 0.28 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.012, te: 0.035, replacement: 'icici-baf', note: 'Snapshot: 68.23% gross equity, 28% debt (undated); net-of-hedge split is an assumption.' }),
  ix({ id: 'icici-multiasset', name: 'ICICI Prudential Multi-Asset Fund', short: 'ICICI Multi-Asset', category: 'Multi Asset Allocation', roles: ['diversifier', 'core'], ter: 0.0085, weights: { inLarge: 0.5, inMidSmall: 0.05, gold: 0.12, debt: 0.18, cash: 0.15 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.012, te: 0.035, exitLoad: { rate: 0.01, days: 365 }, replacement: 'hdfc-baf', note: 'Allocation not found in snapshot — modelled mix is an assumption. Equity taxation assumes gross equity incl. arbitrage stays ≥65%; verify.' }),
  ix({ id: 'kotak-eqsavings', name: 'Kotak Equity Savings Fund', short: 'Kotak Eq Savings', category: 'Equity Savings', roles: ['diversifier', 'liquidity'], ter: 0.0109, weights: { inLarge: 0.3, inMidSmall: 0.05, cash: 0.35, debt: 0.3 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.008, te: 0.02, exitLoad: { rate: 0.01, days: 90 }, replacement: 'icici-baf', note: 'Snapshot TER 1.09% looks high for a direct plan; verify.' }),
  ix({ id: 'icici-eqdebt', name: 'ICICI Prudential Equity & Debt Fund', short: 'ICICI Eq & Debt', category: 'Aggressive Hybrid', roles: ['core', 'diversifier'], ter: 0.0106, weights: { inLarge: 0.65, inMidSmall: 0.1, debt: 0.2, cash: 0.05 }, lookThrough: 'assumed', taxClass: 'equity', active: true, alphaSd: 0.015, te: 0.04, exitLoad: { rate: 0.01, days: 365 }, replacement: 'hdfc-baf' }),
  // ---------- Liquidity ----------
  ix({ id: 'kotak-arb', name: 'Kotak Arbitrage Fund', short: 'Kotak Arbitrage', category: 'Arbitrage', roles: ['liquidity'], ter: 0.0044, weights: { cash: 1 }, taxClass: 'equity', alpha: -0.002, te: 0.004, exitLoad: { rate: 0.0025, days: 30 }, replacement: 'tata-arb', note: 'Arbitrage spread modelled as money-market return −0.2% gross. Equity taxation (hedged equity counts toward 65%). Snapshot data stale (Feb–May 2026).' }),
  ix({ id: 'tata-arb', name: 'Tata Arbitrage Fund', short: 'Tata Arbitrage', category: 'Arbitrage', roles: ['liquidity'], ter: 0.003, terSource: 'assumed', weights: { cash: 1 }, taxClass: 'equity', alpha: -0.002, te: 0.004, exitLoad: { rate: 0.0025, days: 30 }, replacement: 'kotak-arb' }),
  ix({ id: 'ppfas-liquid', name: 'Parag Parikh Liquid Fund', short: 'PPFAS Liquid', category: 'Liquid', roles: ['liquidity'], ter: 0.0011, terSource: 'assumed', weights: { cash: 1 }, taxClass: 'specified', te: 0.002, replacement: 'hdfc-liquid', note: 'Specified mutual fund: gains taxed at slab rate whatever the holding period.' }),
  ix({ id: 'hdfc-liquid', name: 'HDFC Liquid Fund', short: 'HDFC Liquid', category: 'Liquid', roles: ['liquidity'], ter: 0.002, terSource: 'assumed', weights: { cash: 1 }, taxClass: 'specified', te: 0.002, replacement: 'ppfas-liquid' }),
  ix({ id: 'icici-moneymkt', name: 'ICICI Prudential Money Market Fund', short: 'ICICI Money Mkt', category: 'Money Market', roles: ['liquidity'], ter: 0.0021, terSource: 'assumed', weights: { cash: 1 }, taxClass: 'specified', alpha: 0.003, te: 0.003, replacement: 'hdfc-liquid' }),
  ix({ id: 'hdfc-corpbond', name: 'HDFC Corporate Bond Fund', short: 'HDFC Corp Bond', category: 'Corporate Bond', roles: ['diversifier', 'liquidity'], ter: 0.0038, weights: { debt: 1 }, taxClass: 'specified', te: 0.006, replacement: 'icici-corpbond' }),
  ix({ id: 'icici-corpbond', name: 'ICICI Prudential Corporate Bond Fund', short: 'ICICI Corp Bond', category: 'Corporate Bond', roles: ['diversifier', 'liquidity'], ter: 0.0037, weights: { debt: 1 }, taxClass: 'specified', te: 0.006, replacement: 'hdfc-corpbond' }),
  ix({ id: 'sbi-gilt', name: 'SBI Gilt Fund', short: 'SBI Gilt', category: 'Gilt', roles: ['diversifier'], ter: 0.0046, terSource: 'assumed', weights: { debt: 1 }, taxClass: 'specified', te: 0.02, replacement: 'icici-corpbond', note: 'Longer duration (snapshot ~5.2 yrs Mar 2026): higher tracking error vs the bond class.' }),
  ix({ id: 'bharatbond-2032-fof', name: 'BHARAT Bond ETF FoF — April 2032', short: 'Bharat Bond 2032', category: 'Target Maturity', roles: ['diversifier'], ter: 0.0004, weights: { debt: 1 }, taxClass: 'specified', te: 0.01, replacement: 'icici-corpbond', note: 'Matures in 2032: after maturity proceeds must be reinvested (not modelled — treated as a rolling bond holding).' }),
  // ---------- Gold & international ----------
  ix({ id: 'hdfc-gold-fof', name: 'HDFC Gold ETF Fund of Fund', short: 'HDFC Gold FoF', category: 'Gold FoF', roles: ['diversifier'], ter: 0.0018, terSource: 'assumed', weights: { gold: 1 }, taxClass: 'other', te: 0.004, exitLoad: { rate: 0.01, days: 15 }, replacement: 'nippon-goldsavings', note: 'Taxed as "other": LTCG 12.5% after 24 months; TER excludes underlying ETF expense.' }),
  ix({ id: 'nippon-goldsavings', name: 'Nippon India Gold Savings Fund', short: 'Nippon Gold', category: 'Gold FoF', roles: ['diversifier'], ter: 0.0004, weights: { gold: 1 }, taxClass: 'other', te: 0.004, replacement: 'hdfc-gold-fof', note: 'Snapshot TER excludes underlying ETF TER (stale, Jul 2026).' }),
  ix({ id: 'mo-sp500', name: 'Motilal Oswal S&P 500 Index Fund', short: 'MO S&P 500', category: 'International index', roles: ['diversifier', 'growth'], ter: 0.0064, weights: { intlEq: 1 }, taxClass: 'other', te: 0.005, exitLoad: { rate: 0.01, days: 7 }, openForLumpSum: false, replacement: 'baroda-aqua-fof', note: 'Closed to fresh subscriptions under the industry overseas-investment cap (snapshot, Oct 2026).' }),
  ix({ id: 'baroda-aqua-fof', name: 'Baroda BNP Paribas Aqua FoF', short: 'Baroda Aqua FoF', category: 'International thematic FoF', roles: ['diversifier'], ter: 0.008, terSource: 'assumed', weights: { intlEq: 1 }, lookThrough: 'assumed', taxClass: 'other', active: true, alphaSd: 0.03, te: 0.08, replacement: 'mo-sp500', note: 'Thematic (water) fund — the only international FoF reported open to lump sums. Not a substitute for broad global equity; no metrics in snapshot.' }),
]

export const FUND_BY_ID: Record<string, FundModel> = Object.fromEntries(FUNDS.map((f) => [f.id, f]))

export function fundEquityShare(f: FundModel): number {
  return (f.weights.inLarge ?? 0) + (f.weights.inMidSmall ?? 0) + (f.weights.intlEq ?? 0)
}
