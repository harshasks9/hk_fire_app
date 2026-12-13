import { usePlan, useJob } from '../state.tsx'
import { Block, Empty, Note, NumField, PageHead, RunBar, Stat } from '../ui/kit.tsx'
import { Chart } from '../ui/Chart.tsx'
import { legacyHistogram } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { CONFIDENCES, PCTS } from '../engine/analysis.ts'
import { grid as runGrid, sequence } from '../ui/jobs.ts'
import { probAt, reqText } from './Freedom.tsx'

const MULTS = [0.5, 1, 2, 3, 5, 10]

export default function Legacy() {
  const { plan, setPlan, base } = usePlan()

  const job = useJob('legacy-multiples', async (p, token, progress) => {
    const gs = await sequence(MULTS.map((m) => ({ label: `${m}× real corpus`, run: (onP: (f: number) => void) => runGrid({ ...p, legacyMultiple: m }, {}, 800, token, onP) })), progress, token)
    return gs.map((g, i) => ({ m: MULTS[i], g, legacy: g.objectives[2] }))
  })

  if (!base) return <><PageHead n="10 · Generational Wealth" title="What you leave behind" /><Empty>Waiting for the base analysis…</Empty></>
  const s = base.single
  const pf = base.grid.preFactor
  const corpusToday = base.corpus / pf

  return (
    <div>
      <PageHead n="10 · Generational Wealth" title="What you leave behind" lede={`What remains at age ${plan.horizonAge} after funding every month, measured in today's money — and how much capital a real legacy multiple would take.`} />

      <div className="grid g4">
        <Stat accent label="Median legacy (today's money)" value={inr(s.terminalRealToday[4])} sub={`${(s.terminalRealToday[4] / corpusToday).toFixed(1)}× the starting corpus in real terms`} />
        <Stat label="After tax on liquidation" value={inr(s.terminalPostTaxToday[4])} sub="median, if the heirs sold everything" />
        <Stat label={`P(≥ ${plan.legacyMultiple}× real corpus)`} value={pct(s.probLegacy)} sub={`at ${inr(base.corpus)}`} />
        <Stat label="P(ending with nothing)" value={pct(1 - s.probSurvive)} sub="money ran out before the horizon" />
      </div>

      <Block eyebrow="Chart J" title="Distribution of legacies" intro={`Real value at age ${plan.horizonAge} across ${s.paths.toLocaleString('en-IN')} paths. Amber bars are below the starting corpus in real terms (${inr(corpusToday)} today).`}>
        <figure className="figure"><Chart label="Legacy histogram" option={legacyHistogram(s, corpusToday)} /></figure>
        <div className="table-wrap"><table>
          <thead><tr><th>Percentile</th>{PCTS.map((q) => { const n = Math.round(q * 100); return <th key={q} className="num">{n}{n === 1 ? 'st' : 'th'}</th> })}</tr></thead>
          <tbody>
            <tr><td>Real (today's money)</td>{s.terminalRealToday.map((v, i) => <td key={i} className="num">{inr(v)}</td>)}</tr>
            <tr><td>After liquidation tax</td>{s.terminalPostTaxToday.map((v, i) => <td key={i} className="num">{inr(v)}</td>)}</tr>
            <tr><td>Nominal at {plan.horizonAge}</td>{s.terminalNominal.map((v, i) => <td key={i} className="num">{inr(v)}</td>)}</tr>
          </tbody>
        </table></div>
        <small>Negative values mean the money ran out and unmet spending accumulated as a shortfall. Median real legacy 95% CI: {inr(s.medianTerminalRealCI[0])} – {inr(s.medianTerminalRealCI[1])}.</small>
      </Block>

      <Block eyebrow="Targets" title="What a legacy multiple costs" intro="Required corpus to fund every month AND end with the chosen multiple of the starting corpus in real terms. The ceiling is the probability with zero withdrawals — above it, no amount of capital achieves the target.">
        <div style={{ maxWidth: 280 }}><NumField label="Your legacy multiple (0–10×)" value={plan.legacyMultiple} step={0.5} min={0} max={10} onChange={(v) => setPlan({ legacyMultiple: v })} /></div>
        <p>At the current setting ({plan.legacyMultiple}×): {base.grid.objectives[2].atConfidence.map((r) => `${pct(r.c, 1)} → ${reqText(base.grid, r)}`).join(' · ')}. Ceiling {pct(base.grid.objectives[2].limitProb)}. Probability at {inr(base.corpus)}: {pct(probAt(base.grid, base.corpus, 'legacy'))}.</p>
        <RunBar job={job} label="Solve for several multiples" cost="6 solves × 800 paths" />
        {job.data && (
          <div className="table-wrap"><table>
            <thead><tr><th>Legacy multiple</th>{CONFIDENCES.map((c) => <th key={c} className="num">{pct(c, 1)}</th>)}<th className="num">Ceiling</th><th className="num">P at {inr(base.corpus)}</th></tr></thead>
            <tbody>{job.data.map((r) => (
              <tr key={r.m}><td>{r.m}× real</td>{r.legacy.atConfidence.map((x) => <td key={x.c} className="num" style={{ color: x.status === 'infeasible' ? 'var(--bad)' : undefined }}>{reqText(r.g, x)}</td>)}<td className="num">{pct(r.legacy.limitProb)}</td><td className="num">{pct(probAt(r.g, base.corpus, 'legacy'))}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        <Note><p>A real multiple compounds against inflation for {Math.round(plan.horizonAge - (base.single.startAge))} years, so a high multiple at high confidence is often impossible: the portfolio itself would need to beat inflation by enough in nearly every path. Lowering the confidence, raising equity, or setting aside a separate legacy sleeve are the levers. Estate tax does not currently exist in India; that could change.</p></Note>
      </Block>
    </div>
  )
}
