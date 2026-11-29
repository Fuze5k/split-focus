// End-to-end run through the real entry points: the booth server, the built game in a real Chromium, a bot that plays
// with real mouse events, the second-monitor leaderboard, a server outage and the browser-only mode.
//   npm run build && node e2e/run.mjs            (add --full to also play one complete 90-second session)
// Screenshots go to e2e/out/ ; the curated ones are copied to docs/screenshots/.
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'e2e', 'out')
const shots = join(root, 'docs', 'screenshots')
mkdirSync(out, { recursive: true })
mkdirSync(shots, { recursive: true })
const FULL = process.argv.includes('--full')

let failures = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- servers --------------------------------------------------------------------------------------------------
const dataDir = mkdtempSync(join(tmpdir(), 'sf-e2e-'))
const PORT = 8123
function startBooth() {
  const p = spawn('node', ['server/server.ts', '--port', String(PORT), '--data', dataDir], { cwd: root, stdio: 'pipe' })
  p.stderr.on('data', (d) => process.stderr.write(d))
  return p
}
async function waitUp(url) {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not yet */
    }
    await sleep(100)
  }
  throw new Error(`${url} did not come up`)
}
let booth = startBooth()
await waitUp(`http://127.0.0.1:${PORT}/api/health`)
const BASE = `http://127.0.0.1:${PORT}`

