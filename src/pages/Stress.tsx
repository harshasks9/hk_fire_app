import { useEffect, useState } from 'react'
import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Empty, Note, NumField, PageHead, RunBar, download, toCsv } from '../ui/kit.tsx'
import { Chart, crAxis } from '../ui/Chart.tsx'
import { lines } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { CANDIDATES, stressPresets } from '../engine/library.ts'
import { reqAt, type RawSingle } from '../engine/analysis.ts'
import type { StressSpec } from '../engine/scenario.ts'
import { sequenceDemo } from '../engine/extras.ts'
import { timeline } from '../engine/profile.ts'
import { runSplit } from '../workers/pool.ts'
import { grid as runGrid, income as runIncome, sequence, single as runSingle } from '../ui/jobs.ts'

const KEY = 'fp.stress.v1'
const PCT_KEYS = new Set(['totalReturn', 'annual', 'annualShortfall'])
const LABELS: Record<string, string> = {
  totalReturn: 'equity return over phase', months: 'months', recoveryMonths: 'recovery months', from: 'starting month', annual: 'annual rate', fromMonth: 'from month', severity: 'severity (1 = full)', annualShortfall: 'annual shortfall', age: 'at age', amountToday: "amount (today's ₹)", fromAge: 'from age', toAge: 'to age', monthlyToday: "monthly (today's ₹)",
}
const GROUP: Record<string, string> = { equityPhases: 'Equity phase', equityWindow: 'Equity window', inflationFixed: 'Inflation', bondAdd: 'Bond/cash return add-on', taxShock: 'Tax shock', managerFailure: 'Manager failure', oneTimes: 'One-off', extraMonthly: 'Extra monthly cost' }

type Leaf = { path: (string | number)[]; label: string; value: number; pct: boolean }
function leaves(o: unknown, path: (string | number)[] = []): Leaf[] {
  if (typeof o === 'number') {
    const k = String(path[path.length - 1])
    const g = GROUP[String(path[0])] ?? String(path[0])
    const idx = path.length > 2 && typeof path[1] === 'number' ? ` ${(path[1] as number) + 1}` : ''
    return [{ path, label: path.length === 1 ? LABELS[k] ?? k : `${g}${idx}: ${LABELS[k] ?? k}`, value: o, pct: PCT_KEYS.has(k) }]
  }
  if (Array.isArray(o)) return o.flatMap((v, i) => leaves(v, [...path, i]))
  if (o && typeof o === 'object') return Object.entries(o).filter(([k]) => !['id', 'label', 'description'].includes(k)).flatMap(([k, v]) => leaves(v, [...path, k]))
  return []
}
function setPath<T>(o: T, path: (string | number)[], v: number): T {
  const c = structuredClone(o) as Record<string | number, unknown>
  let x = c
  for (let i = 0; i < path.length - 1; i++) x = x[path[i]] as Record<string | number, unknown>
  x[path[path.length - 1]] = v
  return c as T
}

