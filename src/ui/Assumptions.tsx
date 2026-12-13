import { usePlan } from '../state.tsx'
import { InrField, NumField, PctField, Select, Seg, Toggle } from './kit.tsx'
import { ASSETS, ASSET_LABEL, CMA_PRESETS, cloneCMA, type CmaPresetId } from '../engine/assets.ts'
import { STRATEGIES, SPENDING_TEMPLATE } from '../engine/library.ts'
import { timeline } from '../engine/profile.ts'
import { inr, pct } from '../engine/format.ts'
import type { Plan } from '../engine/profile.ts'

export function AssumptionsPanel({ onClose }: { onClose: () => void }) {
  const { plan, setPlan, resetPlan, history } = usePlan()
  const tl = timeline(plan)
  const setCma = (fn: (c: Plan['cma']) => void) => setPlan((p) => { const c = cloneCMA(p.cma); fn(c); return { ...p, cma: c, cmaPreset: 'custom' } })
  const stratId = STRATEGIES.find((s) => JSON.stringify(s.cfg) === JSON.stringify(plan.strategy))?.id ?? 'custom'
  return (
    <aside className="panel no-print" aria-label="Assumptions">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h3>Assumptions</h3>
        <button className="btn sm" onClick={onClose}>Close</button>
      </div>
      <small>Every change re-runs the analysis automatically.</small>

      <details open>
        <summary>Objective</summary>
        <div className="fields">
          <InrField label="Net monthly income (after tax)" unit="l" value={plan.targetMonthly} onChange={(v) => setPlan({ targetMonthly: v })} />
          <Seg value={plan.targetBasis} options={[{ value: 'today', label: "In today's money" }, { value: 'retirement', label: 'In Jan-2029 rupees' }]} onChange={(v) => setPlan({ targetBasis: v })} />
          <small>{plan.targetBasis === 'today' ? `= ${inr(plan.targetMonthly * tl.preFactor)} a month in ${tl.retireYear} at ${pct(plan.preRetInflation)} inflation until then` : `= ${inr(plan.targetMonthly / tl.preFactor)} a month in today's money`}</small>
          <PctField label="Inflation until retirement" value={plan.preRetInflation} onChange={(v) => setPlan({ preRetInflation: v })} />
          <Select label="Target confidence" value={String(plan.confidence)} options={[0.8, 0.9, 0.95, 0.975, 0.99].map((c) => ({ value: String(c), label: pct(c, 1) }))} onChange={(v) => setPlan({ confidence: +v })} />
          <NumField label="Legacy target (× starting corpus, real)" value={plan.legacyMultiple} step={0.5} min={0} max={10} onChange={(v) => setPlan({ legacyMultiple: v })} />
          <InrField label="Corpus to analyse (0 = recommended)" value={plan.corpus} onChange={(v) => setPlan({ corpus: v })} />
        </div>
      </details>

      <details>
        <summary>Profile</summary>
        <div className="fields">
          <label className="field"><span>Date of birth</span><input type="date" value={plan.dob} onChange={(e) => e.target.value && setPlan({ dob: e.target.value })} /></label>
          <label className="field"><span>First SWP month</span><input type="date" value={plan.retireDate} onChange={(e) => e.target.value && setPlan({ retireDate: e.target.value.slice(0, 8) + '01' })} /></label>
          <small>Age at first withdrawal: {tl.startAge.toFixed(1)} · {tl.months} monthly withdrawals to age {plan.horizonAge}</small>
          <NumField label="Plan to age" value={plan.horizonAge} min={60} max={120} onChange={(v) => setPlan({ horizonAge: v })} />
          <NumField label="Extended stress horizon (age)" value={plan.stressAge} min={plan.horizonAge} max={120} onChange={(v) => setPlan({ stressAge: v })} />
          <Seg value={plan.residency} options={[{ value: 'resident', label: 'Indian resident' }, { value: 'nri', label: 'NRI / Singapore' }]} onChange={(v) => setPlan({ residency: v })} />
        </div>
      </details>

      <details>
        <summary>Markets</summary>
        <div className="fields">
          <Select label="Capital-market assumptions" value={plan.cmaPreset} options={[{ value: 'base', label: 'Base case' }, { value: 'conservative', label: 'Conservative' }, { value: 'optimistic', label: 'Optimistic' }, { value: 'custom', label: 'Custom (edited)' }]}
            onChange={(v) => v !== 'custom' && setPlan({ cmaPreset: v, cma: cloneCMA(CMA_PRESETS[v as CmaPresetId]) })} />
          <Select label="Return model" value={plan.model} onChange={(v) => setPlan({ model: v })} options={[
            { value: 'studentT', label: 'Fat-tailed (Student-t)' }, { value: 'gaussian', label: 'Correlated lognormal' }, { value: 'regime', label: 'Bull / bear / sideways regimes' },
            ...(history.rows.length >= 3 || plan.model === 'bootstrap' || plan.model === 'replay' ? [{ value: 'bootstrap' as const, label: 'Historical block bootstrap (imported data)' }, { value: 'replay' as const, label: 'Historical sequence replay (imported data)' }] : [])]}
            hint={history.rows.length >= 3 ? `Imported: ${history.label}` : 'Historical models need imported data (page 11)'} />
          {ASSETS.map((a) => (
            <div key={a} className="grid g2" style={{ gap: 8 }}>
              <PctField label={`${ASSET_LABEL[a]} return`} value={plan.cma.assets[a].ret} onChange={(v) => setCma((c) => (c.assets[a].ret = v))} />
              <PctField label="volatility" value={plan.cma.assets[a].vol} onChange={(v) => setCma((c) => (c.assets[a].vol = v))} />
            </div>
          ))}
          <div className="grid g2" style={{ gap: 8 }}>
            <PctField label="CPI inflation (long-run)" value={plan.cma.inflation.mean} onChange={(v) => setCma((c) => (c.inflation.mean = v))} />
            <PctField label="Inflation s.d." value={plan.cma.inflation.sd} onChange={(v) => setCma((c) => (c.inflation.sd = v))} />
          </div>
          <div className="chips">{[0.04, 0.05, 0.06, 0.07, 0.08, 0.1].map((i) => <button key={i} className={`chip${Math.abs(plan.cma.inflation.mean - i) < 1e-9 ? ' on' : ''}`} onClick={() => setCma((c) => (c.inflation.mean = i))}>{pct(i, 0)}</button>)}</div>
          <PctField label="Equity return uncertainty (s.d. of the long-run mean)" value={plan.cma.uncertainty.equity} onChange={(v) => setCma((c) => (c.uncertainty.equity = v))} />
          <div className="grid g2" style={{ gap: 8 }}>
            <PctField label="Valuation haircut" value={plan.cma.valuationHaircut.amount} onChange={(v) => setCma((c) => (c.valuationHaircut.amount = v))} />
            <NumField label="for years" value={plan.cma.valuationHaircut.years} min={0} max={30} onChange={(v) => setCma((c) => (c.valuationHaircut.years = v))} />
          </div>
          <NumField label="Student-t degrees of freedom" value={plan.tDf} min={3} max={30} onChange={(v) => setPlan({ tDf: Math.round(v) })} hint="Lower = fatter tails. 4–6 matches equity markets." />
        </div>
      </details>

      <details>
        <summary>Spending</summary>
        <div className="fields">
          <small>Split spending into categories with their own inflation premium over CPI and age range.</small>
          {plan.categories.map((c, i) => (
            <div key={c.id} style={{ borderTop: '1px dashed var(--line)', paddingTop: 8 }} className="grid g2">
              <label className="field span2"><span>Category</span><input type="text" value={c.label} onChange={(e) => setPlan((p) => ({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} /></label>
              <PctField label="Share" value={c.share} onChange={(v) => setPlan((p) => ({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, share: v } : x)) }))} />
              <PctField label="Premium over CPI" value={c.premium} onChange={(v) => setPlan((p) => ({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, premium: v } : x)) }))} />
              <NumField label="From age" value={c.fromAge} onChange={(v) => setPlan((p) => ({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, fromAge: v } : x)) }))} />
              <NumField label="Until age" value={c.toAge} onChange={(v) => setPlan((p) => ({ ...p, categories: p.categories.map((x, j) => (j === i ? { ...x, toAge: v } : x)) }))} />
              {plan.categories.length > 1 && <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, categories: p.categories.filter((_, j) => j !== i) }))}>Remove</button>}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, categories: [...p.categories, { id: 'c' + Date.now(), label: 'New category', share: 0.1, premium: 0, fromAge: 0, toAge: 200 }] }))}>Add category</button>
            <button className="btn sm" onClick={() => setPlan({ categories: SPENDING_TEMPLATE })}>Use 4-category template</button>
            <button className="btn sm" onClick={() => setPlan({ categories: [{ id: 'all', label: 'All spending', share: 1, premium: 0, fromAge: 0, toAge: 200 }] })}>Single category</button>
          </div>
          <small>Shares are normalised to 100% of the target at the start; a category ending at an age removes its share from then on.</small>
        </div>
      </details>

      <details>
        <summary>Other income & one-off expenses</summary>
        <div className="fields">
          {plan.incomes.map((s, i) => (
            <div key={i} className="grid g2" style={{ borderTop: '1px dashed var(--line)', paddingTop: 8 }}>
              <label className="field span2"><span>Income stream</span><input type="text" value={s.label} onChange={(e) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} /></label>
              <InrField label="Monthly (today's ₹)" unit="l" value={s.monthlyToday} onChange={(v) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, monthlyToday: v } : x)) }))} />
              <PctField label="Tax rate on it" value={s.taxRate} onChange={(v) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, taxRate: v } : x)) }))} />
              <NumField label="From age" value={s.fromAge} onChange={(v) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, fromAge: v } : x)) }))} />
              <NumField label="Until age" value={s.toAge} onChange={(v) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, toAge: v } : x)) }))} />
              <Toggle checked={s.inflationLinked} onChange={(b) => setPlan((p) => ({ ...p, incomes: p.incomes.map((x, j) => (j === i ? { ...x, inflationLinked: b } : x)) }))}>Inflation-linked</Toggle>
              <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, incomes: p.incomes.filter((_, j) => j !== i) }))}>Remove</button>
            </div>
          ))}
          <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, incomes: [...p.incomes, { label: 'Rental income', monthlyToday: 1e5, fromAge: 42, toAge: 100, inflationLinked: true, taxRate: 0.3 }] }))}>Add income stream</button>
          {plan.oneTimes.map((o, i) => (
            <div key={i} className="grid g2" style={{ borderTop: '1px dashed var(--line)', paddingTop: 8 }}>
              <label className="field span2"><span>One-off expense</span><input type="text" value={o.label} onChange={(e) => setPlan((p) => ({ ...p, oneTimes: p.oneTimes.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} /></label>
              <InrField label="Amount (today's ₹)" value={o.amountToday} onChange={(v) => setPlan((p) => ({ ...p, oneTimes: p.oneTimes.map((x, j) => (j === i ? { ...x, amountToday: v } : x)) }))} />
              <NumField label="At age" value={o.age} onChange={(v) => setPlan((p) => ({ ...p, oneTimes: p.oneTimes.map((x, j) => (j === i ? { ...x, age: v } : x)) }))} />
              <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, oneTimes: p.oneTimes.filter((_, j) => j !== i) }))}>Remove</button>
            </div>
          ))}
          <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, oneTimes: [...p.oneTimes, { label: 'Education', amountToday: 1e7, age: 50 }] }))}>Add one-off expense</button>
        </div>
      </details>

      <details>
        <summary>Withdrawals & tax</summary>
        <div className="fields">
          <Select label="Withdrawal strategy" value={stratId} options={[...STRATEGIES.map((s) => ({ value: s.id, label: s.name })), ...(stratId === 'custom' ? [{ value: 'custom', label: 'Custom' }] : [])]} onChange={(v) => { const s = STRATEGIES.find((x) => x.id === v); if (s) setPlan({ strategy: s.cfg }) }} />
          <Toggle checked={plan.strategy.harvest} onChange={(b) => setPlan((p) => ({ ...p, strategy: { ...p.strategy, harvest: b } }))}>Harvest the ₹1.25 L LTCG exemption each March</Toggle>
          <Select label="Rebalancing" value={plan.strategy.rebalance} options={[{ value: 'annual', label: 'Annual (January)' }, { value: 'band', label: 'Only outside ±band (July check)' }, { value: 'none', label: 'Never' }]} onChange={(v) => setPlan((p) => ({ ...p, strategy: { ...p.strategy, rebalance: v } }))} />
          <PctField label="Rebalancing band" value={plan.strategy.band} onChange={(v) => setPlan((p) => ({ ...p, strategy: { ...p.strategy, band: v } }))} />
          <NumField label="Liquidity reserve (months; blank weight = use fund weight)" value={plan.reserveMonths ?? 0} min={0} max={60} onChange={(v) => setPlan({ reserveMonths: v > 0 ? v : null })} />
          <Seg value={plan.bom ? 'bom' : 'eom'} options={[{ value: 'bom', label: 'Withdraw at month start' }, { value: 'eom', label: 'Month end' }]} onChange={(v) => setPlan({ bom: v === 'bom' })} />
          <InrField label="Other taxable income a year (today's ₹)" unit="l" value={plan.otherIncomeToday} onChange={(v) => setPlan({ otherIncomeToday: v })} />
          <PctField label="Cost basis of starting corpus (% of value)" value={plan.basisFraction} min={0} max={100} onChange={(v) => setPlan({ basisFraction: v })} hint="100% = bought fresh in Dec 2028. Lower = embedded gains carried in." />
          <NumField label="Months already held at start" value={plan.basisHeldMonths} min={0} onChange={(v) => setPlan({ basisHeldMonths: v })} />
          <div className="grid g2" style={{ gap: 8 }}>
            <PctField label="Equity LTCG" value={plan.rules.eqLTCG} onChange={(v) => setPlan((p) => ({ ...p, rules: { ...p.rules, eqLTCG: v } }))} />
            <PctField label="Equity STCG" value={plan.rules.eqSTCG} onChange={(v) => setPlan((p) => ({ ...p, rules: { ...p.rules, eqSTCG: v } }))} />
            <InrField label="LTCG exemption" unit="l" value={plan.rules.eqExemption} onChange={(v) => setPlan((p) => ({ ...p, rules: { ...p.rules, eqExemption: v } }))} />
            <PctField label="Other-fund LTCG" value={plan.rules.otherLTCG} onChange={(v) => setPlan((p) => ({ ...p, rules: { ...p.rules, otherLTCG: v } }))} />
          </div>
          <Toggle checked={plan.rules.treatyExemptGains} onChange={(b) => setPlan((p) => ({ ...p, rules: { ...p.rules, treatyExemptGains: b } }))}>Scenario: treaty exempts MF gains in India (contested)</Toggle>
        </div>
      </details>

      <details>
        <summary>Simulation</summary>
        <div className="fields">
          <Select label="Paths for the main analysis" value={String(plan.paths)} options={[2000, 5000, 10000, 25000, 50000, 100000].map((n) => ({ value: String(n), label: n.toLocaleString('en-IN') + (n >= 100000 ? ' (high confidence, slow)' : '') }))} onChange={(v) => setPlan({ paths: +v })} />
          <Select label="Paths for corpus & income solving" value={String(plan.gridPaths)} options={[500, 1000, 2000, 4000, 8000].map((n) => ({ value: String(n), label: n.toLocaleString('en-IN') + ' (×13 corpus levels)' }))} onChange={(v) => setPlan({ gridPaths: +v })} />
          <NumField label="Random seed" value={plan.seed} onChange={(v) => setPlan({ seed: Math.round(v) })} hint="Same seed + same inputs = identical results." />
          <NumField label="Bootstrap block (years)" value={plan.blockYears} min={1} max={15} onChange={(v) => setPlan({ blockYears: Math.round(v) })} />
          <PctField label="Haircut on historical equity returns" value={plan.historyEquityHaircut} onChange={(v) => setPlan({ historyEquityHaircut: v })} />
        </div>
      </details>
      <div style={{ marginTop: 14 }}><button className="btn sm" onClick={() => confirm('Reset every assumption to its default?') && resetPlan()}>Reset all assumptions</button></div>
    </aside>
  )
}
