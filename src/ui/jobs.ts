/** Thin wrappers: run an analysis across the worker pool and finalise it on the main thread. */
import { finaliseGrid, finaliseIncome, finaliseSingle, type GridResult, type IncomeResult, type RawGrid, type RawIncome, type RawSingle, type RunOpts, type SingleStats } from '../engine/analysis.ts'
import type { Plan } from '../engine/profile.ts'
import { runSplit, type Token } from '../workers/pool.ts'

export async function single(plan: Plan, opts: RunOpts, corpus: number, N: number, token: Token, onP?: (f: number) => void): Promise<SingleStats> {
  const r = await runSplit<RawSingle>('single', plan, opts, corpus, N, token, onP)
  return finaliseSingle(plan, corpus, opts, r)
}

export async function grid(plan: Plan, opts: RunOpts, N: number, token: Token, onP?: (f: number) => void): Promise<GridResult> {
  const r = await runSplit<RawGrid>('grid', plan, opts, 0, N, token, onP)
  return finaliseGrid(plan, opts, r)
}

export async function income(plan: Plan, opts: RunOpts, corpus: number, N: number, token: Token, onP?: (f: number) => void): Promise<IncomeResult> {
  const r = await runSplit<RawIncome>('income', plan, opts, corpus, N, token, onP)
  return finaliseIncome(plan, corpus, opts, r)
}

/** Run tasks sequentially (each already parallel across the pool), reporting overall progress. */
export async function sequence<T>(tasks: { label: string; run: (onP: (f: number) => void) => Promise<T> }[], progress: (f: number, msg?: string) => void, token: Token): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < tasks.length; i++) {
    if (token.cancelled) throw new Error('cancelled')
    const t = tasks[i]
    progress(i / tasks.length, t.label)
    out.push(await t.run((f) => progress((i + f) / tasks.length, t.label)))
  }
  progress(1)
  return out
}

/** Corpus to display: always December-before-retirement rupees, with today's-money equivalent. */
export const crToday = (v: number, preFactor: number) => v / preFactor
