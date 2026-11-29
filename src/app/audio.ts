import type { GameEvent } from '../engine/game'

/** Sound effects synthesised with WebAudio, so there are no audio files, no licences and nothing to download. */
export class Sfx {
  private ctx: AudioContext | null = null
  muted = false

  /** Browsers only start audio after a user gesture: call this from a click or key handler. */
  unlock(): void {
    if (!this.ctx && typeof AudioContext !== 'undefined') this.ctx = new AudioContext()
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }

  play(ev: GameEvent, chain: number): void {
    switch (ev.type) {
      case 'hit':
        return this.tone(520 + Math.min(chain, 20) * 28, 0.07, 'triangle', 0.16)
      case 'intercept':
        this.tone(660, 0.09, 'sine', 0.18)
        return this.tone(990, 0.14, 'sine', 0.16, 0.07)
      case 'threat':
        return this.tone(330, 0.12, 'sine', 0.08)
      case 'leak':
        return this.tone(110, 0.35, 'sawtooth', 0.2)
      case 'decoy':
      case 'ally':
      case 'expire':
      case 'stray':
        return this.tone(180, 0.1, 'square', 0.08)
      case 'end':
        for (const [i, f] of [523, 659, 784, 1047].entries()) this.tone(f, 0.18, 'triangle', 0.16, i * 0.11)
    }
  }

  beep(freq: number): void {
    this.tone(freq, 0.12, 'sine', 0.18)
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, delay = 0): void {
    if (this.muted || !this.ctx) return
    const t0 = this.ctx.currentTime + delay
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.value = freq
    g.gain.setValueAtTime(gain, t0)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    osc.connect(g).connect(this.ctx.destination)
    osc.start(t0)
    osc.stop(t0 + dur + 0.02)
  }
}
