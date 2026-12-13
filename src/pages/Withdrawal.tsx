import { usePlan, useJob } from '../state.tsx'
import { Badge, Block, Empty, Note, PageHead, RunBar, download, toCsv } from '../ui/kit.tsx'
import { Chart } from '../ui/Chart.tsx'
import { lines } from '../ui/charts.ts'
import { inr, pct } from '../engine/format.ts'
import { RESERVE_LEVELS, STRATEGIES } from '../engine/library.ts'
import { FUND_BY_ID } from '../engine/funds.ts'
import type { Plan } from '../engine/profile.ts'
import type { SingleStats } from '../engine/analysis.ts'
import { sequence, single as runSingle } from '../ui/jobs.ts'

export function policyText(plan: Plan, corpus: number, monthlyJan: number): string[] {
  const s = plan.strategy
  const liq = plan.liquidityFundId ? FUND_BY_ID[plan.liquidityFundId].short : null
  const out: string[] = []
  const strat = STRATEGIES.find((x) => JSON.stringify(x.cfg) === JSON.stringify(s))
  out.push(`${strat ? `Strategy: ${strat.name}. ` : ''}Start a monthly SWP on the 1st of January ${plan.retireDate.slice(0, 4)} for ${inr(monthlyJan)} net of tax (gross it up for the tax estimated on each redemption), raised each January by the previous year's CPI inflation.`)
  // the engine draws from the reserve first whenever it is refilled (see Simulator.allocate)
  const src = s.source === 'liquidityFirst' || (s.refill !== 'none' && liq) ? 'liquidityFirst' : s.source
  if (src === 'liquidityFirst') out.push(`Redeem each month from ${liq ?? 'the reserve fund'} only. If it is exhausted, redeem pro-rata from the other funds.`)
  else if (src === 'proRata') out.push('Redeem each month from all four funds in proportion to their current values.')
  else if (src === 'overweight') out.push('Redeem each month from whichever fund is furthest above its target weight.')
  else out.push('Redeem each month from the fund with the lowest tax per rupee withdrawn, provided it stays within 7 percentage points of its target weight.')
  if (plan.reserveMonths !== null && liq) out.push(`Hold ${plan.reserveMonths} months of withdrawals in ${liq}.`)
  if (s.refill === 'annual' && liq) out.push(`Every January, top the reserve back up${plan.reserveMonths !== null ? ` to ${plan.reserveMonths} months` : ' to its target weight'} by selling the growth funds.`)
  if (s.refill === 'threshold' && liq) out.push('Refill the reserve only when it falls below half its target; do not refill while large-cap equity is more than 20% below its peak unless the reserve is nearly empty.')
  if (s.rebalance === 'annual') out.push('Rebalance all four funds to target weights every January (sell the overweight funds first; mind exit loads and short-term gains).')
  if (s.rebalance === 'band') out.push(`Rebalance in July only if a fund drifts more than ${pct(s.band, 0)} from its target weight.`)
  if (s.harvest) out.push('Every March, sell and immediately rebuy enough equity-fund units to realise up to ₹1.25 lakh of long-term gains tax-free (resets cost basis).')
  if (s.spend === 'guardrails') out.push(`Guardrails: if the withdrawal rate rises ${pct(s.guard.upper, 0)} above its starting level, cut spending ${pct(s.guard.cut, 0)}; if it falls ${pct(s.guard.lower, 0)} below, raise it ${pct(s.guard.raise, 0)} (never above ${pct(s.guard.maxFactor, 0)} of target).`)
  if (s.spend === 'skipInflation') out.push('Skip the inflation increase in any year after a negative portfolio return.')
  if (s.spend === 'flexDrawdown') out.push(`If large-cap equity falls ${pct(s.flex.trigger, 0)} below its peak, cut spending ${pct(s.flex.cut, 0)} for ${s.flex.months} months.`)
  if (s.spend === 'fixedPct') out.push(`Each January set the year's spending at ${s.fixedPct ? pct(s.fixedPct, 1) : 'the initial withdrawal rate'} of the portfolio value.`)
  out.push(`Review once a year: re-run this model with actual values. Starting corpus ${inr(corpus)}.`)
  return out
}