const browser = await chromium.launch()
const errors = []
const watch = (page, label) => {
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`))
  page.on('console', (m) => {
    // a stopped server makes the browser log failed requests: expected in the outage step only
    if (m.type() === 'error' && !outage) errors.push(`${label}: ${m.text()}`)
  })
}
let outage = false

// ---- a player: real mouse events driven from the game state ---------------------------------------------------
async function play(page, { reaction = 480, mapLag = 1100, gap = 240, ctl = { paused: false } } = {}) {
  let lastClick = 0
  const t0 = Date.now()
  for (;;) {
    const s = await page.evaluate(() => {
      const f = window.__sf
      const g = f.game
      return {
        phase: f.flow.phase,
        t: g.t,
        targets: g.targets.map((x) => ({ id: x.id, kind: x.kind, x: x.x, y: x.y, spawnT: x.spawnT })),
        threats: g.threats.map((x) => ({ id: x.id, x: x.x, y: x.y, spawnT: x.spawnT })),
      }
    })
    if (s.phase === 'results') return
    if (s.phase === 'playing' && !ctl.paused && Date.now() - lastClick >= gap) {
      const jobs = [
        ...s.targets.filter((x) => x.kind === 'pop' && s.t - x.spawnT >= reaction).map((x) => ({ ...x, due: x.spawnT })),
        ...s.threats.filter((x) => s.t - x.spawnT >= mapLag).map((x) => ({ ...x, due: x.spawnT })),
      ].sort((a, b) => a.due - b.due)
      const job = jobs[0]
      if (job) {
        await page.mouse.click(job.x, job.y)
        lastClick = Date.now()
      }
    }
    if (Date.now() - t0 > 130_000) throw new Error('session never ended')
    await sleep(20)
  }
}

const fresh = async (context, url, { w = 1280, h = 720 } = {}) => {
  const page = await context.newPage()
  await page.setViewportSize({ width: w, height: h })
  watch(page, url)
  await page.goto(url)
  await page.waitForFunction(() => window.__sf)
  return page
}
const shot = (page, name, keep = false) =>
  page.screenshot({ path: join(out, `${name}.png`) }).then(() => {
    if (keep) copyFileSync(join(out, `${name}.png`), join(shots, `${name}.png`))
  })

// ---- 1. booth server: a complete run, start -> play -> score -> initials -> board ------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const board = await ctx.newPage()
  await board.setViewportSize({ width: 1920, height: 1080 })
  watch(board, 'board')
  await board.goto(`${BASE}/board.html`)
  await board.waitForSelector('#b-today li')
  check((await board.textContent('#b-mode')) === 'booth server', 'board page connects to the booth server')

  const game = await fresh(ctx, `${BASE}/?debug&duration=20&seed=7`)
  check((await game.evaluate(() => window.__sf.mode)) === 'server', 'game uses the booth server')
  await sleep(5000) // the title screen plays a demo behind the card
  await shot(game, '01-attract', true)
  check(await game.isVisible('#s-attract'), 'attract screen is shown first')
  check((await game.evaluate(() => window.__sf.demo.t)) > 2000, 'the attract demo is running by itself')

  await game.mouse.click(640, 360) // anywhere starts
  await game.waitForSelector('#s-countdown:not([hidden])')
  await shot(game, '02-countdown')
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  const ctl = { paused: false }
  const playing = play(game, { reaction: 700, mapLag: 1900, gap: 480, ctl })
  await sleep(10_500) // about half way: decoys and blinking threats are in
  ctl.paused = true // hold the clicks for a moment so several targets are on screen at once
  await sleep(1100)
  await shot(game, '03-gameplay', true)
  ctl.paused = false
  await playing
  await game.waitForSelector('#s-results:not([hidden])')
  await sleep(2100) // past the results lock
  await shot(game, '04-results', true)
  const tier = await game.textContent('#r-tier')
  const score = Number(await game.textContent('#r-score'))
  check(score > 0 && ['Spark', 'Ember', 'Blaze', 'Nova', 'Zenith'].includes(tier ?? ''), `score screen shows score ${score} and tier ${tier}`)
  check((await game.textContent('#r-acc')) !== '-', 'accuracy is shown')

  await game.click('#btn-save')
  await game.waitForSelector('#s-initials:not([hidden])')
  await game.keyboard.type('qxz')
  await shot(game, '05-initials', true)
  const letters = await game.$$eval('.picker .letter', (els) => els.map((e) => e.textContent).join(''))
  check(letters === 'QXZ', 'initials typed on the keyboard appear in the pickers')
  await game.keyboard.press('Enter')
  await game.waitForSelector('#s-saved:not([hidden])')
  await sleep(300)
  await shot(game, '06-saved', true)
  check((await game.textContent('#saved-board li.me')) === `QXZ${tier}${score}`.replace(/\s/g, ''), 'the saved screen highlights the new row')
  const api = await (await fetch(`${BASE}/api/scores`)).json()
  check(api.today.some((e) => e.initials === 'QXZ' && e.score === score), 'the score is stored by the booth server')
  await sleep(600)
  check((await board.$$eval('#b-today li', (els) => els.some((e) => e.textContent?.startsWith('QXZ')))) === true, 'the second-monitor board updated live, without a reload')
  await shot(board, '07-board-second-monitor', true)

  // clean reset: nothing from the last player is left on the next run
  await game.click('#btn-next')
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  const fresh0 = await game.evaluate(() => ({ score: window.__sf.game.score, chain: window.__sf.game.chain, t: window.__sf.game.t, targets: window.__sf.game.targets.length }))
  check(fresh0.score === 0 && fresh0.chain === 0 && fresh0.t < 500, 'the next player starts from a clean game (score 0, chain 0)')
  // abort path: switching away while playing returns the booth to the title screen
  await game.evaluate(() => window.__sf.flow.reset())
  await game.waitForSelector('#s-attract:not([hidden])')
  check(await game.isVisible('#s-attract'), 'operator reset returns to the title screen')

  // walk-away: after saving, the board screen returns to the title screen by itself
  await game.mouse.click(640, 360)
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  await game.evaluate(() => {
    const g = window.__sf.game
    g.advance(g.remainingMs + 50)
  })
  await game.waitForSelector('#s-results:not([hidden])')
  const t1 = Date.now()
  await game.waitForSelector('#s-attract:not([hidden])', { timeout: 30_000 })
  check(Date.now() - t1 > 15_000, `an abandoned score screen returns to the title screen by itself (${Math.round((Date.now() - t1) / 1000)} s)`)
  await ctx.close()
}

// ---- 2. server outage: the game keeps running and scores are delivered when the server is back -----------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const game = await fresh(ctx, `${BASE}/?debug&duration=8&seed=3`)
  await game.mouse.click(640, 360)
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  outage = true
  booth.kill()
  await play(game, { reaction: 400, mapLag: 900 })
  await sleep(2100)
  await game.click('#btn-save')
  await game.keyboard.type('out')
  await game.keyboard.press('Enter')
  await game.waitForSelector('#s-saved:not([hidden])')
  await sleep(300)
  await shot(game, '08-server-down')
  check(await game.isVisible('#notice'), 'with the server down, the player sees a notice and still gets to the board screen')
  check((await game.textContent('#saved-board li.me')) !== null, 'the queued score is shown on the board screen')
  booth = startBooth()
  await waitUp(`${BASE}/api/health`)
  outage = false
  await game.waitForFunction(async () => (await (await fetch('/api/scores')).json()).today.some((e) => e.initials === 'OUT'), null, { timeout: 25_000 })
  check(true, 'the queued score reached the server after it came back')
  await ctx.close()
}

// ---- 3. browser-only mode (static hosting, no server) ---------------------------------------------------------
{
  const preview = spawn('npx', ['vite', 'preview', '--port', '8124', '--strictPort'], { cwd: root, stdio: 'pipe' })
  await waitUp('http://localhost:8124/')
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const game = await fresh(ctx, 'http://localhost:8124/?debug&duration=8&seed=5')
  check((await game.evaluate(() => window.__sf.mode)) === 'local', 'without a server the game falls back to browser-only scores')
  const board = await ctx.newPage()
  watch(board, 'board-local')
  await board.goto('http://localhost:8124/board.html')
  await board.waitForSelector('#b-today li')
  check((await board.textContent('#b-mode')) === 'this browser only', 'board page reports browser-only mode')
  await game.mouse.click(640, 360)
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  await play(game, { reaction: 400, mapLag: 900 })
  await sleep(2100)
  await game.click('#btn-save')
  await game.keyboard.type('web')
  await game.keyboard.press('Enter')
  await game.waitForSelector('#s-saved:not([hidden])')
  await sleep(500)
  check((await board.$$eval('#b-today li', (els) => els.some((e) => e.textContent?.startsWith('WEB')))) === true, 'a second tab of the same browser shows the new score live')
  await ctx.close()
  preview.kill()
}

// ---- 4. one complete 90-second session with the default settings ----------------------------------------------
if (FULL) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const game = await fresh(ctx, `${BASE}/?debug`)
  await game.mouse.click(640, 360)
  await game.waitForFunction(() => window.__sf.flow.phase === 'playing')
  const t0 = Date.now()
  await play(game)
  const secs = (Date.now() - t0) / 1000
  const p = await game.evaluate(() => window.__sf.profile)
  check(secs > 88 && secs < 95, `a default session lasts 90 s (measured ${secs.toFixed(1)} s)`)
  check(p.score > 0, `full session scored ${p.score} (${p.tier}); split cost ${p.splitCostMs} ms`)
  await sleep(2100)
  await shot(game, '09-results-full-session', true)
  await ctx.close()
}

await browser.close()
booth.kill()
rmSync(dataDir, { recursive: true, force: true })
check(errors.length === 0, `no console or page errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
console.log(failures === 0 ? '\nE2E OK' : `\nE2E FAILED: ${failures} check(s)`)
process.exit(failures === 0 ? 0 : 1)
