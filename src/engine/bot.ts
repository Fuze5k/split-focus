import { Game } from './game'
import { Rng } from './rng'

/** A simulated player. Used by the tests (balance, soak) and by the attract-mode demo on the title screen. */
export interface BotSkill {
  /** ms between a target appearing and the bot aiming at it */
  reactionMs: number
  /** ms of extra delay before the bot notices a map threat */
  mapLagMs: number
  /** probability that a shot at a target misses */
  missRate: number
  /** ms the cursor needs to travel between two jobs */
  travelMs: number
  /** probability that the bot clicks a decoy or an ally by mistake */
  confuseRate: number
}

export const SKILLS: Record<'rookie' | 'novice' | 'regular' | 'pro', BotSkill> = {
  rookie: { reactionMs: 950, mapLagMs: 3400, missRate: 0.28, travelMs: 450, confuseRate: 0.2 },
  novice: { reactionMs: 750, mapLagMs: 2600, missRate: 0.28, travelMs: 380, confuseRate: 0.18 },
  regular: { reactionMs: 520, mapLagMs: 1500, missRate: 0.14, travelMs: 280, confuseRate: 0.08 },
  pro: { reactionMs: 330, mapLagMs: 700, missRate: 0.05, travelMs: 190, confuseRate: 0.02 },
}

export class Bot {
  private rng: Rng
  private busyUntil = 0
  /** where the bot clicked last, so the title screen can glide a ghost cursor there */
  lastClick: { x: number; y: number } | null = null
  private seen = new Map<number, number>() // target or threat id -> time the bot reacts to it

  constructor(
    private skill: BotSkill,
    seed: number,
  ) {
    this.rng = new Rng(seed)
  }

  /** Call once per simulation tick (after game.advance). Clicks at most once per tick. */
  act(game: Game): void {
    if (game.finished || game.t < this.busyUntil) return
    const s = this.skill
    type Job = { due: number; run: () => void }
    const jobs: Job[] = []

    for (const tg of game.targets) {
      const ready = this.readyAt(tg.id, tg.spawnT, s.reactionMs)
      if (game.t < ready) continue
      const wrongCall = tg.kind === 'decoy' && this.rng.next() >= s.confuseRate
      if (wrongCall) continue // recognised the decoy and ignores it
      jobs.push({
        due: tg.spawnT + tg.life,
        run: () => {
          const miss = this.rng.next() < s.missRate
          const off = miss ? tg.r + 14 : 0
          this.click(game, tg.x + off, tg.y)
        },
      })
    }
    for (const th of game.threats) {
      const ready = this.readyAt(th.id, th.spawnT, s.mapLagMs)
      if (game.t < ready) continue
      jobs.push({
        due: th.spawnT + th.travel,
        run: () => this.click(game, th.x, th.y),
      })
    }
    if (this.rng.next() < s.confuseRate / 20 && game.allies[0]) {
      const a = game.allies[0]
      jobs.push({ due: Infinity, run: () => this.click(game, a.x, a.y) })
    }
    const next = jobs.sort((a, b) => a.due - b.due)[0]
    if (!next) return
    next.run()
    this.busyUntil = game.t + s.travelMs * this.rng.range(0.7, 1.3)
  }

  private click(game: Game, x: number, y: number): void {
    this.lastClick = { x, y }
    game.pointerDown(x, y)
  }

  private readyAt(id: number, spawnT: number, delay: number): number {
    let at = this.seen.get(id)
    if (at === undefined) {
      at = spawnT + delay * this.rng.range(0.75, 1.25)
      this.seen.set(id, at)
    }
    return at
  }
}

/** Plays a whole session headless and returns the finished game. */
export function playBot(seed: number, skill: BotSkill, durationMs?: number): Game {
  const game = new Game(seed, durationMs)
  const bot = new Bot(skill, seed ^ 0x9e3779b9)
  while (!game.finished) {
    game.advance(10)
    bot.act(game)
  }
  return game
}
