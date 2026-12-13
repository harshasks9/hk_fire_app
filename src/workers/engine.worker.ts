/// <reference lib="webworker" />
import { rawSingle, rawGrid, rawIncome, historyStore, type RunOpts } from '../engine/analysis.ts'
import { optimise } from '../engine/optimise.ts'
import { runValidation } from '../engine/validation.ts'
import type { Plan, HistoryRow } from '../engine/profile.ts'

export interface Job {
  id: number
  task: 'single' | 'grid' | 'income' | 'optimise' | 'validation'
  plan: Plan
  opts: RunOpts
  corpus: number
  p0: number
  p1: number
  history: HistoryRow[]
}

self.onmessage = (e: MessageEvent<Job>) => {
  const j = e.data
  try {
    historyStore.rows = j.history
    let result: unknown
    if (j.task === 'single') result = rawSingle(j.plan, j.corpus, j.opts, j.p0, j.p1)
    else if (j.task === 'grid') result = rawGrid(j.plan, j.opts, j.p0, j.p1)
    else if (j.task === 'income') result = rawIncome(j.plan, j.corpus, j.opts, j.p0, j.p1)
    else if (j.task === 'optimise')
      result = optimise(j.plan, j.p1 - j.p0, (msg, frac) => (self as unknown as Worker).postMessage({ id: j.id, progress: frac, msg }))
    else result = runValidation()
    ;(self as unknown as Worker).postMessage({ id: j.id, result })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: j.id, error: err instanceof Error ? err.message : String(err) })
  }
}
