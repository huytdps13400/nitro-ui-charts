import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'nitro-ui-renderer'

const g = globalThis as any
export const raf: (cb: () => void) => unknown = typeof g.requestAnimationFrame === 'function' ? (cb) => g.requestAnimationFrame(cb) : (cb) => setTimeout(cb, 16)
export const caf: (id: unknown) => void = typeof g.cancelAnimationFrame === 'function' ? (id) => g.cancelAnimationFrame(id) : (id) => clearTimeout(id as ReturnType<typeof setTimeout>)

/** Frames per second the main thread delivers, counted with requestAnimationFrame. */
export function FpsBadge({ caption }: { caption: string }) {
  const [fps, setFps] = useState(60)
  const count = useRef(0)
  const since = useRef(Date.now())
  useEffect(() => {
    let id: unknown
    const loop = () => {
      count.current++
      const now = Date.now()
      if (now - since.current >= 500) {
        setFps(Math.min(60, Math.round((count.current * 1000) / (now - since.current))))
        count.current = 0
        since.current = now
      }
      id = raf(loop)
    }
    id = raf(loop)
    return () => caf(id)
  }, [])
  const good = fps >= 55
  return (
    <View layout={{ paddingHorizontal: 10, paddingVertical: 6, alignItems: 'center' }} style={{ background: good ? 'rgba(22,163,74,0.18)' : 'rgba(234,88,12,0.2)', cornerRadius: 12 }}>
      <Text fontSize={20} fontWeight="bold" color={good ? '#4ADE80' : '#FB923C'} iosRenderer="core-text" numberOfLines={1}>{`${fps} FPS`}</Text>
      <Text fontSize={10} fontWeight="semibold" color="#8B93A7" iosRenderer="label">{caption}</Text>
    </View>
  )
}
