// Calendar-aligned time ticks in the device's local time zone.
//
// The interval ladder and the selection rule follow d3-time / d3-scale's `time.ticks` (ISC License,
// Copyright 2010-2023 Mike Bostock): pick the interval whose duration is closest, on a log scale, to
// the span divided by the requested count, then align ticks to calendar boundaries.

import { tickStep } from './ticks'

export type TimeUnit = 'millisecond' | 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'

export interface TimeInterval {
  unit: TimeUnit
  step: number
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY
const YEAR = 365 * DAY

const ladder: [TimeUnit, number, number][] = [
  ['second', 1, SECOND],
  ['second', 5, 5 * SECOND],
  ['second', 15, 15 * SECOND],
  ['second', 30, 30 * SECOND],
  ['minute', 1, MINUTE],
  ['minute', 5, 5 * MINUTE],
  ['minute', 15, 15 * MINUTE],
  ['minute', 30, 30 * MINUTE],
  ['hour', 1, HOUR],
  ['hour', 3, 3 * HOUR],
  ['hour', 6, 6 * HOUR],
  ['hour', 12, 12 * HOUR],
  ['day', 1, DAY],
  ['day', 2, 2 * DAY],
  ['week', 1, WEEK],
  ['month', 1, MONTH],
  ['month', 3, 3 * MONTH],
  ['year', 1, YEAR],
]

/** The calendar interval used for about `count` ticks between `start` and `stop` (epoch ms). */
export function timeTickInterval(start: number, stop: number, count: number): TimeInterval {
  const lo = Math.min(start, stop)
  const hi = Math.max(start, stop)
  const target = Math.abs(hi - lo) / Math.max(1, count)
  let i = 0
  while (i < ladder.length && (ladder[i]?.[2] ?? Infinity) <= target) i++
  if (i === ladder.length) {
    const step = Math.max(1, Math.round(tickStep(lo / YEAR, hi / YEAR, count)))
    return { unit: 'year', step }
  }
  if (i === 0) {
    const step = Math.max(1, tickStep(lo, hi, count))
    return { unit: 'millisecond', step }
  }
  const before = ladder[i - 1]
  const after = ladder[i]
  if (before === undefined || after === undefined) return { unit: 'day', step: 1 }
  const chosen = target / before[2] < after[2] / target ? before : after
  return { unit: chosen[0], step: chosen[1] }
}

/** Ticks between `start` and `stop` (epoch ms, both included when aligned). */
export function timeTicks(start: number, stop: number, count: number): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(stop)) return []
  const reverse = stop < start
  const lo = reverse ? stop : start
  const hi = reverse ? start : stop
  if (lo === hi) return [lo]
  const interval = timeTickInterval(lo, hi, count)
  const result = intervalRange(interval, lo, hi)
  return reverse ? result.reverse() : result
}

/** The start of the unit containing `time`, in local time. */
export function floorTime(time: number, unit: TimeUnit): number {
  const date = new Date(time)
  switch (unit) {
    case 'millisecond':
      return time
    case 'second':
      date.setMilliseconds(0)
      break
    case 'minute':
      date.setSeconds(0, 0)
      break
    case 'hour':
      date.setMinutes(0, 0, 0)
      break
    case 'day':
      date.setHours(0, 0, 0, 0)
      break
    case 'week':
      date.setHours(0, 0, 0, 0)
      date.setDate(date.getDate() - date.getDay())
      break
    case 'month':
      date.setHours(0, 0, 0, 0)
      date.setDate(1)
      break
    case 'year':
      date.setHours(0, 0, 0, 0)
      date.setMonth(0, 1)
      break
  }
  return date.getTime()
}

function offsetTime(time: number, unit: TimeUnit, amount: number): number {
  const date = new Date(time)
  switch (unit) {
    case 'millisecond':
      return time + amount
    case 'second':
      return time + amount * SECOND
    case 'minute':
      return time + amount * MINUTE
    case 'hour':
      // Hours are added on the wall clock so ticks stay on the hour across DST changes.
      date.setHours(date.getHours() + amount)
      return date.getTime()
    case 'day':
      date.setDate(date.getDate() + amount)
      return date.getTime()
    case 'week':
      date.setDate(date.getDate() + amount * 7)
      return date.getTime()
    case 'month':
      date.setMonth(date.getMonth() + amount)
      return date.getTime()
    case 'year':
      date.setFullYear(date.getFullYear() + amount)
      return date.getTime()
  }
}

/** The calendar field that a stepped interval aligns to, as d3's `interval.every(step)` does. */
function field(time: number, unit: TimeUnit): number {
  const date = new Date(time)
  switch (unit) {
    case 'millisecond':
      return time
    case 'second':
      return date.getSeconds()
    case 'minute':
      return date.getMinutes()
    case 'hour':
      return date.getHours()
    case 'day':
      return date.getDate() - 1
    case 'week':
      return 0
    case 'month':
      return date.getMonth()
    case 'year':
      return date.getFullYear()
  }
}

