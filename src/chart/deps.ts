/**
 * Values the scene depends on, flattened three levels deep: inline option objects, short arrays
 * (`dash={[4, 4]}`, `insets`) and dates with equal contents count as equal. Functions and long
 * arrays (data) compare by identity.
 */
export function flatDeps(values: readonly unknown[]): unknown[] {
  const out: unknown[] = []
  const add = (value: unknown, depth: number) => {
    if (value instanceof Date) {
      out.push(Date, value.getTime())
    } else if (depth < 3 && value !== null && typeof value === 'object' && isPlain(value)) {
      const entries = Object.entries(value as Record<string, unknown>)
      out.push(entries.length)
      for (const [k, v] of entries) {
        out.push(k)
        add(v, depth + 1)
      }
    } else {
      out.push(value)
    }
  }
  for (const value of values) add(value, 0)
  return out
}

/** Plain objects and short arrays (option objects, insets); data arrays compare by identity. */
function isPlain(value: object) {
  if (Array.isArray(value)) return value.length <= 16
  return Object.getPrototypeOf(value) === Object.prototype
}
