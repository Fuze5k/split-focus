import { describe, expect, it } from 'vitest'
import { Bot, SKILLS, playBot } from '../src/engine/bot'
import { CORE, MAX_POPS, MAX_THREATS, MINIMAP, SCORE } from '../src/engine/config'
import { Game } from '../src/engine/game'
import { buildProfile, insight, tierFor, MIN_SPLIT_SAMPLES, TIERS } from '../src/engine/profile'

/** Advance in 10 ms steps until the condition holds (or fail loudly). */
function until(game: Game, cond: () => boolean, limitMs = 30_000): void {
  for (let spent = 0; !cond(); spent += 10) {
    if (spent > limitMs) throw new Error('condition never became true')
    game.advance(10)
  }
}

describe('scoring rules', () => {
  it('a fast hit scores base + speed bonus, and the chain multiplier kicks in every 4 good actions', () => {
    const g = new Game(1)
    const points: number[] = []
    for (let i = 0; i < 9; i++) {
      until(g, () => g.targets.some((t) => t.kind === 'pop'))
      const t = g.targets.find((x) => x.kind === 'pop')!
      g.pointerDown(t.x, t.y)
      points.push(g.drainEvents().filter((e) => e.type === 'hit').map((e) => (e as { points: number }).points)[0] ?? -1)
    }
    // first four hits are x1.00, the next four x1.25, the ninth x1.50; all landed right after the spawn
    const full = SCORE.popBase + SCORE.popSpeedBonus
    for (const [i, p] of points.entries()) {
      const mult = 1 + SCORE.chainMultStep * Math.floor(i / SCORE.chainStep)
      expect(p).toBeGreaterThan(SCORE.popBase * mult)
      expect(p).toBeLessThanOrEqual(Math.round(full * mult))
    }
    expect(g.chain).toBe(9)
    expect(g.multiplier).toBe(1.5)
  })

  it('a decoy, a stray click, an expired target and an ally click each cost points and break the chain; score never goes below 0', () => {
    const g = new Game(2)
    until(g, () => g.targets.length > 0)
    const t = g.targets[0]!
    g.pointerDown(t.x, t.y)
    expect(g.chain).toBe(1)
    g.pointerDown(30, 110) // empty arena corner: stray
    expect(g.chain).toBe(0)
    expect(g.records.strays).toBe(1)
    expect(g.score).toBeGreaterThanOrEqual(0)
    const a = g.allies[0]!
    until(g, () => true)
    g.pointerDown(a.x, a.y)
    expect(g.records.allyClicks).toBe(1)
    for (let i = 0; i < 20; i++) g.pointerDown(30, 110)
    expect(g.score).toBe(0)
  })

  it('a decoy hit costs the decoy penalty and is not counted as a target hit', () => {
    const g = new Game(3)
    until(g, () => g.targets.some((t) => t.kind === 'decoy'), 60_000)
    const before = g.score
    const hitsBefore = g.records.hits.length
    const d = g.targets.find((t) => t.kind === 'decoy')!
    g.pointerDown(d.x, d.y)
    expect(g.records.decoyHits).toBe(1)
    expect(g.records.hits.length).toBe(hitsBefore)
    expect(g.score).toBe(Math.max(0, before - SCORE.decoyPenalty))
  })

  it('a threat that reaches the core leaks (penalty, chain broken); one clicked in time is intercepted for more points the earlier it is stopped', () => {
    const g = new Game(4)
    until(g, () => g.threats.length > 0)
    const early = g.threats[0]!
    g.pointerDown(early.x, early.y)
    expect(g.records.intercepts).toHaveLength(1)
    const earlyPts = g.drainEvents().find((e) => e.type === 'intercept') as { points: number }
    expect(earlyPts.points).toBeGreaterThan(SCORE.interceptBase)

    until(g, () => g.threats.length > 0)
    const late = g.threats[0]!
    // wait until it is almost at the core, then stop it
    until(g, () => (g.t - late.spawnT) / late.travel > 0.9)
    g.pointerDown(late.x, late.y)
    const latePts = g.drainEvents().find((e) => e.type === 'intercept') as { points: number }
    expect(latePts.points).toBeLessThan(earlyPts.points)

    until(g, () => g.threats.length > 0)
    g.chain = 5
    until(g, () => g.records.leaks === 1)
    expect(g.chain).toBe(0)
    const leak = g.drainEvents().find((e) => e.type === 'leak')
    expect(leak).toMatchObject({ x: CORE.x, y: CORE.y })
  })

  it('clicks outside the arena and the map are ignored, and nothing is accepted after the session ends', () => {
    const g = new Game(5, 3000)
    g.pointerDown(5, 5)
    expect(g.records.strays).toBe(0)
    until(g, () => g.finished)
    expect(g.t).toBe(3000)
    const s = g.score
    g.pointerDown(MINIMAP.x + 20, MINIMAP.y + 20)
    g.advance(5000)
    expect(g.score).toBe(s)
    expect(g.t).toBe(3000)
    expect(g.drainEvents().filter((e) => e.type === 'end')).toHaveLength(1)
  })

  it('rejects a non-positive duration', () => {
    expect(() => new Game(1, 0)).toThrow(/duration/)
  })
})

