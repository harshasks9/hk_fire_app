/** Option builders for the site's main charts. Each takes resolved theme colours. */
import type { EChartsOption } from 'echarts'
import { axisStyle, crAxis, type Colors } from './Chart.tsx'
import { inr, pct } from '../engine/format.ts'
import type { GridResult, SingleStats } from '../engine/analysis.ts'

const alpha = (hex: string, a: number) => {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

export function freedomCurve(g: GridResult, marks: { corpus: number; label: string }[]) {
  return (c: Colors): EChartsOption => ({
    legend: { data: ['Financial independence', 'Wealth preservation', `Generational (${g.objectives[2].multiple}×)`] },
    tooltip: { trigger: 'axis', valueFormatter: (v) => pct(v as number), axisPointer: { type: 'line', lineStyle: { color: c.ink3 } } },
    xAxis: { type: 'log', name: 'Starting corpus', nameLocation: 'middle', nameGap: 28, min: g.curve[0].corpus, max: g.curve[g.curve.length - 1].corpus, ...axisStyle(c), axisLabel: { ...axisStyle(c).axisLabel, formatter: (v: number) => crAxis(v) }, splitLine: { show: false } },
    yAxis: { type: 'value', min: 0, max: 1, ...axisStyle(c), axisLabel: { ...axisStyle(c).axisLabel, formatter: (v: number) => pct(v, 0) } },
    series: [
      { name: 'Financial independence', type: 'line', showSymbol: false, lineStyle: { width: 2.5 }, color: c.s1, data: g.curve.map((p) => [p.corpus, p.fi]),
        markLine: { symbol: 'none', silent: true, label: { color: c.ink2, fontSize: 11, formatter: (p) => (p.name ?? '') as string }, lineStyle: { color: c.ink3, type: 'dashed' }, data: marks.map((m, i) => ({ xAxis: m.corpus, name: m.label, label: { position: i % 2 ? 'insideStartTop' : 'end' } })) } },
      { name: 'Wealth preservation', type: 'line', showSymbol: false, lineStyle: { width: 2 }, color: c.s2, data: g.curve.map((p) => [p.corpus, p.preserve]) },
      { name: `Generational (${g.objectives[2].multiple}×)`, type: 'line', showSymbol: false, lineStyle: { width: 2 }, color: c.s3, data: g.curve.map((p) => [p.corpus, p.legacy]) },
    ],
  })
}

export function fanChart(s: SingleStats, real: boolean) {
  return (c: Colors): EChartsOption => {
    const key = real ? 'real' : 'nominal'
    const ages = s.fan.map((f) => f.age)
    const band = (lo: number, hi: number) => s.fan.map((f) => Math.max(0, f[key][hi] - Math.max(0, f[key][lo])))
    const base = (lo: number) => s.fan.map((f) => Math.max(0, f[key][lo]))
    const ax = axisStyle(c)
    return {
      grid: { left: 70, right: 24, top: 30, bottom: 40 },
      legend: { data: ['10th–90th', '25th–75th', 'Median', 'Starting corpus'] },
      tooltip: {
        trigger: 'axis',
        formatter: (ps: unknown) => {
          const i = (ps as { dataIndex: number }[])[0].dataIndex
          const f = s.fan[i][key]
          return `Age ${Math.round(ages[i])}<br/>95th: ${inr(f[6])}<br/>90th: ${inr(f[5])}<br/>75th: ${inr(f[4])}<br/><b>Median: ${inr(f[3])}</b><br/>25th: ${inr(f[2])}<br/>10th: ${inr(Math.max(0, f[1]))}<br/>5th: ${inr(Math.max(0, f[0]))}`
        },
      },
      xAxis: { type: 'category', data: ages.map((a) => Math.round(a)), boundaryGap: false, name: 'Age', nameLocation: 'middle', nameGap: 26, ...ax, splitLine: { show: false } },
      yAxis: { type: 'value', max: (v: { max: number }) => Math.min(v.max, Math.max(...s.fan.map((f) => f[key][5])) * 1.05), ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => crAxis(v) } },
      series: [
        { name: 'p10', type: 'line', stack: 'band', data: base(1), lineStyle: { opacity: 0 }, showSymbol: false, silent: true },
        { name: '10th–90th', type: 'line', stack: 'band', data: band(1, 5), lineStyle: { opacity: 0 }, areaStyle: { color: alpha(c.s1, 0.12) }, showSymbol: false, silent: true },
        { name: 'p25', type: 'line', stack: 'band2', data: base(2), lineStyle: { opacity: 0 }, showSymbol: false, silent: true },
        { name: '25th–75th', type: 'line', stack: 'band2', data: band(2, 4), lineStyle: { opacity: 0 }, areaStyle: { color: alpha(c.s1, 0.28) }, showSymbol: false, silent: true },
        { name: 'Median', type: 'line', data: s.fan.map((f) => f[key][3]), color: c.s1, lineStyle: { width: 2.5 }, showSymbol: false },
        { name: 'Starting corpus', type: 'line', data: s.fan.map(() => (real ? s.fan[0].real[3] : s.fan[0].nominal[3])), color: c.ink3, lineStyle: { width: 1, type: 'dashed' }, showSymbol: false, silent: true },
      ],
    }
  }
}

