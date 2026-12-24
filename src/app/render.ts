import { ARENA, CORE, H, MINIMAP, SCORE, W } from '../engine/config'
import type { Game, GameEvent, Target, Threat } from '../engine/game'

export const COLORS = {
  bg: '#060a16',
  panel: '#0c1328',
  line: '#1d2a4d',
  text: '#e8eeff',
  dim: '#7e8bb0',
  cyan: '#38e8ff',
  magenta: '#ff3d8b',
  amber: '#ffb020',
  lime: '#7dff6a',
  blue: '#5b8cff',
}

interface Floater {
  x: number
  y: number
  text: string
  color: string
  age: number
}
interface Burst {
  x: number
  y: number
  color: string
  age: number
  reach: number
}

/** Short-lived visual effects. They live outside the game so the simulation stays pure. */
export class Fx {
  floaters: Floater[] = []
  bursts: Burst[] = []
  /** 0..1, red edge flash after a leak */
  alarm = 0

  onEvent(ev: GameEvent): void {
    switch (ev.type) {
      case 'hit':
        this.add(ev.x, ev.y, `+${ev.points}`, COLORS.cyan)
        break
      case 'intercept':
        this.add(ev.x, ev.y, `+${ev.points}`, COLORS.amber)
        break
      case 'decoy':
      case 'ally':
      case 'expire':
      case 'stray':
        this.add(ev.x, ev.y, `${ev.points}`, COLORS.magenta)
        break
      case 'leak':
        this.add(ev.x, ev.y - 30, `${ev.points}`, COLORS.magenta)
        this.alarm = 1
        break
      case 'threat':
        this.bursts.push({ x: ev.x, y: ev.y, color: COLORS.amber, age: 0, reach: 22 })
        break
      case 'end':
        break
    }
  }

  private add(x: number, y: number, text: string, color: string): void {
    this.floaters.push({ x, y, text, color, age: 0 })
    this.bursts.push({ x, y, color, age: 0, reach: 46 })
  }

  update(dtMs: number): void {
    for (const f of this.floaters) f.age += dtMs
    for (const b of this.bursts) b.age += dtMs
    this.floaters = this.floaters.filter((f) => f.age < 800)
    this.bursts = this.bursts.filter((b) => b.age < 420)
    this.alarm = Math.max(0, this.alarm - dtMs / 600)
  }

  clear(): void {
    this.floaters = []
    this.bursts = []
    this.alarm = 0
  }
}

export interface View {
  fx: Fx
  /** cursor in logical coordinates, or null when the pointer is outside the stage */
  cursor: { x: number; y: number } | null
  /** how strongly the game is dimmed (title screen and score screens draw over it) */
  dim: number
  nowMs: number
}

