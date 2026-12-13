import { useEffect, useState } from 'react'
import { usePlan } from '../state.tsx'
import { Badge, Block, Empty, Note, Stat } from '../ui/kit.tsx'
import { Chart } from '../ui/Chart.tsx'
import { freedomCurve } from '../ui/charts.ts'
import { inr, inrFull, pct } from '../engine/format.ts'
import { reqAt } from '../engine/analysis.ts'
import { FUND_BY_ID, fundEquityShare } from '../engine/funds.ts'
import { timeline } from '../engine/profile.ts'

export function fundReason(id: string, role: string, plan: ReturnType<typeof usePlan>['plan']): string {
  const f = { ...FUND_BY_ID[id], ...(plan.fundOverrides[id] ?? {}) }
  const tax = f.taxClass === 'equity' ? 'taxed as equity (12.5% LTCG above ₹1.25 L)' : f.taxClass === 'specified' ? 'gains taxed at slab rate (specified fund)' : 'taxed as "other" (12.5% LTCG after 24 months)'
  if (role === 'Liquidity') return `Holds the withdrawal reserve so equities are not sold in a crash; near-zero volatility; ${tax}.`
  if (f.weights.gold) return `Gold has had low correlation with Indian equity in the model and cushions crises; ${tax}. Capped at 20% because its long-run real return is uncertain.`
  if (!f.active) return `Broad, low-cost index exposure (TER ${pct(f.ter, 2)}); no manager risk; ${tax}.`
  return `Active ${f.category.toLowerCase()} with ${pct(fundEquityShare(f), 0)} look-through equity${f.weights.intlEq ? ' incl. overseas' : ''}; adds diversification beyond the index; alpha assumed zero, with uncertainty; ${tax}.`
}

export function roleOf(id: string, liquidityId: string | null): string {
  if (id === liquidityId) return 'Liquidity'
  const r = FUND_BY_ID[id].roles[0]
  return r === 'core' ? 'Core compounding' : r === 'growth' ? 'Incremental growth' : r === 'diversifier' ? 'Diversification' : 'Liquidity'
}

