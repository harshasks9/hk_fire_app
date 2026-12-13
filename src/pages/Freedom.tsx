import { usePlan, useJob } from '../state.tsx'
import { Block, Empty, Note, PageHead, RunBar, Seg, Stat, download, toCsv } from '../ui/kit.tsx'
import { Chart, crAxis } from '../ui/Chart.tsx'
import { depletionChart, fanChart, freedomCurve, heatmap, lines, simpleBars, tornado } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { CONFIDENCES, reqAt, type GridResult } from '../engine/analysis.ts'
import { timeline } from '../engine/profile.ts'
import { heatmapPlan, inflationTable, portfolioExpectedReturn, sensitivityVariants } from '../engine/extras.ts'
import { grid as runGrid, sequence, single as runSingle } from '../ui/jobs.ts'
import { useState } from 'react'

export function probAt(g: GridResult, c: number, key: 'fi' | 'preserve' | 'legacy') {
  const cv = g.curve
  if (c <= cv[0].corpus) return cv[0][key]
  for (let i = 1; i < cv.length; i++) {
    if (cv[i].corpus >= c) {
      const a = cv[i - 1], b = cv[i]
      const t = Math.log(c / a.corpus) / Math.log(b.corpus / a.corpus)
      return a[key] + t * (b[key] - a[key])
    }
  }
  return cv[cv.length - 1][key]
}

export const reqText = (g: GridResult, r: { status: string; corpus: number }) =>
  r.status === 'ok' ? inr(r.corpus) : r.status === 'infeasible' ? 'Not achievable' : `> ${inr(g.grid[g.grid.length - 1])}`

const PRESETS = [20, 25, 30, 40, 50, 60, 75, 100, 125, 150]
const INFL = [0.04, 0.05, 0.06, 0.07, 0.08, 0.1]

