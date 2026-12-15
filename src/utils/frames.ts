export const BUDGET_MS = 1000 / 120

/** Frame intervals → p95, refresh rate (from the median) and drops (frames over 1.5× the median, i.e. a missed vsync). */
export function frameStats(dt: ArrayLike<number>) {
  const s = Array.from(dt).filter(v => v > 0).sort((a, b) => a - b)
  if (!s.length) return { p95: 0, hz: 0, drops: 0 }
  const median = s[s.length >> 1]
  return { p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))], hz: Math.round(1000 / median), drops: s.filter(v => v > median * 1.5).length }
}