export default function Stress() {
  const { plan, base, history } = usePlan()
  const [specs, setSpecs] = useState<StressSpec[]>(() => { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(s) && s.length) return s } catch { /* */ } return stressPresets() })
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(specs)) }, [specs])
  const tl = timeline(plan)

  const job = useJob('stress', async (p, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const tasks = [{ id: 'base', label: 'Base case', spec: null as StressSpec | null }, ...specs.map((s) => ({ id: s.id, label: s.label, spec: s }))]
    return sequence(tasks.map((t) => ({ label: t.label, run: async (onP: (f: number) => void) => {
      const o = { stress: t.spec }
      const s = await runSingle(p, o, corpus, 1500, token, (f) => onP(f * 0.3))
      const g = await runGrid(p, o, 500, token, (f) => onP(0.3 + f * 0.35))
      const inc = await runIncome(p, o, corpus, 500, token, (f) => onP(0.65 + f * 0.2))
      // is the current portfolio still the best of the candidates under this stress?
      const alt = await Promise.all(CANDIDATES.map((c) => runSingle(p, { ...o, portfolio: c.holdings, liquidityFundId: c.liquidityFundId }, corpus, 400, token)))
      const mine = await runSingle(p, o, corpus, 400, token)
      onP(1)
      const bestAlt = alt.reduce((b, x, i) => (x.probFull > b.p ? { p: x.probFull, id: CANDIDATES[i].id } : b), { p: -1, id: '' })
      return { id: t.id, label: t.label, s, g, inc, mine: mine.probFull, bestAlt }
    } })), progress, token).then((rows) => ({ corpus, rows }))
  })

  const hist = useJob('history-replay', async (p, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const n = history.rows.length
    const r = await runSplit<RawSingle>('single', { ...p, model: 'replay' }, {}, corpus, n, token, (f) => progress(f))
    return { corpus, rows: history.rows.map((h, i) => ({ year: h.year, full: !!r.full[i], depAge: r.depleted[i] ? tl.startAge + r.depMonth[i] / 12 : null, term: r.termRealToday[i], minReal: r.minRealToday[i] })) }
  })

  const seq = base ? sequenceDemo(plan, base.corpus) : null

  return (
    <div>
      <PageHead n="06 · Stress Tests" title="What could break this plan?" lede="Nine deterministic shocks overlaid on the full Monte Carlo simulation. Each one shows the probability of full funding, the extra capital that would restore your target confidence, the spending cut that would do the same, and whether the portfolio is still the best candidate." />

      <Block eyebrow="Scenarios" title="Stress scenarios" intro="Click a scenario to edit its parameters. Edits are saved in this browser.">
        {specs.map((s, i) => (
          <div key={s.id} className="risk" style={{ gridTemplateColumns: '28px 1fr auto' }}>
            <div className="rank">{i + 1}</div>
            <div><strong>{s.label}</strong><br /><small>{s.description}</small>
              {open === s.id && (
                <div className="grid g3" style={{ marginTop: 10 }}>
                  {leaves(s).map((l) => (
                    <NumField key={l.path.join('.')} label={l.label} suffix={l.pct ? '%' : undefined} step={l.pct ? 1 : 1} value={l.pct ? +(l.value * 100).toFixed(3) : l.value} onChange={(v) => setSpecs((arr) => arr.map((x) => (x.id === s.id ? { ...setPath(x, l.path, l.pct ? v / 100 : v), description: `${stressPresets().find((d) => d.id === s.id)?.description ?? ''} (edited)` } : x)))} />
                  ))}
                </div>
              )}
            </div>
            <div><button className="btn sm" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Done' : 'Edit'}</button></div>
          </div>
        ))}
        <p style={{ marginTop: 10 }}><button className="btn sm" onClick={() => setSpecs(stressPresets())}>Reset all scenarios to defaults</button></p>
      </Block>

      <Block eyebrow="Results" title="Impact of each stress" intro={`At ${base ? inr(base.corpus) : 'the plan corpus'}. Survival from 1,500 paths; required corpus and sustainable income from 500 paths; candidate check from 400 paths per portfolio.`}>
        <RunBar job={job} label="Run all stress tests" cost="About 30–90 seconds" />
        {job.data ? (() => {
          const b = job.data.rows[0]
          const bReq = reqAt(b.g, 'fi', plan.confidence)
          const conf = (r: typeof b) => (r.inc.atConfidence.find((x) => x.c === plan.confidence) ?? r.inc.atConfidence[2]).monthlyToday
          return (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Scenario</th><th className="num">P(full)</th><th className="num">Lowest real value (median / p5)</th><th className="num">Longest recovery (median)</th><th className="num">Extra corpus for {pct(plan.confidence, 1)}</th><th className="num">Spending cut instead</th><th className="num">Median legacy</th><th>Still the best portfolio?</th></tr></thead>
                <tbody>{job.data.rows.map((r) => {
                  const q = reqAt(r.g, 'fi', plan.confidence)
                  const cut = 1 - conf(r) / plan.targetMonthly
                  const still = r.mine >= r.bestAlt.p - 0.02
                  return (
                    <tr key={r.id} className={r.id === 'base' ? 'dim' : undefined}>
                      <td style={{ minWidth: 150 }}><strong>{r.label}</strong></td>
                      <td className="num">{pct(r.s.probFull)}</td>
                      <td className="num">{inr(r.s.minRealToday.median)} / {inr(r.s.minRealToday.p5)}</td>
                      <td className="num">{r.s.longestRecovery.median ? `${(r.s.longestRecovery.median / 12).toFixed(1)} y` : '—'}</td>
                      <td className="num">{q.status === 'ok' && bReq.status === 'ok' ? (r.id === 'base' ? inr(q.corpus) : `+${inr(Math.max(0, q.corpus - bReq.corpus))}`) : q.status === 'infeasible' ? 'not achievable' : 'beyond range'}</td>
                      <td className="num">{cut > 0 ? `${pct(cut, 0)} → ${inr(conf(r))}` : 'none'}</td>
                      <td className="num">{inr(r.s.terminalRealToday[4])}</td>
                      <td>{still ? <Badge kind="good">Yes</Badge> : <Badge kind="warn">{`${r.bestAlt.id} better: ${pct(r.bestAlt.p)} vs ${pct(r.mine)}`}</Badge>}</td>
                    </tr>
                  )
                })}</tbody>
              </table></div>
              <p style={{ marginTop: 8 }}><button className="btn sm" onClick={() => download('stress-tests.csv', toCsv([['scenario', 'p_full', 'min_real_median', 'min_real_p5', 'required_corpus', 'income_at_conf', 'median_legacy'], ...job.data!.rows.map((r) => [r.label, r.s.probFull, r.s.minRealToday.median, r.s.minRealToday.p5, reqAt(r.g, 'fi', plan.confidence).corpus, conf(r), r.s.terminalRealToday[4]])]))}>Export CSV</button></p>
              <Note><p>Negative values are shortfalls: spending that could not be funded, carried as debt. “Extra corpus” is the increase in the December-2028 corpus that restores {pct(plan.confidence, 1)} confidence of full funding under the stress. “Spending cut” is the alternative: the lower monthly income (today’s money) that {inr(job.data.corpus)} sustains at that confidence. “Still the best” compares the current portfolio with candidates A–E under the same stress; within 2 points counts as yes.</p></Note>
            </>
          )
        })() : !job.running && <Empty>Run to quantify each stress.</Empty>}
      </Block>

      {seq && (
        <Block eyebrow="Chart F" title="Sequence-of-returns risk" intro={`The same ${seq.returns.length} annual returns (average ${pct(seq.cagr, 1)} a year, a typical simulated path), applied best years first and worst years first, with inflation-rising withdrawals from ${inr(base!.corpus)}. Pre-tax, for clarity.`}>
          <figure className="figure"><Chart label="Sequence risk" option={lines(seq.good.map((x) => Math.round(x.age)), [{ name: 'Good years first', data: seq.good.map((x) => x.value), color: 's1' }, { name: 'Bad years first', data: seq.bad.map((x) => x.value), color: 's4' }], (v) => crAxis(v), 'Age')} /></figure>
          <p>Identical average return, very different lives: after {seq.returns.length} years the good-first order ends at {inr(seq.goodEnd)}, the bad-first order at {inr(seq.badEnd)}{seq.badDepletedAge ? ` — and runs out at age ${seq.badDepletedAge.toFixed(0)}` : ''}. This is why the plan holds a withdrawal reserve and why the first decade matters most.</p>
        </Block>
      )}

      <Block eyebrow="History" title="Historical episodes" intro="Replays imported annual history (Indian equity, gold, debt, CPI) starting in each year of the data. Only possible with data you have imported and verified on page 11.">
        {history.rows.length < 3 ? (
          <Note kind="warn"><p>No verified historical dataset is loaded. This build could not retrieve index histories from primary sources (NSE/Nifty Indices, RBI, MOSPI, World Gold Council), so none is bundled — and none is invented. Import one on <a href="#/method">11 Methodology & Sources</a> to enable historical replays and bootstrap simulation.</p></Note>
        ) : (
          <>
            <RunBar job={hist} label={`Replay ${history.rows.length} start years`} />
            <Note kind="warn"><p>Your data covers {history.rows[0].year}–{history.rows[history.rows.length - 1].year} ({history.rows.length} years). A {Math.round(plan.horizonAge - tl.startAge)}-year retirement needs more history than that, so each replay wraps around to the start of the data after the last year. These are <strong>constructed sequences from shorter data, not completed {Math.round(plan.horizonAge - tl.startAge)}-year historical backtests</strong>.</p></Note>
            {hist.data && (
              <div className="table-wrap"><table>
                <thead><tr><th>Start year</th><th>Every month funded?</th><th className="num">Depleted at age</th><th className="num">Lowest real value</th><th className="num">Real value at {plan.horizonAge}</th></tr></thead>
                <tbody>{hist.data.rows.map((r) => <tr key={r.year}><td>{r.year}</td><td>{r.full ? <Badge kind="good">Yes</Badge> : <Badge kind="bad">No</Badge>}</td><td className="num">{r.depAge ? r.depAge.toFixed(1) : '—'}</td><td className="num">{inr(r.minReal)}</td><td className="num">{inr(r.term)}</td></tr>)}</tbody>
              </table></div>
            )}
          </>
        )}
      </Block>
    </div>
  )
}