export default function Freedom() {
  const { plan, base } = usePlan()
  const tl = timeline(plan)
  const [unit, setUnit] = useState<'jan' | 'today'>('jan')

  const heat = useJob('heatmap', async (p, token, progress) => {
    const infl = [0.04, 0.05, 0.06, 0.07, 0.08, 0.1]
    const er = portfolioExpectedReturn(p)
    const rets = [-0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03].map((d) => Math.round((er + d) * 200) / 200)
    const tasks = rets.flatMap((r) => infl.map((i) => ({ label: `Inflation ${pct(i, 0)}, return ${pct(r, 1)}`, run: (onP: (f: number) => void) => runGrid(heatmapPlan(p, i, r), {}, 300, token, onP) })))
    const res = await sequence(tasks, progress, token)
    const cells = rets.map((_, ri) => infl.map((_, ii) => reqAt(res[ri * infl.length + ii], 'fi', p.confidence)).map((x) => (x.status === 'ok' ? x.corpus : Infinity)))
    return { infl, rets, cells }
  })

  const torn = useJob('tornado', async (p, token, progress) => {
    const vs = sensitivityVariants(p)
    const tasks = [{ label: 'Base case', run: (onP: (f: number) => void) => runGrid(p, {}, 600, token, onP) }, ...vs.flatMap((v) => [
      { label: `${v.label}: ${v.low.label}`, run: (onP: (f: number) => void) => runGrid(v.low.plan, {}, 600, token, onP) },
      { label: `${v.label}: ${v.high.label}`, run: (onP: (f: number) => void) => runGrid(v.high.plan, {}, 600, token, onP) },
    ])]
    const res = await sequence(tasks, progress, token)
    const val = (g: GridResult) => { const r = reqAt(g, 'fi', p.confidence); return r.status === 'ok' ? r.corpus : g.grid[g.grid.length - 1] }
    return { base: val(res[0]), rows: vs.map((v, i) => ({ label: v.label, lowLabel: v.low.label, highLabel: v.high.label, low: val(res[1 + 2 * i]), high: val(res[2 + 2 * i]) })) }
  })

  const delay = useJob('delay', async (p, token, progress) => {
    const ds = [0, 12, 24, 36, 60]
    const res = await sequence(ds.map((d) => ({ label: `Retiring ${d / 12} year(s) later`, run: async (onP: (f: number) => void) => {
      const g = await runGrid(p, { delayMonths: d }, 1000, token, (f) => onP(f * 0.7))
      const corpus = (base?.corpus ?? 0) * Math.pow(1 + p.preRetInflation, d / 12)
      const s = await runSingle(p, { delayMonths: d }, corpus, 1000, token, (f) => onP(0.7 + 0.3 * f))
      return { d, g, s, corpus }
    } })), progress, token)
    return res
  })

  if (!base) return <><PageHead n="02 · My Freedom Number" title="How much is enough?" /><Empty>Running the base analysis…</Empty></>
  const { grid, single, income, corpus } = base
  const pf = grid.preFactor
  const show = (v: number) => (unit === 'jan' ? inr(v) : inr(v / pf))
  const showR = (r: { status: string; corpus: number }) => (r.status === 'ok' ? show(r.corpus) : reqText(grid, r))
  const infl = inflationTable(plan)
  const needToday = single.monthlyNeedJan / pf

  return (
    <div>
      <PageHead n="02 · My Freedom Number" title="How much is enough?" lede={<>Required corpus on 31 December {tl.retireYear - 1} for each objective, solved per path across {grid.paths.toLocaleString('en-IN')} simulated lifetimes, then read off at each confidence level.</>} />

      <Block eyebrow="The answer" title="Required corpus by objective and confidence" tools={<Seg value={unit} onChange={setUnit} options={[{ value: 'jan', label: `Dec ${tl.retireYear - 1} rupees` }, { value: 'today', label: "Today's money" }]} />}>
        <div className="table-wrap"><table>
          <thead><tr><th>Objective</th>{CONFIDENCES.map((c) => <th key={c} className="num">{pct(c, 1)}</th>)}<th className="num">Ceiling</th></tr></thead>
          <tbody>
            {grid.objectives.map((o) => (
              <tr key={o.key}>
                <td><strong>{o.key === 'legacy' ? `Generational wealth (${plan.legacyMultiple}×)` : o.label}</strong><br /><small>{o.key === 'fi' ? 'Every month funded in full' : o.key === 'preserve' ? 'Funded, and ends ≥ 1× real corpus' : `Funded, and ends ≥ ${plan.legacyMultiple}× real corpus`}</small></td>
                {o.atConfidence.map((r) => <td key={r.c} className="num" style={{ color: r.status === 'infeasible' ? 'var(--bad)' : undefined }}>{showR(r)}</td>)}
                <td className="num" title="Probability of meeting this objective even with zero withdrawals">{o.key === 'fi' ? '100%' : pct(o.limitProb)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <Note>
          <p><strong>“Not achievable”</strong> means the confidence exceeds the ceiling: even if withdrawals shrank towards zero, the portfolio’s real value meets the multiple in only “Ceiling” of simulated paths (no amount of extra capital changes a ratio target). Lower the multiple, the confidence, or change the portfolio. <strong>“&gt;”</strong> means achievable in principle but beyond the largest corpus simulated ({inr(grid.grid[grid.grid.length - 1])}).</p>
        </Note>
        <div className="grid g4" style={{ marginTop: 16 }}>
          <Stat label="Monthly need, January 2029" value={inr(single.monthlyNeedJan)} sub={`${inr(needToday)} in today's money, after tax`} />
          <Stat label="Annual need, year one" value={inr(grid.annualNeedJan)} sub={`${pct(grid.annualNeedJan / corpus, 2)} of ${inr(corpus)} before tax`} />
          <Stat label="Point of diminishing returns" value={grid.knee ? inr(grid.knee) : '—'} sub="Where each extra ₹1 Cr adds < 0.25 pp to FI probability" />
          <Stat label="Sampling precision" value={`± ${pct(1.96 * Math.sqrt(0.05 * 0.95 / grid.paths), 1)}`} sub={`on a 95% probability, ${grid.paths.toLocaleString('en-IN')} paths (raise in Simulation)`} />
        </div>
      </Block>

      <Block eyebrow="Chart A" title="The Freedom Curve" intro="Probability of meeting each objective against starting corpus. The flattening is the diminishing return on extra capital.">
        <figure className="figure"><Chart label="Freedom curve" option={freedomCurve(grid, [{ corpus, label: inr(corpus) }, ...(grid.knee ? [{ corpus: grid.knee, label: 'diminishing returns' }] : [])])} /></figure>
        <div className="table-wrap" style={{ marginTop: 16 }}><table>
          <thead><tr><th>Corpus (Dec {tl.retireYear - 1})</th><th className="num">Today's money</th><th className="num">Initial withdrawal</th><th className="num">P(fund every month)</th><th className="num">P(preserve real)</th><th className="num">P({plan.legacyMultiple}× real)</th></tr></thead>
          <tbody>{PRESETS.map((c) => { const v = c * 1e7; return (
            <tr key={c} style={{ fontWeight: Math.abs(v - corpus) < 1e6 ? 600 : undefined }}><td>₹{c} Cr</td><td className="num">{inr(v / pf)}</td><td className="num">{pct(grid.annualNeedJan / v, 2)}</td><td className="num">{pct(probAt(grid, v, 'fi'))}</td><td className="num">{pct(probAt(grid, v, 'preserve'))}</td><td className="num">{pct(probAt(grid, v, 'legacy'))}</td></tr>
          ) })}</tbody>
        </table></div>
        <small>Read from the per-path break-even corpus distribution (interpolated between simulated levels); open the Scenario Lab for full simulations at any corpus.</small>
      </Block>

      <Block eyebrow="Chart C" title="Sustainable post-tax income" intro={`The monthly after-tax income, in today's money and rising with inflation, that ${inr(corpus)} funds to age ${plan.horizonAge} at each confidence.`}>
        <figure className="figure"><Chart className="chart short" label="Sustainable income by confidence" option={simpleBars(income.atConfidence.map((x) => `${pct(x.c, 1)} confidence`), income.atConfidence.map((x) => x.monthlyToday), (v) => inr(v))} /></figure>
      </Block>

      <Block eyebrow="Chart B" title="The wealth fan" intro={`Portfolio value by age at ${inr(corpus)}: median, 25th–75th and 10th–90th percentile bands (hover for 5th and 95th) across ${single.paths.toLocaleString('en-IN')} paths, ${plan.realView ? "in today's money" : 'in nominal rupees'} (switch at the top).`}>
        <figure className="figure"><Chart className="chart tall" label="Wealth fan chart" option={fanChart(single, plan.realView)} /></figure>
      </Block>

      <Block eyebrow="Chart I" title="When does the money run out, if it does?" intro="Cumulative share of paths that could not fund a month in full, by age.">
        <figure className="figure"><Chart className="chart short" label="Depletion probability by age" option={depletionChart(single)} /></figure>
        <div className="grid g3" style={{ marginTop: 12 }}>
          <Stat label="Paths that ever fall short" value={pct(1 - single.probFull)} />
          <Stat label="Median depletion age, if depleted" value={single.depletionAgeMedian ? single.depletionAgeMedian.toFixed(1) : '—'} />
          <Stat label="Paths never fully depleted" value={pct(single.probSurvive)} sub="some months may be partly funded" />
        </div>
      </Block>

      <Block eyebrow="Chart D" title="Inflation reality" intro={`What ${inr(plan.targetMonthly)} a month ${plan.targetBasis === 'today' ? 'in today’s money' : 'in 2029 rupees'} becomes in nominal rupees.`}>
        <div>
          <figure className="figure"><Chart label="Monthly spending need by age under different inflation rates" option={lines(infl.map((r) => r.age), INFL.map((i, k) => ({ name: `${pct(i, 0)} inflation`, data: infl.map((r) => needToday * Math.pow(1 + i, r.year - Number(plan.today.slice(0, 4)))), color: (['s1', 's2', 's3', 's4', 's5', 'ink3'] as const)[k] })), (v) => crAxis(v), 'Age')} /></figure>
          <div className="table-wrap"><table>
            <thead><tr><th>Age</th><th>Year</th>{INFL.map((i) => <th key={i} className="num">{pct(i, 0)}</th>)}</tr></thead>
            <tbody>{infl.map((r) => <tr key={r.age}><td>{r.age}</td><td>{r.year}</td>{INFL.map((i) => <td key={i} className="num">{inr(needToday * Math.pow(1 + i, r.year - Number(plan.today.slice(0, 4))))}</td>)}</tr>)}</tbody>
          </table></div>
        </div>
        <small>Monthly need, nominal, by calendar year. With the spending categories in the panel (each with its own inflation premium), the model’s base-case need at {pct(plan.cma.inflation.mean, 1)} is: {infl.filter((_, i) => i % 3 === 0).map((r) => `age ${r.age} ${inr(r.monthly)}`).join(' · ')}. In the simulation, inflation itself is stochastic (mean {pct(plan.cma.inflation.mean, 1)}, persistence {plan.cma.inflation.persistence}).</small>
      </Block>

      <Block eyebrow="Chart E" title="Risk heatmap" intro={`Required corpus (financial independence, ${pct(plan.confidence, 1)} confidence) across inflation and portfolio-return assumptions. 42 cells × 300 paths each.`}>
        <RunBar job={heat} label="Compute heatmap" cost="About 10–40 seconds" />
        {heat.data && (
          <figure className="figure"><Chart className="chart tall" label="Required corpus heatmap" option={heatmap(heat.data.infl, heat.data.rets, heat.data.cells, (v) => crAxis(v))} />
            <small>Each cell shifts all asset returns equally so the portfolio’s expected nominal return (after fees) equals the row value; volatility is unchanged. 300 paths per cell: treat differences under ~5% as noise.</small>
          </figure>
        )}
      </Block>

      <Block eyebrow="Chart K" title="What matters most: sensitivity" intro={`Change in required corpus (financial independence, ${pct(plan.confidence, 1)}) when one assumption moves and everything else stays fixed. Same random paths for every bar.`}>
        <RunBar job={torn} label="Compute sensitivity" cost="21 solves × 600 paths, about 15–40 seconds" />
        {torn.data && <figure className="figure"><Chart className="chart tall" label="Sensitivity tornado" option={tornado(torn.data.rows, torn.data.base)} /><small>Base: {inr(torn.data.base)}. Bars capped at the top of the simulated range where a variant cannot be funded.</small></figure>}
      </Block>

      <Block eyebrow="Chart L" title="The cost of one more year" intro="Retiring later shortens the horizon and lets the corpus grow. Each row re-solves the plan with the start date delayed.">
        <RunBar job={delay} label="Compute delays" cost="5 solves × 1,000 paths" />
        {delay.data && (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Retire</th><th className="num">Age</th><th className="num">Required corpus (nominal at start)</th><th className="num">In today's money</th><th className="num">P(full) with today's plan corpus, inflated</th></tr></thead>
              <tbody>{delay.data.map((r) => { const req = reqAt(r.g, 'fi', plan.confidence); return (
                <tr key={r.d}><td>{r.d === 0 ? `Jan ${tl.retireYear}` : `+${r.d / 12} year${r.d > 12 ? 's' : ''}`}</td><td className="num">{(tl.startAge + r.d / 12).toFixed(0)}</td><td className="num">{reqText(r.g, req)}</td><td className="num">{req.status === 'ok' ? inr(req.corpus / r.g.preFactor) : '—'}</td><td className="num">{pct(r.s.probFull)}</td></tr>
              ) })}</tbody>
            </table></div>
            <figure className="figure"><Chart className="chart short" label="Required corpus in today's money by retirement delay" option={simpleBars(delay.data.map((r) => (r.d === 0 ? 'Jan 2029' : `+${r.d / 12} y`)), delay.data.map((r) => { const q = reqAt(r.g, 'fi', plan.confidence); return q.status === 'ok' ? q.corpus / r.g.preFactor : NaN }), (v) => crAxis(v))} /></figure>
            <small>Required corpus in today’s money falls with each year of delay; the right-hand column holds the real corpus constant ({inr(corpus)} inflated at {pct(plan.preRetInflation, 1)} a year) and shows the probability gain. Extra savings during the delay are not included — add them on the Road to 2028 page.</small>
          </>
        )}
      </Block>
      <p><button className="btn sm" onClick={() => download('required-corpus.csv', toCsv([['objective', ...CONFIDENCES.map(String), 'ceiling'], ...grid.objectives.map((o) => [o.label, ...o.atConfidence.map((r) => (r.status === 'ok' ? Math.round(r.corpus) : r.status)), o.limitProb])]))}>Export required-corpus table (CSV)</button></p>
    </div>
  )
}
