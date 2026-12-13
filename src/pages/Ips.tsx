import { usePlan } from '../state.tsx'
import { Empty, Note } from '../ui/kit.tsx'
import { inr, inrFull, pct } from '../engine/format.ts'
import { reqAt } from '../engine/analysis.ts'
import { FUND_BY_ID, fundEquityShare } from '../engine/funds.ts'
import { ASSETS, ASSET_LABEL } from '../engine/assets.ts'
import { timeline } from '../engine/profile.ts'
import { policyText } from './Withdrawal.tsx'
import { roleOf } from './Overview.tsx'
import { reqText } from './Freedom.tsx'

export default function Ips() {
  const { plan, base, stale } = usePlan()
  if (!base) return <Empty>Waiting for the base analysis…</Empty>
  const tl = timeline(plan)
  const { grid, single, income, corpus, risks } = base
  const fund = (id: string) => ({ ...FUND_BY_ID[id], ...(plan.fundOverrides[id] ?? {}) })
  const eq = plan.portfolio.reduce((s, h) => s + h.weight * fundEquityShare(fund(h.fundId)), 0)
  const inc = income.atConfidence.find((x) => x.c === plan.confidence) ?? income.atConfidence[2]
  const date = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
  const fi = reqAt(grid, 'fi', plan.confidence)

  return (
    <div className="ips">
      <div className="no-print" style={{ display: 'flex', gap: 10, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button>
        <small>Generated from the current assumptions. Choose “Save as PDF” in the print dialog.</small>
        {stale && <Note kind="warn">Assumptions changed — wait for the analysis to finish before printing.</Note>}
      </div>

      <section>
        <div className="eyebrow">Investment Policy Statement · {date}</div>
        <h1 style={{ fontSize: 34 }}>The ₹10 Lakh Freedom Portfolio</h1>
        <h2 style={{ marginTop: 18 }}>Executive summary</h2>
        <table><tbody>
          <tr><td>Objective</td><td>{inr(plan.targetMonthly)} a month after tax {plan.targetBasis === 'today' ? "in today's money" : 'in January-2029 rupees'} ({inr(single.monthlyNeedJan)} in January {tl.retireYear}), rising with inflation, from {new Date(plan.retireDate + 'T00:00:00').toLocaleDateString('en-IN', { month: 'long' })} {tl.retireYear} to age {plan.horizonAge}.</td></tr>
          <tr><td>Required corpus</td><td><strong>{reqText(grid, fi)}</strong> on 31 December {tl.retireYear - 1} for {pct(plan.confidence, 1)} confidence of funding every month (financial independence). Wealth preservation: {reqText(grid, reqAt(grid, 'preserve', plan.confidence))}. {plan.legacyMultiple}× legacy: {reqText(grid, reqAt(grid, 'legacy', plan.confidence))}.</td></tr>
          <tr><td>Corpus planned</td><td>{inr(corpus)} ({inrFull(corpus)})</td></tr>
          <tr><td>Portfolio</td><td>{plan.portfolio.map((h) => `${fund(h.fundId).name} ${Math.round(h.weight * 100)}%`).join('; ')}. Equity {pct(eq, 0)}.</td></tr>
          <tr><td>Expected outcomes</td><td>Probability of funding every month to {plan.horizonAge}: {pct(single.probFull)}. Preserving real capital: {pct(single.probPreserve)}. Median legacy at {plan.horizonAge}: {inr(single.terminalRealToday[4])} in today's money. Sustainable income at {pct(plan.confidence, 1)}: {inr(inc.monthlyToday)} a month (today's money).</td></tr>
          <tr><td>Main risks</td><td>{risks ? risks.slice(0, 3).map((r) => `${r.stress.label} (${pct(r.prob)})`).join('; ') : 'computing'}.</td></tr>
          <tr><td>Initial withdrawal</td><td>{pct(single.initialGrossRate, 2)} of the corpus gross; tax on withdrawals about {pct(single.effectiveTaxRate, 1)} over a lifetime (median).</td></tr>
        </tbody></table>
        <p style={{ marginTop: 10, fontSize: 12.5 }}>Probabilities are model outputs from {single.paths.toLocaleString('en-IN')} simulated paths ({plan.model}, {plan.cma.label} assumptions, seed {plan.seed}). They are conditional on the stated assumptions and are not guarantees. Fund data is an unverified snapshot. This document is a planning record, not investment, tax or legal advice.</p>
      </section>

      <section className="page-break">
        <h2>1. Investor profile and objectives</h2>
        <table><tbody>
          <tr><td>Investor</td><td>Born {plan.dob}; age {tl.startAge.toFixed(0)} at the start of withdrawals; spouse and two children.</td></tr>
          <tr><td>Residency</td><td>{plan.residency === 'resident' ? 'Indian resident' : 'Non-resident Indian'}</td></tr>
          <tr><td>Horizon</td><td>Plan to age {plan.horizonAge}; stress-tested to {plan.stressAge}.</td></tr>
          <tr><td>Primary objective</td><td>Fund the monthly target in full, after tax, for life.</td></tr>
          <tr><td>Secondary objectives</td><td>Preserve real capital; leave {plan.legacyMultiple}× the starting corpus in real terms if achievable.</td></tr>
          <tr><td>Spending</td><td>{plan.categories.map((c) => `${c.label} ${pct(c.share, 0)} (+${pct(c.premium, 1)} over CPI, ages ${c.fromAge}–${c.toAge > 150 ? 'life' : c.toAge})`).join('; ')}.</td></tr>
        </tbody></table>

        <h2 style={{ marginTop: 22 }}>2. Strategic asset allocation</h2>
        <table>
          <thead><tr><th>Fund (Direct Growth)</th><th className="num">Target</th><th>Role</th><th className="num">Amount</th><th className="num">TER</th><th>Replacement</th></tr></thead>
          <tbody>{plan.portfolio.map((h) => { const f = fund(h.fundId); return <tr key={h.fundId}><td>{f.name}</td><td className="num">{pct(h.weight, 0)}</td><td>{roleOf(h.fundId, plan.liquidityFundId)}</td><td className="num">{inr(corpus * h.weight)}</td><td className="num">{pct(f.ter, 2)}</td><td>{FUND_BY_ID[f.replacement]?.name ?? '—'}</td></tr> })}</tbody>
        </table>
        <p style={{ marginTop: 8 }}>Look-through: {ASSETS.map((a) => { const w = plan.portfolio.reduce((s, h) => s + h.weight * (fund(h.fundId).weights[a] ?? 0), 0); return w > 0.001 ? `${ASSET_LABEL[a]} ${pct(w, 0)}` : null }).filter(Boolean).join(', ')}.</p>
        <p>Permissible ranges: each fund within ±5 percentage points of target; total equity between {pct(Math.max(0.3, eq - 0.1), 0)} and {pct(Math.min(0.95, eq + 0.1), 0)}.</p>

        <h2 style={{ marginTop: 22 }}>3. Withdrawal policy</h2>
        <ol>{policyText(plan, corpus, single.monthlyNeedJan).map((t, i) => <li key={i}>{t}</li>)}</ol>
      </section>

      <section className="page-break">
        <h2>4. Risk management</h2>
        <table>
          <thead><tr><th>Scenario</th><th className="num">P(full funding)</th><th className="num">Median legacy</th></tr></thead>
          <tbody>
            <tr><td>Base case</td><td className="num">{pct(single.probFull)}</td><td className="num">{inr(single.terminalRealToday[4])}</td></tr>
            {risks?.map((r) => <tr key={r.stress.id}><td>{r.stress.label}</td><td className="num">{pct(r.prob)}</td><td className="num">{inr(r.medianLegacy)}</td></tr>)}
          </tbody>
        </table>
        <p style={{ marginTop: 8 }}>Worst peak-to-trough fall in real value: median {pct(single.worstDrawdown.median, 0)}, 1-in-20 {pct(single.worstDrawdown.p95, 0)}. The investor accepts these declines and will not sell growth funds in a fall except as this policy specifies.</p>

        <h2 style={{ marginTop: 22 }}>5. Monitoring and review</h2>
        <ul>
          <li>Annually each January: re-run this model with actual balances, inflation and tax rules; refill the reserve; rebalance as specified.</li>
          <li>Immediately if: a fund changes mandate, manager, or category; its expense ratio rises by more than 0.25 pp; it trails its benchmark by more than 3 pp a year over three years — replace it with the named substitute.</li>
          <li>Spending review if the probability of full funding at the current balance falls below {pct(Math.max(0.5, plan.confidence - 0.15), 0)}.</li>
          <li>Tax review whenever capital-gains rules change, or if residency changes.</li>
        </ul>

        <h2 style={{ marginTop: 22 }}>6. Assumptions</h2>
        <p>{ASSETS.map((a) => `${ASSET_LABEL[a]} ${pct(plan.cma.assets[a].ret, 1)} ± ${pct(plan.cma.assets[a].vol, 0)}`).join('; ')}; inflation {pct(plan.cma.inflation.mean, 1)}. Tax: {plan.rules.label}; equity STCG {pct(plan.rules.eqSTCG, 1)}, LTCG {pct(plan.rules.eqLTCG, 1)} above {inr(plan.rules.eqExemption)}.</p>

        <h2 style={{ marginTop: 22 }}>7. Acknowledgement</h2>
        <p>Signed: ____________________________ &nbsp; Date: ______________</p>
      </section>
    </div>
  )
}
