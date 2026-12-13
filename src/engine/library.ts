/**
 * Candidate portfolios, withdrawal-strategy presets and stress scenarios.
 *
 * Portfolios A–E are HYPOTHESES built around four functional roles (core, growth, diversifier,
 * liquidity); none is presumed to win. Portfolio F is whatever the optimiser finds.
 */
import type { Holding } from './profile.ts'
import type { StrategyCfg } from './sim.ts'
import type { StressSpec } from './scenario.ts'
import { DEFAULT_STRATEGY } from './profile.ts'

export interface Candidate {
  id: string
  name: string
  thesis: string
  holdings: Holding[]
  liquidityFundId: string | null
  roles: string[]
}

export const CANDIDATES: Candidate[] = [
  {
    id: 'A',
    name: 'Simplicity First',
    thesis: 'Entirely passive and cheap: two broad Indian index funds, gold for crisis diversification, an arbitrage fund as the withdrawal reserve.',
    holdings: [
      { fundId: 'uti-nifty50', weight: 0.5 },
      { fundId: 'uti-next50', weight: 0.15 },
      { fundId: 'hdfc-gold-fof', weight: 0.1 },
      { fundId: 'kotak-arb', weight: 0.25 },
    ],
    liquidityFundId: 'kotak-arb',
    roles: ['Core', 'Growth', 'Diversifier', 'Liquidity'],
  },
  {
    id: 'B',
    name: 'Capital Preservation',
    thesis: 'Lower volatility: two dynamic-allocation hybrids that cut equity when valuations are high, a high-grade bond fund and a large arbitrage reserve.',
    holdings: [
      { fundId: 'hdfc-baf', weight: 0.35 },
      { fundId: 'icici-multiasset', weight: 0.25 },
      { fundId: 'hdfc-corpbond', weight: 0.15 },
      { fundId: 'kotak-arb', weight: 0.25 },
    ],
    liquidityFundId: 'kotak-arb',
    roles: ['Core', 'Core', 'Diversifier', 'Liquidity'],
  },
  {
    id: 'C',
    name: 'Balanced Compounding',
    thesis: 'An index core, a flexi-cap with some overseas equity, a multi-asset fund for gold and debt, and an arbitrage reserve.',
    holdings: [
      { fundId: 'uti-nifty50', weight: 0.45 },
      { fundId: 'ppfas-flexi', weight: 0.25 },
      { fundId: 'icici-multiasset', weight: 0.15 },
      { fundId: 'kotak-arb', weight: 0.15 },
    ],
    liquidityFundId: 'kotak-arb',
    roles: ['Core', 'Growth', 'Diversifier', 'Liquidity'],
  },
  {
    id: 'D',
    name: 'Aggressive Growth',
    thesis: 'About 85% equity including a mid-cap index sleeve, with a smaller reserve to ride out drawdowns.',
    holdings: [
      { fundId: 'uti-nifty50', weight: 0.45 },
      { fundId: 'mo-midcap150', weight: 0.2 },
      { fundId: 'ppfas-flexi', weight: 0.2 },
      { fundId: 'kotak-arb', weight: 0.15 },
    ],
    liquidityFundId: 'kotak-arb',
    roles: ['Core', 'Growth', 'Growth', 'Liquidity'],
  },
  {
    id: 'E',
    name: 'Tax Efficiency',
    thesis: 'Every fund taxed as equity (12.5% LTCG above ₹1.25 L) except gold: no slab-rate debt funds, reserve in arbitrage, defensive sleeve in a balanced-advantage fund.',
    holdings: [
      { fundId: 'uti-nifty50', weight: 0.5 },
      { fundId: 'icici-baf', weight: 0.2 },
      { fundId: 'nippon-goldsavings', weight: 0.1 },
      { fundId: 'tata-arb', weight: 0.2 },
    ],
    liquidityFundId: 'tata-arb',
    roles: ['Core', 'Diversifier', 'Diversifier', 'Liquidity'],
  },
]

// ------------------------------------------------------------------ withdrawal strategies

export interface StrategyPreset { id: string; name: string; description: string; cfg: StrategyCfg; compromises: boolean }

const S = (o: Partial<StrategyCfg>): StrategyCfg => ({ ...DEFAULT_STRATEGY, ...o })

export const STRATEGIES: StrategyPreset[] = [
  { id: 'prorata', name: 'Pro-rata SWP', description: 'Redeem from all four funds in proportion to value; rebalance annually.', cfg: S({ source: 'proRata', refill: 'none', rebalance: 'annual' }), compromises: false },
  { id: 'liqonly', name: 'Liquidity fund only', description: 'Draw only from the reserve until it is empty, then pro-rata. No refills; growth funds rebalanced among themselves.', cfg: S({ source: 'liquidityFirst', refill: 'none', rebalance: 'none' }), compromises: false },
  { id: 'annual', name: 'Annual replenishment', description: 'Draw from the reserve; every January top it back up to the target months from the growth funds.', cfg: S({ source: 'liquidityFirst', refill: 'annual', rebalance: 'annual' }), compromises: false },
  { id: 'threshold', name: 'Threshold replenishment', description: 'Refill the reserve only when it falls below half its target — and not while equities are >20% below their peak unless nearly empty.', cfg: S({ source: 'liquidityFirst', refill: 'threshold', rebalance: 'none' }), compromises: false },
  { id: 'overweight', name: 'Sell overweight first', description: 'Each month redeem from whichever funds are furthest above target weight (rebalancing through withdrawals).', cfg: S({ source: 'overweight', refill: 'none', rebalance: 'band', band: 0.07 }), compromises: false },
  { id: 'taxaware', name: 'Tax-aware sequencing', description: 'Redeem from the fund with the lowest tax per rupee (within ±7pp of target), harvest the ₹1.25 L LTCG exemption every March.', cfg: S({ source: 'taxAware', refill: 'none', rebalance: 'band', band: 0.07, harvest: true }), compromises: false },
  { id: 'guardrails', name: 'Dynamic guardrails', description: 'Cut spending 10% when the withdrawal rate drifts 20% above its starting level; raise 10% when 20% below (capped at 125%).', cfg: S({ spend: 'guardrails' }), compromises: true },
  { id: 'skipinfl', name: 'Skip inflation after losses', description: 'No inflation increase in a year following a negative portfolio return (never caught up).', cfg: S({ spend: 'skipInflation' }), compromises: true },
  { id: 'flex', name: 'Flexible after crashes', description: 'Cut spending 10% for 24 months whenever large-cap equity is 30% below its peak.', cfg: S({ spend: 'flexDrawdown' }), compromises: true },
  { id: 'fixedpct', name: 'Fixed percentage', description: 'Spend a fixed share of the January portfolio value (the initial withdrawal rate) each year.', cfg: S({ spend: 'fixedPct' }), compromises: true },
]