describe('determinism and balance', () => {
  it('the same seed and the same player give exactly the same session', () => {
    const a = playBot(11, SKILLS.regular)
    const b = playBot(11, SKILLS.regular)
    expect(a.score).toBe(b.score)
    expect(a.records).toEqual(b.records)
  })

  it('better players always score better: rookie < novice < regular < pro, over 12 seeds each', () => {
    const median = (skill: keyof typeof SKILLS): number => {
      const s = Array.from({ length: 12 }, (_, i) => playBot(100 + i, SKILLS[skill]).score).sort((x, y) => x - y)
      return s[6]!
    }
    const m = { rookie: median('rookie'), novice: median('novice'), regular: median('regular'), pro: median('pro') }
    expect(m.rookie).toBeLessThan(m.novice)
    expect(m.novice).toBeLessThan(m.regular)
    expect(m.regular).toBeLessThan(m.pro)
    // the tier ladder spreads these players out instead of putting everyone in one tier
    expect(tierFor(m.rookie)).not.toBe(tierFor(m.pro))
    expect(tierFor(m.pro)).toBe('Zenith')
  })

  it('booth soak: 300 sessions of mixed players finish, stay within the caps and always produce a valid profile', () => {
    const skills = Object.values(SKILLS)
    for (let i = 0; i < 300; i++) {
      const game = new Game(5000 + i, 30_000)
      const bot = new Bot(skills[i % skills.length]!, i)
      while (!game.finished) {
        game.advance(10)
        bot.act(game)
        if (game.targets.length > MAX_POPS || game.threats.length > MAX_THREATS) throw new Error('cap exceeded')
      }
      const p = buildProfile(game.score, game.bestChain, game.records)
      expect(Number.isInteger(p.score)).toBe(true)
      expect(p.score).toBeGreaterThanOrEqual(0)
      if (p.accuracy !== null) expect(p.accuracy).toBeLessThanOrEqual(1)
      if (p.awareness !== null) expect(p.awareness).toBeLessThanOrEqual(1)
    }
  })
})

describe('profile', () => {
  const rec = (busy: number[], idle: number[]) => ({
    hits: [
      ...busy.map((reactionMs, i) => ({ reactionMs, busy: true, spawnT: 1000 * i })),
      ...idle.map((reactionMs, i) => ({ reactionMs, busy: false, spawnT: 1000 * i + 500 })),
    ],
    strays: 0,
    expired: 0,
    decoyHits: 0,
    threatsSpawned: 4,
    intercepts: [{ remainingFraction: 0.5 }, { remainingFraction: 0.5 }, { remainingFraction: 0.5 }],
    leaks: 1,
    allyClicks: 0,
  })

  it('split cost compares rings that appeared close together, with and without a threat', () => {
    const many = Array(MIN_SPLIT_SAMPLES).fill(0)
    const p = buildProfile(5000, 3, rec(many.map(() => 700), many.map(() => 540)))
    expect(p.splitCostMs).toBe(160)
    expect(insight(p)).toContain('160 ms')
  })

  it('split cost is withheld on too few samples, and when the run is too noisy to tell', () => {
    const many = Array(MIN_SPLIT_SAMPLES).fill(0)
    expect(buildProfile(5000, 3, rec([700, 700], many.map(() => 540))).splitCostMs).toBeNull()
    const noisy = buildProfile(5000, 3, rec([200, 900, 250, 850, 300, 800, 350, 750], many.map(() => 540)))
    expect(noisy.splitCostMs).toBeNull()
    expect(insight(noisy)).not.toContain('split')
  })

  it('harder rings late in the run do not read as a negative split cost', () => {
    // every ring is hit at 40% of its life: threats come late, when lives are short, and there is no real cost
    const hits = Array.from({ length: 80 }, (_, i) => {
      const spawnT = i * 1100
      return { spawnT, reactionMs: Math.round((1800 - (950 * spawnT) / 90_000) * 0.4), busy: i % 2 === 0 && i > 20 }
    })
    const cost = buildProfile(5000, 3, { ...rec([], []), hits }).splitCostMs
    expect(cost).not.toBeNull()
    expect(cost).toBeLessThanOrEqual(10)
  })

  it('awareness ignores threats still travelling when the clock ran out', () => {
    const p = buildProfile(100, 1, rec([], [500]))
    expect(p.awareness).toBe(3 / 4) // 3 stopped, 1 leaked; a 5th, unresolved threat would not change it
    expect(p.accuracy).toBe(1)
  })

  it('tier boundaries are inclusive at the bottom of each tier', () => {
    for (const [i, t] of TIERS.entries()) {
      expect(tierFor(t.min)).toBe(t.name)
      if (i > 0) expect(tierFor(t.min - 1)).toBe(TIERS[i - 1]!.name)
    }
  })
})