export default function Withdrawal() {
  const { plan, setPlan, base } = usePlan()

  const strat = useJob('strategies', async (p, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const rows = await sequence(STRATEGIES.map((s) => ({ label: s.name, run: (onP: (f: number) => void) => runSingle(p, { strategy: s.cfg }, corpus, 2000, token, onP) })), progress, token)
    return { corpus, rows: rows.map((r, i) => ({ preset: STRATEGIES[i], s: r })) }
  })

  const reserve = useJob('reserves', async (p, token, progress) => {
    const corpus = base?.corpus ?? 5e8
    const cfg = { ...p.strategy, source: 'liquidityFirst' as const, refill: 'annual' as const }
    const rows = await sequence(RESERVE_LEVELS.map((m) => ({ label: `${m} months`, run: (onP: (f: number) => void) => runSingle(p, { reserveMonths: m, strategy: cfg }, corpus, 1500, token, onP) })), progress, token)
    return { corpus, rows: rows.map((r, i) => ({ months: RESERVE_LEVELS[i], s: r })) }
  })

  const isCur = (cfg: Plan['strategy']) => JSON.stringify(cfg) === JSON.stringify(plan.strategy)
  const row = (r: { preset: (typeof STRATEGIES)[number]; s: SingleStats }) => (
    <tr key={r.preset.id} className={isCur(r.preset.cfg) ? 'hl' : undefined}>
      <td style={{ minWidth: 280 }}><strong>{r.preset.name}</strong><br /><small>{r.preset.description}</small></td>
      <td className="num">{r.preset.compromises ? '—' : pct(r.s.probFull)}</td>
      <td className="num">{pct(r.s.probSurvive)}</td>
      <td className="num">{pct(r.s.avgIncomeRatio, 0)}</td>
      <td className="num">{pct(r.s.minIncomeRatioP5, 0)}</td>
      <td className="num">{inr(r.s.terminalRealToday[4])}</td>
      <td className="num">{pct(r.s.effectiveTaxRate, 1)}</td>
      <td>{!isCur(r.preset.cfg) && <button className="btn sm" onClick={() => setPlan({ strategy: r.preset.cfg })}>Adopt</button>}</td>
    </tr>
  )
  const head = <thead><tr><th>Strategy</th><th className="num">P(every month in full)</th><th className="num">P(never depleted)</th><th className="num">Avg income vs target</th><th className="num">Worst year income (p5)</th><th className="num">Median legacy</th><th className="num">Tax on withdrawals</th><th /></tr></thead>

  return (
    <div>
      <PageHead n="07 · Withdrawal Strategy" title="How to take the money out" lede="Ten withdrawal strategies on identical market paths, the size of the cash reserve, and the value of being willing to spend less after a crash — ending in a policy you can execute." />

      <Block eyebrow="Strategies" title="Ten strategies, same paths" intro={`At ${base ? inr(base.corpus) : 'the plan corpus'}, 2,000 paths each. Strategies that always pay the full target are separated from those that cut spending.`}>
        <RunBar job={strat} label="Compare strategies" cost="About 15–40 seconds" />
        {strat.data ? (
          <>
            <h3 style={{ marginTop: 10 }}>Always pays the full target</h3>
            <div className="table-wrap"><table>{head}<tbody>{strat.data.rows.filter((r) => !r.preset.compromises).map(row)}</tbody></table></div>
            <h3 style={{ marginTop: 20 }}>Trades spending for safety</h3>
            <div className="table-wrap"><table>{head}<tbody>{strat.data.rows.filter((r) => r.preset.compromises).map(row)}</tbody></table></div>
            <Note><p>For strategies that cut spending, “every month in full” is not meaningful — they deliberately pay less. Judge them on never running out, average income and the worst years’ income. <strong>The benefit of flexibility</strong>: best flexible strategy never depletes in {pct(Math.max(...strat.data.rows.filter((r) => r.preset.compromises).map((r) => r.s.probSurvive)))} of paths vs {pct(Math.max(...strat.data.rows.filter((r) => !r.preset.compromises).map((r) => r.s.probSurvive)))} for the best fixed one.</p></Note>
            <p><button className="btn sm" onClick={() => download('strategies.csv', toCsv([['strategy', 'compromises', 'p_full', 'p_survive', 'avg_income_ratio', 'income_p5', 'median_legacy_today', 'tax_rate'], ...strat.data!.rows.map((r) => [r.preset.name, String(r.preset.compromises), r.s.probFull, r.s.probSurvive, r.s.avgIncomeRatio, r.s.minIncomeRatioP5, r.s.terminalRealToday[4], r.s.effectiveTaxRate])]))}>Export CSV</button></p>
          </>
        ) : !strat.running && <Empty>Run to compare the strategies.</Empty>}
      </Block>

      <Block eyebrow="Reserve" title="How big a cash reserve?" intro={`Draw from ${plan.liquidityFundId ? FUND_BY_ID[plan.liquidityFundId].short : 'the reserve fund'}, refilled each January, holding 0 to 60 months of withdrawals; the rest stays in the growth funds in their relative weights.`}>
        {!plan.liquidityFundId ? <Note kind="warn"><p>The current portfolio has no reserve fund. Choose one on page 03.</p></Note> : (
          <>
            <RunBar job={reserve} label="Test reserve sizes" cost="8 levels × 1,500 paths" />
            {reserve.data && (
              <>
                <div className="table-wrap"><table>
                  <thead><tr><th>Reserve</th><th className="num">P(full)</th><th className="num">P(preserve)</th><th className="num">Worst drawdown p95</th><th className="num">Median legacy</th><th /></tr></thead>
                  <tbody>{reserve.data.rows.map((r) => (
                    <tr key={r.months} className={plan.reserveMonths === r.months ? 'hl' : undefined}><td>{r.months} months</td><td className="num">{pct(r.s.probFull)}</td><td className="num">{pct(r.s.probPreserve)}</td><td className="num">{pct(r.s.worstDrawdown.p95, 0)}</td><td className="num">{inr(r.s.terminalRealToday[4])}</td><td><button className="btn sm" disabled={plan.reserveMonths === r.months} onClick={() => setPlan({ reserveMonths: r.months, strategy: { ...plan.strategy, source: 'liquidityFirst', refill: 'annual' } })}>Adopt</button></td></tr>
                  ))}</tbody>
                </table></div>
                <figure className="figure"><Chart className="chart short" label="Probability by reserve size" option={lines(reserve.data.rows.map((r) => `${r.months} m`), [{ name: 'Every month funded', data: reserve.data.rows.map((r) => r.s.probFull), color: 's1' }, { name: 'Real capital preserved', data: reserve.data.rows.map((r) => r.s.probPreserve), color: 's2' }], (v) => pct(v, 0))} /></figure>
                <Note><p>A reserve trades expected return (cash earns less) for not selling equity in a crash. In most models the probability curve is flat or falls beyond a few years’ reserve; the reserve’s real value is behavioural — knowing the next {Math.round((plan.reserveMonths ?? 24) / 12)} years are funded makes it easier not to panic-sell.</p></Note>
              </>
            )}
            {plan.reserveMonths !== null && <p><button className="btn sm" onClick={() => setPlan({ reserveMonths: null })}>Back to fixed weights (no target months)</button></p>}
          </>
        )}
      </Block>

      <Block eyebrow="Policy" title="Your executable withdrawal policy" intro="Generated from the current strategy and reserve settings. Include it in the Investment Policy Statement (page IPS).">
        {base ? <ol className="policy">{policyText(plan, base.corpus, base.single.monthlyNeedJan).map((t, i) => <li key={i} style={{ marginBottom: 6 }}>{t}</li>)}</ol> : <Empty>Waiting for the base analysis…</Empty>}
        {base && <p><Badge>{pct(base.single.probFull)} probability of funding every month with this policy, at {inr(base.corpus)}</Badge></p>}
      </Block>
    </div>
  )
}
