import { useEffect, useState } from 'react'
import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Empty, InrField, Note, NumField, PageHead, RunBar, Select, Slider, download, toCsv } from '../ui/kit.tsx'
import { Chart, crAxis } from '../ui/Chart.tsx'
import { lines } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { CANDIDATES, STRATEGIES } from '../engine/library.ts'
import { cloneCMA } from '../engine/assets.ts'
import type { Plan } from '../engine/profile.ts'
import type { RunOpts } from '../engine/analysis.ts'
import { income as runIncome, sequence, single as runSingle } from '../ui/jobs.ts'

export interface LabScenario {
  id: string
  name: string
  corpus: number
  target: number
  inflation: number
  eqShift: number
  delayMonths: number
  strategyId: string
  legacy: number
  portfolioId: string
}

const KEY = 'fp.lab.v1'
const MAX = 5
const PRESETS = [20, 30, 40, 50, 60, 75, 100, 125, 150]
const COLORS = ['s1', 's2', 's3', 's4', 's5'] as const
const uid = () => Math.random().toString(36).slice(2, 9)

function fromPlan(plan: Plan, corpus: number, name: string): LabScenario {
  return { id: uid(), name, corpus, target: plan.targetMonthly, inflation: plan.cma.inflation.mean, eqShift: 0, delayMonths: 0, strategyId: 'current', legacy: plan.legacyMultiple, portfolioId: 'current' }
}

function decodeShare(): LabScenario[] | null {
  const m = location.hash.match(/[?&]s=([^&]+)/)
  if (!m) return null
  try {
    const arr = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1]))))) as Partial<LabScenario>[]
    return arr.slice(0, MAX).map((s, i) => ({ id: uid(), name: String(s.name ?? `Shared ${i + 1}`).slice(0, 60), corpus: +(s.corpus ?? 5e8), target: +(s.target ?? 1e6), inflation: +(s.inflation ?? 0.06), eqShift: +(s.eqShift ?? 0), delayMonths: +(s.delayMonths ?? 0), strategyId: String(s.strategyId ?? 'current'), legacy: +(s.legacy ?? 2), portfolioId: String(s.portfolioId ?? 'current') }))
  } catch { return null }
}

export function scenarioRun(plan: Plan, s: LabScenario): { plan: Plan; opts: RunOpts } {
  const cma = cloneCMA(plan.cma)
  cma.inflation.mean = s.inflation
  cma.assets.inLarge.ret += s.eqShift
  cma.assets.inMidSmall.ret += s.eqShift
  cma.assets.intlEq.ret += s.eqShift
  const p: Plan = { ...plan, targetMonthly: s.target, legacyMultiple: s.legacy, cma, cmaPreset: 'custom' }
  const cand = CANDIDATES.find((c) => c.id === s.portfolioId)
  const strat = STRATEGIES.find((x) => x.id === s.strategyId)
  return { plan: p, opts: { delayMonths: s.delayMonths, ...(strat ? { strategy: strat.cfg } : {}), ...(cand ? { portfolio: cand.holdings, liquidityFundId: cand.liquidityFundId } : {}) } }
}

