import { DEFAULT_DURATION_MS, H, W } from '../engine/config'
import { Bot, SKILLS } from '../engine/bot'
import { Game } from '../engine/game'
import { buildProfile, insight, type Profile } from '../engine/profile'
import { buildSnapshot, cleanInitials, makeEntry, projectedPlace, type ScoreEntry, type Snapshot } from '../store/board.ts'
import { openStore, type BoardStore } from '../store/client.ts'
import { Sfx } from './audio'
import { renderBoard } from './boardView'
import { Flow, TIMING, type Phase } from './flow'
import { Fx, draw, type View } from './render'

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`missing #${id}`)
  return el as T
}

// ---- operator options in the URL: ?duration=20 (seconds)  ?seed=7  ?debug -----------------------------------------
const params = new URLSearchParams(location.search)
const durationMs = params.has('duration') ? Math.max(5, Number(params.get('duration'))) * 1000 : DEFAULT_DURATION_MS
const fixedSeed = params.has('seed') ? Number(params.get('seed')) : null
const randomSeed = (): number => fixedSeed ?? (Math.random() * 2 ** 32) >>> 0

const canvas = $<HTMLCanvasElement>('stage')
const ctx = canvas.getContext('2d')
if (!ctx) throw new Error('This browser has no 2D canvas')
const frame = $('frame')
const sfx = new Sfx()
sfx.muted = localStorage.getItem('split-focus.muted') === '1'
const fx = new Fx()
const view: View = { fx, cursor: null, dim: 0, nowMs: 0 }

// ---- canvas size: sharp on high-density screens, always 1280 x 720 logical ---------------------------------------
function fit(): void {
  const k = Math.min(window.innerWidth / W, window.innerHeight / H)
  frame.style.transform = `translate(-50%, -50%) scale(${k})`
  const dpr = Math.min(2, window.devicePixelRatio || 1) * Math.max(1, k)
  const px = Math.min(2, Math.max(1, dpr))
  canvas.width = Math.round(W * px)
  canvas.height = Math.round(H * px)
  ctx?.setTransform(px, 0, 0, px, 0, 0)
}
window.addEventListener('resize', fit)
fit()

// ---- state --------------------------------------------------------------------------------------------------------
let game = new Game(randomSeed(), durationMs)
let demo = newDemo()
let profile: Profile | null = null
let snapshot: Snapshot = { day: '', today: [], allTime: [], playsToday: 0 }
let store: BoardStore | null = null
const pending: ScoreEntry[] = [] // scores that could not reach the server yet
let initials = ['A', 'A', 'A']
let slot = 0
let ghost = { x: 640, y: 360 }

function newDemo(): { game: Game; bot: Bot } {
  const seed = (Math.random() * 2 ** 32) >>> 0
  return { game: new Game(seed, DEFAULT_DURATION_MS), bot: new Bot(SKILLS.regular, seed ^ 0xabcdef) }
}

const flow = new Flow((to, from) => onPhase(to, from))

function onPhase(to: Phase, from: Phase): void {
  for (const el of document.querySelectorAll<HTMLElement>('.screen')) el.hidden = el.dataset.phase !== to
  fx.clear()
  if (to === 'attract') {
    demo = newDemo()
    profile = null
    renderAttractBoard()
  } else if (to === 'countdown') {
    game = new Game(randomSeed(), durationMs)
    profile = null
    $('count').textContent = '3'
  } else if (to === 'results') {
    const g = game
    profile = buildProfile(g.score, g.bestChain, g.records)
    fillResults(profile)
  } else if (to === 'initials') {
    initials = ['A', 'A', 'A']
    slot = 0
    renderPickers()
  }
  void from
}

// ---- screens ------------------------------------------------------------------------------------------------------
function renderAttractBoard(): void {
  renderBoard($('attract-board'), snapshot.today, { size: 3 })
}

function fillResults(p: Profile): void {
  const tier = $('r-tier')
  tier.textContent = p.tier
  tier.dataset.tier = p.tier
  $('r-score').textContent = String(p.score)
  $('r-acc').textContent = p.accuracy === null ? '-' : `${Math.round(p.accuracy * 100)}%`
  $('r-react').textContent = p.reactionMs === null ? '-' : `${p.reactionMs} ms`
  $('r-aware').textContent = p.awareness === null ? '-' : `${Math.round(p.awareness * 100)}%`
  // 0 is a floor, not a reading: the rings hit with an enemy on the map were not slower than the others
  $('r-split').textContent = p.splitCostMs === null ? '-' : p.splitCostMs > 0 ? `+${p.splitCostMs} ms` : 'none'
  $('r-insight').textContent = insight(p)
  // a run without a single point has no place to brag about, even on an empty board
  const place = p.score > 0 ? projectedPlace(snapshot, p.score) : null
  const cutoff = p.score > 0 ? snapshot.today[snapshot.today.length - 1] : undefined
  $('r-place').textContent =
    place !== null
      ? `That is #${place} on today's board!`
      : cutoff
        ? `Today's top 10 starts at ${cutoff.score} points.`
        : ''
}

