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
  /** how much slower the median reaction was while a threat was on the map, ms; null without enough samples */
  splitCostMs: number | null
  hits: number
  bestChain: number
}

/** Both groups need this many samples, otherwise the split cost is noise and is not reported. */
export const MIN_SPLIT_SAMPLES = 5

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  const lo = s[mid - 1]
  const hi = s[mid]
  if (hi === undefined) return null
  return s.length % 2 ? hi : ((lo ?? hi) + hi) / 2
}

export function buildProfile(score: number, bestChain: number, rec: Records): Profile {
  const hits = rec.hits.length
  const clicks = hits + rec.strays + rec.decoyHits + rec.allyClicks
  const busy = rec.hits.filter((h) => h.busy).map((h) => h.reactionMs)
  const idle = rec.hits.filter((h) => !h.busy).map((h) => h.reactionMs)
  let splitCostMs: number | null = null
  if (busy.length >= MIN_SPLIT_SAMPLES && idle.length >= MIN_SPLIT_SAMPLES) {
    const b = median(busy)
    const i = median(idle)
    if (b !== null && i !== null) splitCostMs = Math.round(b - i)
  }
  // threats still travelling when the clock ends are neither stopped nor leaked: they do not count against the player
  const resolved = rec.intercepts.length + rec.leaks
  const medianReaction = median(rec.hits.map((h) => h.reactionMs))
  return {
    score,
    tier: tierFor(score),
    accuracy: clicks === 0 ? null : hits / clicks,
    reactionMs: medianReaction === null ? null : Math.round(medianReaction),
    awareness: resolved === 0 ? null : rec.intercepts.length / resolved,
    splitCostMs,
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
