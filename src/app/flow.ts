// The booth flow as a small state machine with no DOM: attract -> countdown -> playing -> results -> initials -> saved.
// Every screen has a timeout, so a player who walks away never leaves the booth stuck.

export type Phase = 'attract' | 'countdown' | 'playing' | 'results' | 'initials' | 'saved'

export const TIMING = {
  countdownMs: 3000,
  /** the score screen ignores clicks for this long, so a late click of the game cannot skip it */
  resultsLockMs: 1800,
  resultsAutoMs: 20_000,
  initialsAutoMs: 40_000,
  savedAutoMs: 16_000,
}

export class Flow {
  phase: Phase = 'attract'
  /** ms spent in the current phase */
  elapsed = 0

  /** Called when a phase changes. The app starts and stops the game from here. */
  constructor(private onChange: (to: Phase, from: Phase) => void) {}

  get remainingMs(): number {
    const limit = this.limit()
    return limit === null ? Infinity : Math.max(0, limit - this.elapsed)
  }

  /** Whether a click on "continue" is accepted right now. */
  get locked(): boolean {
    return this.phase === 'results' && this.elapsed < TIMING.resultsLockMs
  }

  tick(dtMs: number): void {
    this.elapsed += dtMs
    const limit = this.limit()
    if (limit !== null && this.elapsed >= limit) this.timeout()
  }

  /** Any input from the player keeps the idle timers from running out. */
  touch(): void {
    if (this.phase === 'initials') this.elapsed = 0
  }

  start(): void {
    if (this.phase === 'attract' || this.phase === 'saved') this.go('countdown')
  }

  gameFinished(): void {
    if (this.phase === 'playing') this.go('results')
  }

  /** results -> initials; ignored while locked. */
  proceed(): void {
    if (this.phase === 'results' && !this.locked) this.go('initials')
  }

  /** initials -> saved, after the score has been stored. */
  saved(): void {
    if (this.phase === 'initials') this.go('saved')
  }

  /** Leave without saving, or end the board screen. Works from every phase and is how the booth resets. */
  reset(): void {
    if (this.phase !== 'attract') this.go('attract')
  }

  private limit(): number | null {
    switch (this.phase) {
      case 'countdown':
        return TIMING.countdownMs
      case 'results':
        return TIMING.resultsAutoMs
      case 'initials':
        return TIMING.initialsAutoMs
      case 'saved':
        return TIMING.savedAutoMs
      default:
        return null
    }
  }

  private timeout(): void {
    if (this.phase === 'countdown') this.go('playing')
    else this.go('attract') // results / initials / saved: nobody there, back to the title screen unsaved
  }

  private go(to: Phase): void {
    const from = this.phase
    this.phase = to
    this.elapsed = 0
    this.onChange(to, from)
  }
}
