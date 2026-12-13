/**
 * A small pool of engine workers. Analyses are split into path ranges and spread across workers;
 * because path p always uses random stream (seed, p), the split never changes the answer.
 */
import type { Job } from './engine.worker.ts'
import { mergeRaw, type RunOpts } from '../engine/analysis.ts'
import type { Plan, HistoryRow } from '../engine/profile.ts'

type Pending = { job: Job; resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (f: number, msg?: string) => void; token: Token }
export interface Token { cancelled: boolean }

class Pool {
  workers: Worker[] = []
  idle: Worker[] = []
  queue: Pending[] = []
  running = new Map<number, Pending>()
  nextId = 1
  size: number
  history: HistoryRow[] = []
  constructor() {
    const hc = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
    this.size = Math.max(2, Math.min(8, hc - 1))
  }
  private spawn() {
    while (this.workers.length < this.size) {
      const w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e) => this.onMsg(w, e.data)
      w.onerror = (e) => {
        // fail whatever this worker was running
        for (const [id, p] of this.running) if ((p as Pending & { w?: Worker }).w === w) { this.running.delete(id); p.reject(new Error(e.message)) }
      }
      this.workers.push(w)
      this.idle.push(w)
    }
  }
  private onMsg(w: Worker, d: { id: number; result?: unknown; error?: string; progress?: number; msg?: string }) {
    const p = this.running.get(d.id)
    if (d.progress !== undefined) { p?.onProgress?.(d.progress, d.msg); return }
    this.running.delete(d.id)
    this.idle.push(w)
    if (p) {
      if (d.error) p.reject(new Error(d.error))
      else p.resolve(d.result)
    }
    this.pump()
  }
  private pump() {
    while (this.idle.length && this.queue.length) {
      const p = this.queue.shift()!
      if (p.token.cancelled) { p.reject(new Error('cancelled')); continue }
      const w = this.idle.shift()!
      ;(p as Pending & { w?: Worker }).w = w
      this.running.set(p.job.id, p)
      w.postMessage(p.job)
    }
  }
  submit(job: Omit<Job, 'id' | 'history'>, token: Token, onProgress?: (f: number, msg?: string) => void): Promise<unknown> {
    this.spawn()
    return new Promise((resolve, reject) => {
      this.queue.push({ job: { ...job, id: this.nextId++, history: this.history }, resolve, reject, onProgress, token })
      this.pump()
    })
  }
}

export const pool = new Pool()

/** Run an analysis over N paths split across the pool; returns the merged raw result. */
export async function runSplit<T extends object>(task: 'single' | 'grid' | 'income', plan: Plan, opts: RunOpts, corpus: number, N: number, token: Token, onProgress?: (f: number) => void): Promise<T> {
  const chunks = Math.max(1, Math.min(pool.size * 3, Math.ceil(N / 50)))
  const size = Math.ceil(N / chunks)
  let done = 0
  const parts = await Promise.all(
    Array.from({ length: chunks }, (_, i) => {
      const p0 = i * size, p1 = Math.min(N, p0 + size)
      return pool.submit({ task, plan, opts, corpus, p0, p1 }, token).then((r) => {
        done += p1 - p0
        onProgress?.(done / N)
        return r as T
      })
    }),
  )
  return mergeRaw(parts.filter((p) => (p as { n: number }).n > 0))
}

export function runSingleJob<T>(task: 'optimise' | 'validation', plan: Plan, N: number, token: Token, onProgress?: (f: number, msg?: string) => void): Promise<T> {
  return pool.submit({ task, plan, opts: {}, corpus: 0, p0: 0, p1: N }, token, onProgress) as Promise<T>
}
