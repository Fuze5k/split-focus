import {
  ALLY_COUNT,
  ARENA,
  BLINK_FROM,
  CORE,
  DECOY_FROM,
  DEFAULT_DURATION_MS,
  MAX_POPS,
  MAX_THREATS,
  MINIMAP,
  RAMP,
  SCORE,
  STEP_MS,
  THREAT_FIRST_MS,
  TOLERANCE,
  ramp,
} from './config'
import { Rng } from './rng'

export type TargetKind = 'pop' | 'decoy'

export interface Target {
  id: number
  kind: TargetKind
  x: number
  y: number
  r: number
  spawnT: number
  life: number
  /** a map threat was alive when this target appeared: its reaction time counts as "split" */
  busy: boolean
}

export interface Threat {
  id: number
  sx: number
  sy: number
  x: number
  y: number
  spawnT: number
  travel: number
  visible: boolean
}

export interface Ally {
  id: number
  x: number
  y: number
  vx: number
  vy: number
}

export type GameEvent =
  | { type: 'hit'; x: number; y: number; points: number }
  | { type: 'decoy'; x: number; y: number; points: number }
  | { type: 'stray'; x: number; y: number; points: number }
  | { type: 'expire'; x: number; y: number; points: number }
  | { type: 'intercept'; x: number; y: number; points: number }
  | { type: 'ally'; x: number; y: number; points: number }
  | { type: 'leak'; x: number; y: number; points: number }
  | { type: 'threat'; x: number; y: number }
  | { type: 'end' }

/** Raw facts of one session. Everything the score screen shows is computed from these (see profile.ts). */
export interface Records {
  hits: { reactionMs: number; busy: boolean; spawnT: number }[]
  strays: number
  expired: number
  decoyHits: number
  threatsSpawned: number
  intercepts: { remainingFraction: number }[]
  leaks: number
  allyClicks: number
}

const THREAT_RADIUS = 13
const ALLY_RADIUS = 10
const BLINK_PERIOD = 900
const BLINK_ON = 520

const inRect = (r: { x: number; y: number; w: number; h: number }, x: number, y: number): boolean =>
  x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h

export class Game {
  readonly durationMs: number
  t = 0
  score = 0
  chain = 0
  bestChain = 0
  finished = false
  targets: Target[] = []
  threats: Threat[] = []
  allies: Ally[] = []
  readonly records: Records = {
    hits: [],
    strays: 0,
    expired: 0,
    decoyHits: 0,
    threatsSpawned: 0,
    intercepts: [],
    leaks: 0,
    allyClicks: 0,
  }

  private events: GameEvent[] = []
  private rng: Rng
  private nextId = 1
  private nextPopT = 600
  private nextThreatT = THREAT_FIRST_MS
  private acc = 0

  constructor(seed: number, durationMs = DEFAULT_DURATION_MS) {
    if (!(durationMs > 0)) throw new Error(`duration must be positive, got ${durationMs}`)
    this.durationMs = durationMs
    this.rng = new Rng(seed)
    for (let i = 0; i < ALLY_COUNT; i++) this.allies.push(this.makeAlly())
  }

  get progress(): number {
    return Math.min(1, this.t / this.durationMs)
  }

  get multiplier(): number {
    return 1 + SCORE.chainMultStep * Math.min(Math.floor(this.chain / SCORE.chainStep), SCORE.chainMaxSteps)
  }

  get remainingMs(): number {
    return Math.max(0, this.durationMs - this.t)
  }

  drainEvents(): GameEvent[] {
    const out = this.events
    this.events = []
    return out
  }

  /** Advance the simulation by dtMs in fixed steps, so the same seed and the same clicks give the same session. */
  advance(dtMs: number): void {
    if (this.finished) return
    this.acc += dtMs
    while (this.acc >= STEP_MS && !this.finished) {
      this.acc -= STEP_MS
      this.step(STEP_MS)
    }
  }

  private step(dt: number): void {
    this.t = Math.min(this.durationMs, this.t + dt)
    this.moveAllies(dt)
    this.moveThreats()
    this.expireTargets()
    this.spawn()
    if (this.t >= this.durationMs) {
      this.finished = true
      this.events.push({ type: 'end' })
    }
  }

