import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_PLAN, localToday, type Plan, type HistoryRow } from './engine/profile.ts'
import { finaliseGrid, finaliseIncome, finaliseSingle, reqAt, type GridResult, type IncomeResult, type RawGrid, type RawIncome, type RawSingle, type RunOpts, type SingleStats } from './engine/analysis.ts'
import { stressPresets } from './engine/library.ts'
import { pool, runSplit, type Token } from './workers/pool.ts'
import type { StressSpec } from './engine/scenario.ts'

const PLAN_KEY = 'fp.plan.v1'
const HIST_KEY = 'fp.history.v1'

function loadPlan(): Plan {
  try {
    const s = localStorage.getItem(PLAN_KEY)
    if (s) {
      const p = JSON.parse(s) as Partial<Plan>
      return { ...DEFAULT_PLAN, ...p, today: localToday() }
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_PLAN }
}

/** Everything that changes a calculation (display-only fields excluded). */
export function planKey(p: Plan): string {
  const { realView, ...rest } = p
  void realView
  return JSON.stringify(rest)
}

export interface RiskRow { stress: StressSpec; prob: number; probPreserve: number; medianLegacy: number; drop: number }

export interface BaseResults {
  key: string
  grid: GridResult
  recommended: number
  corpus: number
  single: SingleStats
  income: IncomeResult
  risks: RiskRow[] | null
  elapsedMs: number
}

interface Ctx {
  plan: Plan
  setPlan: (patch: Partial<Plan> | ((p: Plan) => Plan)) => void
  resetPlan: () => void
  key: string
  base: BaseResults | null
  status: { running: boolean; progress: number; label: string; error: string | null }
  stale: boolean
  history: { rows: HistoryRow[]; label: string }
  setHistory: (h: { rows: HistoryRow[]; label: string }) => void
  theme: 'light' | 'dark'
  setTheme: (t: 'light' | 'dark') => void
  panelOpen: boolean
  setPanelOpen: (b: boolean) => void
}

const C = createContext<Ctx | null>(null)
export const usePlan = () => useContext(C)!

/** Recommended corpus: the FI requirement at the chosen confidence, rounded up to ₹0.5 Cr. */
export function recommendFrom(grid: GridResult, confidence: number): number {
  const r = reqAt(grid, 'fi', confidence)
  if (!Number.isFinite(r.corpus)) return grid.grid[grid.grid.length - 1]
  return Math.ceil(r.corpus / 5e6) * 5e6
}

export async function computeBase(plan: Plan, token: Token, onP: (f: number, label: string) => void): Promise<Omit<BaseResults, 'key' | 'elapsedMs'>> {
  onP(0, 'Solving the required corpus')
  const rg = await runSplit<RawGrid>('grid', plan, {}, 0, plan.gridPaths, token, (f) => onP(f * 0.45, 'Solving the required corpus'))
  const grid = finaliseGrid(plan, {}, rg)
  const recommended = recommendFrom(grid, plan.confidence)
  const corpus = plan.corpus > 0 ? plan.corpus : recommended
  const rs = await runSplit<RawSingle>('single', plan, {}, corpus, plan.paths, token, (f) => onP(0.45 + f * 0.35, `Simulating ${plan.paths.toLocaleString('en-IN')} paths`))
  const single = finaliseSingle(plan, corpus, {}, rs)
  const ri = await runSplit<RawIncome>('income', plan, {}, corpus, Math.min(plan.gridPaths, 2000), token, (f) => onP(0.8 + f * 0.2, 'Solving sustainable income'))
  const income = finaliseIncome(plan, corpus, {}, ri)
  return { grid, recommended, corpus, single, income, risks: null }
}

export async function computeRisks(plan: Plan, corpus: number, base: SingleStats, token: Token, paths = 1000): Promise<RiskRow[]> {
  const rows = await Promise.all(
    stressPresets().map(async (s) => {
      const opts: RunOpts = { stress: s }
      const r = await runSplit<RawSingle>('single', plan, opts, corpus, paths, token)
      const st = finaliseSingle(plan, corpus, opts, r)
      return { stress: s, prob: st.probFull, probPreserve: st.probPreserve, medianLegacy: st.terminalRealToday[4], drop: base.probFull - st.probFull }
    }),
  )
  return rows.sort((a, b) => b.drop - a.drop)
}

export function PlanProvider({ children }: { children: ReactNode }) {
  const [plan, setPlanState] = useState<Plan>(loadPlan)
  const [base, setBase] = useState<BaseResults | null>(null)
  const [status, setStatus] = useState<Ctx['status']>({ running: false, progress: 0, label: '', error: null })
  const [history, setHistoryState] = useState<{ rows: HistoryRow[]; label: string }>(() => {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '') } catch { return { rows: [], label: '' } }
  })
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => (localStorage.getItem('fp.theme') as 'light' | 'dark') || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 1280)
  const key = useMemo(() => planKey(plan), [plan])
  const tokenRef = useRef<Token | null>(null)
  const cache = useRef(new Map<string, BaseResults>())

  pool.history = history.rows

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('fp.theme', theme) }, [theme])
  useEffect(() => { localStorage.setItem(PLAN_KEY, JSON.stringify(plan)) }, [plan])

  const setPlan = useCallback((patch: Partial<Plan> | ((p: Plan) => Plan)) => {
    setPlanState((p) => (typeof patch === 'function' ? patch(p) : { ...p, ...patch }))
  }, [])

  // automatic base run, debounced
  useEffect(() => {
    const hit = cache.current.get(key)
    if (hit) { setBase(hit); setStatus({ running: false, progress: 1, label: '', error: null }); return }
    const timer = setTimeout(() => {
      if (tokenRef.current) tokenRef.current.cancelled = true
      const token: Token = { cancelled: false }
      tokenRef.current = token
      const t0 = performance.now()
      setStatus({ running: true, progress: 0, label: 'Starting', error: null })
      computeBase(plan, token, (f, label) => !token.cancelled && setStatus({ running: true, progress: f, label, error: null }))
        .then(async (r) => {
          if (token.cancelled) return
          const res: BaseResults = { ...r, key, elapsedMs: performance.now() - t0 }
          setBase(res)
          setStatus({ running: true, progress: 1, label: 'Testing what could break the plan', error: null })
          const risks = await computeRisks(plan, r.corpus, r.single, token)
          if (token.cancelled) return
          const full = { ...res, risks, elapsedMs: performance.now() - t0 }
          cache.current.set(key, full)
          if (cache.current.size > 12) cache.current.delete(cache.current.keys().next().value as string)
          setBase(full)
          setStatus({ running: false, progress: 1, label: '', error: null })
        })
        .catch((e: Error) => {
          if (token.cancelled || e.message === 'cancelled') return
          setStatus({ running: false, progress: 0, label: '', error: e.message })
        })
    }, 450)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, history.rows])

  const value: Ctx = {
    plan,
    setPlan,
    resetPlan: () => setPlanState({ ...DEFAULT_PLAN, today: localToday() }),
    key,
    base,
    status,
    stale: !!base && base.key !== key,
    history,
    setHistory: (h) => { setHistoryState(h); localStorage.setItem(HIST_KEY, JSON.stringify(h)) },
    theme,
    setTheme: setThemeState,
    panelOpen,
    setPanelOpen,
  }
  return <C.Provider value={value}>{children}</C.Provider>
}

