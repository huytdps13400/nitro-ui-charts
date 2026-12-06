import type { Accessor } from './types'
import { formatNumber } from '../core/format'

export function read<T, V>(datum: T, index: number, accessor: Accessor<T, V> | undefined): V | undefined {
  if (accessor === undefined) return undefined
  if (typeof accessor === 'function') {
    const value = (accessor as (d: T, i: number) => V | null | undefined)(datum, index)
    return value === null ? undefined : value
  }
  const value = (datum as Record<PropertyKey, unknown>)[accessor as PropertyKey]
  return value === null ? undefined : (value as V)
}

export function readNumber<T>(datum: T, index: number, accessor: Accessor<T, number> | undefined): number {
  const value = read<T, unknown>(datum, index, accessor as Accessor<T, unknown>)
  if (typeof value === 'number') return value
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : Number.NaN
  }
  return Number.NaN
}

/** A readable name for an accessor: the field name, or `fallback` for functions. */
export function accessorName<T>(accessor: Accessor<T, unknown> | undefined, fallback: string): string {
  if (typeof accessor === 'string') return accessor
  if (typeof accessor === 'number' || typeof accessor === 'symbol') return String(accessor)
  return fallback
}

/** Default value text for tooltips and accessibility: precise for small values, compact for large. */
export function defaultValueFormat(value: number): string {
  const magnitude = Math.abs(value)
  if (!Number.isFinite(value)) return '–'
  if (magnitude >= 1e6) return formatNumber(value, { compact: true, precision: 2 }).replace(/\.?0+([KMBT])$/, '$1')
  if (magnitude >= 1000) return formatNumber(value, { precision: magnitude >= 10000 ? 0 : magnitude % 1 === 0 ? 0 : 1 })
  if (magnitude >= 1) return formatNumber(value, { precision: 2 }).replace(/\.?0+$/, '')
  if (magnitude === 0) return '0'
  return formatNumber(value, { precision: Math.min(8, 2 - Math.floor(Math.log10(magnitude))) }).replace(/\.?0+$/, '')
}
