// Curves through a run of defined points. The algorithms follow d3-shape 3.x (ISC License,
// Copyright 2010-2022 Mike Bostock): `monotone` is Steffen's method as in `curveMonotoneX`,
// `natural` the natural cubic spline of `curveNatural`, and the step curves `curveStep*`.
//
// All curves are computed in normalized plot space. Monotone, natural, step and linear curves are
// invariant under the axis-aligned scaling from normalized space to pixels, so the drawn curve is
// exactly the curve d3 would draw in pixel space. `catmullRom` is the uniform variant for the same
// reason (d3's default centripetal variant is not scale invariant).

import type { PathSink } from './path'

export type CurveType =
  | 'linear'
  | 'monotone'
  | 'natural'
  | 'step'
  | 'stepBefore'
  | 'stepAfter'
  | 'catmullRom'

/**
 * Appends the curve through `xs[i], ys[i]` to `path`. With `connect`, the first point is joined
 * with a line instead of starting a new subpath (used for the baseline of areas). The same `type`
 * and point count always produce the same command sequence, which lets native morph between them.
 */
export function appendCurve(
  path: PathSink,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  type: CurveType,
  connect = false,
) {
  const n = Math.min(xs.length, ys.length)
  if (n === 0) return
  const x0 = xs[0] as number
  const y0 = ys[0] as number
  if (connect) path.lineTo(x0, y0)
  else path.moveTo(x0, y0)
  if (n === 1) return
  switch (type) {
    case 'linear':
      for (let i = 1; i < n; i++) path.lineTo(xs[i] as number, ys[i] as number)
      return
    case 'step':
    case 'stepBefore':
    case 'stepAfter':
      appendStep(path, xs, ys, n, type === 'step' ? 0.5 : type === 'stepBefore' ? 0 : 1)
      return
    case 'monotone':
      appendMonotone(path, xs, ys, n)
      return
    case 'natural':
      appendNatural(path, xs, ys, n)
      return
    case 'catmullRom':
      appendCatmullRom(path, xs, ys, n)
      return
  }
}

/**
 * Steps put two lines between each pair of points, plus a closing line for the middle step, so the
 * structure depends only on the point count.
 */
function appendStep(path: PathSink, xs: ArrayLike<number>, ys: ArrayLike<number>, n: number, t: number) {
  let px = xs[0] as number
  let py = ys[0] as number
  for (let i = 1; i < n; i++) {
    const x = xs[i] as number
    const y = ys[i] as number
    if (t <= 0) {
      path.lineTo(px, y)
      path.lineTo(x, y)
    } else {
      const mid = px * (1 - t) + x * t
      path.lineTo(mid, py)
      path.lineTo(mid, y)
    }
    px = x
    py = y
  }
  if (t > 0 && t < 1) path.lineTo(px, py)
}

function sign(value: number) {
  return value < 0 ? -1 : 1
}

/**
 * Monotone cubic interpolation (Steffen 1990): never overshoots the data, so a smooth line never
 * shows a value that was not measured. Coincident points are kept (d3 skips them) so the command
 * count stays tied to the point count; a zero-length segment draws nothing.
 */
