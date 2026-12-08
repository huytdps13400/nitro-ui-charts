import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { ScrollView, ScrollViewContent, TapGestureRecognizer, Text as RendererText, View, useColorScheme, type TextProps } from 'nitro-ui-renderer'
import {
  Area,
  Bar,
  Candlestick,
  CartesianChart,
  Line,
  PieChart,
  ReferenceArea,
  ReferenceLine,
  Scatter,
  Sparkline,
  type ChartSelection,
} from 'nitro-ui-charts'
import { FpsBadge } from './FpsBadge'

// ---- Deterministic sample data -----------------------------------------------------------------

function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Price {
  date: Date
  close: number
  open: number
  high: number
  low: number
}

function prices(days: number, seed: number): Price[] {
  const next = random(seed)
  const out: Price[] = []
  let close = 182
  const start = new Date(2026, 11, 7).getTime() - days * 86400000
  for (let i = 0; i < days; i++) {
    const open = close
    close = Math.max(20, open * (1 + (next() - 0.48) * 0.035))
    const high = Math.max(open, close) * (1 + next() * 0.012)
    const low = Math.min(open, close) * (1 - next() * 0.012)
    out.push({ date: new Date(start + i * 86400000), open, close, high, low })
  }
  return out
}

const year = prices(365, 7)
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const revenue = months.map((month, i) => {
  const next = random(i + 11)
  return { month, ios: 40 + i * 4 + next() * 20, android: 30 + i * 3 + next() * 25, web: 12 + next() * 18 }
})
const traffic = Array.from({ length: 48 }, (_, i) => {
  const t = new Date(2026, 11, 6, 0, 0).getTime() + i * 1800000
  const next = random(i + 99)
  return {
    time: new Date(t),
    p50: 120 + 60 * Math.sin(i / 7) + next() * 20,
    p95: 260 + 90 * Math.sin(i / 7 + 0.4) + next() * 60,
    p99: 420 + 150 * Math.sin(i / 7 + 0.8) + next() * 120,
  }
})
const languages = [
  { name: 'TypeScript', share: 38.5 },
  { name: 'Swift', share: 22.1 },
  { name: 'Kotlin', share: 18.7 },
  { name: 'C++', share: 11.2 },
  { name: 'Other', share: 9.5 },
]
const countries = [
  { country: 'Vietnam', users: 48200 },
  { country: 'Japan', users: 39100 },
  { country: 'United States', users: 35800 },
  { country: 'Germany', users: 21400 },
  { country: 'Brazil', users: 17900 },
]
const temperature = Array.from({ length: 60 }, (_, i) => ({ day: i, value: 8 * Math.sin(i / 6) + 3 + random(i)() * 4 }))
const bubbles = Array.from({ length: 40 }, (_, i) => {
  const next = random(i + 500)
  return { x: next() * 100, y: next() * 80 + 10, size: next() * 1000, group: i % 3 }
})
const big = Array.from({ length: 100_000 }, (_, i) => ({ i, v: Math.sin(i / 900) * 40 + Math.sin(i / 37) * 6 + (random(i)() - 0.5) * 10 }))

// ---- UI helpers --------------------------------------------------------------------------------

function Text(props: TextProps) {
  const scheme = useColorScheme()
  return <RendererText color={scheme === 'dark' ? 'white' : '#111827'} iosRenderer="label" {...props} />
}

function useTap(onTap: () => void) {
  return useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = onTap
    return [gesture]
  }, [onTap])
}

function Chip({ text, selected, onTap }: { text: string; selected: boolean; onTap: () => void }) {
  const gestures = useTap(onTap)
  return (
    <RendererText
      color={selected ? 'white' : '#6B7280'}
      numberOfLines={1}
      iosRenderer="core-text"
      fontSize={13}
      fontWeight="semibold"
      layout={{ paddingHorizontal: 12, paddingVertical: 6 }}
      style={{ background: selected ? '#2563EB' : 'rgba(120, 120, 128, 0.14)', cornerRadius: 14 }}
      gestureRecognizers={gestures}
    >
      {text}
    </RendererText>
  )
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const scheme = useColorScheme()
  return (
    <View
      layout={{ padding: 16, gap: 10 }}
      style={{ background: scheme === 'dark' ? '#111113' : '#FFFFFF', cornerRadius: 16 }}
    >
      <View layout={{ gap: 2 }}>
        <Text fontSize={17} fontWeight="semibold">{title}</Text>
        {subtitle !== undefined ? <RendererText fontSize={13} color="#6B7280" iosRenderer="label">{subtitle}</RendererText> : null}
      </View>
      {children}
    </View>
  )
}

