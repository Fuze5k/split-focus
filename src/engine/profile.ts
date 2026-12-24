import type { Records } from './game'

export const TIERS = [
  { name: 'Spark', min: 0 },
  { name: 'Ember', min: 5000 },
  { name: 'Blaze', min: 11000 },
  { name: 'Nova', min: 20000 },
  { name: 'Zenith', min: 32000 },
] as const

export type TierName = (typeof TIERS)[number]['name']

export function tierFor(score: number): TierName {
  let tier: TierName = TIERS[0].name
  for (const t of TIERS) if (score >= t.min) tier = t.name
  return tier
}

export interface Profile {
  score: number
  tier: TierName
  /** targets hit / (targets hit + stray clicks); null when the player never clicked */
  accuracy: number | null
  /** median time from a target appearing to the hit, ms */
  reactionMs: number | null
  /** share of map threats stopped before they reached the core; null when none appeared */
  awareness: number | null
  /** how much slower rings were hit while a threat was on the map, ms; null when the run cannot tell */
  splitCostMs: number | null
  hits: number
  bestChain: number
}

/** Fewer comparable rings than this and nothing is said about the split cost. */
export const MIN_SPLIT_SAMPLES = 8
/** Rings get smaller and shorter all the time, so only rings that appeared this close together are compared. */
export const SPLIT_WINDOW_MS = 10_000
/** A cost under this counts as small. */
const SMALL_COST_MS = 120

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  const lo = s[mid - 1]
  const hi = s[mid]
  if (hi === undefined) return null
  return s.length % 2 ? hi : ((lo ?? hi) + hi) / 2
}

/**
 * The extra time a ring took when a threat was on the map, against rings of about the same difficulty without one.
 * Every "threat" ring with at least two clear-map neighbours in time gives one difference; the answer is their median.
 * One run is short and noisy, so the number is given only when its 90% interval (from the order of the differences)
 * shows either a real cost or a small one. Otherwise the result is null.
 */
export function splitCost(hits: Records['hits']): number | null {
  const clear = hits.filter((h) => !h.busy)
  const diffs: number[] = []
  for (const h of hits) {
    if (!h.busy) continue
    const near = median(clear.filter((c) => Math.abs(c.spawnT - h.spawnT) <= SPLIT_WINDOW_MS).map((c) => c.reactionMs))
    const neighbours = clear.filter((c) => Math.abs(c.spawnT - h.spawnT) <= SPLIT_WINDOW_MS).length
    if (near !== null && neighbours >= 2) diffs.push(h.reactionMs - near)
  }
  const n = diffs.length
  if (n < MIN_SPLIT_SAMPLES) return null
  diffs.sort((a, b) => a - b)
  const k = Math.max(0, Math.floor(n / 2 - 0.82 * Math.sqrt(n)))
  const low = diffs[k]!
  const high = diffs[n - 1 - k]!
  if (low <= 0 && high >= SMALL_COST_MS) return null
  return Math.max(0, Math.round(median(diffs)!))
}

export function buildProfile(score: number, bestChain: number, rec: Records): Profile {
  const hits = rec.hits.length
  const clicks = hits + rec.strays + rec.decoyHits + rec.allyClicks
  // threats still travelling when the clock ends are neither stopped nor leaked: they do not count against the player
  const resolved = rec.intercepts.length + rec.leaks
  const medianReaction = median(rec.hits.map((h) => h.reactionMs))
  return {
    score,
    tier: tierFor(score),
    accuracy: clicks === 0 ? null : hits / clicks,
    reactionMs: medianReaction === null ? null : Math.round(medianReaction),
    awareness: resolved === 0 ? null : rec.intercepts.length / resolved,
    splitCostMs: splitCost(rec.hits),
    hits,
    bestChain,
  }
}

/** One plain sentence about what stood out in this session. The weakest area wins. */
export function insight(p: Profile): string {
  if (p.splitCostMs !== null && p.splitCostMs >= 120)
    return `Your aim slowed by ${p.splitCostMs} ms while an enemy was on the map. That is the cost of splitting focus.`
  if (p.awareness !== null && p.awareness < 0.7)
    return `You stopped ${Math.round(p.awareness * 100)}% of the map threats. Glance at the map between shots.`
  if (p.accuracy !== null && p.accuracy < 0.6)
    return `${Math.round(p.accuracy * 100)}% of your clicks hit. Slow down a little: a miss breaks your chain.`
  if (p.splitCostMs !== null && p.splitCostMs <= 40) return 'Almost no split cost: your focus held while you watched the map.'
  return 'A balanced run. Keep the chain going to push the multiplier up.'
}