function renderPickers(): void {
  const host = $('pickers')
  host.replaceChildren()
  initials.forEach((ch, i) => {
    const col = document.createElement('div')
    col.className = `picker${i === slot ? ' active' : ''}`
    const up = button('arrow ghost', '▲', `Next letter, position ${i + 1}`, () => bump(i, 1))
    const letter = document.createElement('div')
    letter.className = 'letter'
    letter.textContent = ch
    letter.addEventListener('pointerdown', () => {
      slot = i
      renderPickers()
    })
    const down = button('arrow ghost', '▼', `Previous letter, position ${i + 1}`, () => bump(i, -1))
    col.append(up, letter, down)
    host.append(col)
  })
}

function button(cls: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls
  b.textContent = text
  b.setAttribute('aria-label', label)
  b.addEventListener('click', () => {
    flow.touch()
    onClick()
  })
  return b
}

function bump(i: number, dir: number): void {
  const code = (initials[i] ?? 'A').charCodeAt(0) - 65
  initials[i] = String.fromCharCode(65 + ((code + dir + 26) % 26))
  slot = i
  renderPickers()
}

function showNotice(text: string): void {
  const n = $('notice')
  n.textContent = text
  n.hidden = false
  window.setTimeout(() => (n.hidden = true), 6000)
}

async function save(): Promise<void> {
  if (!profile || flow.phase !== 'initials') return
  const sub = {
    initials: cleanInitials(initials.join('')),
    score: profile.score,
    tier: profile.tier,
    reactionMs: profile.reactionMs,
    awareness: profile.awareness,
    splitCostMs: profile.splitCostMs,
  }
  let entry: ScoreEntry
  try {
    const target = store ?? (await openStore())
    store = target
    await flushPending()
    const res = await target.submit(sub)
    entry = res.entry
    snapshot = res.snapshot
  } catch (err) {
    console.error('Saving the score failed:', err)
    showNotice('Leaderboard server not reachable: score kept on this screen, will retry')
    entry = makeEntry(sub, new Date(), `local-${Date.now()}`)
    pending.push(entry)
    // Show the board as it will look once the queue is delivered, from what we last saw plus the queued scores.
    const known = new Map([...snapshot.allTime, ...snapshot.today, ...pending].map((e) => [e.id, e]))
    snapshot = buildSnapshot([...known.values()], snapshot.day || entry.day)
  }
  if (flow.phase !== 'initials') return // the booth reset while we were saving
  showSaved(entry)
  flow.saved()
}

async function flushPending(): Promise<void> {
  if (!store) return
  while (pending.length > 0) {
    const e = pending[0]
    if (!e) break
    const { id: _id, day: _day, at: _at, ...sub } = e
    await store.submit(sub) // throws when the server is still down; the entry stays queued
    pending.shift()
  }
}

function showSaved(entry: ScoreEntry): void {
  const place = snapshot.today.findIndex((e) => e.id === entry.id)
  $('saved-title').textContent = place >= 0 ? `You are #${place + 1} today` : "Today's board"
  renderBoard($('saved-board'), snapshot.today, { meId: entry.id, padEmpty: true })
  const best = snapshot.allTime[0]
  $('saved-note').textContent = best ? `All-time best: ${best.initials} with ${best.score}` : ''
}

// ---- input --------------------------------------------------------------------------------------------------------
function toLogical(ev: PointerEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect()
  return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H }
}

canvas.addEventListener('pointermove', (ev) => {
  view.cursor = toLogical(ev)
})
canvas.addEventListener('pointerleave', () => (view.cursor = null))
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault())
canvas.addEventListener('pointerdown', (ev) => {
  sfx.unlock()
  const p = toLogical(ev)
  view.cursor = p
  if (flow.phase === 'attract') flow.start()
  else if (flow.phase === 'playing') game.pointerDown(p.x, p.y)
})
$('btn-start').addEventListener('click', () => {
  sfx.unlock()
  flow.start()
})
// The title card sits over the canvas: a click anywhere on the screen starts, as the button says.
$('s-attract').addEventListener('pointerdown', () => {
  sfx.unlock()
  flow.start()
})
$('btn-save').addEventListener('click', () => flow.proceed())
$('btn-skip').addEventListener('click', () => flow.reset())
$('btn-confirm').addEventListener('click', () => void save())
$('btn-cancel').addEventListener('click', () => flow.reset())
$('btn-next').addEventListener('click', () => flow.start())
$('btn-mute').addEventListener('click', () => toggleMute())