// ------------------------------------------------------------------ on-demand jobs

interface JobState<T> { key: string; data: T | null; running: boolean; progress: number; msg: string; error: string | null }
const jobStore = new Map<string, JobState<unknown>>()
const listeners = new Set<() => void>()

/** A named, on-demand analysis whose result survives navigation and is marked stale when the plan changes. */
export function useJob<T>(name: string, fn: (plan: Plan, token: Token, progress: (f: number, msg?: string) => void) => Promise<T>) {
  const { plan, key } = usePlan()
  const [, force] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    const l = () => force((x) => x + 1)
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [])
  const st = (jobStore.get(name) as JobState<T> | undefined) ?? { key: '', data: null, running: false, progress: 0, msg: '', error: null }
  const notify = () => listeners.forEach((l) => l())
  const run = useCallback(() => {
    const token: Token = { cancelled: false }
    const prev = jobStore.get(name) as (JobState<T> & { token?: Token }) | undefined
    if (prev && (prev as { token?: Token }).token) (prev as { token?: Token }).token!.cancelled = true
    const s: JobState<T> & { token: Token } = { key, data: prev?.data ?? null, running: true, progress: 0, msg: '', error: null, token }
    jobStore.set(name, s)
    notify()
    fnRef.current(plan, token, (f, msg) => { if (!token.cancelled) { s.progress = f; s.msg = msg ?? s.msg; notify() } })
      .then((data) => { if (!token.cancelled) { jobStore.set(name, { key, data, running: false, progress: 1, msg: '', error: null }); notify() } })
      .catch((e: Error) => { if (!token.cancelled) { jobStore.set(name, { ...s, running: false, error: e.message }); notify() } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, key, name])
  return { ...st, stale: !!st.data && st.key !== key, run }
}