const font = (size: number, weight = 700): string =>
  `${weight} ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
const mono = (size: number): string => `700 ${size}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`

export function draw(ctx: CanvasRenderingContext2D, game: Game, view: View): void {
  ctx.clearRect(0, 0, W, H)
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, W, H)
  drawHud(ctx, game)
  drawArena(ctx, game, view)
  drawMinimap(ctx, game, view)
  drawSidePanel(ctx, game)
  drawFirstLabels(ctx, game)
  drawEffects(ctx, view)
  if (view.dim > 0) {
    ctx.fillStyle = `rgba(6,10,22,${view.dim})`
    ctx.fillRect(0, 0, W, H)
  }
  if (view.cursor) drawCursor(ctx, view.cursor.x, view.cursor.y)
}

function drawHud(ctx: CanvasRenderingContext2D, game: Game): void {
  ctx.fillStyle = COLORS.text
  ctx.font = font(26, 800)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('SPLIT FOCUS', 28, 40)

  // time bar
  const bx = 300
  const bw = 520
  const left = game.remainingMs / game.durationMs
  ctx.fillStyle = COLORS.line
  roundRect(ctx, bx, 32, bw, 16, 8)
  ctx.fill()
  ctx.fillStyle = left > 0.2 ? COLORS.cyan : COLORS.magenta
  roundRect(ctx, bx, 32, Math.max(0, bw * left), 16, 8)
  ctx.fill()
  ctx.fillStyle = COLORS.text
  ctx.font = mono(22)
  ctx.textAlign = 'left'
  ctx.fillText(`${Math.ceil(game.remainingMs / 1000)}s`, bx + bw + 16, 41)

  // score
  ctx.textAlign = 'right'
  ctx.font = mono(40)
  ctx.fillStyle = COLORS.text
  ctx.fillText(String(game.score), W - 28, 40)
  ctx.textAlign = 'left'
}

function drawArena(ctx: CanvasRenderingContext2D, game: Game, view: View): void {
  ctx.fillStyle = COLORS.panel
  roundRect(ctx, ARENA.x, ARENA.y, ARENA.w, ARENA.h, 14)
  ctx.fill()
  ctx.save()
  roundRect(ctx, ARENA.x, ARENA.y, ARENA.w, ARENA.h, 14)
  ctx.clip()
  ctx.strokeStyle = 'rgba(56,232,255,0.06)'
  ctx.lineWidth = 1
  for (let x = ARENA.x; x <= ARENA.x + ARENA.w; x += 43) line(ctx, x, ARENA.y, x, ARENA.y + ARENA.h)
  for (let y = ARENA.y; y <= ARENA.y + ARENA.h; y += 43) line(ctx, ARENA.x, y, ARENA.x + ARENA.w, y)
  for (const tg of game.targets) drawTarget(ctx, tg, game.t)
  ctx.restore()
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 2
  roundRect(ctx, ARENA.x, ARENA.y, ARENA.w, ARENA.h, 14)
  ctx.stroke()
  void view
}

function drawTarget(ctx: CanvasRenderingContext2D, tg: Target, t: number): void {
  const age = t - tg.spawnT
  const k = Math.min(1, age / tg.life) // 0 fresh .. 1 about to vanish
  const grow = Math.min(1, age / 120) // pop-in
  if (tg.kind === 'pop') {
    // shrinking ring: when it meets the disc the target is gone
    ctx.strokeStyle = COLORS.cyan
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(tg.x, tg.y, tg.r * (1 + 1.1 * (1 - k)) + 2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
    const g = ctx.createRadialGradient(tg.x - tg.r * 0.3, tg.y - tg.r * 0.3, 2, tg.x, tg.y, tg.r)
    g.addColorStop(0, '#d9fbff')
    g.addColorStop(1, k > 0.7 ? COLORS.lime : COLORS.cyan)
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(tg.x, tg.y, tg.r * grow, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = COLORS.bg
    ctx.beginPath()
    ctx.arc(tg.x, tg.y, tg.r * 0.28 * grow, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // decoy: a different SHAPE (diamond with a cross), not just a different colour
    const s = tg.r * 1.25 * grow
    ctx.fillStyle = COLORS.magenta
    ctx.beginPath()
    ctx.moveTo(tg.x, tg.y - s)
    ctx.lineTo(tg.x + s, tg.y)
    ctx.lineTo(tg.x, tg.y + s)
    ctx.lineTo(tg.x - s, tg.y)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = COLORS.bg
    ctx.lineWidth = 5
    const c = s * 0.42
    line(ctx, tg.x - c, tg.y - c, tg.x + c, tg.y + c)
    line(ctx, tg.x + c, tg.y - c, tg.x - c, tg.y + c)
  }
}

function drawMinimap(ctx: CanvasRenderingContext2D, game: Game, view: View): void {
  const m = MINIMAP
  ctx.fillStyle = COLORS.panel
  roundRect(ctx, m.x, m.y, m.w, m.h, 14)
  ctx.fill()
  ctx.save()
  roundRect(ctx, m.x, m.y, m.w, m.h, 14)
  ctx.clip()
  // lanes
  ctx.strokeStyle = 'rgba(91,140,255,0.16)'
  ctx.lineWidth = 14
  line(ctx, m.x, m.y, CORE.x, CORE.y)
  line(ctx, m.x + m.w, m.y, CORE.x, CORE.y)
  line(ctx, m.x, m.y + m.h, CORE.x, CORE.y)
  line(ctx, m.x + m.w, m.y + m.h, CORE.x, CORE.y)
  ctx.strokeStyle = 'rgba(91,140,255,0.1)'
  ctx.lineWidth = 2
  for (const r of [60, 110, 150]) {
    ctx.beginPath()
    ctx.arc(CORE.x, CORE.y, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  // core
  const pulse = 1 + 0.06 * Math.sin(view.nowMs / 260)
  hexagon(ctx, CORE.x, CORE.y, CORE.r * pulse)
  ctx.fillStyle = COLORS.cyan
  ctx.fill()
  ctx.fillStyle = COLORS.bg
  hexagon(ctx, CORE.x, CORE.y, CORE.r * 0.45)
  ctx.fill()
  // allies: round and blue
  for (const a of game.allies) {
    ctx.fillStyle = COLORS.blue
    ctx.beginPath()
    ctx.arc(a.x, a.y, 9, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#dbe6ff'
    ctx.lineWidth = 2
    ctx.stroke()
  }
  for (const th of game.threats) drawThreat(ctx, th, game.t)
  ctx.restore()
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 2
  roundRect(ctx, m.x, m.y, m.w, m.h, 14)
  ctx.stroke()
  ctx.fillStyle = COLORS.dim
  ctx.font = font(13, 700)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('MAP', m.x + 12, m.y + 16)
}

function drawThreat(ctx: CanvasRenderingContext2D, th: Threat, t: number): void {
  const left = 1 - (t - th.spawnT) / th.travel
  const alpha = th.visible ? 1 : 0.16
  ctx.globalAlpha = alpha * 0.55
  ctx.strokeStyle = COLORS.amber
  ctx.lineWidth = 2
  ctx.setLineDash([6, 8])
  line(ctx, th.x, th.y, CORE.x, CORE.y)
  ctx.setLineDash([])
  ctx.globalAlpha = alpha
  // threats are orange in every state and the only arrow on screen: it points where it is going
  arrow(ctx, th.x, th.y, Math.atan2(CORE.y - th.y, CORE.x - th.x), 16)
  if (left < 0.35) {
    // close to the core: an orange ring around it, never a change of colour or shape
    ctx.strokeStyle = COLORS.amber
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(th.x, th.y, 20 + 3 * Math.sin(t / 90), 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, s: number): void {
  const at = (a: number, d: number): [number, number] => [x + d * Math.cos(angle + a), y + d * Math.sin(angle + a)]
  ctx.fillStyle = COLORS.amber
  ctx.beginPath()
  ctx.moveTo(...at(0, s))
  ctx.lineTo(...at(2.45, s))
  ctx.lineTo(...at(Math.PI, s * 0.35))
  ctx.lineTo(...at(-2.45, s))
  ctx.closePath()
  ctx.fill()
}

function drawSidePanel(ctx: CanvasRenderingContext2D, game: Game): void {
  const x = MINIMAP.x
  const y = MINIMAP.y + MINIMAP.h + 18
  const w = MINIMAP.w
  ctx.fillStyle = COLORS.panel
  roundRect(ctx, x, y, w, ARENA.y + ARENA.h - y, 14)
  ctx.fill()
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 2
  roundRect(ctx, x, y, w, ARENA.y + ARENA.h - y, 14)
  ctx.stroke()

  // chain and multiplier
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = COLORS.dim
  ctx.font = font(13, 700)
  ctx.fillText('CHAIN', x + 18, y + 22)
  ctx.fillStyle = COLORS.text
  ctx.font = mono(34)
  ctx.fillText(String(game.chain), x + 18, y + 56)
  const step = SCORE.chainStep
  const into = game.chain % step
  const maxed = game.multiplier >= 1 + SCORE.chainMultStep * SCORE.chainMaxSteps
  for (let i = 0; i < step; i++) {
    ctx.fillStyle = maxed || i < into ? COLORS.lime : COLORS.line
    roundRect(ctx, x + 18 + i * 22, y + 78, 18, 8, 4)
    ctx.fill()
  }
  ctx.textAlign = 'right'
  ctx.fillStyle = game.multiplier > 1 ? COLORS.lime : COLORS.dim
  ctx.font = mono(46)
  ctx.fillText(`x${game.multiplier.toFixed(2)}`, x + w - 18, y + 52)

  // legend: the symbols the game uses, no tutorial text
  const ly = y + 118
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 1
  line(ctx, x + 18, ly - 12, x + w - 18, ly - 12)
  legend(ctx, x + 28, ly + 12, 'ring', 'Click')
  legend(ctx, x + 104, ly + 12, 'decoy', 'Skip')
  legend(ctx, x + 182, ly + 12, 'threat', 'Stop')
  legend(ctx, x + 256, ly + 12, 'ally', 'Friend')
}

function legend(ctx: CanvasRenderingContext2D, x: number, y: number, kind: 'ring' | 'decoy' | 'threat' | 'ally', label: string): void {
  if (kind === 'threat') {
    arrow(ctx, x, y, -Math.PI / 2, 12)
  } else if (kind === 'ally') {
    ctx.fillStyle = COLORS.blue
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#dbe6ff'
    ctx.lineWidth = 2
    ctx.stroke()
  } else if (kind === 'ring') {
    ctx.fillStyle = COLORS.cyan
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.fillStyle = COLORS.magenta
    ctx.beginPath()
    ctx.moveTo(x, y - 11)
    ctx.lineTo(x + 11, y)
    ctx.lineTo(x, y + 11)
    ctx.lineTo(x - 11, y)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = COLORS.bg
    ctx.lineWidth = 3
    line(ctx, x - 4, y - 4, x + 4, y + 4)
    line(ctx, x + 4, y - 4, x - 4, y + 4)
  }
  ctx.fillStyle = COLORS.dim
  ctx.font = font(15, 700)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x + 16, y)
}

function drawEffects(ctx: CanvasRenderingContext2D, view: View): void {
  for (const b of view.fx.bursts) {
    const k = b.age / 420
    ctx.strokeStyle = b.color
    ctx.globalAlpha = 1 - k
    ctx.lineWidth = 4 * (1 - k) + 1
    ctx.beginPath()
    ctx.arc(b.x, b.y, 10 + k * b.reach, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = mono(24)
  for (const f of view.fx.floaters) {
    const k = f.age / 800
    ctx.globalAlpha = 1 - k * k
    ctx.fillStyle = f.color
    ctx.fillText(f.text, f.x, f.y - 20 - k * 36)
  }
  ctx.globalAlpha = 1
  if (view.fx.alarm > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.95)
    g.addColorStop(0, 'rgba(255,61,139,0)')
    g.addColorStop(1, `rgba(255,61,139,${0.55 * view.fx.alarm})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }
}

