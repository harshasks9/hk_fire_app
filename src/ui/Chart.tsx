import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { usePlan } from '../state.tsx'
import { inr } from '../engine/format.ts'

export interface Colors {
  ink: string; ink2: string; ink3: string; line: string; line2: string; surface: string; bg: string
  s1: string; s2: string; s3: string; s4: string; s5: string; accent: string; good: string; warn: string; bad: string
  dark: boolean
}

export function readColors(dark: boolean): Colors {
  const cs = getComputedStyle(document.documentElement)
  const v = (n: string) => cs.getPropertyValue(n).trim()
  return {
    ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'), line: v('--line'), line2: v('--line-2'), surface: v('--surface'), bg: v('--bg'),
    s1: v('--s1'), s2: v('--s2'), s3: v('--s3'), s4: v('--s4'), s5: v('--s5'), accent: v('--accent'), good: v('--good'), warn: v('--warn'), bad: v('--bad'), dark,
  }
}

/** Recessive axes, thin grid, text in text inks. */
export function baseOption(c: Colors): echarts.EChartsOption {
  return {
    animationDuration: 300,
    textStyle: { fontFamily: getComputedStyle(document.body).fontFamily, color: c.ink2, fontSize: 12 },
    grid: { left: 64, right: 24, top: 36, bottom: 44, containLabel: false },
    tooltip: {
      backgroundColor: c.surface, borderColor: c.line2, borderWidth: 1, textStyle: { color: c.ink, fontSize: 12 },
      extraCssText: 'box-shadow: 0 6px 20px rgba(0,0,0,.12); border-radius: 8px;',
    },
    legend: { top: 0, left: 0, textStyle: { color: c.ink2, fontSize: 12 }, itemWidth: 14, itemHeight: 8, icon: 'roundRect' },
  }
}

export const axisStyle = (c: Colors) => ({
  axisLine: { lineStyle: { color: c.line2 } },
  axisTick: { show: false },
  axisLabel: { color: c.ink3, fontSize: 11.5 },
  splitLine: { lineStyle: { color: c.line, width: 1 } },
  nameTextStyle: { color: c.ink3, fontSize: 11.5 },
})

export const crAxis = (v: number) => inr(v, v >= 1e9 ? 0 : undefined)

export function Chart({ option, className = 'chart', label, onClick }: { option: (c: Colors) => echarts.EChartsOption; className?: string; label: string; onClick?: (p: unknown) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const inst = useRef<echarts.ECharts | null>(null)
  const { theme } = usePlan()
  useEffect(() => {
    if (!ref.current) return
    const ch = echarts.init(ref.current, undefined, { renderer: 'canvas' })
    inst.current = ch
    const ro = new ResizeObserver(() => ch.resize())
    ro.observe(ref.current)
    return () => { ro.disconnect(); ch.dispose(); inst.current = null }
  }, [])
  useEffect(() => {
    const ch = inst.current
    if (!ch) return
    const c = readColors(theme === 'dark')
    ch.setOption({ ...baseOption(c), ...option(c) }, true)
    ch.off('click')
    if (onClick) ch.on('click', onClick)
  })
  return <div ref={ref} className={className} role="img" aria-label={label} />
}
