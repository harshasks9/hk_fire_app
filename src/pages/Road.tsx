import { useEffect, useMemo, useState } from 'react'
import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Empty, InrField, Note, NumField, PageHead, PctField, RunBar, Stat, Toggle, download, toCsv } from '../ui/kit.tsx'
import { Chart, crAxis } from '../ui/Chart.tsx'
import { lines } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { DEFAULT_ACCUM, accumulate, type AccumInputs } from '../engine/extras.ts'
import { reqAt } from '../engine/analysis.ts'
import { grid as runGrid, sequence } from '../ui/jobs.ts'

const KEY = 'fp.accum.v1'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export default function Road() {
  const { plan, base } = usePlan()
  const [a, setA] = useState<AccumInputs>(() => { try { return { ...DEFAULT_ACCUM, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return DEFAULT_ACCUM } })
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(a)) }, [a])
  const u = (patch: Partial<AccumInputs>) => setA((x) => ({ ...x, ...patch }))
  const [target, setTarget] = useState<'recommended' | 'corpus'>('recommended')

  const delays = useJob('fi-delays', async (p, token, progress) => {
    const ds: number[] = []
    for (let d = -24; d <= 120; d += 6) ds.push(d)
    const today = new Date(p.today + 'T00:00:00'), retire = new Date(p.retireDate + 'T00:00:00')
    const valid = ds.filter((d) => new Date(retire.getFullYear(), retire.getMonth() + d, 1) > today)
    const gs = await sequence(valid.map((d) => ({ label: `Start ${d >= 0 ? '+' : ''}${d} months`, run: (onP: (f: number) => void) => runGrid(p, { delayMonths: d }, 400, token, onP) })), progress, token)
    return Object.fromEntries(valid.map((d, i) => { const q = reqAt(gs[i], 'fi', p.confidence); return [d, q.status === 'ok' ? q.corpus : Infinity] })) as Record<number, number>
  })

  const required = base ? (target === 'recommended' ? base.recommended : base.corpus) : 0
  const r = useMemo(() => (base ? accumulate(a, plan, required, delays.data && !delays.stale ? (d) => delays.data![d] ?? Infinity : undefined) : null), [a, plan, required, base, delays.data, delays.stale])

  if (!base || !r) return <><PageHead n="09 · Road to 2028" title="Getting there" /><Empty>Waiting for the base analysis…</Empty></>

  return (
    <div>
      <PageHead n="09 · Road to 2028" title="Getting there" lede={`Work backwards from the corpus needed on 31 December ${Number(plan.retireDate.slice(0, 4)) - 1} to what must be saved and earned between now and then.`} />
      <Note><p><strong>Private.</strong> What you enter here stays in this browser (local storage). It is never included in shared links or sent anywhere.</p></Note>

      <Block eyebrow="Target" title="What you are aiming for">
        <div className="grid g3">
          <label className="field"><span>Target</span>
            <select value={target} onChange={(e) => setTarget(e.target.value as 'recommended' | 'corpus')}>
              <option value="recommended">Recommended ({inr(base.recommended)}, {pct(plan.confidence, 1)} FI)</option>
              <option value="corpus">Corpus being analysed ({inr(base.corpus)})</option>
            </select>
          </label>
          <Stat label="Contribution months left" value={String(r.contributionMonths)} sub={`${r.firstContribution} to ${r.lastContribution}, on the 1st of each month`} />
          <Stat label="Investable today (after liabilities)" value={inr(r.investableNow)} sub={`Tax if all liquidated: ${inr(r.liquidationTax)}`} />
        </div>
      </Block>

      <Block eyebrow="Your assets" title="What you have now">
        <div className="grid g4">
          <InrField label="Indian mutual funds — value" value={a.mfValue} onChange={(v) => u({ mfValue: v })} />
          <InrField label="… cost" value={a.mfCost} onChange={(v) => u({ mfCost: v })} />
          <InrField label="Indian stocks — value" value={a.inEquity} onChange={(v) => u({ inEquity: v })} />
          <InrField label="… cost" value={a.inEquityCost} onChange={(v) => u({ inEquityCost: v })} />
          <NumField label="US equity (USD) — value" value={a.usEquityUsd} onChange={(v) => u({ usEquityUsd: v })} step={1000} min={0} />
          <NumField label="… cost (USD)" value={a.usEquityCostUsd} onChange={(v) => u({ usEquityCostUsd: v })} step={1000} min={0} />
          <NumField label="Vested RSUs (USD) — value" value={a.rsuVestedUsd} onChange={(v) => u({ rsuVestedUsd: v })} step={1000} min={0} />
          <NumField label="… cost basis at vest (USD)" value={a.rsuVestedCostUsd} onChange={(v) => u({ rsuVestedCostUsd: v })} step={1000} min={0} />
          <InrField label="Cash & FDs" value={a.cash} onChange={(v) => u({ cash: v })} />
          <InrField label="Other liquid assets" value={a.otherLiquid} onChange={(v) => u({ otherLiquid: v })} />
          <InrField label="Liabilities to clear" value={a.liabilities} onChange={(v) => u({ liabilities: v })} />
          <NumField label="USD/INR today" value={a.usdInr} onChange={(v) => u({ usdInr: v })} step={0.5} min={1} />
        </div>
        <h3 style={{ marginTop: 18 }}>Future money</h3>
        <div className="grid g4">
          <InrField label="Monthly SIP now" unit="l" value={a.monthlySip} onChange={(v) => u({ monthlySip: v })} />
          <PctField label="SIP step-up each year" value={a.sipStepUp} onChange={(v) => u({ sipStepUp: v })} />
          <InrField label="Annual bonus (post-tax)" unit="l" value={a.bonusAnnual} onChange={(v) => u({ bonusAnnual: v })} />
          <label className="field"><span>Bonus month</span><select value={a.bonusMonth} onChange={(e) => u({ bonusMonth: +e.target.value })}>{MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}</select></label>
          <InrField label="Real-estate sale proceeds (net)" value={a.realEstate.amount} onChange={(v) => u({ realEstate: { ...a.realEstate, amount: v } })} />
          <label className="field"><span>Sale month</span><input type="month" value={a.realEstate.date.slice(0, 7)} onChange={(e) => u({ realEstate: { ...a.realEstate, date: `${e.target.value}-01` } })} /></label>
          <div className="field"><span>&nbsp;</span><Toggle checked={a.realEstate.include} onChange={(b) => u({ realEstate: { ...a.realEstate, include: b } })}>Include the sale</Toggle></div>
          <PctField label="Share of new money in equity" value={a.equityShareNew} onChange={(v) => u({ equityShareNew: Math.min(1, Math.max(0, v)) })} />
        </div>
        <h3 style={{ marginTop: 18 }}>Unvested RSUs</h3>
        {a.futureRsus.map((x, i) => (
          <div className="grid g4" key={i}>
            <label className="field"><span>Vest month</span><input type="month" value={x.date.slice(0, 7)} onChange={(e) => u({ futureRsus: a.futureRsus.map((y, j) => (j === i ? { ...y, date: `${e.target.value}-01` } : y)) })} /></label>
            <NumField label="Value at vest (USD)" value={x.usd} step={1000} min={0} onChange={(v) => u({ futureRsus: a.futureRsus.map((y, j) => (j === i ? { ...y, usd: v } : y)) })} />
            <div className="field"><span>&nbsp;</span><button className="btn sm" onClick={() => u({ futureRsus: a.futureRsus.filter((_, j) => j !== i) })}>Remove</button></div>
          </div>
        ))}
        <button className="btn sm" onClick={() => u({ futureRsus: [...a.futureRsus, { date: '2027-06-01', usd: 0 }] })}>Add a vest</button>
        <details style={{ marginTop: 14 }}><summary>Return, currency and tax assumptions</summary>
          <div className="grid g4" style={{ marginTop: 10 }}>
            <PctField label="Indian equity return" value={a.returns.inEquity} onChange={(v) => u({ returns: { ...a.returns, inEquity: v } })} />
            <PctField label="US equity return (USD)" value={a.returns.usEquity} onChange={(v) => u({ returns: { ...a.returns, usEquity: v } })} />
            <PctField label="Debt return" value={a.returns.debt} onChange={(v) => u({ returns: { ...a.returns, debt: v } })} />
            <PctField label="INR depreciation vs USD" value={a.inrDepreciation} onChange={(v) => u({ inrDepreciation: v })} />
            <PctField label="Indian equity volatility" value={a.vols.inEquity} onChange={(v) => u({ vols: { ...a.vols, inEquity: v } })} />
            <PctField label="US equity volatility" value={a.vols.usEquity} onChange={(v) => u({ vols: { ...a.vols, usEquity: v } })} />
            <PctField label="Tax on Indian gains if liquidated" value={a.taxRates.inEquity} onChange={(v) => u({ taxRates: { ...a.taxRates, inEquity: v } })} />
            <PctField label="Tax on foreign gains if liquidated" value={a.taxRates.foreign} onChange={(v) => u({ taxRates: { ...a.taxRates, foreign: v } })} />
            <PctField label="Tax on RSUs at vest" value={a.taxRates.rsuAtVest} onChange={(v) => u({ taxRates: { ...a.taxRates, rsuAtVest: v } })} />
          </div>
        </details>
        <p style={{ marginTop: 12 }}><button className="btn sm" onClick={() => { if (confirm('Clear everything entered on this page?')) setA(DEFAULT_ACCUM) }}>Clear my inputs</button></p>
      </Block>

      <Block eyebrow="The gap" title="What it takes">
        {r.investableNow <= 0 && a.monthlySip <= 0 && a.bonusAnnual <= 0 && !a.futureRsus.length && !a.realEstate.include ? <Empty>Enter your current assets and planned savings above to see the gap, the SIP or lump sum that closes it, and the probability of reaching {inr(r.required)} by 31 December 2028.</Empty> : <>
        <div className="grid g3">
          <Stat accent xl label="Projected corpus (median)" value={inr(r.projectedMedian)} sub={`10th–90th percentile ${inr(r.projectedP10)} – ${inr(r.projectedP90)}, after liquidation tax`} />
          <Stat xl label="Probability of reaching target" value={pct(r.probReach)} sub={`target ${inr(r.required)}`} />
          <Stat xl label="Gap at expected returns" value={r.gap > 0 ? inr(r.gap) : 'None'} sub={r.gap > 0 ? 'shortfall on 31 Dec 2028' : 'on track at expected returns'} />
        </div>
        <div className="grid g4" style={{ marginTop: 8 }}>
          <Stat label="Required monthly SIP" value={r.gap > 0 ? (Number.isFinite(r.requiredSip) ? inr(r.requiredSip) : 'not feasible') : inr(a.monthlySip)} sub={`starting next month, stepping up ${pct(a.sipStepUp, 0)} a year`} />
          <Stat label="…or a lump sum today" value={r.gap > 0 ? inr(r.lumpSumToday) : '—'} sub="invested in Indian equity" />
          <Stat label="Required return on everything" value={r.requiredReturn === null ? 'impossible' : pct(r.requiredReturn, 1)} sub={<Badge kind={r.returnFlag === 'ok' ? 'good' : r.returnFlag === 'aggressive' ? 'warn' : 'bad'}>{r.returnFlag}</Badge>} />
          <Stat label="Earliest financial independence" value={delays.data && !delays.stale ? (r.earliestFI ?? 'not within 10 years') : '—'} sub={delays.data && !delays.stale ? 'median projection meets the requirement for that start date' : 'run the solve below'} />
        </div>
        <RunBar job={delays} label="Solve earliest FI date" cost="Required corpus for 25 start dates, 400 paths each" />
        <figure className="figure"><Chart label="Accumulation projection" option={lines(r.path.map((x) => x.date), [{ name: 'Median', data: r.path.map((x) => x.median), color: 's1' }, { name: '10th percentile', data: r.path.map((x) => x.p10), color: 's4', dashed: true }, { name: '90th percentile', data: r.path.map((x) => x.p90), color: 's2', dashed: true }, { name: 'Target', data: r.path.map(() => r.required), color: 'ink3', dashed: true }], (v) => crAxis(v))} /></figure>
        <div className="table-wrap"><table>
          <thead><tr><th>If everything earns</th><th className="num">Corpus on 31 Dec 2028</th><th className="num">vs target</th></tr></thead>
          <tbody>{r.scenarios.map((s) => <tr key={s.label}><td>{s.label}</td><td className="num">{inr(s.corpus)}</td><td className="num">{s.corpus >= r.required ? <Badge kind="good">reached</Badge> : `−${inr(r.required - s.corpus)}`}</td></tr>)}</tbody>
        </table></div>
        <p><button className="btn sm" onClick={() => download('road-to-2028.csv', toCsv([['month', 'median', 'p10', 'p90'], ...r.path.map((x) => [x.date, Math.round(x.median), Math.round(x.p10), Math.round(x.p90)])]))}>Export projection (CSV)</button></p>
        <Note><p>Indian and US equity are simulated as correlated lognormal returns (correlation 0.4); debt grows at its assumed rate. US holdings gain from assumed INR depreciation. All balances are shown net of the tax due if everything were sold at the end; in practice you would move holdings gradually and harvest gains. Required corpus for later start dates uses the plan’s own simulation.</p></Note>
        </>}
      </Block>
    </div>
  )
}
