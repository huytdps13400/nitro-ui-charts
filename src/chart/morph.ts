// Morphing between datasets whose items differ: a new range of a stock chart, a streaming series
// that drops its oldest point, a category that appears. Native interpolates number by number, so
// two scenes only animate when their arrays line up. These helpers build a `from` array with the
// new structure but the old picture: every new item starts where the item with the same key was
// drawn, and items without a match start from the nearest drawn neighbour (paths) or from their
// entry pose (bars, points).

/** Identity of an item across scenes: an x value, a category, or a datum index. */
export type MorphKey = number | string

/** What a layer drew, by key: `stride` numbers per key. */
export interface MorphEntry {
  keys: MorphKey[]
  values: number[]
  stride: number
}

/** What the last scene drew, by layer id. */
export type MorphMemory = Map<string, MorphEntry>

export function sameKeys(a: readonly MorphKey[], b: readonly MorphKey[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * The previous tuple of each key, or `enter(k)` for a key that was not drawn. Undefined when there
 * is nothing to morph from or the keys did not change (native then animates on its own).
 */
export function morphTuples(
  previous: MorphEntry | undefined,
  keys: readonly MorphKey[],
  stride: number,
  enter: (k: number) => readonly number[],
): number[] | undefined {
  if (previous === undefined || previous.stride !== stride || sameKeys(previous.keys, keys)) return undefined
  const index = new Map<MorphKey, number>()
  previous.keys.forEach((key, i) => {
    if (!index.has(key)) index.set(key, i)
  })
  const out: number[] = []
  keys.forEach((key, k) => {
    const j = index.get(key)
    if (j === undefined) {
      out.push(...enter(k))
    } else {
      for (let s = 0; s < stride; s++) out.push(previous.values[j * stride + s] as number)
    }
  })
  return out
}

/**
 * Points of a line or area: for each new key, the previous drawing at that key. Numeric keys
 * interpolate between the drawn points around them and clamp past the ends, so a wider range grows
 * out of the old line's ends; other keys match exactly or take the last matched neighbour.
 * Where the old drawing had a gap and `current` (the new values, same stride) has a value, the new
 * value is used, so the start path has the same shape as the new one.
 */
export function morphPoints(previous: MorphEntry | undefined, keys: readonly MorphKey[], stride: number, current?: readonly number[]): number[] | undefined {
  const out = startPoints(previous, keys, stride)
  if (out !== undefined && current !== undefined) {
    for (let k = 0; k < out.length; k++) if (!Number.isFinite(out[k])) out[k] = current[k] as number
  }
  return out
}

function startPoints(previous: MorphEntry | undefined, keys: readonly MorphKey[], stride: number): number[] | undefined {
  if (previous === undefined || previous.stride !== stride || previous.keys.length === 0 || sameKeys(previous.keys, keys)) return undefined
  const old = previous.keys
  const tuple = (j: number) => previous.values.slice(j * stride, j * stride + stride)
  const numeric = old.every((k) => typeof k === 'number') && keys.every((k) => typeof k === 'number')
  const out: number[] = []
  if (numeric) {
    const ok = old as number[]
    for (const key of keys as number[]) {
      if (!(key > (ok[0] as number))) {
        out.push(...tuple(0))
        continue
      }
      if (!(key < (ok[ok.length - 1] as number))) {
        out.push(...tuple(ok.length - 1))
        continue
      }
      // First old key >= key.
      let lo = 0
      let hi = ok.length - 1
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if ((ok[mid] as number) < key) lo = mid + 1
        else hi = mid
      }
      const k1 = ok[lo] as number
      const k0 = ok[lo - 1] as number
      const t = k1 === k0 ? 1 : (key - k0) / (k1 - k0)
      for (let s = 0; s < stride; s++) {
        const a = previous.values[(lo - 1) * stride + s] as number
        const b = previous.values[lo * stride + s] as number
        out.push(Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * t : Number.isFinite(b) ? b : a)
      }
    }
    return out
  }
  const index = new Map<MorphKey, number>()
  old.forEach((key, i) => {
    if (!index.has(key)) index.set(key, i)
  })
  let last = 0
  for (const key of keys) {
    const j = index.get(key)
    if (j !== undefined) last = j
    out.push(...tuple(last))
  }
  return out
}
