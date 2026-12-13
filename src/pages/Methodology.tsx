import { useRef, useState } from 'react'
import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Note, PageHead, RunBar, download, toCsv } from '../ui/kit.tsx'
import { pct } from '../engine/format.ts'
import { ASSETS, ASSET_LABEL, CMA_PRESETS } from '../engine/assets.ts'
import type { HistoryRow } from '../engine/scenario.ts'
import type { Check } from '../engine/validation.ts'
import { DEFAULT_PLAN, type Plan } from '../engine/profile.ts'
import { runSingleJob } from '../workers/pool.ts'
import funds from '../data/funds.json'
import rules from '../data/tax-rules.json'

const COLS = ['year', ...ASSETS, 'cpi'] as const

export function parseHistory(text: string): HistoryRow[] {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'))
  const head = lines[0].split(',').map((c) => c.trim())
  if (!head.includes('year')) throw new Error('First row must be a header including "year"')
  const unknown = head.filter((h) => !(COLS as readonly string[]).includes(h))
  if (unknown.length) throw new Error(`Unknown column(s): ${unknown.join(', ')}. Allowed: ${COLS.join(', ')}`)
  const rows: HistoryRow[] = lines.slice(1).map((l, i) => {
    const c = l.split(',').map((x) => x.trim())
    const row: Record<string, number> = {}
    head.forEach((h, j) => {
      if (c[j] === '' || c[j] === undefined) return
      const v = parseFloat(c[j])
      if (!Number.isFinite(v)) throw new Error(`Row ${i + 2}, column ${h}: "${c[j]}" is not a number`)
      if (h !== 'year' && (v <= -100 || v > 500)) throw new Error(`Row ${i + 2}, column ${h}: ${v}% is outside −100%…500%`)
      row[h] = h === 'year' ? v : v / 100
    })
    return row as unknown as HistoryRow
  })
  rows.sort((a, b) => a.year - b.year)
  for (let i = 1; i < rows.length; i++) if (rows[i].year !== rows[i - 1].year + 1) throw new Error(`Years must be consecutive: gap after ${rows[i - 1].year}`)
  if (rows.length < 3) throw new Error('Need at least 3 years')
  if (!rows.every((r) => r.inLarge !== undefined)) throw new Error('Every row needs inLarge (Indian large-cap total return)')
  return rows
}

