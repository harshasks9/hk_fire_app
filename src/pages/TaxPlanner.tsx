import { useState } from 'react'
import { usePlan, useJob } from '../state.tsx'
import { Block, Empty, InrField, Note, PageHead, RunBar, Seg, Stat, download, toCsv } from '../ui/kit.tsx'
import { Chart } from '../ui/Chart.tsx'
import { waterfall } from '../ui/charts.ts'
import { inr, inrFull, pct } from '../engine/format.ts'
import { fyTax, nriTdsRate, taxShock, type TaxRules } from '../engine/tax.ts'
import type { Plan } from '../engine/profile.ts'
import { sequence, single as runSingle } from '../ui/jobs.ts'
import rules from '../data/tax-rules.json'

interface RuleItem { id: string; rule: string; rate?: number | null; effective?: string | null; section?: string; sources: { title: string; url: string; observed: string }[]; confidence?: string; status?: string }
const RULES = rules as unknown as { observedOn: string; methodNote: string; items: RuleItem[] }

export default function TaxPlanner() {
  const { plan, setPlan, base } = usePlan()
  const [calc, setCalc] = useState({ other: 0, stSlab: 0, st111A: 0, lt112A: 30e5, lt112: 0 })
  const [res, setRes] = useState<'resident' | 'nri'>(plan.residency)

  const r: TaxRules = { ...plan.rules, residency: res }
  const bd = fyTax(calc.other, { stSlab: calc.stSlab, st111A: calc.st111A, lt112A: calc.lt112A, lt112: calc.lt112 }, { st: 0, lt: 0 }, r)
  const gains = calc.stSlab + calc.st111A + calc.lt112A + calc.lt112

  const cmp = useJob('tax-scenarios', async (p, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const variants: { label: string; plan: Plan }[] = [
      { label: 'Current settings', plan: p },
      { label: 'Resident, FY 2026-27 rules', plan: { ...p, residency: 'resident', rules: { ...p.rules, treatyExemptGains: false } } },
      { label: 'NRI (no basic-exemption absorption, no rebate)', plan: { ...p, residency: 'nri', rules: { ...p.rules, treatyExemptGains: false } } },
      { label: 'NRI, Singapore treaty exemption (contested)', plan: { ...p, residency: 'nri', rules: { ...p.rules, treatyExemptGains: true } } },
      { label: 'Tax shock from FY 2029-30', plan: { ...p, rules: taxShock(p.rules) } },
      { label: 'No annual gain harvesting', plan: { ...p, strategy: { ...p.strategy, harvest: false } } },
      { label: 'Corpus already 40% gains (held 3 years)', plan: { ...p, basisFraction: 0.6, basisHeldMonths: 36 } },
    ]
    const rows = await sequence(variants.map((v) => ({ label: v.label, run: (onP: (f: number) => void) => runSingle(v.plan, {}, corpus, 1500, token, onP) })), progress, token)
    return rows.map((s, i) => ({ label: variants[i].label, s }))
  })

  if (!base) return <><PageHead n="08 · Tax Planner" title="What the taxman takes" /><Empty>Waiting for the base analysis…</Empty></>
  const s = base.single
  const w = s.waterfall

  return (
    <div>
      <PageHead n="08 · Tax Planner" title="What the taxman takes" lede="Every redemption in the simulation is taxed lot by lot (first-in, first-out), with the financial year’s tax recomputed in full after each sale: slab income, 20% / 12.5% capital-gains rates, the ₹1.25 lakh exemption, surcharge and its cap, marginal relief, cess, exit loads and STT." />

      <div className="grid g4">
        <Stat label="First-year tax" value={inr(s.firstYear.tax)} sub={`on ${inr(s.firstYear.gross)} redeemed (${pct(s.firstYear.tax / s.firstYear.gross, 1)})`} />
        <Stat label="Tax on withdrawals, lifetime" value={pct(s.effectiveTaxRate, 1)} sub="median path, tax ÷ gross withdrawals" />
        <Stat label="All tax, today's money (approx.)" value={inr(s.meanTotalTaxToday)} sub="mean; withdrawals + rebalancing, deflated at mid-life CPI" />
        <Stat label="Tax caused by rebalancing" value={inr(s.meanRebalTax)} sub={`mean, nominal — ${s.meanRebalTax > w.tax ? 'more than' : 'vs'} ${inr(w.tax)} on withdrawals`} />
      </div>

      <Block eyebrow="Chart H" title="Where the withdrawals go" intro="Mean over all paths, nominal rupees over the whole retirement. Taxes rise over time because later redemptions are mostly gains. Tax triggered by rebalancing is paid from the portfolio and shown separately above.">
        <figure className="figure"><Chart label="Tax waterfall" option={waterfall([
          { label: 'Principal returned', value: w.principal, kind: 'plus' },
          { label: 'Gains realised', value: w.gains, kind: 'plus' },
          { label: 'Gross redemptions', value: w.gross, kind: 'total' },
          { label: 'Income tax', value: w.tax, kind: 'minus' },
          { label: 'Exit loads & STT', value: w.costs, kind: 'minus' },
          { label: 'Net received', value: w.net, kind: 'total' },
        ])} /></figure>
      </Block>

      <Block eyebrow="Scenarios" title="Residency, rules and starting basis" intro={`Same paths, same corpus (${inr(base.corpus)}), 1,500 paths each.`}>
        <RunBar job={cmp} label="Compare tax scenarios" cost="7 runs, about 15–40 seconds" />
        {cmp.data && (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Scenario</th><th className="num">P(full)</th><th className="num">Tax on withdrawals</th><th className="num">First-year tax</th><th className="num">Lifetime tax (today)</th><th className="num">Median legacy</th></tr></thead>
              <tbody>{cmp.data.map((r) => <tr key={r.label}><td>{r.label}</td><td className="num">{pct(r.s.probFull)}</td><td className="num">{pct(r.s.effectiveTaxRate, 1)}</td><td className="num">{inr(r.s.firstYear.tax)}</td><td className="num">{inr(r.s.meanTotalTaxToday)}</td><td className="num">{inr(r.s.terminalRealToday[4])}</td></tr>)}</tbody>
            </table></div>
            <p><button className="btn sm" onClick={() => download('tax-scenarios.csv', toCsv([['scenario', 'p_full', 'tax_rate', 'first_year_tax', 'lifetime_tax_today', 'median_legacy'], ...cmp.data!.map((r) => [r.label, r.s.probFull, r.s.effectiveTaxRate, r.s.firstYear.tax, r.s.meanTotalTaxToday, r.s.terminalRealToday[4]])]))}>Export CSV</button></p>
          </>
        )}
        <Note kind="warn"><p><strong>Singapore treaty scenario.</strong> A March-2025 ITAT ruling held that an Indian MF unit-holder resident in Singapore was not taxable in India on the gains under the DTAA. It is a single tribunal ruling, may be appealed, and Singapore residency itself has conditions. It is shown as a scenario, never as the default. NRIs also face TDS at redemption: equity LTCG {pct(nriTdsRate('equity', true, plan.rules), 2)}, equity STCG {pct(nriTdsRate('equity', false, plan.rules), 2)}, specified (debt) funds {pct(nriTdsRate('specified', false, plan.rules), 2)} including the maximum surcharge and cess — refunds come only after filing.</p></Note>
        <div className="grid g3" style={{ marginTop: 10 }}>
          <label className="field"><span>Residency for the whole plan</span><Seg value={plan.residency} onChange={(v) => setPlan({ residency: v })} options={[{ value: 'resident', label: 'Resident' }, { value: 'nri', label: 'NRI' }]} /></label>
          <label className="field"><span>Starting cost basis (share of corpus)</span><input type="number" min={0} max={100} step={5} value={Math.round(plan.basisFraction * 100)} onChange={(e) => setPlan({ basisFraction: Math.min(1, Math.max(0, +e.target.value / 100)) })} /><span className="hint">100% = all new money on 1 Jan 2029; lower if transferring existing holdings</span></label>
          <label className="field"><span>Existing holdings already held (months)</span><input type="number" min={0} max={240} step={6} value={plan.basisHeldMonths} onChange={(e) => setPlan({ basisHeldMonths: Math.max(0, +e.target.value) })} /></label>
        </div>
      </Block>

      <Block eyebrow="Calculator" title="One financial year, exactly" intro="Enter a year’s realised gains by type; the same function the simulation uses computes the tax.">
        <div className="grid g3">
          <label className="field"><span>Residency</span><Seg value={res} onChange={setRes} options={[{ value: 'resident', label: 'Resident' }, { value: 'nri', label: 'NRI' }]} /></label>
          <InrField label="Other slab income (salary, interest, rent)" unit="l" value={calc.other} onChange={(v) => setCalc({ ...calc, other: v })} />
          <InrField label="Debt / specified-fund gains (slab)" unit="l" value={calc.stSlab} onChange={(v) => setCalc({ ...calc, stSlab: v })} />
          <InrField label="Equity short-term gains (20%)" unit="l" value={calc.st111A} onChange={(v) => setCalc({ ...calc, st111A: v })} />
          <InrField label="Equity long-term gains (12.5% above ₹1.25 L)" unit="l" value={calc.lt112A} onChange={(v) => setCalc({ ...calc, lt112A: v })} />
          <InrField label="Other long-term gains, e.g. gold (12.5%)" unit="l" value={calc.lt112} onChange={(v) => setCalc({ ...calc, lt112: v })} />
        </div>
        <table style={{ maxWidth: 560, marginTop: 12 }}><tbody>
          <tr><td>Tax at slab rates (after rebate)</td><td className="num">{inrFull(bd.slabTax)}</td></tr>
          <tr><td>Tax at special rates</td><td className="num">{inrFull(bd.specialTax)}</td></tr>
          <tr><td>Surcharge (after marginal relief)</td><td className="num">{inrFull(bd.surcharge)}</td></tr>
          <tr><td>Health & education cess (4%)</td><td className="num">{inrFull(bd.cess)}</td></tr>
          <tr><td><strong>Total tax</strong></td><td className="num"><strong>{inrFull(bd.total)}</strong></td></tr>
          <tr><td>Effective rate on gains + income</td><td className="num">{pct(bd.total / Math.max(1, gains + calc.other), 2)}</td></tr>
        </tbody></table>
      </Block>

      <Block eyebrow="Rules" title="The rules in the model" intro={<p>{RULES.methodNote} Observed {RULES.observedOn}.</p>}>
        <div className="table-wrap"><table>
          <thead><tr><th>Rule</th><th>Status</th><th>Sources</th></tr></thead>
          <tbody>{RULES.items.map((it) => (
            <tr key={it.id}><td>{it.rule}{it.section && <><br /><small>{it.section}</small></>}</td><td><small>{it.status ?? it.confidence ?? '—'}{it.effective ? ` · from ${it.effective}` : ''}</small></td><td><small>{it.sources.slice(0, 3).map((s, i) => <div key={i}><a href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a></div>)}</small></td></tr>
          ))}</tbody>
        </table></div>
        <Note><p>Tax rules change. The model applies the rules above for every future year unless a tax-shock scenario is selected. Edit rates under “Withdrawals & tax” in the assumptions panel. This is not tax advice; verify with a chartered accountant before acting.</p></Note>
      </Block>
    </div>
  )
}
