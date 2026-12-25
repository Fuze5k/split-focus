# Split Focus

A 90-second booth game that measures one skill competitive players rarely train alone: **keeping your aim sharp while
you also watch the map.**

You play two games at once. In the arena, rings pop up and shrink: click them fast. On the map, enemy markers creep
toward your core: stop them before they arrive. Pink decoys and your own blue allies must be left alone. Every good
action builds a chain that raises the score multiplier; every mistake breaks it. When time is up you get a skill
profile, including your **split cost**: how many milliseconds slower your aim got while an enemy was on the map.

Built for the Cloud9 x JetBrains "Sky's The Limit" hackathon, **Category 3: Event Mini Game**. It is an original game
with no third-party game assets, names or art, and it uses no data from the hackathon's data feeds.

![Gameplay](docs/screenshots/03-gameplay.png)

| Title screen (plays a demo by itself) | Score screen | Second-monitor leaderboard |
|---|---|---|
| ![Title](docs/screenshots/01-attract.png) | ![Results](docs/screenshots/04-results.png) | ![Board](docs/screenshots/07-board-second-monitor.png) |

## Why it fits a booth

| Booth need | How the game meets it |
|---|---|
| Understood in seconds, no tutorial | Mouse only. The title screen plays a live demo in full view, and in a run the first ring and the first threat are labelled until you have handled one of each; the HUD legend shows the four symbols (click the ring, skip the pink diamond, stop the orange arrow, leave the blue friends alone). Decoys and threats differ by **shape**, not only colour. |
| Under 3 minutes | 90 seconds of play, 3 s countdown, then score and initials. A whole visit is about two minutes. |
| Resets cleanly between players | Every screen has a timeout back to the title screen, so a player who walks away never leaves it stuck. A new `Game` object is created for every run (nothing carries over); switching tabs or the screen sleeping aborts a half-played game. `Esc` resets from any screen. |
| Stays responsive in long use | Fixed-step simulation, capped number of live objects, no memory growth between runs. A test plays 300 sessions in a row; the end-to-end run plays complete sessions through a real browser. |
| Local live leaderboard, no Wi-Fi | `npm start` runs a tiny booth server (Node standard library only). Scores go into one JSON file, written atomically. The game screen and the board page on a second monitor update live through server-sent events. |
| A useful gamer skill | Attention switching between a mechanical task and a map: the split cost on the score screen is measured from your own run. |
| Survives the unexpected | Server down: the player still sees their board screen and the score is delivered later. No server at all (hosted demo): scores stay in the browser, and a board tab updates live. |

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run booth          # build, then serve game + leaderboard on http://127.0.0.1:8080
```

Game: `http://127.0.0.1:8080/` · second monitor: `http://127.0.0.1:8080/board.html`

To show the board on another computer on the same local network (no internet needed):

```bash
node server/server.ts --host 0.0.0.0 --port 8080
```

then open `http://<booth-machine-ip>:8080/board.html` there. Clearing the board is only accepted from the booth
machine itself:

```bash
npm run board:reset
```

Development: `npm run dev` (hot reload; scores then stay in the browser, no server needed).

Operator options (URL query): `?duration=30` shortens a session (seconds, default 90), `?seed=7` replays the same
sequence of targets, `?debug` exposes `window.__sf` for tests. Keys: `M` mutes, `Esc` aborts the current run.

## How scoring works

| Event | Points |
|---|---|
| Ring hit | 100, plus up to 100 for hitting it early |
| Map threat stopped | 200, plus up to 200 for stopping it far from the core |
| Decoy clicked | -150 |
| Ally clicked on the map | -100 |
| Threat reaches the core | -200 |
| Ring expires | -50 |
| Click on nothing | -20 |

Gains are multiplied by the chain: +0.25 for every 4 good actions in a row, up to x3.00. Any penalty breaks the chain.
The score never goes below zero. Difficulty ramps up over the 90 seconds: rings get smaller, faster and more frequent,
decoys appear after about 13 seconds, and from the half-way point map threats blink and are easy to lose.

**Split cost** = how much longer a ring took to hit when a threat was on the map as it appeared, compared with rings
that appeared within 10 seconds of it on a clear map (so both had about the same size and lifetime). It is the median
of those differences, and it is shown only when there are at least 8 of them and they point clearly to a cost or to a
small one; otherwise the screen shows a dash. When those rings were not slower at all, the screen says "none" rather
than 0 ms. It is a within-run indicator, not a lab measurement, and it only knows about the rings you did hit.

Tiers (Spark, Ember, Blaze, Nova, Zenith) were set against simulated players of four skill levels (see Tests).
They have **not** been calibrated on real players yet: a booth operator can change the thresholds in
`src/engine/profile.ts` after the first day.

## Tests

```bash
npm test                 # 41 unit and integration tests (about 1 s)
npm run build            # type-check and production build
node e2e/run.mjs         # real browser, real server, real mouse events; add --full for a complete 90 s session
```

- `tests/engine.test.ts`: scoring rules, chain, penalties, determinism, a balance guard (better simulated players must
  always score higher), a 300-session soak, split-cost rules.
- `tests/board.test.ts`: initials, input validation, ranking, ties, today vs all-time, projected place.
- `tests/flow.test.ts`: the booth state machine: timeouts, the score-screen lock, reset from every screen.
- `tests/server.test.ts`: the booth server over real HTTP: persistence across a restart, midnight roll-over, bad and
  oversized input, live updates, path traversal, reset, refusing to overwrite a foreign file.
- `e2e/run.mjs`: a bot plays complete sessions with real mouse events: title demo, countdown, play, score screen,
  initials, board, second-monitor live update, clean reset, walk-away timeout, **server outage and recovery**,
  browser-only mode, and (with `--full`) a full-length session. It fails on any console error. The screenshots in
  `docs/screenshots/` come from this run.

## Layout

```
src/engine/   pure game logic: config, seeded RNG, Game (simulation), profile (stats, tiers), bot (test players)
src/store/    leaderboard rules (shared by server and browser) and the two storage back ends
src/app/      canvas renderer, sound (WebAudio, no files), booth flow state machine, screens, board page
server/       booth server (node:http, no dependencies)
tests/ e2e/   unit/integration tests and the real-browser run
```

The simulation has no DOM and no clock of its own: it is stepped in fixed 10 ms steps with a seeded random generator,
so the same seed and the same clicks always give the same session. That is what makes the game testable and the
balance checkable.

## Built with

Written with Claude Code, with WebStorm (JetBrains) for the IDE side: project model and a headless inspection pass.
See [AI_SHOWCASE.md](AI_SHOWCASE.md) for what each tool did and [METHODOLOGY.md](METHODOLOGY.md) for the design
reasoning. The `.idea/` folder is committed as evidence.

## Licence

MIT, see [LICENSE](LICENSE).
