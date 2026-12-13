import { useRef, useState } from 'react'
import { usePlan } from '../state.tsx'
import { Badge, Block, Note, PageHead, download, toCsv } from '../ui/kit.tsx'
import { Chart } from '../ui/Chart.tsx'
import { donut } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { FUNDS, FUND_BY_ID, fundEquityShare, type FundModel } from '../engine/funds.ts'
import { ASSETS, ASSET_LABEL } from '../engine/assets.ts'
import research from '../data/funds.json'
import { fundReason, roleOf } from './Overview.tsx'

interface ResearchFund {
  id: string; name: string; amc: string; category: string; benchmark?: string | null; inceptionDirect?: string | null
  aumCr?: { value: number; asOf: string } | null; ter?: { value: number; asOf: string } | null
  returns?: { asOf: string; y1: number | null; y3: number | null; y5: number | null; y10: number | null } | null
  allocation?: Record<string, number | null> | null; subscriptionOpen?: boolean | null
  sources: { url: string; what: string; observed: string; method: string }[]; completeness: string; notes?: string
}
const R = research as unknown as { observedOn: string; methodology: string; funds: ResearchFund[] }
const RES_BY_ID: Record<string, ResearchFund> = Object.fromEntries(R.funds.map((f) => [f.id, f]))

function ageDays(iso?: string | null) {
  if (!iso) return null
  return Math.round((Date.now() - new Date(iso + 'T00:00:00').getTime()) / 864e5)
}
function Fresh({ asOf }: { asOf?: string | null }) {
  const d = ageDays(asOf)
  if (d === null) return <Badge kind="warn">undated</Badge>
  return <Badge kind={d <= 45 ? 'good' : d <= 120 ? 'info' : 'warn'} title={`As of ${asOf}`}>{d <= 45 ? 'recent' : `${d} days old`}</Badge>
}

