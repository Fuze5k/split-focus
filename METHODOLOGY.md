# Methodology

## The problem for a booth

A booth game has two jobs: pull people in and keep a line moving. That means a stranger must understand it without
a tutorial, finish in about two minutes, and the machine must run all day without staff touching it. Most aim
trainers satisfy the first two and measure only one thing, raw aim.

## The idea: train what aim trainers skip

In a real match nobody gets to stare at the crosshair. Players have to keep a mechanical task going and still notice
what the minimap shows. Split Focus puts both on one screen: an arena task and a map task compete for the same
cursor. The mouse has to travel between them, so the cost of switching attention shows up directly in the numbers.

The score screen reports four things taken from the run itself: accuracy, median reaction, share of map threats
stopped, and the **split cost** (reaction with a threat live against reaction with a clear map, on rings of about the
same difficulty). One sentence picks the
weakest area and tells the player what to work on. A player leaves with something to improve, not only a number.

## Design decisions and why

- **Two tasks, one cursor.** The map is far from the arena on purpose: attention has to move, not just the eyes.
- **Decoys by shape.** Pink diamonds and blue allies must be skipped. Colour is never the only cue (colour-blind
  visitors), and wrongly clicking costs points, so the player must discriminate, not just spam.
- **Chain multiplier shared by both tasks.** Neglecting either task breaks the chain, so you cannot farm only the
  easy one.
- **Difficulty by time, not by lives.** Every session lasts exactly 90 seconds, so the line moves at a known rate;
  the ramp (smaller rings, shorter lifetimes, blinking threats) keeps beginners and experts both challenged.
- **Score never negative, big first-time rewards.** A first-time visitor should never end on 0.
- **Initials, not names.** Arcade-style three letters, with a small blocklist; no keyboard is required (arrow
  buttons), and a keyboard works too.

## Booth reliability

- The booth server is the Node standard library, one JSON file written atomically (a power cut leaves the old
  file), no database, no internet. The leaderboard page (second monitor) receives live updates over server-sent
  events and reconnects by itself.
- Every screen has a timeout, so an abandoned screen returns to the title. A new game object is created per run.
- If the server is unreachable the player still gets a board screen; scores are queued and delivered when it is back.
  Without any server (hosted demo) scores stay in the browser, and a second tab shows the board live.
- The game state is simulated in fixed steps from a seeded generator, so a bug reported at the booth can be replayed
  from its seed.

## How the design was checked

- Simulated players of four skill levels (rookie, novice, regular, pro) play 40 seeds each; tier thresholds were
  set so that the ladder separates them. A test fails if a better player ever scores lower.
- A 300-session soak checks the live-object caps and the profile for every session.
- A real-browser run plays complete sessions with real mouse events, including a server outage.
- I played the full 90-second round shown in the video.

## Limits

- The tier thresholds and the difficulty ramp are tuned on simulated players. The thresholds are one table in
  `src/engine/profile.ts`, so a booth can adjust them after its first day.
- The split cost is a within-run indicator. Difficulty rises during the run, so only rings that appeared within 10
  seconds of each other are compared. A single 90-second run is short, so the number is often withheld, and it is never
  presented as a diagnosis.
- No Riot content is used: the game is original (shapes, names, sounds are generated in code).
