import { useEffect, useState, type ReactNode } from 'react'
import { usePlan } from './state.tsx'
import { Progress, Seg } from './ui/kit.tsx'
import { AssumptionsPanel } from './ui/Assumptions.tsx'
import Overview from './pages/Overview.tsx'
import Freedom from './pages/Freedom.tsx'
import Funds from './pages/Funds.tsx'
import Compare from './pages/Compare.tsx'
import Lab from './pages/Lab.tsx'
import Stress from './pages/Stress.tsx'
import Withdrawal from './pages/Withdrawal.tsx'
import TaxPlanner from './pages/TaxPlanner.tsx'
import Road from './pages/Road.tsx'
import Legacy from './pages/Legacy.tsx'
import Methodology from './pages/Methodology.tsx'
import Ips from './pages/Ips.tsx'

export const ROUTES: { id: string; n: string; label: string; el: () => ReactNode }[] = [
  { id: 'overview', n: '01', label: 'Overview', el: () => <Overview /> },
  { id: 'freedom', n: '02', label: 'My Freedom Number', el: () => <Freedom /> },
  { id: 'funds', n: '03', label: 'The Four Funds', el: () => <Funds /> },
  { id: 'compare', n: '04', label: 'Portfolio Comparison', el: () => <Compare /> },
  { id: 'lab', n: '05', label: 'Scenario Lab', el: () => <Lab /> },
  { id: 'stress', n: '06', label: 'Stress Tests', el: () => <Stress /> },
  { id: 'withdrawal', n: '07', label: 'Withdrawal Strategy', el: () => <Withdrawal /> },
  { id: 'tax', n: '08', label: 'Tax Planner', el: () => <TaxPlanner /> },
  { id: 'road', n: '09', label: 'Road to 2028', el: () => <Road /> },
  { id: 'legacy', n: '10', label: 'Generational Wealth', el: () => <Legacy /> },
  { id: 'method', n: '11', label: 'Methodology & Sources', el: () => <Methodology /> },
  { id: 'ips', n: 'IPS', label: 'Investment Policy', el: () => <Ips /> },
]

function useRoute(): string {
  const get = () => (location.hash.replace(/^#\/?/, '').split(/[?&]/)[0] || 'overview')
  const [r, setR] = useState(get)
  useEffect(() => {
    const on = () => { setR(get()); window.scrollTo(0, 0) }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return r
}

export default function App() {
  const route = useRoute()
  const { plan, setPlan, status, stale, base, theme, setTheme, panelOpen, setPanelOpen } = usePlan()
  const page = ROUTES.find((r) => r.id === route) ?? ROUTES[0]
  useEffect(() => { document.title = `${page.label} — The ₹10 Lakh Freedom Portfolio` }, [page])
  return (
    <div className={`app${panelOpen ? ' panel-open' : ''}`}>
      <nav className="nav" aria-label="Sections">
        <div className="brand">The ₹10 Lakh<br />Freedom Portfolio<small>Private planning model</small></div>
        {ROUTES.map((r) => (
          <a key={r.id} href={`#/${r.id}`} className={r.id === page.id ? 'on' : ''}><span className="n">{r.n}</span>{r.label}</a>
        ))}
        <div className="foot">
          <small>Inputs stay in this browser (local storage). Nothing is sent anywhere.</small>
        </div>
      </nav>
      <main>
        <div className="topbar no-print">
          <div className="status" aria-live="polite">
            {status.running ? (
              <><span className="dot run" /> {status.label}… <Progress value={status.progress} /></>
            ) : status.error ? (
              <><span className="dot" style={{ background: 'var(--bad)' }} /> {status.error}</>
            ) : stale ? (
              <><span className="dot stale" /> Results are stale — recalculating</>
            ) : base ? (
              <><span className="dot" /> Up to date · {base.single.paths.toLocaleString('en-IN')} paths · seed {plan.seed} · {(base.elapsedMs / 1000).toFixed(1)} s</>
            ) : null}
          </div>
          <Seg value={plan.realView ? 'real' : 'nom'} options={[{ value: 'real', label: "Today's ₹" }, { value: 'nom', label: 'Nominal ₹' }]} onChange={(v) => setPlan({ realView: v === 'real' })} />
          <button className="btn sm" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light' : 'Dark'}</button>
          <button className="btn sm" onClick={() => setPanelOpen(!panelOpen)}>{panelOpen ? 'Hide assumptions' : 'Assumptions'}</button>
        </div>
        <div className={`page${stale || (status.running && !base) ? ' ' : ''}`}>{page.el()}</div>
      </main>
      {panelOpen && <AssumptionsPanel onClose={() => setPanelOpen(false)} />}
    </div>
  )
}