function toggleMute(): void {
  sfx.muted = !sfx.muted
  localStorage.setItem('split-focus.muted', sfx.muted ? '1' : '0')
  $('btn-mute').setAttribute('aria-pressed', String(sfx.muted))
}
$('btn-mute').setAttribute('aria-pressed', String(sfx.muted))

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'm' || ev.key === 'M') {
    if (flow.phase !== 'initials') return toggleMute()
  }
  if (flow.phase !== 'initials') {
    if (ev.key === 'Escape') flow.reset() // operator: abort the current run
    return
  }
  flow.touch()
  if (ev.key === 'Enter') return void save()
  if (ev.key === 'Escape') return flow.reset()
  if (ev.key === 'ArrowUp') bump(slot, 1)
  else if (ev.key === 'ArrowDown') bump(slot, -1)
  else if (ev.key === 'ArrowLeft') {
    slot = Math.max(0, slot - 1)
    renderPickers()
  } else if (ev.key === 'ArrowRight') {
    slot = Math.min(2, slot + 1)
    renderPickers()
  } else if (ev.key === 'Backspace') {
    initials[slot] = 'A'
    slot = Math.max(0, slot - 1)
    renderPickers()
  } else if (/^[a-zA-Z]$/.test(ev.key)) {
    initials[slot] = ev.key.toUpperCase()
    slot = Math.min(2, slot + 1)
    renderPickers()
  }
})

// A booth machine must never sit on a half-played game after someone switches tabs or the screen sleeps.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (flow.phase === 'playing' || flow.phase === 'countdown')) flow.reset()
})

// ---- main loop ----------------------------------------------------------------------------------------------------
let last = performance.now()

function frameLoop(now: number): void {
  const dt = Math.min(100, now - last)
  last = now
  view.nowMs = now
  flow.tick(dt)

  let shown: Game
  view.dim = 0.45
  if (flow.phase === 'playing') {
    shown = game
    view.dim = 0
    game.advance(dt)
    for (const ev of game.drainEvents()) {
      fx.onEvent(ev)
      sfx.play(ev, game.chain)
    }
    if (game.finished) flow.gameFinished()
  } else if (flow.phase === 'attract') {
    view.dim = 0 // the demo is the lesson: keep it in full light
    stepDemo(dt)
    shown = demo.game
    view.cursor = demo.bot.lastClick ? glide(demo.bot.lastClick, dt) : null
  } else if (flow.phase === 'countdown') {
    shown = game
    view.dim = 0.35
    const secs = Math.ceil(flow.remainingMs / 1000)
    const label = String(Math.max(1, secs))
    if ($('count').textContent !== label) {
      $('count').textContent = label
      sfx.beep(440)
    }
  } else {
    // results / initials / saved: show the finished game, dimmed behind the card
    shown = flow.phase === 'results' ? game : demo.game
    view.dim = 0.8
    if (shown === demo.game) stepDemo(dt)
    fx.update(dt)
  }
  if (flow.phase === 'playing' || flow.phase === 'attract') fx.update(dt)

  if (flow.phase === 'results') {
    ($('btn-save') as HTMLButtonElement).disabled = flow.locked
  }
  draw(ctx as CanvasRenderingContext2D, shown, view)
  requestAnimationFrame(frameLoop)
}

function stepDemo(dt: number): void {
  let left = dt
  while (left > 0 && !demo.game.finished) {
    const chunk = Math.min(10, left)
    demo.game.advance(chunk)
    demo.bot.act(demo.game)
    left -= chunk
  }
  for (const ev of demo.game.drainEvents()) fx.onEvent(ev)
  if (demo.game.finished) demo = newDemo()
}

function glide(to: { x: number; y: number }, dt: number): { x: number; y: number } {
  const k = 1 - Math.exp(-dt / 70)
  ghost = { x: ghost.x + (to.x - ghost.x) * k, y: ghost.y + (to.y - ghost.y) * k }
  return ghost
}

// ---- start --------------------------------------------------------------------------------------------------------
async function init(): Promise<void> {
  try {
    store = await openStore()
    snapshot = await store.load()
    store.subscribe((s) => {
      snapshot = s
      if (flow.phase === 'attract') renderAttractBoard()
    })
  } catch (err) {
    console.error('Leaderboard unavailable at start:', err)
    showNotice('Leaderboard unavailable: scores will be kept on this screen until it is back')
  }
  renderAttractBoard()
  // retry queued scores every 15 s while the server is down
  window.setInterval(() => void flushPending().catch(() => undefined), 15_000)
}

if (params.has('debug')) {
  Object.defineProperty(window, '__sf', {
    value: {
      flow,
      timing: TIMING,
      get game() {
        return game
      },
      get demo() {
        return demo.game
      },
      get profile() {
        return profile
      },
      get snapshot() {
        return snapshot
      },
      get mode() {
        return store?.mode ?? null
      },
    },
  })
}

void init()
renderAttractBoard()
requestAnimationFrame(frameLoop)
