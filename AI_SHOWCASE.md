# How AI and JetBrains tools were used

Split Focus was built in one working session by **Claude Code** (an AI coding agent running in the terminal), with the
human owner setting the goal and approving what went out. **WebStorm 2026.3** (JetBrains) was the IDE for the
project. Junie and JetBrains Air were **not** used for this entry; this file only claims what actually happened.

## What each tool did

| Tool | What it did in this project |
|---|---|
| Claude Code | Read the contest rules, compared three ideas, wrote all code, tests and docs, ran the build and the browser runs, looked at its own screenshots and fixed what looked wrong. |
| WebStorm 2026.3 | Project model (`.idea/`: source and test roots, excludes for build output), a committed inspection profile, and a full headless inspection pass (`inspect.sh`) over the whole project. |

## The workflow, step by step

1. **Pick the idea from the rules.** The agent re-read the official rules and the Category 3 page, listed the judging
   criteria and picked the idea that differs most from our other entry (a different category and a different kind of
   product), can be tested alone, and has one clear "why this matters" for the booth: attention switching.
2. **Engine first, with no UI.** The simulation is a pure class stepped in fixed 10 ms steps with a seeded random
   generator. That made it possible to test scoring rules deterministically and to write simulated players (bots)
   before any screen existed.
3. **Balance by simulation.** Four bot skill levels played 40 seeds each. The first version gave the weakest bot a
   median score of 0, which would have made a first-time visitor feel punished; the agent softened that bot and the
   rules, then set the tier thresholds from the bot results. When the target pace was later increased, the numbers
   were measured again and the thresholds moved. A test now fails if a better simulated player ever scores lower.
4. **Booth server and leaderboard.** Plain Node, one JSON file, live updates by server-sent events.
5. **Real-browser run, then look at the pictures.** A Playwright script plays full sessions with real mouse events.
   The agent read the screenshots itself and found problems that no test would catch: the whole layout was clipped in
   a small window (a centring bug), the title card hid the demo that is meant to teach the game, the saved-score
   card touched the top of the screen, a spawn effect spilled outside the map, and the arena looked empty at the
   pace of a perfect bot. Each was fixed and the run repeated.
6. **A test found a real bug.** The server test for an oversized request failed with "socket closed": the code
   destroyed the connection before answering. It now keeps draining the request and answers 413.
7. **WebStorm inspections.** See below.

## WebStorm inspection pass

`inspect.sh` ran WebStorm's inspections over the whole project with the committed profile (type validation, unused
symbols). First run: 35 findings. Real ones, fixed:

- two unused functions (`Rng.pick`, `placeToday`) removed,
- a `throw` inside a `try` that caught it again in the same function, in two places, rewritten as plain branches,
- a redundant initializer,
- a field that could be read-only,
- `vitest` 3.2.7 flagged as a vulnerable dependency: upgraded (with `vite`) to the current major versions and all
  tests re-run.

Left as they are, on purpose: CSS "unused selector" reports for classes that the code adds at run time, "no generic
font" on a rule that uses a CSS variable with a generic fallback, "HTTP links" for the local booth address,
`process` unresolved in a Node script, "duplicated selector" for a one-line DOM lookup helper, and the spelling
checker (British vs American spelling, "..."). One later run still reported an unused constant on a line that no
longer contains it (a stale index), which is not counted.

## What the tests and the run cover

39 unit and integration tests (about 1 second), plus `e2e/run.mjs`, which drives a real Chromium against the real
booth server: title demo, countdown, play, score screen, initials, board, second monitor updating live, clean reset,
walk-away timeout, a **server outage with later delivery of the queued score**, browser-only mode and (with `--full`)
a complete 90-second session.

## Honest limits

- The difficulty and tier thresholds were tuned on simulated players, not on real visitors.
- The AI session was not able to type into the IDE (the agent drives the terminal, not the editor), so the IDE part
  is the project model plus the inspection pass, not interactive editing.