export default function Funds() {
  const { plan, setPlan, base } = usePlan()
  const corpus = base?.corpus ?? 0
  const fund = (id: string): FundModel => ({ ...FUND_BY_ID[id], ...(plan.fundOverrides[id] ?? {}) })
  const [filter, setFilter] = useState('')
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // look-through
  const look = ASSETS.map((a) => plan.portfolio.reduce((s, h) => s + h.weight * (fund(h.fundId).weights[a] ?? 0), 0))
  const ter = plan.portfolio.reduce((s, h) => s + h.weight * fund(h.fundId).ter, 0)
  const eq = plan.portfolio.reduce((s, h) => s + h.weight * fundEquityShare(fund(h.fundId)), 0)
  const byTax = (['equity', 'other', 'specified'] as const).map((t) => plan.portfolio.filter((h) => fund(h.fundId).taxClass === t).reduce((s, h) => s + h.weight, 0))
  const wsum = plan.portfolio.reduce((s, h) => s + h.weight, 0)
  const liqW = plan.portfolio.find((h) => h.fundId === plan.liquidityFundId)?.weight ?? 0
  const annualNeed = base ? base.grid.annualNeedJan : 0

  const setSlot = (i: number, patch: Partial<{ fundId: string; weight: number }>) => {
    setPlan((p) => {
      const portfolio = p.portfolio.map((h, j) => (j === i ? { ...h, ...patch } : h))
      let liquidityFundId = p.liquidityFundId
      if (patch.fundId && p.portfolio[i].fundId === p.liquidityFundId) liquidityFundId = FUND_BY_ID[patch.fundId].roles.includes('liquidity') ? patch.fundId : null
      return { ...p, portfolio, liquidityFundId }
    })
  }
  const setOverride = (id: string, patch: Partial<FundModel> | null) => setPlan((p) => {
    const o = { ...p.fundOverrides }
    if (patch === null) delete o[id]
    else o[id] = { ...(o[id] ?? {}), ...patch }
    return { ...p, fundOverrides: o }
  })

  const importFile = async (file: File) => {
    try {
      const text = await file.text()
      let rows: { id: string; ter?: number; asOf?: string; source?: string }[] = []
      if (file.name.endsWith('.json')) {
        const j = JSON.parse(text)
        rows = Array.isArray(j) ? j : Object.entries(j).map(([id, v]) => ({ id, ...(v as object) }))
      } else {
        const [head, ...lines] = text.trim().split(/\r?\n/)
        const cols = head.split(',').map((c) => c.trim().toLowerCase())
        const ci = (n: string) => cols.indexOf(n)
        if (ci('id') < 0 || ci('ter') < 0) throw new Error('CSV needs columns id and ter (percent, e.g. 0.20); optional asof, source')
        rows = lines.filter(Boolean).map((l) => { const c = l.split(','); return { id: c[ci('id')].trim(), ter: parseFloat(c[ci('ter')]), asOf: ci('asof') >= 0 ? c[ci('asof')]?.trim() : undefined, source: ci('source') >= 0 ? c[ci('source')]?.trim() : undefined } })
      }
      let ok = 0
      const bad: string[] = []
      const o = { ...plan.fundOverrides }
      for (const r of rows) {
        if (!FUND_BY_ID[r.id] || r.ter === undefined || !Number.isFinite(+r.ter) || +r.ter < 0 || +r.ter > 3) { bad.push(r.id); continue }
        o[r.id] = { ...(o[r.id] ?? {}), ter: +r.ter / 100, terSource: 'snapshot', note: `Verified TER imported ${r.asOf ? `(as of ${r.asOf})` : ''}${r.source ? ` from ${r.source}` : ''}` }
        ok++
      }
      setPlan({ fundOverrides: o })
      setMsg({ kind: bad.length ? 'bad' : 'good', text: `Imported ${ok} expense ratio${ok === 1 ? '' : 's'}.${bad.length ? ` Skipped (unknown id or invalid TER): ${bad.join(', ')}` : ''}` })
    } catch (e) {
      setMsg({ kind: 'bad', text: (e as Error).message })
    }
  }

  const shown = R.funds.filter((f) => !filter || (f.name + f.category + f.id).toLowerCase().includes(filter.toLowerCase()))

  return (
    <div>
      <PageHead n="03 · The Four Funds" title="What you own, and why" lede="The current four-fund portfolio, its look-through exposure, and the research snapshot behind every fund in the modelling universe. Substitute any fund or correct any expense ratio; every result on the site re-runs." />

      <Block eyebrow="Your portfolio" title="Edit the four funds">
        <div className="table-wrap"><table>
          <thead><tr><th>Fund (Direct Growth)</th><th className="num">Weight</th><th>Role</th><th className="num">Amount at {inr(corpus)}</th><th className="num">TER</th><th>Tax</th><th>Replacement if it fails</th></tr></thead>
          <tbody>{plan.portfolio.map((h, i) => {
            const f = fund(h.fundId)
            const rep = FUND_BY_ID[f.replacement]
            return (
              <tr key={i}>
                <td style={{ minWidth: 260 }}>
                  <select value={h.fundId} onChange={(e) => setSlot(i, { fundId: e.target.value })} style={{ width: '100%' }}>
                    {FUNDS.filter((x) => x.id === h.fundId || !plan.portfolio.some((p) => p.fundId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.short} — {x.category}{x.openForLumpSum ? '' : ' (lump sums restricted)'}</option>)}
                  </select>
                  <small style={{ display: 'block', marginTop: 4 }}>{fundReason(h.fundId, roleOf(h.fundId, plan.liquidityFundId), plan)}</small>
                  {!f.openForLumpSum && <Badge kind="warn">Lump-sum subscriptions restricted in the snapshot</Badge>}
                </td>
                <td className="num"><input type="number" min={0} max={100} step={1} value={Math.round(h.weight * 1000) / 10} onChange={(e) => setSlot(i, { weight: Math.max(0, +e.target.value) / 100 })} style={{ width: 70 }} />%</td>
                <td>{roleOf(h.fundId, plan.liquidityFundId)}<br /><label className="toggle"><input type="radio" name="liq" checked={plan.liquidityFundId === h.fundId} onChange={() => setPlan({ liquidityFundId: h.fundId })} /> reserve fund</label></td>
                <td className="num">{inr(corpus * h.weight / (wsum || 1))}</td>
                <td className="num">
                  <input type="number" min={0} max={3} step={0.01} value={+(f.ter * 100).toFixed(3)} onChange={(e) => setOverride(h.fundId, { ter: Math.max(0, +e.target.value) / 100 })} style={{ width: 70 }} />%
                  <div>{plan.fundOverrides[h.fundId]?.ter !== undefined ? <><Badge kind="info">overridden</Badge> <button className="btn sm" onClick={() => setOverride(h.fundId, null)}>reset</button></> : f.terSource === 'assumed' ? <Badge kind="warn">assumed</Badge> : <Badge>snapshot</Badge>}</div>
                </td>
                <td>{f.taxClass === 'equity' ? 'Equity' : f.taxClass === 'specified' ? 'Slab (specified)' : 'Other (24 m LT)'}</td>
                <td>{rep ? <>{rep.short}<br /><small>{rep.category}</small><br /><button className="btn sm" disabled={plan.portfolio.some((p) => p.fundId === rep.id)} onClick={() => setSlot(i, { fundId: rep.id })}>Swap in</button></> : '—'}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
        {Math.abs(wsum - 1) > 0.001 && <Note kind="warn"><p>Weights sum to {pct(wsum, 1)}; the engine normalises them to 100%. <button className="btn sm" onClick={() => setPlan((p) => ({ ...p, portfolio: p.portfolio.map((h) => ({ ...h, weight: h.weight / wsum })) }))}>Normalise now</button></p></Note>}
        <p style={{ marginTop: 10 }}>Withdrawal reserve: {plan.reserveMonths === null ? <>the reserve fund’s full weight, {pct(liqW / (wsum || 1), 1)} ≈ {annualNeed ? `${((liqW / (wsum || 1)) * corpus / annualNeed * 12).toFixed(0)} months` : '—'} of year-one spending.</> : <>target {plan.reserveMonths} months, refilled per the withdrawal strategy.</>}</p>
      </Block>

      <Block eyebrow="Chart G" title="Portfolio X-ray" intro="Look-through exposure by asset class, using each fund's modelled asset mix.">
        <div className="grid g2">
          <figure className="figure"><Chart label="Look-through asset allocation" option={donut(ASSETS.map((a, k) => ({ name: ASSET_LABEL[a], value: look[k] / (wsum || 1) })))} /></figure>
          <div>
            <table><tbody>
              {ASSETS.map((a, k) => <tr key={a}><td>{ASSET_LABEL[a]}</td><td className="num">{pct(look[k] / (wsum || 1), 1)}</td></tr>)}
              <tr><td><strong>Total equity</strong></td><td className="num"><strong>{pct(eq / (wsum || 1), 1)}</strong></td></tr>
              <tr><td>Weighted expense ratio</td><td className="num">{pct(ter / (wsum || 1), 2)} ≈ {inr(corpus * ter / (wsum || 1))} a year</td></tr>
              <tr><td>Taxed as equity / other / slab</td><td className="num">{byTax.map((x) => pct(x / (wsum || 1), 0)).join(' / ')}</td></tr>
            </tbody></table>
            <Note><p>Hybrid and fund-of-fund mixes are modelled by mandate or assumption (see each fund’s “look-through” label below); actual allocations drift. Overlap between two equity funds is captured only through their shared asset classes, not stock-level holdings.</p></Note>
          </div>
        </div>
      </Block>

      <Block eyebrow="Verified data" title="Import verified expense ratios" intro="The snapshot below could not be checked against factsheets from this build environment. Import verified figures as CSV (columns: id, ter [percent], asof, source) or JSON ([{id, ter, asOf, source}]). Nothing is uploaded; the file is read in your browser.">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input ref={fileRef} type="file" accept=".csv,.json" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          <button className="btn" onClick={() => fileRef.current?.click()}>Import CSV / JSON</button>
          <button className="btn" onClick={() => download('fund-ter-template.csv', toCsv([['id', 'ter', 'asof', 'source'], ...FUNDS.map((f) => [f.id, +(fund(f.id).ter * 100).toFixed(3), '', ''])]))}>Download template (current values)</button>
          {Object.keys(plan.fundOverrides).length > 0 && <button className="btn" onClick={() => setPlan({ fundOverrides: {} })}>Clear {Object.keys(plan.fundOverrides).length} override(s)</button>}
          {msg && <Badge kind={msg.kind}>{msg.text}</Badge>}
        </div>
      </Block>

      <Block eyebrow="Research" title="The fund universe" intro={<p>{R.funds.length} funds researched on {R.observedOn}. <strong>Every figure is unverified:</strong> {R.methodology}</p>} tools={<input placeholder="Filter funds" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 220 }} />}>
        <div className="table-wrap"><table>
          <thead><tr><th>Fund</th><th className="num">TER</th><th className="num">AUM</th><th className="num">3y / 5y</th><th>Model</th><th>Sources</th></tr></thead>
          <tbody>{shown.map((r) => {
            const m = FUND_BY_ID[r.id]
            return (
              <tr key={r.id} className={plan.portfolio.some((h) => h.fundId === r.id) ? 'hl' : undefined}>
                <td style={{ minWidth: 220 }}><strong>{r.name}</strong><br /><small>{r.category}{r.benchmark ? ` · ${r.benchmark}` : ''}</small>{r.notes && <details><summary><small>notes</small></summary><small>{r.notes}</small></details>}</td>
                <td className="num">{r.ter?.value != null ? <>{r.ter.value.toFixed(2)}% <Fresh asOf={r.ter.asOf} /></> : <Badge kind="warn">not found</Badge>}</td>
                <td className="num">{r.aumCr?.value != null ? <>₹{Math.round(r.aumCr.value).toLocaleString('en-IN')} Cr <Fresh asOf={r.aumCr.asOf} /></> : '—'}</td>
                <td className="num">{r.returns ? `${r.returns.y3 ?? '—'}% / ${r.returns.y5 ?? '—'}%` : '—'}{r.returns?.asOf && <><br /><small>as of {r.returns.asOf}</small></>}</td>
                <td>{m ? <><small>{ASSETS.filter((a) => m.weights[a]).map((a) => `${ASSET_LABEL[a]} ${pct(m.weights[a]!, 0)}`).join(', ')}</small><br /><Badge kind={m.lookThrough === 'assumed' ? 'warn' : undefined}>{m.lookThrough}</Badge></> : <small>not modelled</small>}</td>
                <td><small>{r.sources.slice(0, 3).map((s, i) => <span key={i}><a href={s.url} target="_blank" rel="noreferrer noopener">{new URL(s.url).hostname.replace('www.', '')}</a>{i < Math.min(2, r.sources.length - 1) ? ' · ' : ''}</span>)}</small><br /><Badge kind="warn">{r.completeness}</Badge></td>
              </tr>
            )
          })}</tbody>
        </table></div>
        <Note kind="warn"><p>Past returns are shown only for context; the simulation does not use them. Fund returns in the model come from asset-class assumptions less the fund’s expense ratio, plus an assumed alpha of zero (with uncertainty) for active funds.</p></Note>
      </Block>
    </div>
  )
}