export function depletionChart(s: SingleStats) {
  return (c: Colors): EChartsOption => {
    const ax = axisStyle(c)
    return {
      grid: { left: 56, right: 20, top: 20, bottom: 40 },
      tooltip: { trigger: 'axis', valueFormatter: (v) => pct(v as number, 2) },
      xAxis: { type: 'category', data: s.failByAge.map((f) => Math.round(f.age)), name: 'Age', nameLocation: 'middle', nameGap: 26, ...ax, splitLine: { show: false } },
      yAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => pct(v, 0) } },
      series: [{ name: 'Probability money has run out by this age', type: 'bar', data: s.failByAge.map((f) => f.p), color: c.s4, barCategoryGap: '25%', itemStyle: { borderRadius: [3, 3, 0, 0] } }],
    }
  }
}

export function legacyHistogram(s: SingleStats, corpusToday: number) {
  return (c: Colors): EChartsOption => {
    const h = s.legacyHistogram
    const ax = axisStyle(c)
    const n = h.counts.reduce((a, b) => a + b, 0)
    return {
      grid: { left: 56, right: 20, top: 20, bottom: 48 },
      tooltip: { trigger: 'axis', formatter: (ps: unknown) => { const i = (ps as { dataIndex: number }[])[0].dataIndex; return `${inr(h.edges[i])} – ${inr(h.edges[i + 1])}<br/>${pct(h.counts[i] / n)} of paths` } },
      xAxis: { type: 'category', data: h.counts.map((_, i) => crAxis((h.edges[i] + h.edges[i + 1]) / 2)), name: "Real legacy at the horizon (today's money)", nameLocation: 'middle', nameGap: 32, ...ax, splitLine: { show: false } },
      yAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => pct(v / n, 0) } },
      series: [{ type: 'bar', data: h.counts.map((v, i) => ({ value: v, itemStyle: { color: h.edges[i + 1] <= corpusToday ? c.s3 : c.s1 } })), barCategoryGap: '12%', itemStyle: { borderRadius: [3, 3, 0, 0] } }],
    }
  }
}

export function waterfall(items: { label: string; value: number; kind: 'total' | 'minus' | 'plus' }[]) {
  return (c: Colors): EChartsOption => {
    const ax = axisStyle(c)
    let run = 0
    const base: number[] = [], val: number[] = [], colors: string[] = []
    for (const it of items) {
      if (it.kind === 'total') { base.push(0); val.push(it.value); run = it.value; colors.push(c.s2) }
      else if (it.kind === 'minus') { run -= it.value; base.push(run); val.push(it.value); colors.push(c.s4) }
      else { base.push(run); val.push(it.value); run += it.value; colors.push(c.s1) }
    }
    return {
      grid: { left: 70, right: 20, top: 20, bottom: 40 },
      tooltip: { trigger: 'axis', formatter: (ps: unknown) => { const i = (ps as { dataIndex: number }[])[0].dataIndex; return `${items[i].label}: ${inr(items[i].value)}` } },
      xAxis: { type: 'category', data: items.map((i) => i.label), ...ax, splitLine: { show: false }, axisLabel: { ...ax.axisLabel, interval: 0 } },
      yAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => crAxis(v) } },
      series: [
        { type: 'bar', stack: 'w', data: base, itemStyle: { color: 'transparent' }, silent: true },
        { type: 'bar', stack: 'w', data: val.map((v, i) => ({ value: v, itemStyle: { color: colors[i], borderRadius: 3 } })), barWidth: '46%', label: { show: true, position: 'top', color: c.ink2, fontSize: 11, formatter: (p) => inr(p.value as number) } },
      ],
    }
  }
}

export function tornado(rows: { label: string; lowLabel: string; highLabel: string; low: number; high: number }[], base: number) {
  return (c: Colors): EChartsOption => {
    const ax = axisStyle(c)
    const sorted = [...rows].sort((a, b) => Math.abs(a.high - a.low) - Math.abs(b.high - b.low))
    return {
      grid: { left: 210, right: 60, top: 30, bottom: 36 },
      legend: { data: ['Lower setting', 'Higher setting'] },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps: unknown) => { const i = (ps as { dataIndex: number }[])[0].dataIndex; const r = sorted[i]; return `<b>${r.label}</b><br/>${r.lowLabel}: ${inr(r.low)}<br/>${r.highLabel}: ${inr(r.high)}<br/>Base: ${inr(base)}` } },
      xAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => (v >= 0 ? '+' : '') + crAxis(v) }, name: 'Change in required corpus', nameLocation: 'middle', nameGap: 24 },
      yAxis: { type: 'category', data: sorted.map((r) => r.label), ...ax, splitLine: { show: false } },
      series: [
        { name: 'Lower setting', type: 'bar', data: sorted.map((r) => r.low - base), color: c.s2, barWidth: 12, itemStyle: { borderRadius: 3 } },
        { name: 'Higher setting', type: 'bar', data: sorted.map((r) => r.high - base), color: c.s3, barWidth: 12, barGap: '-100%', itemStyle: { borderRadius: 3 } },
      ],
    }
  }
}