function appendMonotone(path: PathSink, xs: ArrayLike<number>, ys: ArrayLike<number>, n: number) {
  if (n === 2) {
    path.lineTo(xs[1] as number, ys[1] as number)
    return
  }
  // Secant slopes and interval widths.
  const h = new Array<number>(n - 1)
  const s = new Array<number>(n - 1)
  for (let i = 0; i < n - 1; i++) {
    const dx = (xs[i + 1] as number) - (xs[i] as number)
    h[i] = dx
    s[i] = dx === 0 ? 0 : ((ys[i + 1] as number) - (ys[i] as number)) / dx
  }
  // Tangents.
  const t = new Array<number>(n)
  for (let i = 1; i < n - 1; i++) {
    const h0 = h[i - 1] as number
    const h1 = h[i] as number
    const s0 = s[i - 1] as number
    const s1 = s[i] as number
    const p = h0 + h1 === 0 ? 0 : (s0 * h1 + s1 * h0) / (h0 + h1)
    t[i] = (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0
  }
  // One-sided end tangents (d3 `slope2`).
  const h0 = h[0] as number
  t[0] = h0 ? (3 * (s[0] as number) - (t[1] as number)) / 2 : (t[1] as number)
  const hl = h[n - 2] as number
  t[n - 1] = hl ? (3 * (s[n - 2] as number) - (t[n - 2] as number)) / 2 : (t[n - 2] as number)
  for (let i = 0; i < n - 1; i++) {
    const xa = xs[i] as number
    const ya = ys[i] as number
    const xb = xs[i + 1] as number
    const yb = ys[i + 1] as number
    const dx = (xb - xa) / 3
    path.cubicTo(xa + dx, ya + dx * (t[i] as number), xb - dx, yb - dx * (t[i + 1] as number), xb, yb)
  }
}

/** Control points of a natural cubic spline through `x` (d3 `curveNatural`). */
function naturalControlPoints(x: number[]): [number[], number[]] {
  const n = x.length - 1
  const a = new Array<number>(n)
  const b = new Array<number>(n)
  const r = new Array<number>(n)
  a[0] = 0
  b[0] = 2
  r[0] = (x[0] as number) + 2 * (x[1] as number)
  for (let i = 1; i < n - 1; ++i) {
    a[i] = 1
    b[i] = 4
    r[i] = 4 * (x[i] as number) + 2 * (x[i + 1] as number)
  }
  a[n - 1] = 2
  b[n - 1] = 7
  r[n - 1] = 8 * (x[n - 1] as number) + (x[n] as number)
  for (let i = 1; i < n; ++i) {
    const m = (a[i] as number) / (b[i - 1] as number)
    b[i] = (b[i] as number) - m
    r[i] = (r[i] as number) - m * (r[i - 1] as number)
  }
  a[n - 1] = (r[n - 1] as number) / (b[n - 1] as number)
  for (let i = n - 2; i >= 0; --i) a[i] = ((r[i] as number) - (a[i + 1] as number)) / (b[i] as number)
  b[n - 1] = ((x[n] as number) + (a[n - 1] as number)) / 2
  for (let i = 0; i < n - 1; ++i) b[i] = 2 * (x[i + 1] as number) - (a[i + 1] as number)
  return [a, b]
}

function appendNatural(path: PathSink, xs: ArrayLike<number>, ys: ArrayLike<number>, n: number) {
  if (n === 2) {
    path.lineTo(xs[1] as number, ys[1] as number)
    return
  }
  const x = Array.from({ length: n }, (_, i) => xs[i] as number)
  const y = Array.from({ length: n }, (_, i) => ys[i] as number)
  const px = naturalControlPoints(x)
  const py = naturalControlPoints(y)
  for (let i0 = 0, i1 = 1; i1 < n; ++i0, ++i1) {
    path.cubicTo(px[0][i0] as number, py[0][i0] as number, px[1][i0] as number, py[1][i0] as number, x[i1] as number, y[i1] as number)
  }
}

/** Uniform Catmull–Rom spline: passes through every point, may overshoot. */
function appendCatmullRom(path: PathSink, xs: ArrayLike<number>, ys: ArrayLike<number>, n: number) {
  for (let i = 0; i < n - 1; i++) {
    const i0 = Math.max(0, i - 1)
    const i3 = Math.min(n - 1, i + 2)
    const x0 = xs[i0] as number
    const y0 = ys[i0] as number
    const x1 = xs[i] as number
    const y1 = ys[i] as number
    const x2 = xs[i + 1] as number
    const y2 = ys[i + 1] as number
    const x3 = xs[i3] as number
    const y3 = ys[i3] as number
    path.cubicTo(x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6, x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6, x2, y2)
  }
}

/**
 * Splits indices into runs of defined points (finite x and y). Gaps break a line; `connectGaps`
 * joins across them instead.
 */
export function definedRuns(xs: ArrayLike<number>, ys: ArrayLike<number>, connectGaps = false): number[][] {
  const runs: number[][] = []
  let current: number[] = []
  const n = Math.min(xs.length, ys.length)
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) {
      current.push(i)
    } else if (!connectGaps && current.length > 0) {
      runs.push(current)
      current = []
    }
  }
  if (current.length > 0) runs.push(current)
  return runs
}
