import chartJson from "./chart.json";
import { Piano, type Voice } from "./audio";

export type Density = "tune" | "picking";
export type Judgement = "perfect" | "great" | "good";

interface KeyDef {
  pc: number;
  name: string;
  key: string;
}

interface RawNote {
  t: number;
  midi: number;
  lane: number;
  dur: number;
  k: "g" | "v";
  lyric?: string;
  grace?: number;
}

interface Chart {
  title: string;
  artist: string;
  bpm: number;
  meter: string;
  duration: number;
  leadIn: number;
  keys: KeyDef[];
  sections: { name: string; t: number }[];
  player: RawNote[];
  bed: [number, number, number, number, number][];
}

const chart = chartJson as Chart;

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const PERFECT = 0.048;
const GREAT = 0.086;
const GOOD = 0.118;
const POINTS: Record<Judgement, number> = { perfect: 100, great: 70, good: 40 };

export const LANES = [
  { fill: "#d9c6ff", glow: "rgba(217,198,255,0.55)", ink: "#241833", black: true },
  { fill: "#f3b7c8", glow: "rgba(243,183,200,0.5)", ink: "#2a1520", black: true },
  { fill: "#f6f1e6", glow: "rgba(246,241,230,0.45)", ink: "#2a241c", black: false },
  { fill: "#f0b45a", glow: "rgba(240,180,90,0.55)", ink: "#2a1c0c", black: true },
  { fill: "#b9d4ff", glow: "rgba(185,212,255,0.5)", ink: "#142033", black: true },
  { fill: "#9adfc0", glow: "rgba(154,223,192,0.45)", ink: "#10241c", black: true },
  { fill: "#f4efe4", glow: "rgba(244,239,228,0.4)", ink: "#241c14", black: false },
];