/** Until the player has done each job once, the ring and the threat to act on say what to do with them. */
function drawFirstLabels(ctx: CanvasRenderingContext2D, game: Game): void {
  const ring = game.records.hits.length === 0 ? game.targets.find((tg) => tg.kind === 'pop') : undefined
  if (ring) {
    const below = ring.y + ring.r + 30 < ARENA.y + ARENA.h - 16
    tag(ctx, 'CLICK', ring.x, below ? ring.y + ring.r + 30 : ring.y - ring.r - 30, COLORS.cyan)
  }
  const th = game.records.intercepts.length === 0 ? game.threats[0] : undefined
  if (th) {
    const x = Math.min(MINIMAP.x + MINIMAP.w - 36, Math.max(MINIMAP.x + 36, th.x))
    tag(ctx, 'STOP', x, th.y < CORE.y ? th.y + 34 : th.y - 34, COLORS.amber)
  }
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
  ctx.font = font(20, 800)
  const w = ctx.measureText(text).width + 22
  ctx.fillStyle = color
  roundRect(ctx, x - w / 2, y - 15, w, 30, 9)
  ctx.fill()
  ctx.fillStyle = COLORS.bg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, y + 1)
}

function drawCursor(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 2.5
  ctx.shadowColor = 'rgba(0,0,0,0.8)'
  ctx.shadowBlur = 4
  ctx.beginPath()
  ctx.arc(x, y, 11, 0, Math.PI * 2)
  ctx.stroke()
  line(ctx, x - 19, y, x - 6, y)
  line(ctx, x + 6, y, x + 19, y)
  line(ctx, x, y - 19, x, y - 6)
  line(ctx, x, y + 6, x, y + 19)
  ctx.shadowBlur = 0
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

function hexagon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6
    const px = x + r * Math.cos(a)
    const py = y + r * Math.sin(a)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}
