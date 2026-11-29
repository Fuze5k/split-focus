import {
  buildSnapshot,
  dayKey,
  makeEntry,
  parseSubmission,
  type ScoreEntry,
  type Snapshot,
  type Submission,
} from './board.ts'

/**
 * Where scores live. Two interchangeable backends:
 *  - "server": the booth server (npm start) keeps one shared file, so the game screen and the second-monitor board
 *    always agree and the list survives a browser restart. Works on a local network without internet.
 *  - "local": no server (the hosted demo, or the server is down): scores stay in this browser, and an open board tab
 *    updates live through BroadcastChannel.
 */
export interface BoardStore {
  readonly mode: 'server' | 'local'
  load(): Promise<Snapshot>
  submit(sub: Submission): Promise<{ entry: ScoreEntry; snapshot: Snapshot }>
  subscribe(cb: (s: Snapshot) => void): () => void
}

const LOCAL_KEY = 'split-focus.scores.v1'
const CHANNEL = 'split-focus.board'

class ServerStore implements BoardStore {
  readonly mode = 'server' as const

  async load(): Promise<Snapshot> {
    const r = await fetch('/api/scores', { cache: 'no-store' })
    if (!r.ok) throw new Error(`leaderboard server answered ${r.status}`)
    return (await r.json()) as Snapshot
  }

  async submit(sub: Submission): Promise<{ entry: ScoreEntry; snapshot: Snapshot }> {
    const r = await fetch('/api/scores', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(sub),
    })
    if (!r.ok) throw new Error(`leaderboard server answered ${r.status}`)
    return (await r.json()) as { entry: ScoreEntry; snapshot: Snapshot }
  }

  subscribe(cb: (s: Snapshot) => void): () => void {
    // EventSource reconnects by itself when the server restarts.
    const es = new EventSource('/api/events')
    es.addEventListener('scores', (ev) => cb(JSON.parse((ev as MessageEvent<string>).data) as Snapshot))
    return () => es.close()
  }
}

class LocalStore implements BoardStore {
  readonly mode = 'local' as const
  private channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)

  private read(): ScoreEntry[] {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return []
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      console.error('Stored scores are not valid JSON:', err)
    }
    if (Array.isArray(parsed)) return parsed as ScoreEntry[]
    // A broken value must not freeze the booth: keep a copy for the operator and start a fresh list.
    console.error('Stored scores are unreadable, starting a new list')
    localStorage.setItem(`${LOCAL_KEY}.broken.${Date.now()}`, raw)
    localStorage.removeItem(LOCAL_KEY)
    return []
  }

  private snapshot(): Snapshot {
    return buildSnapshot(this.read(), dayKey(new Date()))
  }

  async load(): Promise<Snapshot> {
    return this.snapshot()
  }

  async submit(sub: Submission): Promise<{ entry: ScoreEntry; snapshot: Snapshot }> {
    const clean = parseSubmission(sub)
    const entry = makeEntry(clean, new Date(), crypto.randomUUID())
    localStorage.setItem(LOCAL_KEY, JSON.stringify([...this.read(), entry].slice(-5000)))
    const snapshot = this.snapshot()
    this.channel?.postMessage('changed')
    return { entry, snapshot }
  }

  subscribe(cb: (s: Snapshot) => void): () => void {
    cb(this.snapshot())
    const fire = (): void => cb(this.snapshot())
    this.channel?.addEventListener('message', fire)
    window.addEventListener('storage', fire) // fallback where BroadcastChannel is missing
    return () => {
      this.channel?.removeEventListener('message', fire)
      window.removeEventListener('storage', fire)
    }
  }
}

/** Picks the booth server when it answers, otherwise the browser-only store. */
export async function openStore(): Promise<BoardStore> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' })
    if (r.ok && (await r.json()).ok === true) return new ServerStore()
  } catch {
    /* no server: static hosting or the server is down */
  }
  return new LocalStore()
}
