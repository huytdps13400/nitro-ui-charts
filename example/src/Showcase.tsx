import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { Area, Bar, CartesianChart, Line, ReferenceLine, Sparkline } from 'nitro-ui-charts'
import { FpsBadge, caf, raf } from './FpsBadge'

// Live dashboard: every chart gets a new data point on every frame.

function hash(n: number) {
  let t = (n * 0x9e3779b1) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function noise(i: number, seed: number) {
  const a = Math.floor(i / 6)
  const f = (i % 6) / 6
  const s = f * f * (3 - 2 * f)
  return hash(a * 31 + seed) * (1 - s) + hash((a + 1) * 31 + seed) * s
}

function signal(i: number, seed: number) {
  return Math.sin(i / 23 + seed) * 0.5 + Math.sin(i / 7.3 + seed * 2) * 0.22 + (noise(i, seed) - 0.5) * 0.9 + (hash(i + seed * 977) - 0.5) * 0.12
}

function windowOf(t: number, length: number, map: (i: number) => number) {
  const out = new Array<{ x: number; v: number }>(length)
  for (let k = 0; k < length; k++) {
    const i = t - length + 1 + k
    out[k] = { x: i, v: map(i) }
  }
  return out
}

function useFrame() {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    let id: unknown
    const loop = () => {
      setFrame((f) => f + 1)
      id = raf(loop)
    }
    id = raf(loop)
    return () => caf(id)
  }, [])
  return frame
}

function Card({ title, value, valueColor, grow = false, children }: { title: string; value?: string; valueColor?: string; grow?: boolean; children: ReactNode }) {
  return (
    <View layout={grow ? { padding: 12, gap: 6, flex: 1 } : { padding: 12, gap: 6 }} style={{ background: '#11131A', cornerRadius: 16 }}>
      <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text fontSize={12} fontWeight="semibold" color="#8B93A7" iosRenderer="label">{title}</Text>
        {value !== undefined ? (
          <Text fontSize={13} fontWeight="bold" color={valueColor ?? 'white'} iosRenderer="label">{value}</Text>
        ) : null}
      </View>
      {children}
    </View>
  )
}

const hidden = { hidden: true } as const
const pad = (n: number) => String(n).padStart(2, '0')
/** One data point per frame: index → wall clock from 09:41:00. */
const clock = (x: unknown) => {
  const s = Math.floor(Number(x) / 60)
  return `09:${pad(41 + Math.floor(s / 60))}:${pad(s % 60)}`
}
const mini = { xAxis: hidden, yAxis: hidden, animation: false as const, selection: false }