function intervalRange(interval: TimeInterval, lo: number, hi: number): number[] {
  const { unit, step } = interval
  if (unit === 'millisecond') {
    const first = Math.ceil(lo / step) * step
    const result: number[] = []
    for (let t = first; t <= hi && result.length < 10_000; t += step) result.push(t)
    return result
  }
  let t = floorTime(lo, unit)
  if (t < lo) t = offsetTime(t, unit, 1)
  const result: number[] = []
  let guard = 0
  while (t <= hi && guard++ < 100_000) {
    if (step === 1 || field(t, unit) % step === 0) result.push(t)
    t = offsetTime(t, unit, 1)
  }
  return result
}

export interface TimeFormatter {
  (time: number, index: number, ticks: readonly number[]): string
}

const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const daysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function pad(value: number, width = 2) {
  return String(value).padStart(width, '0')
}

function hour12(date: Date) {
  const h = date.getHours() % 12
  return `${h === 0 ? 12 : h}`
}

/**
 * Formats tick labels with the coarsest unit that tells the tick apart (d3's multi-scale format),
 * and adds context at boundaries: the first tick and each new year show the year, each new day
 * shows the date. Labels are English abbreviations unless a `locale` is given and `Intl` exists.
 */
export function timeTickFormatter(interval: TimeInterval, locale?: string): TimeFormatter {
  const intl = locale !== undefined && typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
  const fmt = (options: Intl.DateTimeFormatOptions) => {
    if (!intl) return undefined
    try {
      const formatter = new Intl.DateTimeFormat(locale, options)
      return (date: Date) => formatter.format(date)
    } catch {
      return undefined
    }
  }
  const intlYear = fmt({ year: 'numeric' })
  const intlMonth = fmt({ month: 'short' })
  const intlMonthYear = fmt({ month: 'short', year: 'numeric' })
  const intlDay = fmt({ month: 'short', day: 'numeric' })
  const intlTime = fmt({ hour: 'numeric', minute: '2-digit' })

  const year = (d: Date) => intlYear?.(d) ?? `${d.getFullYear()}`
  const month = (d: Date) => intlMonth?.(d) ?? monthsShort[d.getMonth()] ?? ''
  const monthYear = (d: Date) => intlMonthYear?.(d) ?? `${monthsShort[d.getMonth()]} ${d.getFullYear()}`
  const day = (d: Date) => intlDay?.(d) ?? `${monthsShort[d.getMonth()]} ${d.getDate()}`
  const time = (d: Date) => intlTime?.(d) ?? `${hour12(d)}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
  const hour = (d: Date) => (intlTime ? intlTime(d) : `${hour12(d)} ${d.getHours() < 12 ? 'AM' : 'PM'}`)

  return (t, index, all) => {
    const d = new Date(t)
    const previous = index > 0 ? all[index - 1] : undefined
    const prev = previous === undefined ? undefined : new Date(previous)
    const newYear = prev === undefined || prev.getFullYear() !== d.getFullYear()
    const newDay = prev === undefined || prev.toDateString() !== d.toDateString()
    switch (interval.unit) {
      case 'year':
        return year(d)
      case 'month':
        return newYear ? (d.getMonth() === 0 ? year(d) : monthYear(d)) : month(d)
      case 'week':
      case 'day':
        if (d.getDate() === 1 && d.getMonth() === 0) return year(d)
        if (newYear && index === 0) return `${day(d)}, ${d.getFullYear()}`
        return day(d)
      case 'hour':
        return newDay ? (d.getHours() === 0 ? `${daysShort[d.getDay()]} ${d.getDate()}` : `${day(d)} ${hour(d)}`) : hour(d)
      case 'minute':
        return newDay && index === 0 ? `${day(d)} ${time(d)}` : time(d)
      case 'second':
        return `${time(d).replace(/ (AM|PM)$/, '')}:${pad(d.getSeconds())}`
      case 'millisecond':
        return `${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
    }
  }
}

/** A full date for tooltips and accessibility: "Mar 4, 2026" or "Mar 4, 2026, 3:15 PM". */
export function formatDateFull(time: number, interval: TimeUnit = 'day', locale?: string): string {
  const d = new Date(time)
  const withTime = interval === 'hour' || interval === 'minute' || interval === 'second' || interval === 'millisecond'
  if (locale !== undefined && typeof Intl !== 'undefined') {
    try {
      return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
      }).format(d)
    } catch {
      // Fall through to the English format.
    }
  }
  const date = `${monthsShort[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
  if (!withTime) return date
  return `${date}, ${hour12(d)}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}
