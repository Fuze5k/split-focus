import { describe, expect, it } from 'vitest'
import {
  ValidationError,
  buildSnapshot,
  cleanInitials,
  dayKey,
  makeEntry,
  parseSubmission,
  projectedPlace,
  MAX_SCORE,
  type ScoreEntry,
} from '../src/store/board.ts'

const sub = (over: Record<string, unknown> = {}) => ({
  initials: 'abc',
  score: 1234,
  tier: 'Ember',
  reactionMs: 600,
  awareness: 0.8,
  splitCostMs: 90,
  ...over,
})
const entry = (id: string, score: number, at: number, day = '2026-11-29'): ScoreEntry => ({
  ...parseSubmission(sub({ score })),
  id,
  at,
  day,
})

describe('initials', () => {
  it('are upper case, letters and digits only, at most three, and never empty or rude', () => {
    expect(cleanInitials('abc')).toBe('ABC')
    expect(cleanInitials('a-b!cdef')).toBe('ABC')
    expect(cleanInitials('')).toBe('???')
    expect(cleanInitials('---')).toBe('???')
    expect(cleanInitials('ass')).toBe('???')
  })
})

describe('submission validation (the trust boundary of the server and of localStorage)', () => {
  it('accepts a good payload and cleans the initials', () => {
    expect(parseSubmission(sub())).toMatchObject({ initials: 'ABC', score: 1234, tier: 'Ember' })
  })
  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['fractional score', sub({ score: 10.5 })],
    ['negative score', sub({ score: -1 })],
    ['huge score', sub({ score: MAX_SCORE + 1 })],
    ['NaN score', sub({ score: NaN })],
    ['string score', sub({ score: '99' })],
    ['unknown tier', sub({ tier: 'Diamond' })],
    ['awareness above 1', sub({ awareness: 2 })],
    ['non-string initials', sub({ initials: 5 })],
  ])('rejects %s', (_name, payload) => {
    expect(() => parseSubmission(payload)).toThrow(ValidationError)
  })
  it('keeps null stats as null (a player who never hit anything has no reaction time)', () => {
    expect(parseSubmission(sub({ reactionMs: null, awareness: null, splitCostMs: null })).reactionMs).toBeNull()
  })
})

describe('boards', () => {
  it('today only lists today, all-time lists everything, ties keep the earlier entry on top, size is capped', () => {
    const entries = [
      entry('old-best', 9000, 1, '2026-11-28'),
      entry('a', 500, 10),
      entry('b', 500, 5),
      entry('c', 700, 20),
      ...Array.from({ length: 12 }, (_, i) => entry(`f${i}`, 100 + i, 100 + i)),
    ]
    const s = buildSnapshot(entries, '2026-11-29')
    expect(s.today[0]!.id).toBe('c')
    expect(s.today.findIndex((e) => e.id === 'b')).toBeLessThan(s.today.findIndex((e) => e.id === 'a'))
    expect(s.today.some((e) => e.id === 'old-best')).toBe(false)
    expect(s.allTime[0]!.id).toBe('old-best')
    expect(s.today).toHaveLength(10)
    expect(s.playsToday).toBe(15) // plays count everything, not only the top list
  })

  it('projectedPlace says where a score would land, ranks below an equal score, and is null outside the top 10', () => {
    const entries = Array.from({ length: 10 }, (_, i) => entry(`e${i}`, 1000 - i * 10, i))
    const s = buildSnapshot(entries, '2026-11-29')
    expect(projectedPlace(s, 2000)).toBe(1)
    expect(projectedPlace(s, 1000)).toBe(2) // equal to the leader: the leader stays first
    expect(projectedPlace(s, 915)).toBe(10)
    expect(projectedPlace(s, 10)).toBeNull()
  })

  it('dayKey uses the local calendar day', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(makeEntry(parseSubmission(sub()), new Date(2026, 10, 29, 10), 'x').day).toBe('2026-11-29')
  })
})