export default function Overview() {
  const { plan, setPlan, base, status } = usePlan()
  const tl = timeline(plan)
  const [cr, setCr] = useState('')
  useEffect(() => { if (base) setCr((base.corpus / 1e7).toFixed(base.corpus % 1e7 === 0 ? 0 : 1)) }, [base])
  if (!base) return (
    <div className="hero">
      <h1>How much is enough?</h1>
      <p className="sublede">₹10 lakh a month. After tax. Adjusted for inflation.<br />From January 2029, for life.</p>
      <Empty>{status.error ? `The analysis failed: ${status.error}` : `Running the first analysis — ${status.label || 'starting'}…`}</Empty>
    </div>
  )
  const { grid, single, income, recommended, corpus, risks } = base
  const conf = plan.confidence
  const fi = reqAt(grid, 'fi', conf), pr = reqAt(grid, 'preserve', conf), lg = reqAt(grid, 'legacy', conf)
  const inc = income.atConfidence.find((x) => x.c === conf) ?? income.atConfidence[2]
  const pf = tl.preFactor
  const studying = plan.corpus > 0
  const showMoney = (v: number) => (plan.realView ? inr(v) : inr(v * pf))
  const statusTxt = (r: { status: string; corpus: number }) => r.status === 'ok' ? inr(r.corpus) : r.status === 'infeasible' ? 'Not achievable' : `> ${inr(grid.grid[grid.grid.length - 1])}`
  const p10 = grid.curve.find((p) => p.corpus >= corpus + 1e8)
  const p0 = grid.curve.find((p) => p.corpus >= corpus)
  const crash = risks?.find((r) => r.stress.id === 'crash')
  return (
    <div>
      <div className="hero">
        <h1>How much is enough?</h1>
        <p className="sublede">₹10 lakh a month. After tax. Adjusted for inflation.<br />From January 2029, for life.</p>
        <p style={{ marginTop: 14 }}><small>Target: {inr(plan.targetMonthly)} a month {plan.targetBasis === 'today' ? "in today's money" : 'in January-2029 rupees'} = <strong>{inr(single.monthlyNeedJan)} a month in January {tl.retireYear}</strong>, rising with inflation, net of all taxes, from age {tl.startAge.toFixed(0)} to {plan.horizonAge}.</small></p>
      </div>

      <div className="grid g3" style={{ marginTop: 18 }}>
        <Stat xl accent label={studying ? 'Corpus being analysed (Dec 2028)' : `Recommended Dec ${tl.retireYear - 1} corpus`} value={inr(corpus)} sub={studying ? `Recommended: ${inr(recommended)}` : `${pct(conf, 1)} confidence of funding every month to ${plan.horizonAge} · ${inr(corpus / pf)} in today's money`} />
        <Stat xl label="Sustainable post-tax income" value={`${inr(plan.realView ? inc.monthlyToday : inc.monthlyToday * pf)}/mo`} sub={`at ${pct(conf, 1)} confidence from ${inr(corpus)} · ${plan.realView ? "today's money" : `Jan-${tl.retireYear} rupees`}`} />
        <Stat xl label={`Probability money lasts to ${plan.horizonAge}`} value={pct(single.probFull)} sub={`95% CI ${pct(single.probFullCI[0])}–${pct(single.probFullCI[1])} · ${single.paths.toLocaleString('en-IN')} paths`} />
      </div>
      <div className="grid g3" style={{ marginTop: 8 }}>
        <Stat label="Probability of preserving real wealth" value={pct(single.probPreserve)} sub={`ends with ≥ 1× starting corpus after inflation, and never ran short`} />
        <Stat label="Initial withdrawal rate" value={`${pct(single.initialGrossRate, 2)} gross`} sub={`${pct(single.initialNetRate, 2)} net of tax in year one; tax ≈ ${pct(single.effectiveTaxRate, 1)} of lifetime withdrawals (median)`} />
        <Stat label={`Median real wealth at ${plan.horizonAge}`} value={showMoney(single.terminalRealToday[4])} sub={`${plan.realView ? "today's money" : 'Jan-2029 rupees'} · 5th percentile ${showMoney(single.terminalRealToday[1])}`} />
      </div>

      <form className="whatif" style={{ marginTop: 30 }} onSubmit={(e) => { e.preventDefault(); const v = parseFloat(cr); if (v > 0) setPlan({ corpus: v * 1e7 }) }}>
        <span>What if I retire with ₹</span>
        <input aria-label="Corpus in crore" value={cr} onChange={(e) => setCr(e.target.value)} onBlur={() => { const v = parseFloat(cr); if (v > 0 && Math.abs(v * 1e7 - corpus) > 1) setPlan({ corpus: v * 1e7 }) }} />
        <span>Cr?</span>
        <span className="actions">
          {[30, 40, 50, 60, 75, 100].map((v) => <button type="button" key={v} className={`chip${Math.abs(corpus - v * 1e7) < 1 ? ' on' : ''}`} onClick={() => setPlan({ corpus: v * 1e7 })}>₹{v} Cr</button>)}
          {studying && <button type="button" className="btn sm" onClick={() => setPlan({ corpus: 0 })}>Use recommended</button>}
        </span>
      </form>
      <small style={{ display: 'block', marginTop: 6 }}>Changing this re-runs every figure on the site for that corpus. Probabilities are model outputs conditional on the stated assumptions — not guarantees.</small>

      <Block eyebrow="Three objectives" title="Three different answers to “enough”" intro={`Each is solved independently, at ${pct(conf, 1)} confidence. Corpus figures are in December-2028 rupees.`}>
        <div className="grid g3">
          {[
            { t: 'Financial independence', r: fi, d: `Every monthly withdrawal to age ${plan.horizonAge} is met in full. Capital may be spent down.` },
            { t: 'Wealth preservation', r: pr, d: 'Also ends with at least the starting corpus in real terms.' },
            { t: `Generational wealth (${plan.legacyMultiple}×)`, r: lg, d: `Also ends with ${plan.legacyMultiple}× the starting corpus in real terms.` },
          ].map((o, i) => (
            <div className="objective" key={i}>
              <h4>{o.t}</h4>
              <div className="value">{statusTxt(o.r)}</div>
              <small>{o.d}</small>
              {i > 0 && <div style={{ marginTop: 6 }}><small>Even with zero withdrawals, the portfolio meets this {pct(grid.objectives[i].limitProb)} of the time — the ceiling on achievable confidence.</small></div>}
            </div>
          ))}
        </div>
        <figure className="figure" style={{ marginTop: 24 }}>
          <div className="fig-title">The Freedom Curve</div>
          <div className="fig-sub">Probability of meeting each objective, by starting corpus (log scale). Dashed lines mark the corpus analysed and the point of diminishing returns.</div>
          <Chart label="Freedom curve: probability of success by starting corpus" option={freedomCurve(grid, [{ corpus, label: inr(corpus) }, ...(grid.knee ? [{ corpus: grid.knee, label: 'diminishing returns' }] : [])])} />
        </figure>
      </Block>

      <Block eyebrow="The portfolio" title="Four funds" intro={<p>The four funds below are the plan’s current portfolio — by default the optimiser’s choice under the default assumptions (see <a href="#/compare">04 Portfolio Comparison</a> to re-run it, or <a href="#/funds">03 The Four Funds</a> to substitute any fund). Fund facts come from an unverified web snapshot; check each against its factsheet.</p>}>
        {plan.portfolio.map((h) => {
          const f = { ...FUND_BY_ID[h.fundId], ...(plan.fundOverrides[h.fundId] ?? {}) }
          const role = roleOf(h.fundId, plan.liquidityFundId)
          return (
            <div className="fund-row" key={h.fundId}>
              <div className="pct">{Math.round(h.weight * 100)}%</div>
              <div><div className="name">{f.name} — Direct Growth</div><small>{f.category}</small><p style={{ marginTop: 6, fontSize: 13.5 }}>{fundReason(h.fundId, role, plan)}</p></div>
              <div><small>Role</small><div>{role}</div></div>
              <div><small>Amount at {inr(corpus)}</small><div>{inr(h.weight * corpus)}</div><small>{inrFull(h.weight * corpus)}</small></div>
              <div><small>Expense ratio</small><div>{pct(f.ter, 2)} {f.terSource === 'assumed' ? <Badge kind="warn" title="Not found in the snapshot; assumed">assumed</Badge> : <Badge title="From an unverified web snapshot">snapshot</Badge>}</div></div>
            </div>
          )
        })}
      </Block>

      <Block eyebrow="Risks" title="What could break this plan?" intro="The five scenarios that most reduce the probability of funding every month, each run through the full simulation at the corpus above (1,000 paths each).">
        {!risks ? <Empty>Running nine stress scenarios…</Empty> : risks.slice(0, 5).map((r, i) => (
          <div className="risk" key={r.stress.id}>
            <div className="rank">{i + 1}</div>
            <div><strong>{r.stress.label}</strong><br /><small>{r.stress.description}</small></div>
            <div><small>Probability of full funding</small><div>{pct(r.prob)} <small>(base {pct(single.probFull)})</small></div></div>
            <div><small>Median real legacy</small><div>{inr(r.medianLegacy)}</div></div>
          </div>
        ))}
        <p style={{ marginTop: 12 }}><a href="#/stress">Full stress tests, with extra corpus and spending cuts needed →</a></p>
      </Block>

      <Block eyebrow="Twelve questions" title="The answers, in one place">
        <div className="table-wrap"><table><tbody>
          {[
            ['What corpus do I need by December 2028?', `${inr(recommended)} for ${pct(conf, 1)} confidence of funding every month to ${plan.horizonAge} (financial independence).`],
            ['Which four funds, at what weights?', plan.portfolio.map((h) => `${FUND_BY_ID[h.fundId].short} ${Math.round(h.weight * 100)}%`).join(' · ')],
            [`Probability my money lasts to ${plan.horizonAge}?`, `${pct(single.probFull)} at ${inr(corpus)}.`],
            ['Probability I preserve my purchasing power?', `${pct(single.probPreserve)} at ${inr(corpus)}.`],
            ['How much can I safely withdraw each month after tax?', `${inr(inc.monthlyToday)} a month in today's money at ${pct(conf, 1)} confidence (${income.atConfidence.map((x) => `${pct(x.c, 1)}: ${inr(x.monthlyToday)}`).join(' · ')}).`],
            ['What might I leave my children?', `Median ${inr(single.terminalRealToday[4])} in today's money at age ${plan.horizonAge}; 10th–90th percentile ${inr(Math.max(0, single.terminalRealToday[2]))} – ${inr(single.terminalRealToday[6])}.`],
            ['What if markets crash right after I retire?', crash ? `A 40% then 15% equity fall with 7% inflation takes full-funding probability to ${pct(crash.prob)} (from ${pct(single.probFull)}).` : 'Computing…'],
            ['Minimum corpus if I am willing to spend down capital?', `${statusTxt(reqAt(grid, 'fi', 0.9))} at 90% confidence; ${statusTxt(reqAt(grid, 'fi', 0.8))} at 80%.`],
            ['How much does more capital help?', p0 && p10 ? `₹10 Cr more moves financial-independence probability from ${pct(p0.fi)} to ${pct(p10.fi)}, and preservation from ${pct(p0.preserve)} to ${pct(p10.preserve)}.` : '—'],
            ['How much do I need to invest before Dec 2028?', <>Enter your current assets in <a href="#/road">09 Road to 2028</a>; it computes the gap, required SIP and lump sum.</>],
            ['Where does more wealth stop adding much security?', grid.knee ? `Around ${inr(grid.knee)}: beyond it, each extra ₹1 Cr adds under 0.25 percentage points of probability.` : 'Not reached within the modelled range.'],
            ['Can these numbers be trusted?', <>They are exact consequences of the stated assumptions, which are uncertain. Fund data is an unverified snapshot and no verified historical Indian dataset is bundled. See <a href="#/method">11 Methodology</a> and the validation checks.</>],
          ].map(([q, a], i) => <tr key={i}><td style={{ width: '38%' }}><strong>{q}</strong></td><td>{a}</td></tr>)}
        </tbody></table></div>
        <Note kind="warn"><p>Modelled probabilities are conditional on the capital-market, inflation and tax assumptions in the panel on the right. They are not forecasts or guarantees. This is a planning model, not investment advice.</p></Note>
      </Block>
    </div>
  )
}