  private spawn(): void {
    const p = this.progress
    if (this.t >= this.nextPopT) {
      if (this.targets.length < MAX_POPS) {
        this.spawnTarget(p)
        this.nextPopT = this.t + ramp(RAMP.popInterval, p) * this.rng.range(0.8, 1.2)
      } else {
        this.nextPopT = this.t + 100
      }
    }
    if (this.t >= this.nextThreatT) {
      if (this.threats.length < MAX_THREATS) {
        this.spawnThreat(p)
        this.nextThreatT = this.t + ramp(RAMP.threatInterval, p) * this.rng.range(0.85, 1.15)
      } else {
        this.nextThreatT = this.t + 200
      }
    }
  }

  private spawnTarget(p: number): void {
    const r = ramp(RAMP.popRadius, p)
    const decoy = p >= DECOY_FROM && this.rng.next() < ramp(RAMP.decoyChance, p)
    for (let attempt = 0; attempt < 12; attempt++) {
      const x = this.rng.range(ARENA.x + r + 12, ARENA.x + ARENA.w - r - 12)
      const y = this.rng.range(ARENA.y + r + 12, ARENA.y + ARENA.h - r - 12)
      if (this.targets.some((o) => Math.hypot(o.x - x, o.y - y) < (o.r + r) * 1.4)) continue
      this.targets.push({
        id: this.nextId++,
        kind: decoy ? 'decoy' : 'pop',
        x,
        y,
        r,
        spawnT: this.t,
        life: ramp(RAMP.popLife, p) * (decoy ? 0.9 : 1),
        busy: this.threats.length > 0,
      })
      return
    }
  }

  private spawnThreat(p: number): void {
    const inset = 16
    let sx = 0
    let sy = 0
    for (let attempt = 0; attempt < 6; attempt++) {
      const side = Math.floor(this.rng.next() * 4)
      const u = this.rng.next()
      if (side === 0) [sx, sy] = [MINIMAP.x + inset + u * (MINIMAP.w - 2 * inset), MINIMAP.y + inset]
      else if (side === 1) [sx, sy] = [MINIMAP.x + MINIMAP.w - inset, MINIMAP.y + inset + u * (MINIMAP.h - 2 * inset)]
      else if (side === 2) [sx, sy] = [MINIMAP.x + inset + u * (MINIMAP.w - 2 * inset), MINIMAP.y + MINIMAP.h - inset]
      else [sx, sy] = [MINIMAP.x + inset, MINIMAP.y + inset + u * (MINIMAP.h - 2 * inset)]
      if (!this.threats.some((o) => Math.hypot(o.sx - sx, o.sy - sy) < 70)) break
    }
    this.threats.push({
      id: this.nextId++,
      sx,
      sy,
      x: sx,
      y: sy,
      spawnT: this.t,
      travel: ramp(RAMP.threatTravel, p),
      visible: true,
    })
    this.records.threatsSpawned++
    this.events.push({ type: 'threat', x: sx, y: sy })
  }

  private moveThreats(): void {
    const p = this.progress
    for (const th of [...this.threats]) {
      const f = (this.t - th.spawnT) / th.travel
      if (f >= 1) {
        this.threats = this.threats.filter((o) => o !== th)
        this.records.leaks++
        this.penalise(SCORE.leakPenalty)
        this.events.push({ type: 'leak', x: CORE.x, y: CORE.y, points: -SCORE.leakPenalty })
        continue
      }
      th.x = th.sx + (CORE.x - th.sx) * f
      th.y = th.sy + (CORE.y - th.sy) * f
      th.visible = p < BLINK_FROM || (this.t - th.spawnT) % BLINK_PERIOD < BLINK_ON
    }
  }

  private expireTargets(): void {
    for (const tg of [...this.targets]) {
      if (this.t - tg.spawnT < tg.life) continue
      this.targets = this.targets.filter((o) => o !== tg)
      if (tg.kind === 'pop') {
        this.records.expired++
        this.penalise(SCORE.expirePenalty)
        this.events.push({ type: 'expire', x: tg.x, y: tg.y, points: -SCORE.expirePenalty })
      }
    }
  }

