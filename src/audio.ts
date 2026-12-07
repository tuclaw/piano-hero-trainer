export type Voice = "piano" | "bass" | "pad";

interface Live {
  stop: (when?: number) => void;
}

/**
 * Piano, a quieter left hand, and a soft pad, built from oscillators.
 * No samples, so the page can play the arrangement on its own.
 */
export class Piano {
  ctx: AudioContext | null = null;
  notesPlayed = 0;
  private master: GainNode | null = null;
  private readonly lives = new Set<Live>();

  get state(): AudioContextState | "closed" {
    return this.ctx?.state ?? "closed";
  }

  get now() {
    return this.ctx?.currentTime ?? 0;
  }

  /**
   * Create the context inside a click or key press and start a real note
   * in that same turn. A context built on page load stays suspended in
   * Safari and in any browser that will not resume it later.
   */
  unlock() {
    const fresh = !this.ctx;
    if (!this.ctx) this.build();
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state !== "running") void ctx.resume();
    if (fresh) this.play(66, ctx.currentTime, 0.5, 0.5);
  }

  private build() {
    const ctx = new AudioContext();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 18;
    comp.ratio.value = 2.4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(comp);
    comp.connect(ctx.destination);
  }

  setVolume(value: number) {
    if (!this.ctx || !this.master) return;
    this.master.gain.setTargetAtTime(Math.max(0, Math.min(1, value)), this.ctx.currentTime, 0.02);
  }

  stopAll() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const live of this.lives) live.stop(now);
    this.lives.clear();
  }

  play(midi: number, when: number, dur: number, gain: number, voice: Voice = "piano") {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t = Math.max(when, ctx.currentTime + 0.005);
    this.notesPlayed += 1;
    const freq = 440 * 2 ** ((midi - 69) / 12);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(master);

    const nodes: AudioNode[] = [out];
    const start = (node: OscillatorNode | AudioBufferSourceNode, stopAt: number) => {
      node.start(t);
      node.stop(stopAt);
      nodes.push(node);
    };

    if (voice === "pad") {
      this.tone(freq, t, Math.max(dur, 0.8), gain, 0.35, [1, 2, 3], 2.4, out, start, 0.08);
    } else {
      // Bass is the left hand of the same piano, a little heavier and less bright.
      this.feltHammer(freq, t, gain * (voice === "bass" ? 0.45 : 0.7), out, start);
      this.pianoTone(freq, t, dur, gain, out, start, voice === "bass" ? 0.72 : 1);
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
    const master = this.master;
    if (!ctx || !master) return;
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
    gain.connect(master);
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
    if (!ctx) return;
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

  /**
   * Felt hammer, stretched partials, and a long damper ring.
   * Higher partials die first, which is the sound of a piano.
   */
  private pianoTone(
    freq: number,
    t: number,
    dur: number,
    gain: number,
    dest: GainNode,
    start: (node: OscillatorNode, stopAt: number) => void,
    bright: number,
  ) {
    const ctx = this.ctx;
    if (!ctx) return;
    const partials = [
      { n: 1, amp: 0.5 },
      { n: 2, amp: 0.24 },
      { n: 3, amp: 0.11 },
      { n: 4, amp: 0.05 },
      { n: 5, amp: 0.024 },
      { n: 6, amp: 0.012 },
    ];
    const ring = Math.min(2.5, Math.max(0.95, dur * 1.85));
    partials.forEach((partial, index) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      const stretch = Math.sqrt(1 + 0.0004 * partial.n * partial.n);
      osc.frequency.setValueAtTime(freq * partial.n * stretch, t);
      if (index === 0) osc.detune.setValueAtTime(4, t);
      const amp = ctx.createGain();
      const peak = gain * bright * partial.amp * 1.45 * (index === 0 ? 1 : 0.85);
      const decay = ring / Math.pow(partial.n, 0.72);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.012 + decay);
      osc.connect(amp);
      amp.connect(dest);
      start(osc, t + decay + 0.08);
    });

    const body = ctx.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(freq, t);
    body.detune.setValueAtTime(-6, t);
    const bodyAmp = ctx.createGain();
    const bodyPeak = gain * bright * 0.16;
    bodyAmp.gain.setValueAtTime(0.0001, t);
    bodyAmp.gain.exponentialRampToValueAtTime(Math.max(bodyPeak, 0.0002), t + 0.018);
    bodyAmp.gain.exponentialRampToValueAtTime(0.0001, t + ring * 0.85);
    body.connect(bodyAmp);
    bodyAmp.connect(dest);
    start(body, t + ring);
  }

  /** The thud of a felt hammer. Low and short, so the attack is not a pick. */
  private feltHammer(
    freq: number,
    t: number,
    gain: number,
    dest: GainNode,
    start: (node: AudioBufferSourceNode, stopAt: number) => void,
  ) {
    const ctx = this.ctx;
    if (!ctx) return;
    const frames = Math.floor(ctx.sampleRate * 0.045);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 3;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = Math.max(380, Math.min(900, freq * 1.4));
    filter.Q.value = 0.6;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain * 0.28, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(dest);
    start(src, t + 0.06);
  }
}
