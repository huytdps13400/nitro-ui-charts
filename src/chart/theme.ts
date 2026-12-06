import type { ColorValue } from 'nitro-ui-renderer'

/** Colors, type and strokes shared by every chart. Partial themes are merged over the defaults. */
export interface ChartTheme {
  /** Series colors, used in order by marks without an explicit color. */
  palette: ColorValue[]
  /** Labels on axes. */
  labelColor: ColorValue
  labelSize: number
  /** Grid lines. */
  gridColor: ColorValue
  gridWidth: number
  gridDash: number[]
  /** Axis lines and ticks. */
  axisColor: ColorValue
  /** Crosshair line while scrubbing. */
  crosshairColor: ColorValue
  /** Background behind the selection marker ring. */
  background: ColorValue
  /** Positive and negative colors for candlesticks and diverging bars. */
  positive: ColorValue
  negative: ColorValue
  /** Tooltip surface and text, for the built-in tooltip. */
  tooltipBackground: ColorValue
  tooltipText: ColorValue
  tooltipSecondaryText: ColorValue
}

// Palettes are tuned for contrast on their background and for telling series apart with common
// color-vision deficiencies (orders alternate hue and lightness).
export const lightTheme: ChartTheme = {
  palette: ['#2563EB', '#F97316', '#10B981', '#E11D48', '#8B5CF6', '#0EA5E9', '#EAB308', '#64748B'],
  labelColor: '#6B7280',
  labelSize: 11,
  gridColor: '#E5E7EB',
  gridWidth: 1,
  gridDash: [3, 3],
  axisColor: '#D1D5DB',
  crosshairColor: '#9CA3AF',
  background: '#FFFFFF',
  positive: '#16A34A',
  negative: '#DC2626',
  tooltipBackground: '#111827',
  tooltipText: '#F9FAFB',
  tooltipSecondaryText: '#9CA3AF',
}

export const darkTheme: ChartTheme = {
  palette: ['#60A5FA', '#FB923C', '#34D399', '#FB7185', '#A78BFA', '#38BDF8', '#FACC15', '#94A3B8'],
  labelColor: '#9CA3AF',
  labelSize: 11,
  gridColor: '#27272A',
  gridWidth: 1,
  gridDash: [3, 3],
  axisColor: '#3F3F46',
  crosshairColor: '#71717A',
  background: '#000000',
  positive: '#22C55E',
  negative: '#EF4444',
  tooltipBackground: '#F4F4F5',
  tooltipText: '#18181B',
  tooltipSecondaryText: '#52525B',
}

export function resolveTheme(scheme: 'light' | 'dark' | null | undefined, overrides?: Partial<ChartTheme>): ChartTheme {
  const base = scheme === 'dark' ? darkTheme : lightTheme
  return overrides === undefined ? base : { ...base, ...overrides }
}

/** Replaces the alpha of a `0xRRGGBBAA` color. */
export function withAlpha(color: number, alpha: number): number {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
  return ((color & 0xffffff00) | a) >>> 0
}

/** Multiplies the alpha of a `0xRRGGBBAA` color. */
export function fadeAlpha(color: number, factor: number): number {
  const a = (color & 0xff) / 255
  return withAlpha(color, a * factor)
}
