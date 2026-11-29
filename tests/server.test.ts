import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startServer } from '../server/server.ts'

type Running = Awaited<ReturnType<typeof startServer>>
let dir: string
let running: Running | null = null
let clock = new Date(2026, 10, 29, 12, 0)

const start = async (): Promise<string> => {
  running = await startServer({ port: 0, host: '127.0.0.1', dataDir: join(dir, 'data'), distDir: join(dir, 'dist'), now: () => clock })
  return `http://127.0.0.1:${running.port}`
}
const post = (base: string, body: unknown, path = '/api/scores') =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const good = (initials: string, score: number) => ({ initials, score, tier: 'Blaze', reactionMs: 500, awareness: 0.9, splitCostMs: 40 })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sf-'))
  mkdirSync(join(dir, 'dist'))
  writeFileSync(join(dir, 'dist', 'index.html'), '<h1>game</h1>')
  writeFileSync(join(dir, 'secret.txt'), 'do not serve')
  clock = new Date(2026, 10, 29, 12, 0)
})
afterEach(async () => {
  await running?.close()
  running = null
  rmSync(dir, { recursive: true, force: true })
})

describe('booth server', () => {
  it('stores scores, ranks them, and keeps them after a restart (power cut at the booth)', async () => {
    let base = await start()
    await post(base, good('AAA', 500))
    await post(base, good('BBB', 900))
    const res = await post(base, good('ccc', 700))
    expect(res.status).toBe(201)
    const snap = (await (await fetch(base + '/api/scores')).json()) as { today: { initials: string }[]; playsToday: number }
    expect(snap.today.map((e) => e.initials)).toEqual(['BBB', 'CCC', 'AAA'])
    expect(snap.playsToday).toBe(3)

    await running!.close()
    base = await start()
    const again = (await (await fetch(base + '/api/scores')).json()) as { today: unknown[] }
    expect(again.today).toHaveLength(3)
  })

  it('"today" rolls over at midnight but the all-time list keeps yesterday', async () => {
    const base = await start()
    await post(base, good('OLD', 5000))
    clock = new Date(2026, 10, 30, 9, 0)
    await post(base, good('NEW', 100))
    const snap = (await (await fetch(base + '/api/scores')).json()) as { today: { initials: string }[]; allTime: { initials: string }[] }
    expect(snap.today.map((e) => e.initials)).toEqual(['NEW'])
    expect(snap.allTime.map((e) => e.initials)).toEqual(['OLD', 'NEW'])
  })

  it('rejects bad input with 400 and does not store it: wrong types, huge scores, broken JSON, oversize bodies', async () => {
    const base = await start()
    for (const body of [{ ...good('AAA', 1), score: 1e9 }, { ...good('AAA', 1), tier: 'God' }, 'not json']) {
      expect((await post(base, body)).status).toBe(400)
    }
    expect((await post(base, JSON.stringify({ pad: 'x'.repeat(10_000) }))).status).toBe(413)
    const snap = (await (await fetch(base + '/api/scores')).json()) as { playsToday: number }
    expect(snap.playsToday).toBe(0)
  })

  it('pushes a live update to a listening leaderboard screen when a score is saved', async () => {
    const base = await start()
    const res = await fetch(base + '/api/events')
    const reader = res.body!.getReader()
    const dec = new TextDecoder()
    let text = ''
    const readUntil = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read()
        if (done) throw new Error('stream ended')
        text += dec.decode(value)
      }
    }
    await readUntil('"today":[]') // first message: current state
    await post(base, good('ZZZ', 4242))
    await readUntil('4242')
    await reader.cancel()
    expect(text).toContain('event: scores')
  })

  it('serves the built game, refuses paths outside dist, and clears the board from the booth machine', async () => {
    const base = await start()
    expect(await (await fetch(base + '/')).text()).toContain('<h1>game</h1>')
    expect((await fetch(base + '/missing.js')).status).toBe(404)
    // a raw request, because fetch would normalise the ".." away before sending it
    const { request } = await import('node:http')
    const status = await new Promise<number>((ok) => {
      request({ host: '127.0.0.1', port: running!.port, path: '/%2e%2e/secret.txt' }, (r) => ok(r.statusCode ?? 0)).end()
    })
    expect([403, 404]).toContain(status)
    await post(base, good('AAA', 1))
    expect((await post(base, {}, '/api/reset')).status).toBe(200)
    const snap = (await (await fetch(base + '/api/scores')).json()) as { playsToday: number }
    expect(snap.playsToday).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, 'data', 'scores.json'), 'utf8')).entries).toEqual([])
  })

  it('refuses to start on a file that is not a score file instead of overwriting it', async () => {
    mkdirSync(join(dir, 'data'))
    writeFileSync(join(dir, 'data', 'scores.json'), '{"hello":1}')
    await expect(start()).rejects.toThrow(/not a score file/)
  })
})
