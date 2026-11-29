import { renderBoard } from './boardView'
import { openStore } from '../store/client.ts'
import type { Snapshot } from '../store/board.ts'

// Second-monitor leaderboard: opens the same store as the game and redraws whenever a score is saved.

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`missing #${id}`)
  return el as T
}

let known = new Set<string>()
let first = true

function show(s: Snapshot): void {
  const fresh = new Set<string>()
  for (const e of [...s.today, ...s.allTime]) if (!known.has(e.id) && !first) fresh.add(e.id)
  known = new Set([...s.today, ...s.allTime].map((e) => e.id))
  first = false
  renderBoard($('b-today'), s.today, { padEmpty: true, freshIds: fresh })
  renderBoard($('b-all'), s.allTime, { padEmpty: true, freshIds: fresh })
  $('b-date').textContent = s.day
  $('b-plays').textContent = `${s.playsToday} ${s.playsToday === 1 ? 'game' : 'games'} today`
}

async function main(): Promise<void> {
  const store = await openStore()
  $('b-mode').textContent = store.mode === 'server' ? 'booth server' : 'this browser only'
  show(await store.load())
  store.subscribe(show)
  // the day changes at midnight without any score being saved: reload once a minute
  setInterval(() => void store.load().then(show).catch((e) => console.error('board refresh failed:', e)), 60_000)
}

main().catch((err) => {
  console.error(err)
  $('b-mode').textContent = 'leaderboard unavailable'
})
