import { useMemo } from 'react'
import { TapGestureRecognizer, Text, View, type ColorValue } from 'nitro-ui-renderer'
import type { LegendItem } from './chart/types'

export interface LegendProps {
  items: readonly LegendItem[]
  textColor: ColorValue
  fontSize: number
  /** Called with an item's `key` when it is tapped. Without it the legend is not interactive. */
  onToggle?: (key: number) => void
}

/** A row of series names with their colors. Tapping an entry hides or shows its series. */
export function Legend({ items, textColor, fontSize, onToggle }: LegendProps) {
  if (items.length === 0) return null
  return (
    <View layout={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, paddingHorizontal: 2 }}>
      {items.map((item) => (
        <LegendEntry key={item.key} item={item} textColor={textColor} fontSize={fontSize} onToggle={onToggle} />
      ))}
    </View>
  )
}

function LegendEntry({ item, textColor, fontSize, onToggle }: { item: LegendItem } & Omit<LegendProps, 'items'>) {
  const gestures = useMemo(() => {
    if (onToggle === undefined) return undefined
    const tap = new TapGestureRecognizer()
    tap.onTap = () => onToggle(item.key)
    return [tap]
  }, [onToggle, item.key])
  return (
    <View
      layout={{ flexDirection: 'row', alignItems: 'center', columnGap: 6, paddingVertical: 2 }}
      style={{ opacity: item.hidden ? 0.4 : 1 }}
      gestureRecognizers={gestures}
    >
      <View layout={{ width: 10, height: 10 }} style={{ background: rgba(item.color), cornerRadius: 3 }} />
      <Text fontSize={fontSize} color={textColor} numberOfLines={1} iosRenderer="core-text">
        {item.name}
      </Text>
    </View>
  )
}

/** A `0xRRGGBBAA` scene color as a CSS color string. */
export function rgba(color: number): string {
  const c = color >>> 0
  return `rgba(${(c >>> 24) & 255}, ${(c >>> 16) & 255}, ${(c >>> 8) & 255}, ${((c & 255) / 255).toFixed(3)})`
}