export function Showcase() {
  const frame = useFrame()
  const t = frame + 400

  const price = useMemo(() => windowOf(t, 180, (i) => 64200 + signal(i, 1) * 900 + i * 0.9), [t])
  const cpu = useMemo(() => windowOf(t, 90, (i) => 48 + signal(i, 2) * 30), [t])
  const memory = useMemo(() => windowOf(t, 90, (i) => 62 + signal(i, 3) * 14), [t])
  const network = useMemo(() => windowOf(Math.floor(t / 3), 24, (i) => 30 + Math.abs(signal(i, 4)) * 60), [t])
  const latency = useMemo(() => windowOf(t, 90, (i) => 120 + signal(i, 5) * 80), [t])
  const tickers = useMemo(
    () =>
      ['NVDA', 'AAPL', 'TSLA', 'META'].map((symbol, k) => ({
        symbol,
        series: windowOf(t, 70, (i) => 100 + signal(i, 10 + k) * 12 + i * (k % 2 === 0 ? 0.02 : -0.015)).map((p) => p.v),
      })),
    [t],
  )

  const last = price.at(-1)?.v ?? 0
  const open = price[0]?.v ?? 0
  const up = last >= open
  const cpuNow = cpu.at(-1)?.v ?? 0
  const latencyNow = latency.at(-1)?.v ?? 0

  return (
    <View layout={{ flex: 1, paddingHorizontal: 14, paddingTop: 62, gap: 12 }} style={{ background: '#07080C' }}>
        <View layout={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View layout={{ gap: 2 }}>
            <Text fontSize={12} fontWeight="semibold" color="#60A5FA" iosRenderer="label">NITRO-UI-CHARTS</Text>
            <Text fontSize={24} fontWeight="bold" color="white" iosRenderer="label">Live dashboard</Text>
          </View>
          <FpsBadge caption="9 charts · every frame" />
        </View>

        <Card title="BTC / USD" value={`$${last.toFixed(2)}`} valueColor={up ? '#4ADE80' : '#F87171'}>
          <CartesianChart data={price} x="x" formatX={clock} layout={{ height: 190 }} xAxis={hidden} yAxis={{ position: 'right', labelColor: '#6B7280' }} yDomain={{ zero: false }} animation={false} colorScheme="dark">
            <Area y="v" name="Price" color={up ? '#22C55E' : '#EF4444'} format={(v) => `$${v.toFixed(2)}`} />
            <ReferenceLine y={open} />
          </CartesianChart>
        </Card>

        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <Card grow title="CPU" value={`${cpuNow.toFixed(0)}%`} valueColor="#A78BFA">
            <CartesianChart data={cpu} x="x" layout={{ height: 84 }} yDomain={{ min: 0, max: 100 }} colorScheme="dark" {...mini}>
              <Line y="v" name="CPU" color="#A78BFA" width={2} />
            </CartesianChart>
          </Card>
          <Card grow title="Memory" value={`${(memory.at(-1)?.v ?? 0).toFixed(1)} GB`} valueColor="#38BDF8">
            <CartesianChart data={memory} x="x" layout={{ height: 84 }} yDomain={{ min: 0, max: 100 }} colorScheme="dark" {...mini}>
              <Area y="v" name="Memory" color="#38BDF8" />
            </CartesianChart>
          </Card>
        </View>

        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <Card grow title="Network" value={`${(network.at(-1)?.v ?? 0).toFixed(0)} MB/s`} valueColor="#F472B6">
            <CartesianChart data={network} x="x" layout={{ height: 84 }} yDomain={{ min: 0, max: 100 }} colorScheme="dark" {...mini}>
              <Bar y="v" name="Network" color="#F472B6" radius={2} />
            </CartesianChart>
          </Card>
          <Card grow title="Latency" value={`${latencyNow.toFixed(0)} ms`} valueColor={latencyNow > 160 ? '#FB923C' : '#4ADE80'}>
            <CartesianChart data={latency} x="x" layout={{ height: 84 }} yDomain={{ min: 0, max: 240 }} colorScheme="dark" {...mini}>
              <Line y="v" name="Latency" width={2} threshold={{ value: 160, above: '#FB923C', below: '#4ADE80' }} />
              <ReferenceLine y={160} />
            </CartesianChart>
          </Card>
        </View>

        <Card title="Watchlist">
          {tickers.map(({ symbol, series }) => {
            const now = series.at(-1) ?? 0
            const first = series[0] ?? 0
            const rising = now >= first
            return (
              <View key={symbol} layout={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text fontSize={14} fontWeight="semibold" color="white" iosRenderer="label" layout={{ width: 52 }}>{symbol}</Text>
                <Sparkline data={series} color={rising ? '#22C55E' : '#EF4444'} area baseline={first} animation={false} layout={{ flex: 1, height: 30 }} />
                <Text fontSize={14} fontWeight="semibold" color={rising ? '#4ADE80' : '#F87171'} iosRenderer="core-text" numberOfLines={1} textAlign="end" layout={{ width: 64 }}>
                  {`${rising ? '+' : '−'}${Math.abs(((now - first) / first) * 100).toFixed(2)}%`}
                </Text>
              </View>
            )
          })}
        </Card>
    </View>
  )
}