export const RESERVE_LEVELS = [0, 6, 12, 18, 24, 36, 48, 60]

// ------------------------------------------------------------------ stress scenarios

export function stressPresets(): StressSpec[] {
  return [
    {
      id: 'crash',
      label: 'Immediate retirement crash',
      description: 'Equity −40% in year 1, another −15% in year 2, back to the starting level over the next 5 years; inflation 7% throughout.',
      equityPhases: [
        { months: 12, totalReturn: -0.4 },
        { months: 12, totalReturn: -0.15 },
      ],
      recoveryMonths: 60,
      inflationFixed: { from: 0, months: 84, annual: 0.07 },
    },
    {
      id: 'lost',
      label: 'Lost decade',
      description: 'Equity compounds at only 4% nominal for ten years (volatility kept); inflation 6%.',
      equityWindow: { from: 0, months: 120, annual: 0.04 },
      inflationFixed: { from: 0, months: 120, annual: 0.06 },
    },
    {
      id: 'japan',
      label: 'Japanese-style stagnation',
      description: 'Equity compounds at 0% nominal for fifteen years (volatility kept).',
      equityWindow: { from: 0, months: 180, annual: 0.0 },
    },
    {
      id: 'inflation',
      label: 'Persistent inflation',
      description: 'CPI at 9% for ten years; bond and cash returns rise by 1.5 pp (partial pass-through).',
      inflationFixed: { from: 0, months: 120, annual: 0.09 },
      bondAdd: { from: 0, months: 120, annual: 0.015 },
    },
    {
      id: 'tax',
      label: 'Tax shock',
      description: 'From FY 2029-30: equity STCG 30%, LTCG 20%, other LTCG 20%, the ₹1.25 L exemption removed, surcharge cap lifted to 25%.',
      taxShock: { fromMonth: 3, severity: 1 },
    },
    {
      id: 'manager',
      label: 'Fund manager failure',
      description: 'The largest active fund trails its benchmark by 4 pp a year for seven years.',
      managerFailure: { months: 84, annualShortfall: -0.04 },
    },
    {
      id: 'health',
      label: 'Healthcare emergency',
      description: 'An unexpected ₹2 Cr (today’s money) withdrawal at age 60.',
      oneTimes: [{ label: 'Healthcare emergency', age: 60, amountToday: 2e7 }],
    },
    {
      id: 'family',
      label: 'Family obligations',
      description: 'Education ₹1.5 Cr at 48 and 51, optional weddings ₹1 Cr at 55 and 58, parental support ₹1 L/month from 42 to 57 (all today’s money).',
      oneTimes: [
        { label: 'Education (child 1)', age: 48, amountToday: 1.5e7 },
        { label: 'Education (child 2)', age: 51, amountToday: 1.5e7 },
        { label: 'Wedding (child 1)', age: 55, amountToday: 1e7 },
        { label: 'Wedding (child 2)', age: 58, amountToday: 1e7 },
      ],
      extraMonthly: [{ label: 'Parental support', fromAge: 42, toAge: 57, monthlyToday: 1e5 }],
    },
    {
      id: 'storm',
      label: 'Perfect storm',
      description: 'Immediate 40% crash, 8% inflation for 7 years, 5 weak years after the crash (6% nominal), tax shock from FY 2029-30, ₹2 Cr emergency at 60.',
      equityPhases: [{ months: 12, totalReturn: -0.4 }],
      equityWindow: { from: 12, months: 60, annual: 0.06 },
      inflationFixed: { from: 0, months: 84, annual: 0.08 },
      taxShock: { fromMonth: 3, severity: 1 },
      oneTimes: [{ label: 'Healthcare emergency', age: 60, amountToday: 2e7 }],
    },
  ]
}

// ------------------------------------------------------------------ spending templates

export const SPENDING_TEMPLATE = [
  { id: 'life', label: 'Household & lifestyle', share: 0.6, premium: 0, fromAge: 0, toAge: 200 },
  { id: 'health', label: 'Healthcare & insurance', share: 0.1, premium: 0.03, fromAge: 0, toAge: 200 },
  { id: 'edu', label: 'Children’s education', share: 0.15, premium: 0.04, fromAge: 0, toAge: 58 },
  { id: 'travel', label: 'Travel & discretionary', share: 0.15, premium: 0.01, fromAge: 0, toAge: 85 },
]
