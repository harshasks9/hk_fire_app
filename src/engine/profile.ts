/**
 * The planner's inputs: personal profile, objective, spending, strategy, tax and market assumptions.
 * Everything the UI edits lives in one serialisable `Plan` object.
 */
import { CMA_PRESETS, cloneCMA, type CMA, type CmaPresetId } from './assets.ts'
import { DEFAULT_RULES, type TaxRules } from './tax.ts'
import type { HistoryRow, ScenarioModel, StressSpec } from './scenario.ts'
import type { IncomeStream, OneTime, SpendCategory, StrategyCfg } from './sim.ts'

export function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface Holding { fundId: string; weight: number }

export interface Plan {
  // personal
  dob: string // ISO date
  today: string // ISO date the analysis is "as of"
  retireDate: string // first SWP month, ISO (1st of month)
  horizonAge: number
  stressAge: number
  residency: 'resident' | 'nri'
  // objective
  targetMonthly: number // net, post-tax
  targetBasis: 'today' | 'retirement'
  legacyMultiple: number
  confidence: number // target probability used for the headline
  // corpus under study
  corpus: number
  // portfolio
  portfolio: Holding[] // exactly four
  liquidityFundId: string | null
  reserveMonths: number | null
  strategy: StrategyCfg
  bom: boolean
  // spending
  categories: SpendCategory[]
  incomes: IncomeStream[]
  oneTimes: OneTime[]
  otherIncomeToday: number
  // tax
  rules: TaxRules
  basisFraction: number
  basisHeldMonths: number
  // markets
  cmaPreset: CmaPresetId | 'custom'
  cma: CMA
  model: ScenarioModel
  tDf: number
  blockYears: number
  historyEquityHaircut: number
  seed: number
  paths: number
  gridPaths: number
  // pre-retirement inflation used to express today's money in Jan-2029 rupees
  preRetInflation: number
  // user-verified corrections to fund facts / model fields (e.g. TER from a factsheet)
  fundOverrides: Record<string, Partial<import('./funds.ts').FundModel>>
  // display
  realView: boolean
}

export const DEFAULT_STRATEGY: StrategyCfg = {
  source: 'proRata',
  refill: 'annual',
  spend: 'fixedReal',
  rebalance: 'annual',
  band: 0.05,
  harvest: true,
  guard: { upper: 0.2, lower: 0.2, cut: 0.1, raise: 0.1, maxFactor: 1.25 },
  flex: { trigger: 0.3, cut: 0.1, months: 24 },
  fixedPct: null,
}

export const DEFAULT_PLAN: Plan = {
  dob: '1986-12-09',
  today: localToday(),
  retireDate: '2029-01-01',
  horizonAge: 100,
  stressAge: 110,
  residency: 'resident',
  targetMonthly: 10e5,
  targetBasis: 'today',
  legacyMultiple: 2,
  confidence: 0.95,
  corpus: 0, // 0 = use the solved recommendation
  // Default = the optimiser's choice under the default assumptions (seed 20290101, 400 training
  // paths, validated on an independent seed). Re-run on page 04; nothing here is hand-picked.
  portfolio: [
    { fundId: 'mo-nifty500', weight: 0.5 },
    { fundId: 'ppfas-flexi', weight: 0.15 },
    { fundId: 'nippon-goldsavings', weight: 0.2 },
    { fundId: 'icici-moneymkt', weight: 0.15 },
  ],
  liquidityFundId: 'icici-moneymkt',
  reserveMonths: null,
  strategy: DEFAULT_STRATEGY,
  bom: true,
  categories: [{ id: 'all', label: 'All spending', share: 1, premium: 0, fromAge: 0, toAge: 200 }],
  incomes: [],
  oneTimes: [],
  otherIncomeToday: 0,
  rules: DEFAULT_RULES,
  basisFraction: 1,
  basisHeldMonths: 0,
  cmaPreset: 'base',
  cma: cloneCMA(CMA_PRESETS.base),
  model: 'studentT',
  tDf: 5,
  blockYears: 5,
  historyEquityHaircut: 0.02,
  seed: 20290101,
  paths: 10000,
  gridPaths: 2000,
  preRetInflation: 0.06,
  fundOverrides: {},
  realView: true,
}

/** Whole months from a to b (b ≥ a), by calendar month. */
export function monthsBetween(a: Date, b: Date): number {
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth())
}

export interface Timeline {
  startAge: number // age in years (fractional) at the first SWP month
  months: number // to horizon age
  stressMonths: number
  monthsToRetire: number // from today to retirement
  preFactor: number
  retireYear: number
  retireMonth: number
}

export function timeline(p: Plan): Timeline {
  const dob = new Date(p.dob + 'T00:00:00')
  const ret = new Date(p.retireDate + 'T00:00:00')
  const today = new Date(p.today + 'T00:00:00')
  // age at the start of the retirement month, in whole months
  let ageMonths = monthsBetween(dob, ret)
  if (ret.getDate() < dob.getDate()) ageMonths -= 0 // first of month vs birthday: whole-month resolution
  const startAge = ageMonths / 12
  const months = Math.max(12, Math.round((p.horizonAge - startAge) * 12))
  const stressMonths = Math.max(months, Math.round((p.stressAge - startAge) * 12))
  const monthsToRetire = Math.max(0, monthsBetween(today, ret))
  const preFactor = Math.pow(1 + p.preRetInflation, monthsToRetire / 12)
  return { startAge, months, stressMonths, monthsToRetire, preFactor, retireYear: ret.getFullYear(), retireMonth: ret.getMonth() }
}

export type { HistoryRow, StressSpec }

/** The net monthly target expressed in today's money, whichever basis the user entered it in. */
export function targetToday(p: Plan, tl: Timeline): number {
  return p.targetBasis === 'today' ? p.targetMonthly : p.targetMonthly / tl.preFactor
}
