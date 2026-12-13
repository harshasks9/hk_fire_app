# The ₹10 Lakh Freedom Portfolio

A private, browser-only financial-planning microsite. It answers one question: how to fund a ₹10 lakh a month post-tax, inflation-adjusted withdrawal from January 2029, for life, with exactly four Indian mutual funds (Direct Growth).

Everything is computed in the browser by a Monte Carlo engine running in Web Workers. No inputs leave the device.

## Sections

| # | Page | What it does |
|---|------|--------------|
| 01 | Overview | Headline answers, the "What if I retire with ₹__ Cr?" control, the four funds, the top risks and the twelve questions |
| 02 | My Freedom Number | Required corpus for each objective at 80–99% confidence, plus charts A, B, C, D, E, I, K and L |
| 03 | The Four Funds | Edit the funds, weights, TERs and reserve fund; portfolio X-ray (chart G); research snapshot with sources; verified-TER import |
| 04 | Portfolio Comparison | Candidates A–E and the optimiser's F, compared in the full engine |
| 05 | Scenario Lab | Up to 5 scenarios side by side; save, duplicate, CSV export, share link without personal data |
| 06 | Stress Tests | Nine editable stresses (extra corpus, spending cut, best portfolio); sequence risk (chart F); historical replay of imported data |
| 07 | Withdrawal Strategy | 10 strategies, reserve sizes from 0 to 60 months, and the executable policy |
| 08 | Tax Planner | Tax waterfall (chart H), residency and basis scenarios, an exact FY calculator, and the rule sources |
| 09 | Road to 2028 | Contribution months, gap, SIP, lump sum, required return, probability, earliest FI date |
| 10 | Generational Wealth | Legacy distribution (chart J) and the required corpus by multiple, flagging infeasible targets |
| 11 | Methodology & Sources | Assumptions, engine description, data status, live validation suite, history CSV import, plan export/import |
| IPS | Investment Policy | Printable IPS with a one-page executive summary (print or save as PDF) |

## Data honesty

* **Fund facts** in `src/data/funds.json` are an *unverified* web-search snapshot. The build environment could not reach AMC factsheets, AMFI or Value Research. Each figure carries its source and date. Verified TERs can be imported on page 03.
* **Tax rules** in `src/data/tax-rules.json` were cross-checked across search snippets, with sources.
* **No historical index data is bundled.** None could be retrieved from primary sources, and none is invented. The default model is assumption-based: a Student-t model with parameter uncertainty. Import verified annual history (CSV) on page 11 to enable bootstrap and replay. Replays of a long retirement built from shorter data are labelled as such, never as completed backtests.
* **The default portfolio** is the optimiser's output under the default assumptions, not a hand-picked recommendation.

## Development

```bash
npm install
npm run dev        # local dev server
npm test           # engine validation checks + gate tests (node --test)
npm run build      # type-check + production build into dist/
```

* The engine (`src/engine/`) is plain TypeScript with no DOM dependencies, and it runs in Node for tests.
* The UI (`src/pages/`, `src/ui/`) uses React and ECharts.
* Analyses are split across a Web Worker pool (`src/workers/`). They use common random numbers: path *p* always draws from stream (seed, *p*), so results do not depend on how the work is split.

## Access gate

`middleware.ts` runs as Vercel Routing Middleware and puts a shared access key in front of the whole site. The key comes from the `ACCESS_KEY` environment variable; the fallback default is `888888` — set your own. It keeps casual visitors away from the personal defaults. It is not strong security. `/logout` clears the cookie.

Not investment, tax or legal advice.
