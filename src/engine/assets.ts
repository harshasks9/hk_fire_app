/**
 * Asset classes and forward-looking capital market assumptions (CMA).
 *
 * Returns are total-return INDEX returns, gross of fund fees (fund TER is deducted once, at the
 * fund level). Means are compound (geometric / median) annual returns, so a 10% assumption means
 * the median path compounds at 10%; the arithmetic mean is higher by roughly σ²/2.
 *
 * These are ASSUMPTIONS, not data: the site ships no verified long-run Indian return history
 * (see Methodology), so every figure is editable and three presets are offered.
 */

export const ASSETS = ['inLarge', 'inMidSmall', 'intlEq', 'gold', 'debt', 'cash'] as const
export type AssetId = (typeof ASSETS)[number]
export const K = ASSETS.length

export const ASSET_LABEL: Record<AssetId, string> = {
  inLarge: 'Indian large-cap equity',
  inMidSmall: 'Indian mid/small-cap equity',
  intlEq: 'International equity (INR)',
  gold: 'Gold (INR)',
  debt: 'Indian high-grade bonds',
  cash: 'Money market / cash',
}

export const EQUITY_ASSETS: AssetId[] = ['inLarge', 'inMidSmall', 'intlEq']

export interface AssetCMA {
  ret: number // compound annual return, nominal INR
  vol: number // annual volatility
}

export interface CMA {
  label: string
  assets: Record<AssetId, AssetCMA>
  /** Correlations in ordinary markets, ASSETS order. */
  corr: number[][]
  /** Correlations in crisis (bear) regime. */
  crisisCorr: number[][]
  inflation: {
    mean: number // long-run CPI inflation, annual
    sd: number // stationary s.d. of the annual inflation rate
    persistence: number // monthly AR(1) coefficient
    equityShockCorr: number // correlation of monthly inflation surprise with equity shock
  }
  /** Parameter (expected-return) uncertainty: s.d. of the long-run mean drawn once per path. */
  uncertainty: { equity: number; bonds: number; gold: number; inflation: number }
  /** Long-run pass-through of a higher inflation regime into nominal returns. */
  inflationPassThrough: { equity: number; bonds: number; gold: number }
  /** Valuation-driven compression: equity return haircut for the first `years`. */
  valuationHaircut: { amount: number; years: number }
}

// Ordinary-market correlation matrix. Order: inLarge, inMidSmall, intlEq, gold, debt, cash
const CORR = [
  [1.0, 0.85, 0.35, -0.05, 0.1, 0.0],
  [0.85, 1.0, 0.3, -0.05, 0.05, 0.0],
  [0.35, 0.3, 1.0, 0.1, 0.0, 0.0],
  [-0.05, -0.05, 0.1, 1.0, 0.1, 0.0],
  [0.1, 0.05, 0.0, 0.1, 1.0, 0.4],
  [0.0, 0.0, 0.0, 0.0, 0.4, 1.0],
]
// Crisis: equities move together, gold and bonds diversify more.
const CRISIS = [
  [1.0, 0.93, 0.6, -0.2, 0.0, 0.0],
  [0.93, 1.0, 0.55, -0.2, -0.05, 0.0],
  [0.6, 0.55, 1.0, 0.0, 0.0, 0.0],
  [-0.2, -0.2, 0.0, 1.0, 0.15, 0.0],
  [0.0, -0.05, 0.0, 0.15, 1.0, 0.4],
  [0.0, 0.0, 0.0, 0.0, 0.4, 1.0],
]

function preset(label: string, r: Record<AssetId, number>, inflMean: number): CMA {
  return {
    label,
    assets: {
      inLarge: { ret: r.inLarge, vol: 0.18 },
      inMidSmall: { ret: r.inMidSmall, vol: 0.24 },
      intlEq: { ret: r.intlEq, vol: 0.16 },
      gold: { ret: r.gold, vol: 0.15 },
      debt: { ret: r.debt, vol: 0.03 },
      cash: { ret: r.cash, vol: 0.006 },
    },
    corr: CORR.map((row) => row.slice()),
    crisisCorr: CRISIS.map((row) => row.slice()),
    inflation: { mean: inflMean, sd: 0.02, persistence: 0.97, equityShockCorr: -0.15 },
    uncertainty: { equity: 0.015, bonds: 0.005, gold: 0.015, inflation: 0.0075 },
    inflationPassThrough: { equity: 0.5, bonds: 0.9, gold: 0.8 },
    valuationHaircut: { amount: 0, years: 10 },
  }
}

/**
 * Base case. Reasoning (building-block, nominal INR):
 *  - Large-cap equity 11.0%: ~6% inflation + ~3.5% real earnings growth + ~1.3% dividend yield,
 *    less a modest de-rating allowance from above-average starting multiples.
 *  - Mid/small 12.0%: small size premium, much higher volatility, no assumed persistence of the
 *    2020–24 outperformance.
 *  - International 9.5%: ~7% USD equity + ~2.5% long-run INR depreciation (inflation differential).
 *  - Gold 8.0%: long-run real return near 1–2% over Indian inflation.
 *  - Bonds 7.0%, cash 6.3%: real yields of ~1% and ~0.3% over 6% inflation.
 */
export const CMA_BASE = preset(
  'Base case',
  { inLarge: 0.11, inMidSmall: 0.12, intlEq: 0.095, gold: 0.08, debt: 0.07, cash: 0.063 },
  0.06,
)
export const CMA_CONSERVATIVE = preset(
  'Conservative',
  { inLarge: 0.095, inMidSmall: 0.1, intlEq: 0.085, gold: 0.07, debt: 0.065, cash: 0.06 },
  0.065,
)
export const CMA_OPTIMISTIC = preset(
  'Optimistic',
  { inLarge: 0.125, inMidSmall: 0.135, intlEq: 0.105, gold: 0.085, debt: 0.0725, cash: 0.065 },
  0.055,
)

export const CMA_PRESETS = { base: CMA_BASE, conservative: CMA_CONSERVATIVE, optimistic: CMA_OPTIMISTIC }
export type CmaPresetId = keyof typeof CMA_PRESETS

export function cloneCMA(c: CMA): CMA {
  return JSON.parse(JSON.stringify(c)) as CMA
}
