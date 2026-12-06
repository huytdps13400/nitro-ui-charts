// Path commands in normalized plot space, packed into a flat number array:
//   0 x y                  move to
//   1 x y                  line to
//   2 x1 y1 x2 y2 x y      cubic Bézier to
//   3                      close
// Native draws them and animates between two paths with the same command sequence by
// interpolating every number, so builders must produce the same sequence for the same structure.

export const MOVE = 0
export const LINE = 1
export const CUBIC = 2
export const CLOSE = 3

export class PathBuilder {
  readonly data: number[] = []
  /** Number of commands written. */
  count = 0

  moveTo(x: number, y: number) {
    this.data.push(MOVE, x, y)
    this.count++
  }

  lineTo(x: number, y: number) {
    this.data.push(LINE, x, y)
    this.count++
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.data.push(CUBIC, x1, y1, x2, y2, x, y)
    this.count++
  }

  close() {
    this.data.push(CLOSE)
    this.count++
  }
}

export type PathSink = Pick<PathBuilder, 'moveTo' | 'lineTo' | 'cubicTo' | 'close'>

/** Command signature of a packed path, to check that two paths can be interpolated. */
export function pathSignature(data: readonly number[]): string {
  let out = ''
  let i = 0
  while (i < data.length) {
    const command = data[i]
    out += String(command)
    i += command === MOVE || command === LINE ? 3 : command === CUBIC ? 7 : 1
  }
  return out
}

/**
 * Appends an arc around (cx, cy) as exactly `segments` cubic Béziers, so arcs of any angle have the
 * same structure and a pie can morph between datasets. Angles are in radians, clockwise from 12
 * o'clock; y grows upwards in plot space, so the y component is negated relative to screen math.
 * `connect` decides whether the arc starts with a line or a move.
 */
export function arcTo(
  path: PathSink,
  cx: number,
  cy: number,
  r: number,
  start: number,
  end: number,
  connect: boolean,
  segments = 4,
) {
  const point = (angle: number): [number, number] => [cx + r * Math.sin(angle), cy + r * Math.cos(angle)]
  const [sx, sy] = point(start)
  if (connect) path.lineTo(sx, sy)
  else path.moveTo(sx, sy)
  const sweep = (end - start) / segments
  // Control distance for a circular arc of `sweep` radians: 4/3 tan(θ/4).
  const k = (4 / 3) * Math.tan(sweep / 4)
  for (let i = 0; i < segments; i++) {
    const a0 = start + sweep * i
    const a1 = a0 + sweep
    const [x0, y0] = point(a0)
    const [x3, y3] = point(a1)
    // Tangent of a clockwise-from-top circle at angle a: (cos a, -sin a).
    const x1 = x0 + k * r * Math.cos(a0)
    const y1 = y0 - k * r * Math.sin(a0)
    const x2 = x3 - k * r * Math.cos(a1)
    const y2 = y3 + k * r * Math.sin(a1)
    path.cubicTo(x1, y1, x2, y2, x3, y3)
  }
}