export function noteLabel(midi: number) {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export interface Frame {
  songTime: number;
  duration: number;
  section: string;
  score: number;
  combo: number;
  mult: number;
  lyric: { text: string; on: boolean }[];
  running: boolean;
  voiced: number;
}

export interface Result {
  hits: number;
  total: number;
  score: number;
  maxCombo: number;
  perfects: number;
  listen: boolean;
  density: Density;
}

interface LiveNote extends RawNote {
  state: "wait" | "hit" | "miss" | "auto" | "skip";
  base: "wait" | "auto" | "skip";
  sounded: boolean;
  judgement?: Judgement;
  resolvedAt?: number;
}

export interface StartOptions {
  section: number;
  density: Density;
  speed: number;
  listen: boolean;
  backing: boolean;
  loop: boolean;
  calibrate: number;
}

interface Hooks {
  onFrame: (frame: Frame) => void;
  onJudge: (label: string, kind: Judgement | "miss") => void;
  onFlash: (lane: number) => void;
  onEnd: (result: Result) => void;
}

export class Game {
  readonly piano = new Piano();
  readonly keys = chart.keys;
  readonly sections = chart.sections;
  readonly duration = chart.duration;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly hooks: Hooks;
  private notes: LiveNote[] = [];
  private lyrics: { t: number; text: string }[] = [];
  private ticks: number[] = [];

  private running = false;
  private paused = false;
  private listen = false;
  private backing = true;
  private loop = false;
  private speed = 1;
  private calibrate = 0;
  private density: Density = "tune";
  private sectionStart = 0;
  private sectionEnd = chart.duration;
  private startAt = 0;
  private t0 = 0;
  private bedIndex = 0;
  private tickIndex = 0;
  private noteScan = 0;
  private ended = false;

  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private misses = 0;
  private perfects = 0;
  private held = [false, false, false, false, false, false, false];
  private flashUntil = [0, 0, 0, 0, 0, 0, 0];
  private raf = 0;

  constructor(canvas: HTMLCanvasElement, hooks: Hooks) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available.");
    this.ctx2d = ctx;
    this.hooks = hooks;
    const half = 90 / chart.bpm;
    for (let t = 0; t < chart.duration; t += half) this.ticks.push(t);
    this.lyrics = chart.player.filter((n) => n.lyric).map((n) => ({ t: n.t, text: n.lyric as string }));
    this.resize();
    this.prepare({
      section: 0,
      density: "tune",
      speed: 1,
      listen: false,
      backing: true,
      loop: false,
      calibrate: 0,
    });
    this.draw(this.songTime());
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.draw(this.running ? this.songTime() : this.sectionStart - chart.leadIn);
  }

  hold(lane: number, down: boolean) {
    this.held[lane] = down;
  }

  /** Press a lane. Outside a song this just plays the note. */
  press(lane: number) {
    const pc = chart.keys[lane].pc;
    if (!this.running || this.paused || this.listen) {
      if (!this.paused) {
        void this.piano.resume();
        this.piano.play(60 + pc, this.piano.ctx.currentTime, 0.55, 0.42);
        this.hooks.onFlash(lane);
      }
      return;
    }
    const heard = this.heard();
    let best: LiveNote | null = null;
    let bestAbs = Infinity;
    for (const note of this.notes) {
      if (note.state !== "wait" || note.lane !== lane) continue;
      const ad = Math.abs(heard - note.t);
      if (ad <= GOOD && ad < bestAbs) {
        best = note;
        bestAbs = ad;
      }
    }
    if (!best) {
      this.piano.play(60 + pc, this.piano.ctx.currentTime, 0.28, 0.18);
      this.punishStray(heard);
      return;
    }
    const judgement: Judgement = bestAbs <= PERFECT ? "perfect" : bestAbs <= GREAT ? "great" : "good";
    this.resolveHit(best, judgement);
  }

  async start(opts: StartOptions) {
    await this.piano.resume();
    this.prepare(opts);
    this.piano.stopAll();
    this.t0 = this.piano.ctx.currentTime;
    this.startAt = this.sectionStart - chart.leadIn;
    this.running = true;
    this.paused = false;
    this.ended = false;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.perfects = 0;
    this.bedIndex = this.firstIndex(chart.bed, this.sectionStart - 0.25);
    this.tickIndex = this.ticks.findIndex((t) => t >= this.sectionStart - 0.05);
    if (this.tickIndex < 0) this.tickIndex = this.ticks.length;
    this.noteScan = 0;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.frame());
  }

  async togglePause() {
    if (!this.running || this.ended) return;
    this.paused = !this.paused;
    if (this.paused) await this.piano.suspend();
    else await this.piano.resume();
  }

  async stop() {
    this.running = false;
    this.paused = false;
    this.piano.stopAll();
    await this.piano.suspend();
  }

  private prepare(opts: StartOptions) {
    this.density = opts.density;
    this.speed = opts.speed;
    this.listen = opts.listen;
    this.backing = opts.backing;
    this.loop = opts.loop;
    this.calibrate = opts.calibrate;
    this.sectionStart = chart.sections[opts.section]?.t ?? 0;
    this.sectionEnd = chart.sections[opts.section + 1]?.t ?? chart.duration;
    const half = 90 / chart.bpm;
    const peaks = new Set<number>();
    if (opts.density === "tune") {
      const buckets = new Map<number, number>();
      chart.player.forEach((note, index) => {
        if (note.k !== "g") return;
        const bucket = Math.floor((note.t + 0.02) / half);
        const prev = buckets.get(bucket);
        if (prev === undefined || note.midi > chart.player[prev].midi) buckets.set(bucket, index);
      });
      for (const index of buckets.values()) peaks.add(index);
    }
    this.notes = chart.player.map((note, index) => {
      let base: LiveNote["base"] = "wait";
      if (note.t < this.sectionStart - 0.04) base = "skip";
      else if (opts.density === "tune" && note.k === "g" && !peaks.has(index)) base = "auto";
      return { ...note, state: base, base, sounded: false };
    });
  }

  private songTime() {
    if (!this.running) return this.sectionStart - chart.leadIn;
    return this.startAt + (this.piano.ctx.currentTime - this.t0) * this.speed;
  }

  private heard() {
    return this.songTime() - this.calibrate;
  }

  private when(songT: number) {
    return this.t0 + (songT - this.startAt) / this.speed;
  }

  private firstIndex(bed: Chart["bed"], time: number) {
    let i = 0;
    while (i < bed.length && bed[i][0] < time) i++;
    return i;
  }

  private frame() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.frame());
    if (this.paused || this.piano.ctx.state !== "running") {
      this.draw(this.songTime());
      return;
    }
    const songTime = this.songTime();
    this.schedule(songTime);
    this.resolve(songTime);
    if (this.loop && songTime >= this.sectionEnd - 0.02) {
      this.rewind();
      return;
    }
    if (!this.ended && songTime > this.duration + 0.7 && !this.notes.some((n) => n.state === "wait")) {
      this.finish();
    }
    this.draw(songTime);
    this.hooks.onFrame(this.snapshot(songTime));
  }

  private schedule(songTime: number) {
    const horizon = this.piano.ctx.currentTime + 0.18;
    const bed = chart.bed;
    while (this.bedIndex < bed.length) {
      const [t, midi, durMs, gainPct, part] = bed[this.bedIndex];
      const at = this.when(t);
      if (at > horizon) break;
      this.bedIndex++;
      if (!this.backing || at < this.piano.ctx.currentTime - 0.06) continue;
      const voice: Voice = part === 0 ? "bass" : part === 2 ? "pad" : "piano";
      this.piano.play(midi, at, durMs / 1000, gainPct / 100, voice);
    }
    while (this.tickIndex < this.ticks.length) {
      const t = this.ticks[this.tickIndex];
      const at = this.when(t);
      if (at > horizon) break;
      this.tickIndex++;
      if (!this.backing || at < this.piano.ctx.currentTime - 0.05) continue;
      this.piano.tick(at, this.tickIndex % 2 === 1);
    }
    while (this.noteScan < this.notes.length && this.notes[this.noteScan].t < songTime + 0.25) {
      const note = this.notes[this.noteScan];
      if (note.state === "auto" && !note.sounded && this.backing) {
        const at = this.when(note.t);
        if (at <= horizon) {
          note.sounded = true;
          this.sound(note, at);
        } else break;
      }
      if (note.state !== "auto" || note.sounded || !this.backing) this.noteScan++;
      else break;
    }
  }

  private resolve(songTime: number) {
    const heard = songTime - this.calibrate;
    for (const note of this.notes) {
      if (note.state !== "wait") continue;
      if (this.listen && heard >= note.t) {
        this.resolveHit(note, "perfect", true);
        continue;
      }
      if (heard > note.t + GOOD) this.resolveMiss(note);
    }
  }

  private sound(note: LiveNote, when: number) {
    const dur = Math.max(0.28, note.dur / 1000);
    if (note.grace) this.piano.play(note.grace, when, 0.12, 0.22);
    this.piano.play(note.midi, when + (note.grace ? 0.028 : 0), dur, 0.5);
  }

  private resolveHit(note: LiveNote, judgement: Judgement, fromListen = false) {
    note.state = "hit";
    note.judgement = judgement;
    note.resolvedAt = this.songTime();
    this.sound(note, this.piano.ctx.currentTime);
    this.flashUntil[note.lane] = this.piano.ctx.currentTime + 0.16;
    this.hooks.onFlash(note.lane);
    if (fromListen) return;
    this.hits++;
    if (judgement === "perfect") this.perfects++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    const mult = this.multiplier();
    this.score += POINTS[judgement] * mult;
    this.hooks.onJudge(judgement, judgement);
  }

  private resolveMiss(note: LiveNote) {
    note.state = "miss";
    note.resolvedAt = this.songTime();
    this.misses++;
    this.combo = 0;
    this.hooks.onJudge("miss", "miss");
  }

  private punishStray(heard: number) {
    let best: LiveNote | null = null;
    let bestAbs = Infinity;
    for (const note of this.notes) {
      if (note.state !== "wait") continue;
      const ad = Math.abs(heard - note.t);
      if (ad <= GOOD && ad < bestAbs) {
        best = note;
        bestAbs = ad;
      }
    }
    if (best) this.resolveMiss(best);
  }

  private multiplier() {
    if (this.combo >= 30) return 4;
    if (this.combo >= 20) return 3;
    if (this.combo >= 10) return 2;
    return 1;
  }

  private rewind() {
    this.piano.stopAll();
    this.t0 = this.piano.ctx.currentTime;
    this.startAt = this.sectionStart - 0.45;
    for (const note of this.notes) {
      if (note.t < this.sectionStart - 0.05) note.state = "skip";
      else note.state = note.base === "skip" ? "wait" : note.base;
      note.sounded = false;
      note.judgement = undefined;
      note.resolvedAt = undefined;
    }
    this.bedIndex = this.firstIndex(chart.bed, this.sectionStart - 0.2);
    this.tickIndex = Math.max(0, this.ticks.findIndex((t) => t >= this.sectionStart - 0.05));
    this.noteScan = 0;
    this.combo = 0;
  }

  private finish() {
    this.ended = true;
    this.running = false;
    const total = this.hits + this.misses;
    this.hooks.onEnd({
      hits: this.hits,
      total,
      score: this.score,
      maxCombo: this.maxCombo,
      perfects: this.perfects,
      listen: this.listen,
      density: this.density,
    });
  }

  private snapshot(songTime: number): Frame {
    let section = chart.sections[0].name;
    for (const part of chart.sections) {
      if (part.t <= songTime + 0.01) section = part.name;
    }
    let current = -1;
    for (let i = 0; i < this.lyrics.length; i++) {
      if (this.lyrics[i].t <= songTime + 0.06) current = i;
      else break;
    }
    const from = Math.max(0, current - 3);
    const to = Math.min(this.lyrics.length, Math.max(current + 1, from) + 8);
    const lyric = this.lyrics.slice(from, to).map((item, index) => ({
      text: item.text,
      on: from + index === current,
    }));
    return {
      songTime,
      duration: chart.duration,
      section,
      score: this.score,
      combo: this.combo,
      mult: this.multiplier(),
      lyric,
      running: this.running && !this.ended,
      voiced: this.piano.notesPlayed,
    };
  }

  private draw(songTime: number) {
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const vanishY = h * 0.06;
    const strikeY = h * 0.86;
    const now = this.piano.ctx.currentTime;

    const edges = (y: number) => {
      const z = Math.max(0, (strikeY - y) / (strikeY - vanishY));
      const pinch = z / (z + 0.55);
      const left = w * (0.07 + 0.38 * pinch);
      const right = w * (0.93 - 0.38 * pinch);
      return { left, right, width: (right - left) / 7 };
    };

    const laneX = (lane: number, y: number) => {
      const { left, width } = edges(y);
      return left + width * (lane + 0.5);
    };

    // Lane beds, converging.
    for (let lane = 0; lane < 7; lane++) {
      const top = edges(vanishY + h * 0.08);
      const bot = edges(strikeY);
      ctx.beginPath();
      ctx.moveTo(top.left + top.width * lane, vanishY + h * 0.08);
      ctx.lineTo(top.left + top.width * (lane + 1), vanishY + h * 0.08);
      ctx.lineTo(bot.left + bot.width * (lane + 1), strikeY);
      ctx.lineTo(bot.left + bot.width * lane, strikeY);
      ctx.closePath();
      const lit = this.held[lane] || now < this.flashUntil[lane];
      ctx.fillStyle = lit ? "rgba(244,239,228,0.07)" : lane % 2 === 0 ? "rgba(244,239,228,0.025)" : "rgba(244,239,228,0.012)";
      ctx.fill();
    }

    // Strike line.
    const strike = edges(strikeY);
    const grad = ctx.createLinearGradient(strike.left, 0, strike.right, 0);
    grad.addColorStop(0, "rgba(240,180,90,0)");
    grad.addColorStop(0.5, "rgba(240,180,90,0.95)");
    grad.addColorStop(1, "rgba(240,180,90,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, h * 0.006);
    ctx.beginPath();
    ctx.moveTo(strike.left, strikeY);
    ctx.lineTo(strike.right, strikeY);
    ctx.stroke();

    // Target letters, so each column stays named.
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let lane = 0; lane < 7; lane++) {
      const x = laneX(lane, strikeY + h * 0.045);
      const style = LANES[lane];
      ctx.font = `600 ${Math.max(12, strike.width * 0.34)}px Outfit, sans-serif`;
      ctx.fillStyle = style.fill;
      ctx.globalAlpha = 0.85;
      ctx.fillText(chart.keys[lane].key.toUpperCase(), x, strikeY + h * 0.055);
      ctx.globalAlpha = 1;
    }

    const travel = chart.leadIn;
    for (const note of this.notes) {
      if (note.state === "auto" || note.state === "skip") continue;
      const remain = note.t - songTime;
      if (remain > travel || remain < -0.35) continue;
      const p = 1 - remain / travel;
      const y = vanishY + (strikeY - vanishY) * Math.pow(Math.max(0, Math.min(p, 1.08)), 1.05);
      const { width } = edges(y);
      const x = laneX(note.lane, y);
      const style = LANES[note.lane];
      const gh = Math.max(width * 0.72, h * 0.035) * (0.62 + 0.38 * Math.min(p, 1));
      const gw = width * 0.78;
      const missed = note.state === "miss";
      const hit = note.state === "hit";
      ctx.globalAlpha = missed ? 0.28 : hit ? Math.max(0, 1 - (songTime - (note.resolvedAt ?? songTime)) * 4) : 1;
      if (ctx.globalAlpha <= 0.02) {
        ctx.globalAlpha = 1;
        continue;
      }
      roundRect(ctx, x - gw / 2, y - gh / 2, gw, gh, Math.min(10, gw * 0.2));
      ctx.fillStyle = missed ? "#5c4a52" : style.fill;
      ctx.fill();
      if (!missed && p > 0.82) {
        ctx.strokeStyle = "rgba(255,255,255,0.7)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = missed ? "#d7cfc6" : style.ink;
      ctx.font = `700 ${Math.max(11, gw * 0.46)}px Outfit, sans-serif`;
      ctx.fillText(chart.keys[note.lane].key.toUpperCase(), x, y - gh * 0.06);
      ctx.font = `500 ${Math.max(8, gw * 0.2)}px Outfit, sans-serif`;
      ctx.fillText(noteLabel(note.midi), x, y + gh * 0.28);
      ctx.globalAlpha = 1;
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function rankFor(ratio: number) {
  if (ratio >= 0.96) return "What once was";
  if (ratio >= 0.88) return "Still hangin' on";
  if (ratio >= 0.75) return "Been there before";
  if (ratio >= 0.6) return "Headin' back inside";
  return "One more pass";
}
