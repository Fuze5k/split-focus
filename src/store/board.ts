import { TIERS, type TierName } from '../engine/profile.ts'

// Leaderboard rules, shared by the booth server and the browser-only fallback so both behave the same.

export const MAX_SCORE = 200_000
export const BOARD_SIZE = 10
const BLOCKED = new Set(['ASS', 'SEX', 'FUK', 'FCK', 'CUM', 'TIT', 'DIK', 'NIG', 'KKK', 'WTF', 'GAY', 'FAG', 'POO'])

export interface Submission {
  initials: string
  score: number
  tier: TierName
  reactionMs: number | null
  awareness: number | null
  splitCostMs: number | null
}

export interface ScoreEntry extends Submission {
  id: string
  /** local calendar day of the booth clock, YYYY-MM-DD */
  day: string
  /** epoch ms */
  at: number
}

export interface Snapshot {
  day: string
  today: ScoreEntry[]
  allTime: ScoreEntry[]
  /** sessions played today, including ones that did not make the top list */
  playsToday: number
}

export class ValidationError extends Error {}

export function dayKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${m}-${d}`
}

/** Up to three letters or digits, upper case. Blocked words and empty input become "???". */
export function cleanInitials(raw: string): string {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)
  if (s === '' || BLOCKED.has(s)) return '???'
  return s
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const orNull = (v: unknown, min: number, max: number, name: string): number | null => {
  if (v === null || v === undefined) return null
  if (!isNum(v) || v < min || v > max) throw new ValidationError(`${name} out of range`)
  return v
}

/** Validates an untrusted payload (a request body or a localStorage value). */
export function parseSubmission(raw: unknown): Submission {
  if (typeof raw !== 'object' || raw === null) throw new ValidationError('body must be an object')
  const o = raw as Record<string, unknown>
  if (typeof o.initials !== 'string') throw new ValidationError('initials must be a string')
  if (!isNum(o.score) || !Number.isInteger(o.score) || o.score < 0 || o.score > MAX_SCORE)
    throw new ValidationError('score must be an integer between 0 and ' + MAX_SCORE)
  const tier = TIERS.find((t) => t.name === o.tier)
  if (!tier) throw new ValidationError('unknown tier')
  return {
    initials: cleanInitials(o.initials),
    score: o.score,
    tier: tier.name,
    reactionMs: orNull(o.reactionMs, 0, 60_000, 'reactionMs'),
    awareness: orNull(o.awareness, 0, 1, 'awareness'),
    splitCostMs: orNull(o.splitCostMs, -60_000, 60_000, 'splitCostMs'),
  }
}

export function makeEntry(sub: Submission, now: Date, id: string): ScoreEntry {
  return { ...sub, id, day: dayKey(now), at: now.getTime() }
}

/** Highest score first; on a tie the earlier entry keeps the higher place. */
export const byRank = (a: ScoreEntry, b: ScoreEntry): number => b.score - a.score || a.at - b.at

export function buildSnapshot(entries: readonly ScoreEntry[], day: string, size = BOARD_SIZE): Snapshot {
  const today = entries.filter((e) => e.day === day)
  return {
    day,
    today: [...today].sort(byRank).slice(0, size),
    allTime: [...entries].sort(byRank).slice(0, size),
    playsToday: today.length,
  }
}

/**
 * The place a score would take on today's board (1-based), or null when it would not make the top list.
 * An equal score ranks below the entries already on the board.
 */
export function projectedPlace(snapshot: Snapshot, score: number, size = BOARD_SIZE): number | null {
  const place = snapshot.today.filter((e) => e.score >= score).length + 1
  return place <= size ? place : null
}