  private moveAllies(dt: number): void {
    const s = dt / 1000
    for (const a of this.allies) {
      a.x += a.vx * s
      a.y += a.vy * s
      if (a.x < MINIMAP.x + 12 || a.x > MINIMAP.x + MINIMAP.w - 12) a.vx = -a.vx
      if (a.y < MINIMAP.y + 12 || a.y > MINIMAP.y + MINIMAP.h - 12) a.vy = -a.vy
      a.x = Math.min(MINIMAP.x + MINIMAP.w - 12, Math.max(MINIMAP.x + 12, a.x))
      a.y = Math.min(MINIMAP.y + MINIMAP.h - 12, Math.max(MINIMAP.y + 12, a.y))
    }
  }

  private makeAlly(): Ally {
    let x = 0
    let y = 0
    do {
      x = this.rng.range(MINIMAP.x + 20, MINIMAP.x + MINIMAP.w - 20)
      y = this.rng.range(MINIMAP.y + 20, MINIMAP.y + MINIMAP.h - 20)
    } while (Math.hypot(x - CORE.x, y - CORE.y) < 70)
    const ang = this.rng.range(0, Math.PI * 2)
    const sp = this.rng.range(10, 26)
    return { id: this.nextId++, x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp }
  }

  /** The player's click or tap, in logical canvas coordinates. */
  pointerDown(x: number, y: number): void {
    if (this.finished) return
    if (inRect(MINIMAP, x, y)) this.clickMap(x, y)
    else if (inRect(ARENA, x, y)) this.clickArena(x, y)
  }

  private clickArena(x: number, y: number): void {
    let best: Target | undefined
    let bestD = Infinity
    for (const tg of this.targets) {
      const d = Math.hypot(tg.x - x, tg.y - y)
      if (d <= tg.r + TOLERANCE.arena && d < bestD) {
        best = tg
        bestD = d
      }
    }
    if (!best) return this.stray(x, y)
    this.targets = this.targets.filter((o) => o !== best)
    if (best.kind === 'decoy') {
      this.records.decoyHits++
      this.penalise(SCORE.decoyPenalty)
      this.events.push({ type: 'decoy', x: best.x, y: best.y, points: -SCORE.decoyPenalty })
      return
    }
    const age = this.t - best.spawnT
    const fast = Math.max(0, 1 - age / best.life)
    const points = Math.round((SCORE.popBase + SCORE.popSpeedBonus * fast) * this.multiplier)
    this.records.hits.push({ reactionMs: age, busy: best.busy, spawnT: best.spawnT })
    this.reward(points)
    this.events.push({ type: 'hit', x: best.x, y: best.y, points })
  }

  private clickMap(x: number, y: number): void {
    let threat: Threat | undefined
    let bestD = Infinity
    for (const th of this.threats) {
      const d = Math.hypot(th.x - x, th.y - y)
      if (d <= THREAT_RADIUS + TOLERANCE.map && d < bestD) {
        threat = th
        bestD = d
      }
    }
    if (threat) {
      this.threats = this.threats.filter((o) => o !== threat)
      const remaining = Math.max(0, 1 - (this.t - threat.spawnT) / threat.travel)
      const points = Math.round((SCORE.interceptBase + SCORE.interceptEarlyBonus * remaining) * this.multiplier)
      this.records.intercepts.push({ remainingFraction: remaining })
      this.reward(points)
      this.events.push({ type: 'intercept', x: threat.x, y: threat.y, points })
      return
    }
    const ally = this.allies.find((a) => Math.hypot(a.x - x, a.y - y) <= ALLY_RADIUS + TOLERANCE.map)
    if (ally) {
      this.records.allyClicks++
      this.penalise(SCORE.allyPenalty)
      this.events.push({ type: 'ally', x: ally.x, y: ally.y, points: -SCORE.allyPenalty })
      return
    }
    this.stray(x, y)
  }

  private stray(x: number, y: number): void {
    this.records.strays++
    this.penalise(SCORE.strayPenalty)
    this.events.push({ type: 'stray', x, y, points: -SCORE.strayPenalty })
  }

  private reward(points: number): void {
    this.score += points
    this.chain++
    this.bestChain = Math.max(this.bestChain, this.chain)
  }

  /** A mistake costs points (never below zero) and breaks the chain. */
  private penalise(points: number): void {
    this.score = Math.max(0, this.score - points)
    this.chain = 0
  }
}
