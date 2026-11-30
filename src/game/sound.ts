import { REACTIONS, ReactionId } from './types';

/**
 * Pure Web Audio API Procedural Sound Engine.
 * Zero external mp3 files. Synthesizes ocean surf, artillery fire,
 * water splashes, metallic explosions, sinking rumbles, walkie-talkie squelch,
 * and unique emotional reaction jingles.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private oceanGain: GainNode | null = null;
  private oceanSource: AudioBufferSourceNode | null = null;
  private oceanLfo: OscillatorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private oceanEnabled = true;
  private volume = 0.72;
  private unlocked = false;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 3.0);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.unlocked) {
      this.unlocked = true;
      if (this.oceanEnabled) {
        this.startOceanAmbient();
      }
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setOceanEnabled(enabled: boolean): void {
    this.oceanEnabled = enabled;
    if (!this.ctx) return;
    if (enabled) {
      this.startOceanAmbient();
    } else {
      this.stopOceanAmbient();
    }
  }

  public isOceanEnabled(): boolean {
    return this.oceanEnabled;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Gentle pink/brownish noise balance
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = Math.max(-1, Math.min(1, lastOut * 2.8 + white * 0.25));
    }
    return buffer;
  }

  private startOceanAmbient(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.oceanSource) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.7;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.055;

    // Slow ocean swell LFO modulating filter frequency
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;

    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 140;

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start();
    lfo.start();

    this.oceanSource = src;
    this.oceanLfo = lfo;
    this.oceanGain = gain;
  }

  private stopOceanAmbient(): void {
    try {
      this.oceanSource?.stop();
      this.oceanLfo?.stop();
      this.oceanSource?.disconnect();
      this.oceanLfo?.disconnect();
      this.oceanGain?.disconnect();
    } catch {
      // Ignore stop errors
    }
    this.oceanSource = null;
    this.oceanLfo = null;
    this.oceanGain = null;
  }

  private ensureReady(): { ctx: AudioContext; out: GainNode } | null {
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.masterGain) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  /** Cannon blast + incoming whistling shell */
  public playCannonFire(): void {
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // 1. Low thump cannon blast
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.19);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.24);

    // 2. Short gunpowder crack
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(700, now);
    bp.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(out);
    noise.start(now);
    noise.stop(now + 0.16);

    // 3. Whistling falling shell
    const whistle = ctx.createOscillator();
    const wg = ctx.createGain();
    whistle.type = 'sine';
    whistle.frequency.setValueAtTime(1280, now + 0.05);
    whistle.frequency.exponentialRampToValueAtTime(520, now + 0.36);
    wg.gain.setValueAtTime(0.001, now + 0.05);
    wg.gain.linearRampToValueAtTime(0.065, now + 0.12);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    whistle.connect(wg);
    wg.connect(out);
    whistle.start(now + 0.05);
    whistle.stop(now + 0.39);
  }

  /** Deep water splash on MISS */
  public playSplash(): void {
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // Plop bass
    const plop = ctx.createOscillator();
    const pg = ctx.createGain();
    plop.type = 'sine';
    plop.frequency.setValueAtTime(210, now);
    plop.frequency.exponentialRampToValueAtTime(72, now + 0.14);
    pg.gain.setValueAtTime(0.32, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    plop.connect(pg);
    pg.connect(out);
    plop.start(now);
    plop.stop(now + 0.18);

    // Water spray hiss
    const spray = ctx.createBufferSource();
    spray.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.45);
    filter.Q.value = 1.1;

    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.01, now);
    sg.gain.linearRampToValueAtTime(0.38, now + 0.04);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    spray.connect(filter);
    filter.connect(sg);
    sg.connect(out);
    spray.start(now);
    spray.stop(now + 0.5);
  }

  /** Metallic explosion on HIT */
  public playHitExplosion(): void {
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // Heavy low impact
    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = 'sawtooth';
    boom.frequency.setValueAtTime(125, now);
    boom.frequency.exponentialRampToValueAtTime(28, now + 0.34);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    bg.gain.setValueAtTime(0.55, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    boom.connect(lp);
    lp.connect(bg);
    bg.connect(out);
    boom.start(now);
    boom.stop(now + 0.38);

    // Metallic clang overtone
    const clang = ctx.createOscillator();
    const cg = ctx.createGain();
    clang.type = 'square';
    clang.frequency.setValueAtTime(480, now);
    clang.frequency.exponentialRampToValueAtTime(190, now + 0.14);
    cg.gain.setValueAtTime(0.14, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    clang.connect(cg);
    cg.connect(out);
    clang.start(now);
    clang.stop(now + 0.18);

    // Explosion roar noise
    const roar = ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    const rf = ctx.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.setValueAtTime(1600, now);
    rf.frequency.exponentialRampToValueAtTime(220, now + 0.45);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.5, now);
    rg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    roar.connect(rf);
    rf.connect(rg);
    rg.connect(out);
    roar.start(now);
    roar.stop(now + 0.5);
  }

  /** Thunderous multi-stage explosion when a ship sinks */
  public playSunkExplosion(): void {
    this.playHitExplosion();
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // Secondary delayed blasts
    [0.14, 0.3].forEach((offset, i) => {
      const t = now + offset;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer!;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900 - i * 200, t);
      lp.frequency.exponentialRampToValueAtTime(110, t + 0.65);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.45, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
      noise.connect(lp);
      lp.connect(g);
      g.connect(out);
      noise.start(t);
      noise.stop(t + 0.72);
    });

    // Deep hull groan
    const groan = ctx.createOscillator();
    const gg = ctx.createGain();
    groan.type = 'sawtooth';
    groan.frequency.setValueAtTime(92, now + 0.18);
    groan.frequency.exponentialRampToValueAtTime(36, now + 0.9);
    const glp = ctx.createBiquadFilter();
    glp.type = 'lowpass';
    glp.frequency.value = 190;
    gg.gain.setValueAtTime(0.28, now + 0.18);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
    groan.connect(glp);
    glp.connect(gg);
    gg.connect(out);
    groan.start(now + 0.18);
    groan.stop(now + 0.95);
  }

  /** Walkie-talkie PTT key-down squelch */
  public playPttOpen(): void {
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    // Crisp static burst
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2600;
    hp.Q.value = 1.8;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.24, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    n.connect(hp);
    hp.connect(ng);
    ng.connect(out);
    n.start(now);
    n.stop(now + 0.07);

    // Tactile rising radio beep
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now + 0.015);
    osc.frequency.setValueAtTime(1320, now + 0.045);
    og.gain.setValueAtTime(0.11, now + 0.015);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(og);
    og.connect(out);
    osc.start(now + 0.015);
    osc.stop(now + 0.095);
  }

  /** Walkie-talkie PTT release roger-squelch */
  public playPttClose(): void {
    const audio = this.ensureReady();
    if (!audio || !this.noiseBuffer) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.setValueAtTime(840, now + 0.035);
    og.gain.setValueAtTime(0.1, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(og);
    og.connect(out);
    osc.start(now);
    osc.stop(now + 0.085);

    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2200;
    hp.Q.value = 2.0;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.2, now + 0.02);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    n.connect(hp);
    hp.connect(ng);
    ng.connect(out);
    n.start(now + 0.02);
    n.stop(now + 0.1);
  }

  /** Ship placement mechanical click */
  public playPlaceShip(): void {
    const audio = this.ensureReady();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.09);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** Subtle UI tick */
  public playUiTick(): void {
    const audio = this.ensureReady();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.045);
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  /** Distinct synthesized audio stingers for each of the 9 quick emotions */
  public playReaction(reactionId: ReactionId): void {
    const audio = this.ensureReady();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;
    const def = REACTIONS.find((r) => r.id === reactionId);
    const kind = def?.soundType ?? 'positive';

    const playTone = (
      freq: number,
      start: number,
      dur: number,
      type: OscillatorType = 'sine',
      vol = 0.14,
      endFreq?: number
    ) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + start);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + start + dur);
      }
      g.gain.setValueAtTime(0.001, now + start);
      g.gain.linearRampToValueAtTime(vol, now + start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(g);
      g.connect(out);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.01);
    };

    switch (kind) {
      case 'comic': // Ой, блин — comical descending wah-wah
        playTone(440, 0, 0.14, 'triangle', 0.16, 370);
        playTone(349, 0.14, 0.24, 'triangle', 0.16, 250);
        break;
      case 'positive': // Лайк — bright rising two-note chime
        playTone(523.25, 0, 0.11, 'sine', 0.15);
        playTone(783.99, 0.09, 0.2, 'sine', 0.17);
        break;
      case 'wow': // Ну даёшь — sweeping upward synth arpeggio
        playTone(392, 0, 0.1, 'triangle', 0.14);
        playTone(523.25, 0.07, 0.1, 'triangle', 0.15);
        playTone(659.25, 0.14, 0.12, 'triangle', 0.16);
        playTone(1046.5, 0.21, 0.22, 'sine', 0.15);
        break;
      case 'drama': // Неожиданно — sharp dramatic chord sting
        playTone(311.13, 0, 0.28, 'sawtooth', 0.08);
        playTone(466.16, 0, 0.28, 'triangle', 0.12);
        playTone(622.25, 0.04, 0.26, 'sine', 0.13);
        break;
      case 'grumble': // Нечестно — low playful buzz
        playTone(210, 0, 0.12, 'sawtooth', 0.1, 165);
        playTone(185, 0.13, 0.18, 'sawtooth', 0.1, 130);
        break;
      case 'sparkle': // Повезло — shimmering lucky triad
        playTone(587.33, 0, 0.1, 'sine', 0.12);
        playTone(739.99, 0.06, 0.1, 'sine', 0.13);
        playTone(880, 0.12, 0.12, 'sine', 0.14);
        playTone(1174.66, 0.18, 0.22, 'sine', 0.13);
        break;
      case 'hit': // Попал — crisp target lock double ping
        playTone(880, 0, 0.07, 'square', 0.08);
        playTone(1318.5, 0.075, 0.16, 'triangle', 0.15);
        break;
      case 'fanfare': // Поздравляю — celebratory trumpet triad
        playTone(523.25, 0, 0.1, 'triangle', 0.15);
        playTone(659.25, 0.09, 0.1, 'triangle', 0.15);
        playTone(783.99, 0.18, 0.12, 'triangle', 0.16);
        playTone(1046.5, 0.28, 0.28, 'triangle', 0.18);
        break;
      case 'laugh': // Смеюсь — bouncy staccato chuckle notes
        playTone(520, 0, 0.07, 'sine', 0.14, 620);
        playTone(580, 0.085, 0.07, 'sine', 0.14, 700);
        playTone(540, 0.17, 0.07, 'sine', 0.14, 660);
        playTone(620, 0.255, 0.12, 'sine', 0.14, 760);
        break;
    }
  }

  /** Victory or defeat chord */
  public playMatchEnd(victory: boolean): void {
    const audio = this.ensureReady();
    if (!audio) return;
    const { ctx, out } = audio;
    const now = ctx.currentTime;

    const notes = victory ? [523.25, 659.25, 783.99, 1046.5] : [392, 349.23, 311.13, 261.63];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = victory ? 'triangle' : 'sawtooth';
      const t = now + idx * 0.13;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(victory ? 0.16 : 0.08, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }
}

export const soundEngine = new SoundEngine();
