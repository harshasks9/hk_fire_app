import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Empty, Note, PageHead, RunBar, download, toCsv } from '../ui/kit.tsx'
import { inr, pct } from '../engine/format.ts'
import { CANDIDATES } from '../engine/library.ts'
import { FUND_BY_ID, fundEquityShare } from '../engine/funds.ts'
import { reqAt } from '../engine/analysis.ts'
import type { Holding, Plan } from '../engine/profile.ts'
import type { OptResult } from '../engine/optimise.ts'
import { runSingleJob } from '../workers/pool.ts'
import { grid as runGrid, sequence, single as runSingle } from '../ui/jobs.ts'
import { reqText } from './Freedom.tsx'

interface Entry { id: string; name: string; thesis: string; holdings: Holding[]; liquidityFundId: string | null }

const describe = (h: Holding[]) => h.map((x) => `${FUND_BY_ID[x.fundId].short} ${Math.round(x.weight * 100)}%`).join(' · ')
const liqOf = (h: Holding[]) => h.find((x) => FUND_BY_ID[x.fundId].roles.includes('liquidity'))?.fundId ?? null

export default function Compare() {
  const { plan, setPlan, base } = usePlan()

  const opt = useJob<OptResult>('optimise', (p, token, progress) => runSingleJob<OptResult>('optimise', p, 400, token, progress))

  const entries: Entry[] = [
    { id: 'current', name: 'Current plan', thesis: 'The portfolio currently set on page 03.', holdings: plan.portfolio, liquidityFundId: plan.liquidityFundId },
    ...CANDIDATES.map((c) => ({ id: c.id, name: `${c.id} · ${c.name}`, thesis: c.thesis, holdings: c.holdings, liquidityFundId: c.liquidityFundId })),
    ...(opt.data ? [
      { id: 'F', name: 'F · Quantitatively Optimised', thesis: 'Best out-of-sample robust score from the optimiser (below).', holdings: opt.data.chosen.holdings, liquidityFundId: liqOf(opt.data.chosen.holdings) },
      { id: 'F2', name: 'F′ · Optimised for preservation', thesis: 'Best screened mix if the objective were ending with at least the real starting corpus.', holdings: opt.data.preserveBest.holdings, liquidityFundId: liqOf(opt.data.preserveBest.holdings) },
    ] : []),
  ]

  const cmp = useJob('compare', async (p: Plan, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const list = entries
    const res = await sequence(list.map((e) => ({ label: e.name, run: async (onP: (f: number) => void) => {
      const o = { portfolio: e.holdings, liquidityFundId: e.liquidityFundId }
      const g = await runGrid(p, o, 1000, token, (f) => onP(f * 0.6))
      const s = await runSingle(p, o, corpus, 2000, token, (f) => onP(0.6 + f * 0.4))
      return { id: e.id, name: e.name, holdings: e.holdings, liquidityFundId: e.liquidityFundId, g, s }
    } })), progress, token)
    return { corpus, rows: res }
  })

  const adopt = (h: Holding[], liq: string | null) => setPlan({ portfolio: h.map((x) => ({ ...x })), liquidityFundId: liq })
  const isCurrent = (h: Holding[]) => JSON.stringify(h) === JSON.stringify(plan.portfolio)

  return (
    <div>
      <PageHead n="04 · Portfolio Comparison" title="Six ways to own four funds" lede="Five hypotheses (A–E) built around four roles, plus whatever the optimiser finds (F). All are run through the same engine, on the same random paths, at the same corpus." />

      <Block eyebrow="Candidates" title="The portfolios">
        <div className="grid g3">
          {entries.map((e) => (
            <div className="objective" key={e.id}>
              <h4>{e.name} {isCurrent(e.holdings) && <Badge kind="good">current</Badge>}</h4>
              <small>{e.thesis}</small>
              <p style={{ marginTop: 8, fontSize: 13 }}>{describe(e.holdings)}</p>
              <small>Equity {pct(e.holdings.reduce((s, h) => s + h.weight * fundEquityShare(FUND_BY_ID[h.fundId]), 0), 0)} · TER {pct(e.holdings.reduce((s, h) => s + h.weight * FUND_BY_ID[h.fundId].ter, 0), 2)}</small>
              {e.id !== 'current' && <div style={{ marginTop: 8 }}><button className="btn sm" disabled={isCurrent(e.holdings)} onClick={() => adopt(e.holdings, e.liquidityFundId)}>Adopt</button></div>}
            </div>
          ))}
        </div>
      </Block>

      <Block eyebrow="Head to head" title="Full-engine comparison" intro={`Required corpus at ${pct(plan.confidence, 1)} confidence (1,000 paths each) and outcomes at ${base ? inr(base.corpus) : 'the plan corpus'} (2,000 paths each), with taxes, rebalancing and the withdrawal strategy all modelled.`}>
        <RunBar job={cmp} label="Run comparison" cost={`${entries.length} portfolios, about 20–60 seconds`} />
        {cmp.data && (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Portfolio</th><th className="num">FI corpus</th><th className="num">Preservation corpus</th><th className="num">P(full) at {inr(cmp.data.corpus)}</th><th className="num">P(preserve)</th><th className="num">Median legacy (today)</th><th className="num">Worst drawdown (p95)</th><th className="num">Tax on withdrawals</th><th /></tr></thead>
              <tbody>{(() => {
                const best = Math.min(...cmp.data.rows.map((r) => { const q = reqAt(r.g, 'fi', plan.confidence); return q.status === 'ok' ? q.corpus : Infinity }))
                return cmp.data.rows.map((r) => {
                  const fi = reqAt(r.g, 'fi', plan.confidence), pr = reqAt(r.g, 'preserve', plan.confidence)
                  return (
                    <tr key={r.id} className={fi.corpus === best ? 'hl' : undefined}>
                      <td style={{ minWidth: 230 }}><strong>{r.name}</strong><br /><small>{describe(r.holdings)}</small></td>
                      <td className="num">{reqText(r.g, fi)}</td>
                      <td className="num">{reqText(r.g, pr)}</td>
                      <td className="num">{pct(r.s.probFull)}</td>
                      <td className="num">{pct(r.s.probPreserve)}</td>
                      <td className="num">{inr(r.s.terminalRealToday[4])}</td>
                      <td className="num">{pct(r.s.worstDrawdown.p95, 0)}</td>
                      <td className="num">{pct(r.s.effectiveTaxRate, 1)}</td>
                      <td>{!isCurrent(r.holdings) && <button className="btn sm" onClick={() => adopt(r.holdings, r.liquidityFundId)}>Adopt</button>}</td>
                    </tr>
                  )
                })
              })()}</tbody>
            </table></div>
            {cmp.stale && <Badge kind="warn">Stale — assumptions changed</Badge>}
            <p style={{ marginTop: 8 }}><button className="btn sm" onClick={() => download('portfolio-comparison.csv', toCsv([['portfolio', 'holdings', 'fi_corpus', 'preserve_corpus', 'p_full', 'p_preserve', 'median_legacy_today', 'dd_p95', 'tax_rate'], ...cmp.data!.rows.map((r) => [r.name, describe(r.holdings), reqAt(r.g, 'fi', plan.confidence).corpus, reqAt(r.g, 'preserve', plan.confidence).corpus, r.s.probFull, r.s.probPreserve, r.s.terminalRealToday[4], r.s.worstDrawdown.p95, r.s.effectiveTaxRate])]))}>Export CSV</button></p>
            <Note><p>Differences of a few percentage points in probability, or a few crore in required corpus, are within sampling noise at these path counts. The highlighted row needs the least capital for financial independence; preservation can rank differently.</p></Note>
          </>
        )}
      </Block>

      <Block eyebrow="Portfolio F" title="The optimiser" intro="Three stages: screen every role-consistent four-fund combination with a fast pre-tax model; search weights (equity 30–95%, reserve 0–60 months, gold ≤ 20%) on training paths; then re-test the finalists on independent validation paths across five model and assumption scenarios and pick by worst-case regret.">
        <RunBar job={opt} label="Run optimiser" cost="400 paths per evaluation, about 10–30 seconds" />
        {opt.running && <small>{opt.msg}</small>}
        {opt.data ? (
          <>
            <p>Screened {opt.data.combosScreened.toLocaleString('en-IN')} fund combinations and {opt.data.weightSetsScreened.toLocaleString('en-IN')} weight sets. {opt.data.note}</p>
            <div className="table-wrap"><table>
              <thead><tr><th>Finalist</th><th className="num">Equity</th><th className="num">Reserve</th><th className="num">Training corpus</th><th className="num">Validation corpus</th>{opt.data.scenarioLabels.map((l) => <th key={l} className="num">{l}</th>)}<th className="num">Worst regret</th><th /></tr></thead>
              <tbody>{opt.data.finalists.map((f, i) => (
                <tr key={i} className={f === opt.data!.chosen || JSON.stringify(f.holdings) === JSON.stringify(opt.data!.chosen.holdings) ? 'hl' : undefined}>
                  <td style={{ minWidth: 230 }}><small>{describe(f.holdings)}</small></td>
                  <td className="num">{pct(f.equity, 0)}</td>
                  <td className="num">{f.reserveMonths.toFixed(0)} m</td>
                  <td className="num">{inr(f.train)}</td>
                  <td className="num">{f.valid !== undefined ? inr(f.valid) : '—'}</td>
                  {opt.data!.scenarioLabels.map((_, k) => <td key={k} className="num">{f.scenarios?.[k] !== undefined ? inr(f.scenarios[k]) : '—'}</td>)}
                  <td className="num">{f.robust !== undefined ? `+${pct(f.robust - 1, 1)}` : '—'}</td>
                  <td><button className="btn sm" disabled={isCurrent(f.holdings)} onClick={() => adopt(f.holdings, liqOf(f.holdings))}>Adopt</button></td>
                </tr>
              ))}</tbody>
            </table></div>
            <Note><p>Figures are the fast pre-tax model’s corpus needed for {pct(plan.confidence, 1)} confidence of funding every month (lower is better), with an approximate tax drag — a ranking metric, not the plan’s required corpus. “Worst regret” is how much more capital a finalist needs than the best finalist, in its worst scenario; the chosen portfolio (highlighted) minimises it. The full-engine comparison above is the arbiter.</p></Note>
          </>
        ) : !opt.running && <Empty>Run the optimiser to add portfolio F to the comparison.</Empty>}
      </Block>
    </div>
  )
}
