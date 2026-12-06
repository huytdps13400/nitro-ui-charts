import { precisionForStep } from './ticks'

export type NumberFormatter = (value: number) => string

export interface NumberFormatOptions {
  /** Digits after the decimal point. */
  precision?: number
  /** Abbreviate large values: 12.3K, 4.5M, 6.7B, 8.9T. */
  compact?: boolean
  /** Text before the number, such as a currency symbol. */
  prefix?: string
  /** Text after the number, such as a unit or `%`. */
  suffix?: string
  /** Character between groups of three digits. Defaults to `,`; pass `''` for none. */
  groupSeparator?: string
  /** Character before the fraction. Defaults to `.`. */
  decimalSeparator?: string
  /** Show `+` before positive values (for deltas). */
  signed?: boolean
}

const compactUnits: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
]

function group(integer: string, separator: string) {
  if (separator === '' || integer.length <= 3) return integer
  let out = ''
  for (let i = 0; i < integer.length; i++) {
    if (i > 0 && (integer.length - i) % 3 === 0) out += separator
    out += integer[i]
  }
  return out
}

/**
 * Formats a number without `Intl`, so labels look the same on every Hermes build. The minus sign is
 * the typographic U+2212, which lines up with `+` and digits in tabular fonts.
 */
export function formatNumber(value: number, options: NumberFormatOptions = {}): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? '–' : value > 0 ? '∞' : '−∞'
  const { prefix = '', suffix = '', groupSeparator = ',', decimalSeparator = '.' } = options
  let magnitude = Math.abs(value)
  let unit = ''
  let precision = options.precision
  if (options.compact === true) {
    for (const [threshold, symbol] of compactUnits) {
      if (magnitude >= threshold * 0.9995) {
        magnitude /= threshold
        unit = symbol
        break
      }
    }
    if (precision === undefined) precision = unit === '' ? (magnitude < 10 && magnitude % 1 !== 0 ? 1 : 0) : magnitude < 10 ? 1 : 0
  }
  const digits = Math.min(20, Math.max(0, precision ?? (magnitude % 1 === 0 ? 0 : 2)))
  let text = magnitude.toFixed(digits)
  if (options.compact === true && digits > 0) text = text.replace(/\.?0+$/, '')
  const [integer = '0', fraction] = text.split('.')
  const body = group(integer, groupSeparator) + (fraction ? decimalSeparator + fraction : '')
  const isZero = Number(text) === 0
  const sign = value < 0 && !isZero ? '−' : options.signed === true && value > 0 && !isZero ? '+' : ''
  return `${sign}${prefix}${body}${unit}${suffix}`
}

/**
 * A formatter for axis ticks `step` apart: one precision for the whole axis so labels line up, and
 * compact units when the values are large.
 */
export function tickFormatter(step: number, maxAbs: number, options: NumberFormatOptions = {}): NumberFormatter {
  if (options.precision !== undefined) return (value) => formatNumber(value, options)
  const compact = options.compact ?? maxAbs >= 1e4
  if (compact) {
    let unit = 1
    for (const [threshold] of compactUnits) {
      if (maxAbs >= threshold * 0.9995) {
        unit = threshold
        break
      }
    }
    const precision = unit === 1 ? precisionForStep(step) : precisionForStep(step / unit)
    return (value) => formatNumber(value, { ...options, compact: true, precision })
  }
  const precision = precisionForStep(step)
  return (value) => formatNumber(value, { ...options, compact: false, precision })
}
