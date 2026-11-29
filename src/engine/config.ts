// Every tunable number of the game lives here, in logical pixels (the canvas is 1280 x 720) and milliseconds.

export const W = 1280
export const H = 720

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const ARENA: Rect = { x: 24, y: 96, w: 860, h: 600 }
export const MINIMAP: Rect = { x: 920, y: 96, w: 336, h: 336 }
export const CORE = { x: MINIMAP.x + MINIMAP.w / 2, y: MINIMAP.y + MINIMAP.h / 2, r: 20 }

export const DEFAULT_DURATION_MS = 90_000

export const SCORE = {
  popBase: 100,
  popSpeedBonus: 100, // extra for a hit right after the spawn, fading to 0 at the end of the life
  interceptBase: 200,
  interceptEarlyBonus: 200, // extra for stopping a threat far from the core
  decoyPenalty: 150,
  allyPenalty: 100,
  leakPenalty: 200,
  expirePenalty: 50,
  strayPenalty: 20,
  chainStep: 4, // good actions per multiplier step
  chainMultStep: 0.25,
  chainMaxSteps: 8, // multiplier caps at 1 + 8 * 0.25 = 3.0
}

export const TOLERANCE = { arena: 6, map: 10 } // forgiving click radius added to the visible radius

/** Difficulty ramp: every value goes from `start` (first second) to `end` (last second) with the progress p in 0..1. */
export interface Ramp {
  start: number
  end: number
}

export const RAMP = {
  popInterval: { start: 900, end: 340 } as Ramp,
  popLife: { start: 1800, end: 850 } as Ramp,
  popRadius: { start: 40, end: 24 } as Ramp,
  decoyChance: { start: 0, end: 0.26 } as Ramp,
  threatInterval: { start: 5600, end: 2400 } as Ramp,
  threatTravel: { start: 6500, end: 3200 } as Ramp,
}

export const MAX_POPS = 4
export const MAX_THREATS = 3
export const DECOY_FROM = 0.15 // decoys appear after this fraction of the session
export const THREAT_FIRST_MS = 5000
export const BLINK_FROM = 0.5 // from this progress on, threats blink on the map
export const ALLY_COUNT = 5
export const STEP_MS = 10 // fixed simulation step

export const ramp = (r: Ramp, p: number): number => r.start + (r.end - r.start) * Math.min(1, Math.max(0, p))