export default function Lab() {
  const { plan, base } = usePlan()
  const [list, setList] = useState<LabScenario[]>(() => {
    const shared = decodeShare()
    if (shared) return shared
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(s) && s.length) return s } catch { /* ignore */ }
    return []
  })
  const [sel, setSel] = useState(0)
  const [copied, setCopied] = useState('')
  useEffect(() => { if (!list.length && base) setList([fromPlan(plan, base.corpus, 'Base plan')]) }, [base]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(list)) }, [list])
  const cur = list[Math.min(sel, list.length - 1)]
  const upd = (patch: Partial<LabScenario>) => setList((l) => l.map((s) => (s.id === cur.id ? { ...s, ...patch } : s)))
  const add = (s: LabScenario) => { if (list.length < MAX) { setList((l) => [...l, s]); setSel(list.length) } }

  const job = useJob('lab', async (p, token, progress) => {
    const res = await sequence(list.map((s) => ({ label: s.name, run: async (onP: (f: number) => void) => {
      const r = scenarioRun(p, s)
      const st = await runSingle(r.plan, r.opts, s.corpus, 2000, token, (f) => onP(f * 0.6))
      const inc = await runIncome(r.plan, r.opts, s.corpus, 1000, token, (f) => onP(0.6 + f * 0.4))
      return { s: { ...s }, st, inc }
    } })), progress, token)
    return res
  })

  const share = () => {
    const pub = list.map(({ name, corpus, target, inflation, eqShift, delayMonths, strategyId, legacy, portfolioId }) => ({ name, corpus, target, inflation, eqShift, delayMonths, strategyId, legacy, portfolioId }))
    const enc = encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(pub)))))
    const url = `${location.origin}${location.pathname}#/lab?s=${enc}`
    navigator.clipboard?.writeText(url).then(() => setCopied('Link copied'), () => setCopied(url))
    setCopied('Link copied')
  }

  if (!cur) return <><PageHead n="05 · Scenario Lab" title="Try anything" /><Empty>Waiting for the base analysis…</Empty></>
  const pf = base?.grid.preFactor ?? 1
  const res = job.data

  return (
    <div>
      <PageHead n="05 · Scenario Lab" title="Try anything" lede="Build up to five scenarios and compare them side by side on identical random paths. Scenarios are saved in this browser; export or share them without personal details." />

      <Block eyebrow="Scenarios" title="Your scenarios" tools={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn sm" disabled={list.length >= MAX} onClick={() => add({ ...cur, id: uid(), name: `${cur.name} (copy)` })}>Duplicate</button>
        <button className="btn sm" disabled={list.length >= MAX || !base} onClick={() => base && add(fromPlan(plan, base.corpus, `Scenario ${list.length + 1}`))}>New from plan</button>
        <button className="btn sm" disabled={list.length <= 1} onClick={() => { setList((l) => l.filter((s) => s.id !== cur.id)); setSel(0) }}>Delete</button>
        <button className="btn sm" onClick={share} title="Copies a link containing only these scenario parameters — no date of birth, assets, incomes or expenses">Share link</button>
        {copied && <Badge kind="good">{copied.length > 40 ? 'Copy this link:' : copied}</Badge>}
      </div>}>
        {copied.length > 40 && <input readOnly value={copied} onFocus={(e) => e.target.select()} style={{ width: '100%', marginBottom: 8 }} />}
        <div className="chips" style={{ marginBottom: 14 }}>
          {list.map((s, i) => <button key={s.id} className={`chip${s.id === cur.id ? ' on' : ''}`} onClick={() => setSel(i)}>{s.name}</button>)}
        </div>
        <div className="grid g3">
          <label className="field"><span>Name</span><input value={cur.name} onChange={(e) => upd({ name: e.target.value })} maxLength={60} /></label>
          <InrField label="Corpus at retirement (Dec 2028 ₹)" value={cur.corpus} onChange={(v) => upd({ corpus: v })} hint={`${inr(cur.corpus / pf)} in today's money`} />
          <InrField label="Monthly post-tax income (today's ₹)" unit="l" value={cur.target} onChange={(v) => upd({ target: v })} />
        </div>
        <div className="chips" style={{ margin: '6px 0 14px' }}>{PRESETS.map((c) => <button key={c} className={`chip${Math.abs(cur.corpus - c * 1e7) < 1 ? ' on' : ''}`} onClick={() => upd({ corpus: c * 1e7 })}>₹{c} Cr</button>)}</div>
        <div className="grid g3">
          <Slider label="Long-run inflation" value={cur.inflation} min={0.03} max={0.1} step={0.0025} onChange={(v) => upd({ inflation: v })} format={(v) => pct(v, 2)} />
          <Slider label="Equity return vs assumption" value={cur.eqShift} min={-0.04} max={0.03} step={0.0025} onChange={(v) => upd({ eqShift: v })} format={(v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)} pp`} />
          <Slider label="Retirement delay" value={cur.delayMonths} min={0} max={84} step={6} onChange={(v) => upd({ delayMonths: v })} format={(v) => (v ? `${v / 12} years` : 'none')} />
          <Select label="Portfolio" value={cur.portfolioId} onChange={(v) => upd({ portfolioId: v })} options={[{ value: 'current', label: 'Current plan portfolio' }, ...CANDIDATES.map((c) => ({ value: c.id, label: `${c.id} · ${c.name}` }))]} />
          <Select label="Withdrawal strategy" value={cur.strategyId} onChange={(v) => upd({ strategyId: v })} options={[{ value: 'current', label: 'Current plan strategy' }, ...STRATEGIES.map((s) => ({ value: s.id, label: s.name }))]} />
          <NumField label="Legacy multiple (× real starting corpus)" value={cur.legacy} step={0.5} min={0} max={10} onChange={(v) => upd({ legacy: v })} />
        </div>
      </Block>

      <Block eyebrow="Side by side" title="Compare">
        <RunBar job={job} label={`Run ${list.length} scenario${list.length > 1 ? 's' : ''}`} cost="2,000 paths each, plus a sustainable-income solve" />
        {res ? (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th />{res.map((r, i) => <th key={i} className="num">{r.s.name}</th>)}</tr></thead>
              <tbody>
                {([
                  ['Corpus (Dec 2028 ₹)', (r) => inr(r.s.corpus)],
                  ['Monthly target (today)', (r) => inr(r.s.target)],
                  ['Initial withdrawal rate', (r) => pct(r.st.initialGrossRate, 2)],
                  [`P(every month funded to ${plan.horizonAge})`, (r) => pct(r.st.probFull)],
                  ['P(never depleted)', (r) => pct(r.st.probSurvive)],
                  ['P(preserve real corpus)', (r) => pct(r.st.probPreserve)],
                  [`P(${'legacy'} multiple)`, (r) => `${pct(r.st.probLegacy)} (${r.s.legacy}×)`],
                  [`Sustainable income at ${pct(plan.confidence, 1)}`, (r) => inr((r.inc.atConfidence.find((x) => x.c === plan.confidence) ?? r.inc.atConfidence[2]).monthlyToday)],
                  ['Median legacy (today)', (r) => inr(r.st.terminalRealToday[4])],
                  ['10th percentile legacy', (r) => inr(r.st.terminalRealToday[2])],
                  ['Worst drawdown, median / p95', (r) => `${pct(r.st.worstDrawdown.median, 0)} / ${pct(r.st.worstDrawdown.p95, 0)}`],
                  ['Median depletion age (if depleted)', (r) => (r.st.depletionAgeMedian ? r.st.depletionAgeMedian.toFixed(1) : '—')],
                  ['Tax on withdrawals (lifetime)', (r) => pct(r.st.effectiveTaxRate, 1)],
                  ['Average income vs target', (r) => pct(r.st.avgIncomeRatio, 0)],
                ] as [string, (r: NonNullable<typeof res>[number]) => string][]).map(([label, fn]) => <tr key={label}><td>{label}</td>{res.map((r, i) => <td key={i} className="num">{fn(r)}</td>)}</tr>)}
              </tbody>
            </table></div>
            <div className="grid g2" style={{ marginTop: 16 }}>
              <figure className="figure"><div className="fig-title">Median real wealth by age</div><Chart label="Median wealth by scenario" option={lines(res[0].st.fan.map((f) => Math.round(f.age)), res.map((r, i) => ({ name: r.s.name, data: r.st.fan.map((f) => f.real[3]), color: COLORS[i] })), (v) => crAxis(v), 'Age')} /></figure>
              <figure className="figure"><div className="fig-title">Share of paths short of money, by age</div><Chart label="Depletion by scenario" option={lines(res[0].st.failByAge.map((f) => Math.round(f.age)), res.map((r, i) => ({ name: r.s.name, data: r.st.failByAge.map((f) => f.p), color: COLORS[i] })), (v) => pct(v, 0), 'Age')} /></figure>
            </div>
            <p><button className="btn sm" onClick={() => download('scenarios.csv', toCsv([['name', 'corpus', 'target_today', 'inflation', 'equity_shift', 'delay_months', 'strategy', 'portfolio', 'legacy', 'p_full', 'p_survive', 'p_preserve', 'median_legacy_today', 'income_at_conf'], ...res.map((r) => [r.s.name, r.s.corpus, r.s.target, r.s.inflation, r.s.eqShift, r.s.delayMonths, r.s.strategyId, r.s.portfolioId, r.s.legacy, r.st.probFull, r.st.probSurvive, r.st.probPreserve, r.st.terminalRealToday[4], (r.inc.atConfidence.find((x) => x.c === plan.confidence) ?? r.inc.atConfidence[2]).monthlyToday])]))}>Export results (CSV)</button></p>
            <Note><p>Fan values are in today’s money. Scenarios share the panel’s other assumptions (model, tax, spending categories). Shared links contain only the fields above — never date of birth, assets, incomes or one-off expenses.</p></Note>
          </>
        ) : !job.running && <Empty>Run to compare the scenarios.</Empty>}
      </Block>
    </div>
  )
}
