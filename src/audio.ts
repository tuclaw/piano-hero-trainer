export type Voice = "piano" | "bass" | "pad";

interface Live {
  stop: (when?: number) => void;
}

/**
 * A small piano, bass, and pad built from oscillators.
 * No samples, so the page can play the arrangement on its own.
 */
export class Piano {
  readonly ctx: AudioContext;
  notesPlayed = 0;
  private readonly master: GainNode;
  private readonly lives = new Set<Live>();

  constructor() {
    this.ctx = new AudioContext();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 20;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.85;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
  }

  setVolume(value: number) {
    this.master.gain.setTargetAtTime(
      Math.max(0, Math.min(1, value)),
      this.ctx.currentTime,
      0.02,
    );
  }

  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  async suspend() {
    if (this.ctx.state === "running") await this.ctx.suspend();
  }

  stopAll() {
    const now = this.ctx.currentTime;
    for (const live of this.lives) live.stop(now);
    this.lives.clear();
  }

  play(midi: number, when: number, dur: number, gain: number, voice: Voice = "piano") {
    const ctx = this.ctx;
    const t = Math.max(when, ctx.currentTime + 0.005);
    this.notesPlayed += 1;
    const freq = 440 * 2 ** ((midi - 69) / 12);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(this.master);

    const nodes: AudioNode[] = [out];
    const start = (node: OscillatorNode | AudioBufferSourceNode, stopAt: number) => {
      node.start(t);
      node.stop(stopAt);
      nodes.push(node);
    };

    if (voice === "bass") {
      this.tone(freq, t, dur, gain, 0.9, [1, 2, 3], 1.6, out, start);
    } else if (voice === "pad") {
      this.tone(freq, t, Math.max(dur, 0.8), gain, 0.35, [1, 2, 3], 2.4, out, start, 0.08);
    } else {
      this.hammer(freq, t, gain, out, start);
      this.tone(freq, t, dur, gain, 1, [1, 2, 3, 4, 6], 1.15, out, start);
    }

    const stopAt = t + Math.min(Math.max(dur, 0.2) * (voice === "pad" ? 2.2 : 1.7) + 0.4, 3.2);
    const live: Live = {
      stop: (at = ctx.currentTime) => {
        try {
          out.gain.cancelScheduledValues(at);
          out.gain.setTargetAtTime(0.0001, at, 0.03);
        } catch {
          /* already stopped */
        }
      },
    };
    this.lives.add(live);
    window.setTimeout(() => this.lives.delete(live), (stopAt - ctx.currentTime) * 1000 + 400);
  }

  /** Soft noise tick on the big beats of the 6/8 bar. */
  tick(when: number, accent: boolean) {
    const ctx = this.ctx;
    const t = Math.max(when, ctx.currentTime + 0.005);
    const frames = Math.floor(ctx.sampleRate * 0.045);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = accent ? 1800 : 3200;
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(accent ? 0.045 : 0.025, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t);
    src.stop(t + 0.06);
  }

  private tone(
    freq: number,
    t: number,
    dur: number,
    gain: number,
    bright: number,
    partials: number[],
    decayScale: number,
    dest: GainNode,
    start: (node: OscillatorNode, stopAt: number) => void,
    attack = 0.012,
  ) {
    const ctx = this.ctx;
    partials.forEach((partial, index) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      const stretch = Math.sqrt(1 + 0.00035 * partial * partial);
      osc.frequency.setValueAtTime(freq * partial * stretch, t);
      if (index === 0) osc.detune.setValueAtTime(5, t);
      const amp = ctx.createGain();
      const peak = gain * bright * (0.42 / partial ** 0.85);
      const decay = Math.min(2.6, (0.18 + dur * decayScale) / Math.sqrt(partial));
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
      osc.connect(amp);
      amp.connect(dest);
      start(osc, t + attack + decay + 0.05);
    });
  }

  private hammer(
    freq: number,
    t: number,
    gain: number,
    dest: GainNode,
    start: (node: AudioBufferSourceNode, stopAt: number) => void,
  ) {
    const ctx = this.ctx;
    const frames = Math.floor(ctx.sampleRate * 0.03);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = Math.min(2800, freq * 3);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain * 0.18, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(dest);
    start(src, t + 0.05);
  }
}
