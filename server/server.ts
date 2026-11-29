// Booth server: serves the built game and keeps the leaderboard in a JSON file. Plain node:http, no dependencies,
// no internet needed. Run with Node 22.18+ (it strips the TypeScript types itself).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  ValidationError,
  buildSnapshot,
  dayKey,
  makeEntry,
  parseSubmission,
  type ScoreEntry,
  type Snapshot,
} from '../src/store/board.ts'

export interface ServerOptions {
  port: number
  host: string
  dataDir: string
  distDir: string
  /** injectable clock, for tests */
  now?: () => Date
}

class BodyTooLarge extends ValidationError {}

const MAX_BODY = 4096
const MAX_ENTRIES = 20_000
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

class ScoreFile {
  entries: ScoreEntry[] = []
  private readonly file: string

  constructor(file: string) {
    this.file = file
    if (existsSync(file)) {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { entries?: unknown }).entries))
        throw new Error(`${file} is not a score file; move it away or run "npm run board:reset"`)
      this.entries = (parsed as { entries: ScoreEntry[] }).entries
    }
  }

  save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, entries: this.entries }))
    renameSync(tmp, this.file) // a power cut leaves the old file, never half a file
  }
}

const isLoopback = (addr: string | undefined): boolean =>
  addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'

export function startServer(
  opts: ServerOptions,
): Promise<{ server: Server; port: number; close: () => Promise<void> }> {
  const clock = opts.now ?? (() => new Date())
  const file = new ScoreFile(join(opts.dataDir, 'scores.json'))
  const listeners = new Set<ServerResponse>()
  const dist = resolve(opts.distDir)

  const snapshot = (): Snapshot => buildSnapshot(file.entries, dayKey(clock()))
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  const broadcast = (): void => {
    const data = `event: scores\ndata: ${JSON.stringify(snapshot())}\n\n`
    for (const l of listeners) l.write(data)
  }

  const readBody = (req: IncomingMessage): Promise<unknown> =>
    new Promise((ok, fail) => {
      let size = 0
      let tooBig = false
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => {
        size += c.length
        if (tooBig) return // keep draining so the client can still read our answer
        if (size > MAX_BODY) {
          tooBig = true
          chunks.length = 0
          fail(new BodyTooLarge('body too large'))
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        if (tooBig) return
        try {
          ok(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          fail(new ValidationError('body is not valid JSON'))
        }
      })
      req.on('error', fail)
    })

  const serveStatic = (urlPath: string, res: ServerResponse): void => {
    const rel = normalize(decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath))
    const full = join(dist, rel)
    if (full !== dist && !full.startsWith(dist + sep)) return json(res, 403, { error: 'forbidden' })
    if (!existsSync(full) || !statSync(full).isFile()) return json(res, 404, { error: 'not found' })
    res.writeHead(200, { 'content-type': MIME[extname(full)] ?? 'application/octet-stream' })
    createReadStream(full).pipe(res)
  }

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://booth')
    try {
      if (url.pathname === '/api/health') return json(res, 200, { ok: true, day: dayKey(clock()) })
      if (url.pathname === '/api/scores' && req.method === 'GET') return json(res, 200, snapshot())
      if (url.pathname === '/api/scores' && req.method === 'POST') {
        const sub = parseSubmission(await readBody(req))
        const entry = makeEntry(sub, clock(), randomUUID())
        file.entries.push(entry)
        if (file.entries.length > MAX_ENTRIES) file.entries.splice(0, file.entries.length - MAX_ENTRIES)
        file.save()
        broadcast()
        return json(res, 201, { entry, snapshot: snapshot() })
      }
      if (url.pathname === '/api/reset' && req.method === 'POST') {
        if (!isLoopback(req.socket.remoteAddress))
          return json(res, 403, { error: 'reset is only allowed from the booth machine' })
        file.entries = []
        file.save()
        broadcast()
        return json(res, 200, snapshot())
      }
      if (url.pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
        res.write(`event: scores\ndata: ${JSON.stringify(snapshot())}\n\n`)
        listeners.add(res)
        const ping = setInterval(() => res.write(': keep-alive\n\n'), 15_000)
        req.on('close', () => {
          clearInterval(ping)
          listeners.delete(res)
        })
        return
      }
      if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'unknown endpoint' })
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      serveStatic(url.pathname, res)
    } catch (err) {
      if (err instanceof BodyTooLarge) return json(res, 413, { error: err.message })
      if (err instanceof ValidationError) return json(res, 400, { error: err.message })
      console.error('request failed:', err)
      json(res, 500, { error: 'internal error' })
    }
  }

  const server = createServer((req, res) => void handler(req, res))
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(opts.port, opts.host, () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : opts.port
      ok({
        server,
        port,
        close: () =>
          new Promise<void>((done) => {
            for (const l of listeners) l.end()
            server.closeAllConnections()
            server.close(() => done())
          }),
      })
    })
  })
}

// ---- command line -------------------------------------------------------------------------------------------

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  const v = i >= 0 ? process.argv[i + 1] : undefined
  return v ?? fallback
}

async function main(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const port = Number(arg('port', '8080'))
  const host = arg('host', '127.0.0.1')
  const dataDir = resolve(arg('data', join(root, 'data')))
  if (process.argv.includes('--reset')) {
    // Ask a running server first (it holds the list in memory); otherwise delete the file.
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/reset`, { method: 'POST' })
      if (r.ok) return void console.log('Leaderboard cleared on the running server.')
    } catch {
      /* no server running */
    }
    rmSync(join(dataDir, 'scores.json'), { force: true })
    return void console.log('Leaderboard file removed.')
  }
  const distDir = resolve(arg('dist', join(root, 'dist')))
  if (!existsSync(join(distDir, 'index.html'))) {
    console.error(`No build found in ${distDir}. Run "npm run build" first (or use "npm run booth").`)
    process.exit(1)
  }
  const { port: bound } = await startServer({ port, host, dataDir, distDir })
  const shown = host === '0.0.0.0' ? 'this-machine-ip' : host
  console.log('Split Focus booth server')
  console.log(`  game        http://${shown}:${bound}/`)
  console.log(`  leaderboard http://${shown}:${bound}/board.html   (open on the second monitor)`)
  console.log(`  scores file ${join(dataDir, 'scores.json')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