export default function Methodology() {
  const { plan, setPlan, history, setHistory } = usePlan()
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null)
  const [label, setLabel] = useState('')
  const histRef = useRef<HTMLInputElement>(null)
  const planRef = useRef<HTMLInputElement>(null)
  const val = useJob<Check[]>('validation', (p, token, progress) => runSingleJob<Check[]>('validation', p, 1, token, progress))

  const importHist = async (f: File) => {
    try {
      const rows = parseHistory(await f.text())
      setHistory({ rows, label: label || f.name })
      setMsg({ kind: 'good', text: `Loaded ${rows.length} years (${rows[0].year}–${rows[rows.length - 1].year}). Bootstrap and replay models are now available under Markets.` })
    } catch (e) { setMsg({ kind: 'bad', text: (e as Error).message }) }
  }
  const importPlan = async (f: File) => {
    try {
      const p = JSON.parse(await f.text()) as Partial<Plan>
      if (typeof p !== 'object' || !p || !Array.isArray(p.portfolio)) throw new Error('Not a plan file')
      setPlan({ ...DEFAULT_PLAN, ...p })
      setMsg({ kind: 'good', text: 'Plan imported.' })
    } catch (e) { setMsg({ kind: 'bad', text: (e as Error).message }) }
  }

  const F = funds as unknown as { observedOn: string; funds: { sources: { url: string }[] }[]; indices?: unknown; context?: unknown }
  const R = rules as unknown as { observedOn: string; items: unknown[] }
  const cma = plan.cma

  return (
    <div>
      <PageHead n="11 · Methodology & Sources" title="How every number is made" lede="The engine, the assumptions, the data and its provenance, and the checks that the mathematics is right. If a number on this site cannot be traced to something on this page, it is a bug." />

      <Block eyebrow="Data status" title="What is verified, and what is not">
        <div className="table-wrap"><table><tbody>
          <tr><td><strong>Fund facts</strong> (TER, AUM, returns)</td><td><Badge kind="warn">Unverified snapshot</Badge> {F.funds.length} funds, {F.funds.reduce((s, f) => s + f.sources.length, 0)} cited web-search snippets, observed {F.observedOn}. AMC factsheets, AMFI and Value Research could not be fetched from the build environment. Import verified TERs on page 03.</td></tr>
          <tr><td><strong>Tax rules</strong></td><td><Badge kind="info">Cross-checked snippets</Badge> {R.items.length} rules, observed {R.observedOn}; see page 08 for each rule’s sources and confidence.</td></tr>
          <tr><td><strong>Historical returns</strong></td><td>{history.rows.length ? <><Badge kind="good">Imported</Badge> {history.label}: {history.rows.length} years, {history.rows[0].year}–{history.rows[history.rows.length - 1].year}. Supplied by you; not checked by this site.</> : <><Badge kind="bad">Not available</Badge> No verified index history could be retrieved, so none is bundled and none is invented. The default simulation is assumption-based (below). Import data to enable bootstrap and replay.</>}</td></tr>
          <tr><td><strong>Capital-market assumptions</strong></td><td><Badge kind="info">Assumption</Badge> Forward-looking judgements, editable in the panel. Not forecasts.</td></tr>
        </tbody></table></div>
        <Note><p>To replace the snapshots with verified primary data, the build environment needs access to: amfiindia.com, niftyindices.com, nseindia.com, bseindia.com, rbi.org.in / dbie.rbi.org.in, mospi.gov.in, gold.org, each AMC’s website, and optionally api.mfapi.in and valueresearchonline.com.</p></Note>
      </Block>

      <Block eyebrow="Assumptions" title="Capital-market assumptions in use" intro={`Preset: ${plan.cmaPreset}. Returns are geometric (median) annual, nominal INR, before fund fees.`}>
        <div className="table-wrap"><table>
          <thead><tr><th>Asset class</th><th className="num">Return</th><th className="num">Volatility</th><th className="num">Base</th><th className="num">Conservative</th><th className="num">Optimistic</th></tr></thead>
          <tbody>
            {ASSETS.map((a) => <tr key={a}><td>{ASSET_LABEL[a]}</td><td className="num">{pct(cma.assets[a].ret, 2)}</td><td className="num">{pct(cma.assets[a].vol, 1)}</td><td className="num">{pct(CMA_PRESETS.base.assets[a].ret, 1)}</td><td className="num">{pct(CMA_PRESETS.conservative.assets[a].ret, 1)}</td><td className="num">{pct(CMA_PRESETS.optimistic.assets[a].ret, 1)}</td></tr>)}
            <tr><td>CPI inflation</td><td className="num">{pct(cma.inflation.mean, 2)}</td><td className="num">{pct(cma.inflation.sd, 1)}</td><td className="num">{pct(CMA_PRESETS.base.inflation.mean, 1)}</td><td className="num">{pct(CMA_PRESETS.conservative.inflation.mean, 1)}</td><td className="num">{pct(CMA_PRESETS.optimistic.inflation.mean, 1)}</td></tr>
          </tbody>
        </table></div>
        <p style={{ marginTop: 10 }}><strong>Rationale (base case, building blocks).</strong> Indian large-cap equity 11%: about 6% inflation + 3.5% real earnings growth + 1.3% dividend yield, less a modest allowance for above-average starting valuations. Mid/small caps 12%: a small size premium with much higher volatility, and no assumption that the 2020–24 outperformance persists. International equity 9.5% in rupees: about 7% in USD plus 2.5% long-run rupee depreciation. Gold 8%: 1–2% above Indian inflation, highly uncertain. Bonds 7% and cash 6.3%: real yields of about 1% and 0.3%. Each path draws its own long-run means around these values (parameter uncertainty: ±{pct(cma.uncertainty.equity, 1)} equity, ±{pct(cma.uncertainty.bonds, 1)} bonds, ±{pct(cma.uncertainty.inflation, 2)} inflation), so model risk is inside the probabilities rather than hidden.</p>
      </Block>

      <Block eyebrow="Engine" title="How the simulation works">
        <ol style={{ paddingLeft: 18, maxWidth: '90ch' }}>
          <li><strong>Markets.</strong> Monthly returns for six asset classes from the chosen model: Gaussian; Student-t (fat tails, ν = {plan.tDf}); a three-state Markov regime model (calm / normal / crisis, with crisis correlations); block bootstrap of imported history; or sequential replay of imported history. Inflation is AR(1), correlated with equity shocks, and partly passed through to bond, gold and equity returns.</li>
          <li><strong>Funds.</strong> Each fund is a look-through mix of asset classes, less its expense ratio, plus assumed alpha (zero for active funds, with per-path uncertainty) and tracking error.</li>
          <li><strong>Withdrawals.</strong> Each month the net need (spending categories each with their own inflation premium, plus one-offs, less other income) is grossed up for tax by solving the exact incremental tax on the units sold. Units are sold first-in, first-out; each lot knows its purchase month, so short- vs long-term, exit loads and the specified-fund rules apply per lot. Financial-year totals are reconciled each April.</li>
          <li><strong>Strategy.</strong> Source rule, reserve refills, rebalancing (with its own tax), March gain-harvesting and spending rules run as configured.</li>
          <li><strong>Required corpus.</strong> Each path is run at 13 corpus levels. Unmet need accrues as a debt at the cash rate, which makes the end result continuous and increasing in the corpus, so each path’s break-even corpus is found by interpolation. The required corpus at confidence c is the c-quantile across paths. “Not achievable” is reported when c exceeds the share of paths that meet the target even with zero withdrawals.</li>
          <li><strong>Common random numbers.</strong> Path p always uses the same random stream (seed {plan.seed}, stream p), whatever is being compared — portfolios, strategies or stresses differ only in the decision, not in luck. Work is split across {typeof navigator !== 'undefined' ? Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) : 'several'} Web Workers; the split does not change results.</li>
          <li><strong>Precision.</strong> Probabilities carry Wilson 95% intervals. With {plan.paths.toLocaleString('en-IN')} paths a 95% probability is accurate to about ±{pct(1.96 * Math.sqrt(0.05 * 0.95 / plan.paths), 1)}. Raise paths to 100,000 under Simulation for a final run.</li>
        </ol>
      </Block>

      <Block eyebrow="Validation" title="Checks the engine must pass" intro="Closed-form cases (zero volatility, known annuities, tax arithmetic) where the right answer is known exactly; the same checks run in the automated test suite.">
        <RunBar job={val} label="Run validation suite" cost="A few seconds" />
        {val.data && (
          <>
            <p><Badge kind={val.data.every((c) => c.passed) ? 'good' : 'bad'}>{val.data.filter((c) => c.passed).length} of {val.data.length} passed</Badge></p>
            <div className="table-wrap"><table>
              <thead><tr><th>#</th><th>Area</th><th>Check</th><th>Result</th><th>Detail</th></tr></thead>
              <tbody>{val.data.map((c) => <tr key={c.id}><td>{c.id}</td><td>{c.area}</td><td>{c.name}</td><td>{c.passed ? <Badge kind="good">pass</Badge> : <Badge kind="bad">fail</Badge>}</td><td><small>{c.detail}</small></td></tr>)}</tbody>
            </table></div>
          </>
        )}
      </Block>

      <Block eyebrow="Your data" title="Import historical returns" intro="CSV of annual total returns in percent, one row per consecutive year. Columns: year, inLarge (required), inMidSmall, intlEq, gold, debt, cash, cpi. Missing asset columns fall back to the assumption model for that asset. Use only data you have verified from primary sources (e.g. Nifty Indices TRI, RBI DBIE, MOSPI CPI).">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input placeholder="Dataset label (source, date)" value={label} onChange={(e) => setLabel(e.target.value)} style={{ maxWidth: 280 }} />
          <input ref={histRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && importHist(e.target.files[0])} />
          <button className="btn" onClick={() => histRef.current?.click()}>Import CSV</button>
          <button className="btn" onClick={() => download('history-template.csv', '# Annual total returns in percent. Replace with verified data.\nyear,inLarge,inMidSmall,intlEq,gold,debt,cash,cpi\n')}>Download empty template</button>
          {history.rows.length > 0 && <button className="btn" onClick={() => { setHistory({ rows: [], label: '' }); if (plan.model === 'bootstrap' || plan.model === 'replay') setPlan({ model: 'studentT' }) }}>Remove dataset</button>}
          {msg && <Badge kind={msg.kind}>{msg.text}</Badge>}
        </div>
        {history.rows.length > 0 && (
          <details style={{ marginTop: 10 }}><summary>Preview {history.rows.length} rows</summary>
            <div className="table-wrap"><table>
              <thead><tr>{COLS.map((c) => <th key={c} className="num">{c}</th>)}</tr></thead>
              <tbody>{history.rows.map((r) => <tr key={r.year}>{COLS.map((c) => <td key={c} className="num">{c === 'year' ? r.year : r[c] === undefined ? '—' : pct(r[c] as number, 1)}</td>)}</tr>)}</tbody>
            </table></div>
          </details>
        )}
      </Block>

      <Block eyebrow="Your plan" title="Export, import, reset">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => download('freedom-plan.json', JSON.stringify(plan, null, 2), 'application/json')}>Export full plan (JSON, includes date of birth)</button>
          <input ref={planRef} type="file" accept=".json" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && importPlan(e.target.files[0])} />
          <button className="btn" onClick={() => planRef.current?.click()}>Import plan</button>
          <button className="btn" onClick={() => download('assumptions.csv', toCsv([['asset', 'return', 'vol'], ...ASSETS.map((a) => [a, cma.assets[a].ret, cma.assets[a].vol]), ['inflation', cma.inflation.mean, cma.inflation.sd]]))}>Export assumptions (CSV)</button>
        </div>
        <Note><p><strong>Privacy.</strong> All calculations run in your browser. Inputs are stored only in this browser’s local storage; no analytics, no external API calls with your data. Shared Scenario Lab links carry scenario parameters only.</p></Note>
      </Block>

      <Block eyebrow="Limits" title="What this model does not do">
        <ul style={{ paddingLeft: 18, maxWidth: '90ch' }}>
          <li>It cannot know future returns, inflation or tax law. Every probability is conditional on the assumptions.</li>
          <li>Fund-level risks (closure, merger, mandate change, manager departure) appear only through the manager-failure stress and the named replacement funds.</li>
          <li>Hybrid funds are modelled with fixed look-through mixes; their real allocations move.</li>
          <li>Longevity is a fixed horizon ({plan.horizonAge}, stress {plan.stressAge}), not a mortality table.</li>
          <li>Behaviour — selling in a panic, overspending in good years — is not modelled, and is often the largest risk.</li>
          <li>No verified historical Indian dataset is bundled; a long simulated retirement built from shorter history is never presented as a completed historical backtest.</li>
        </ul>
      </Block>
    </div>
  )
}
