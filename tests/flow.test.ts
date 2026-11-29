import { describe, expect, it } from 'vitest'
import { Flow, TIMING, type Phase } from '../src/app/flow'

function make() {
  const seen: string[] = []
  const flow = new Flow((to, from) => seen.push(`${from}>${to}`))
  return { flow, seen }
}
const toResults = (f: Flow) => {
  f.start()
  f.tick(TIMING.countdownMs)
  f.gameFinished()
}

describe('booth flow', () => {
  it('runs attract > countdown > playing > results > initials > saved and back to attract on its own', () => {
    const { flow, seen } = make()
    toResults(flow)
    flow.tick(TIMING.resultsLockMs)
    flow.proceed()
    flow.saved()
    expect(flow.phase).toBe('saved')
    flow.tick(TIMING.savedAutoMs)
    expect(flow.phase).toBe('attract')
    expect(seen).toEqual([
      'attract>countdown',
      'countdown>playing',
      'playing>results',
      'results>initials',
      'initials>saved',
      'saved>attract',
    ])
  })

  it('ignores the continue click while the score screen is locked, so a late game click cannot skip it', () => {
    const { flow } = make()
    toResults(flow)
    flow.proceed()
    expect(flow.phase).toBe('results')
    flow.tick(TIMING.resultsLockMs - 1)
    flow.proceed()
    expect(flow.phase).toBe('results')
    flow.tick(1)
    flow.proceed()
    expect(flow.phase).toBe('initials')
  })

  it('goes back to attract by itself when the player walks away, from every screen with a timer', () => {
    for (const [stop, ms] of [
      ['results', TIMING.resultsAutoMs],
      ['initials', TIMING.initialsAutoMs],
    ] as [Phase, number][]) {
      const { flow } = make()
      toResults(flow)
      if (stop === 'initials') {
        flow.tick(TIMING.resultsLockMs)
        flow.proceed()
      }
      flow.tick(ms)
      expect(flow.phase).toBe('attract')
    }
  })

  it('typing on the initials screen keeps it open, then it times out after the last input', () => {
    const { flow } = make()
    toResults(flow)
    flow.tick(TIMING.resultsLockMs)
    flow.proceed()
    flow.tick(TIMING.initialsAutoMs - 1000)
    flow.touch()
    flow.tick(TIMING.initialsAutoMs - 1000)
    expect(flow.phase).toBe('initials')
    flow.tick(1000)
    expect(flow.phase).toBe('attract')
  })

  it('the next player can start straight from the saved screen, and reset works from every phase', () => {
    const { flow } = make()
    toResults(flow)
    flow.tick(TIMING.resultsLockMs)
    flow.proceed()
    flow.saved()
    flow.start()
    expect(flow.phase).toBe('countdown')
    flow.reset()
    expect(flow.phase).toBe('attract')
    flow.reset() // no-op, no extra transition
    flow.gameFinished() // wrong phase: ignored
    flow.proceed()
    flow.saved()
    expect(flow.phase).toBe('attract')
  })
})