export function heatmap(xs: number[], ys: number[], cells: number[][], format: (v: number) => string) {
  return (c: Colors): EChartsOption => {
    const flat = cells.flat().filter(Number.isFinite)
    const ax = axisStyle(c)
    return {
      grid: { left: 80, right: 20, top: 10, bottom: 70 },
      tooltip: { formatter: (p: unknown) => { const d = (p as { data: [number, number, number] }).data; return `Inflation ${pct(xs[d[0]], 0)}, portfolio return ${pct(ys[d[1]], 0)}<br/>Required corpus: <b>${Number.isFinite(d[2]) ? format(d[2]) : 'not reachable'}</b>` } },
      xAxis: { type: 'category', data: xs.map((x) => pct(x, 0)), name: 'Inflation', nameLocation: 'middle', nameGap: 26, ...ax, splitLine: { show: false } },
      yAxis: { type: 'category', data: ys.map((y) => pct(y, 0)), name: 'Portfolio return (nominal, net of fees)', nameLocation: 'middle', nameGap: 52, ...ax, splitLine: { show: false } },
      visualMap: { min: Math.min(...flat), max: Math.min(Math.max(...flat), Math.min(...flat) * 6), calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 160, text: ['more capital', 'less'], textStyle: { color: c.ink3 }, inRange: { color: c.dark ? ['#15322b', '#25a883', '#c98318', '#e0678a'] : ['#e3f0eb', '#5fb59a', '#c97a0a', '#a3324f'] } },
      series: [{ type: 'heatmap', data: cells.flatMap((row, yi) => row.map((v, xi) => [xi, yi, Number.isFinite(v) ? v : Math.max(...flat) * 6])), label: { show: true, formatter: (p) => { const v = cells[(p.data as number[])[1]][(p.data as number[])[0]]; return Number.isFinite(v) ? format(v) : '—' }, color: c.ink, fontSize: 11 }, itemStyle: { borderColor: c.surface, borderWidth: 2 } }],
    }
  }
}

export function simpleBars(labels: string[], values: number[], format: (v: number) => string, colorKey: keyof Colors = 's1', highlight?: number) {
  return (c: Colors): EChartsOption => {
    const ax = axisStyle(c)
    return {
      grid: { left: 70, right: 20, top: 24, bottom: 54 },
      tooltip: { trigger: 'axis', valueFormatter: (v) => format(v as number) },
      xAxis: { type: 'category', data: labels, ...ax, splitLine: { show: false }, axisLabel: { ...ax.axisLabel, interval: 0, width: 90, overflow: 'break' } },
      yAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => format(v) } },
      series: [{ type: 'bar', data: values.map((v, i) => ({ value: v, itemStyle: { color: i === highlight ? c.s1 : (c[colorKey] as string), opacity: highlight === undefined || i === highlight ? 1 : 0.55 } })), barCategoryGap: '30%', itemStyle: { borderRadius: [3, 3, 0, 0] }, label: { show: true, position: 'top', color: c.ink2, fontSize: 11, formatter: (p) => format(p.value as number) } }],
    }
  }
}

export function lines(x: (string | number)[], series: { name: string; data: number[]; color: keyof Colors; dashed?: boolean; area?: boolean }[], yFormat: (v: number) => string, xName?: string) {
  return (c: Colors): EChartsOption => {
    const ax = axisStyle(c)
    return {
      grid: { left: 70, right: 24, top: series.length > 1 ? 36 : 20, bottom: 40 },
      legend: series.length > 1 ? { data: series.map((s) => s.name) } : undefined,
      tooltip: { trigger: 'axis', valueFormatter: (v) => yFormat(v as number) },
      xAxis: { type: 'category', data: x, boundaryGap: false, name: xName, nameLocation: 'middle', nameGap: 26, ...ax, splitLine: { show: false } },
      yAxis: { type: 'value', ...ax, axisLabel: { ...ax.axisLabel, formatter: (v: number) => yFormat(v) } },
      series: series.map((s) => ({ name: s.name, type: 'line', data: s.data, color: c[s.color] as string, showSymbol: false, lineStyle: { width: 2, type: s.dashed ? 'dashed' : 'solid' }, areaStyle: s.area ? { color: alpha(c[s.color] as string, 0.1) } : undefined })),
    }
  }
}

export function donut(items: { name: string; value: number }[]) {
  return (c: Colors): EChartsOption => ({
    tooltip: { trigger: 'item', valueFormatter: (v) => pct(v as number) },
    legend: { bottom: 0, left: 'center', itemGap: 12 },
    series: [{ type: 'pie', radius: ['45%', '70%'], center: ['50%', '42%'], itemStyle: { borderColor: c.surface, borderWidth: 2 }, label: { show: false }, data: items.filter((i) => i.value > 0.0005), color: [c.s1, c.s2, c.s3, c.s4, c.s5, c.ink3] }],
  })
}