const ranges = [
  { label: '1M', days: 30 },
  { label: '3M', days: 90 },
  { label: '6M', days: 180 },
  { label: '1Y', days: 365 },
]

function StockCard() {
  const [range, setRange] = useState(1)
  const [selection, setSelection] = useState<ChartSelection<Price> | null>(null)
  const data = useMemo(() => year.slice(-(ranges[range]?.days ?? 90)), [range])
  const first = data[0]?.close ?? 0
  const last = data.at(-1)?.close ?? 0
  const shown = selection?.datum.close ?? last
  const change = shown - first
  const up = change >= 0
  const onSelect = useCallback((s: ChartSelection<Price> | null) => setSelection(s), [])
  return (
    <Card title="NITRO" subtitle={selection === null ? `Last ${ranges[range]?.label}` : selection.xLabel}>
      <View layout={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text fontSize={30} fontWeight="bold">{`$${shown.toFixed(2)}`}</Text>
        <RendererText fontSize={15} fontWeight="semibold" color={up ? '#16A34A' : '#DC2626'} iosRenderer="label">
          {`${up ? '+' : '−'}${Math.abs(change).toFixed(2)} (${((change / first) * 100).toFixed(2)}%)`}
        </RendererText>
      </View>
      <CartesianChart
        data={data}
        x="date"
        layout={{ height: 220 }}
        yAxis={{ position: 'right' }}
        yDomain={{ zero: false }}
        selection={{ callout: false }}
        onSelect={onSelect}
        accessibilityLabel="NITRO share price"
      >
        <Area y="close" name="Close" color={up ? '#16A34A' : '#DC2626'} format={(v) => `$${v.toFixed(2)}`} />
        <ReferenceLine y={first} label={`Open $${first.toFixed(0)}`} labelPosition="start" />
      </CartesianChart>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        {ranges.map((r, i) => (
          <Chip key={r.label} text={r.label} selected={i === range} onTap={() => setRange(i)} />
        ))}
      </View>
    </Card>
  )
}

function RevenueCard() {
  const [stacked, setStacked] = useState(false)
  const toggle = useCallback(() => setStacked((s) => !s), [])
  return (
    <Card title="Revenue by platform" subtitle="Thousands of USD per month · tap to switch">
      <CartesianChart data={revenue} x="month" layout={{ height: 250 }} legend>
        <Bar y="ios" name="iOS" stack={stacked ? 'all' : undefined} radius={stacked ? 0 : 4} format={(v) => `$${v.toFixed(1)}K`} />
        <Bar y="android" name="Android" stack={stacked ? 'all' : undefined} radius={stacked ? 0 : 4} format={(v) => `$${v.toFixed(1)}K`} />
        <Bar y="web" name="Web" stack={stacked ? 'all' : undefined} radius={stacked ? 0 : 4} format={(v) => `$${v.toFixed(1)}K`} />
      </CartesianChart>
      <View layout={{ flexDirection: 'row', gap: 8 }}>
        <Chip text="Grouped" selected={!stacked} onTap={toggle} />
        <Chip text="Stacked" selected={stacked} onTap={toggle} />
      </View>
    </Card>
  )
}

export function App() {
  const scheme = useColorScheme()
  return (
    <ScrollView layout={{ flex: 1 }} style={{ background: scheme === 'dark' ? '#000000' : '#F2F2F7' }}>
      <ScrollViewContent layout={{ padding: 14, paddingTop: 4, paddingBottom: 48, gap: 12 }}>
        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View layout={{ gap: 2 }}>
            <RendererText fontSize={12} fontWeight="semibold" color="#60A5FA" iosRenderer="label">NITRO-UI-CHARTS</RendererText>
            <Text fontSize={24} fontWeight="bold">Interactions</Text>
          </View>
          <FpsBadge caption="scrub · morph · zoom" />
        </View>
        <StockCard />
        <RevenueCard />
        <Card title="Zoom and scroll" subtitle="Pinch to zoom · drag to scroll · double tap to reset">
          <CartesianChart
            data={year}
            x="date"
            layout={{ height: 220 }}
            yAxis={{ position: 'right' }}
            yDomain={{ zero: false }}
            zoom={{ initial: { start: 0.75, end: 1 } }}
          >
            <Area y="close" name="Close" color="#7C3AED" format={(v) => `$${v.toFixed(2)}`} />
          </CartesianChart>
        </Card>
        <Card title="API latency" subtitle="Last 24 hours · two fingers compare a range">
          <CartesianChart data={traffic} x="time" layout={{ height: 230 }} yAxis={{ format: (v) => `${v}ms` }} selection={{ range: true }} legend="bottom">
            <ReferenceArea y1={500} color="#DC2626" opacity={0.08} label="SLO breach" />
            <Line y="p50" name="p50" format={(v) => `${v.toFixed(0)} ms`} />
            <Line y="p95" name="p95" format={(v) => `${v.toFixed(0)} ms`} />
            <Line y="p99" name="p99" dash={[4, 3]} format={(v) => `${v.toFixed(0)} ms`} />
          </CartesianChart>
        </Card>
        <Card title="Daily candles" subtitle="Last 40 sessions">
          <CartesianChart data={year.slice(-40)} x="date" xScale="time" layout={{ height: 220 }} yDomain={{ zero: false }} yAxis={{ position: 'right' }}>
            <Candlestick open="open" high="high" low="low" close="close" format={(v) => v.toFixed(2)} />
          </CartesianChart>
        </Card>
        <Card title="Temperature anomaly" subtitle="Threshold coloring at 0 °C">
          <CartesianChart data={temperature} x="day" layout={{ height: 160 }}>
            <Line y="value" name="Anomaly" curve="natural" threshold={{ value: 0, above: '#EA580C', below: '#2563EB' }} format={(v) => `${v.toFixed(1)} °C`} />
            <ReferenceLine y={0} />
          </CartesianChart>
        </Card>
        <Card title="Active users" subtitle="Horizontal bars with labels">
          <CartesianChart data={countries} x="country" orientation="horizontal" layout={{ height: 200 }} yAxis={{ format: (v) => `${Number(v) / 1000}K` }}>
            <Bar y="users" name="Users" labels radius={5} colors={(_, i) => (i === 0 ? '#2563EB' : '#93C5FD')} />
          </CartesianChart>
        </Card>
        <Card title="Languages" subtitle="Donut · tap a slice">
          <PieChart data={languages} value="share" label="name" innerRadius={0.62} gap={3} layout={{ height: 260 }} sliceLabels legend format={(v) => `${v.toFixed(1)}%`} />
        </Card>
        <Card title="Engagement" subtitle="Bubble size encodes sessions · tap a bubble">
          <CartesianChart data={bubbles} x="x" layout={{ height: 220 }} xAxis={{ grid: true }}>
            <Scatter y="y" size="size" name="Retention" colors={(d) => ['#2563EB', '#F97316', '#10B981'][d.group]} format={(v) => `${v.toFixed(0)}%`} />
          </CartesianChart>
        </Card>
        <Card title="100,000 points" subtitle="Min–max decimation keeps every peak · pinch to zoom">
          <CartesianChart data={big} x="i" layout={{ height: 180 }} animation={false} zoom>
            <Line y="v" name="Signal" width={1} curve="linear" />
          </CartesianChart>
        </Card>
        <Card title="Watchlist" subtitle="Sparklines">
          {['AAPL', 'NVDA', 'TSLA'].map((symbol, k) => {
            const series = prices(60, k + 3).map((p) => p.close)
            const up = (series.at(-1) ?? 0) >= (series[0] ?? 0)
            return (
              <View key={symbol} layout={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text fontSize={15} fontWeight="semibold" layout={{ width: 56 }}>{symbol}</Text>
                <Sparkline data={series} color={up ? '#16A34A' : '#DC2626'} area baseline={series[0]} layout={{ flex: 1, height: 36 }} />
                <Text fontSize={15} layout={{ width: 72 }} textAlign="end">{(series.at(-1) ?? 0).toFixed(2)}</Text>
              </View>
            )
          })}
        </Card>
      </ScrollViewContent>
    </ScrollView>
  )
}
