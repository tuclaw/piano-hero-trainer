import chartJson from "./chart.json";
import { Piano, type Voice } from "./audio";
import { Recording } from "./youtube";

export type Density = "tune" | "picking";
export type SoundMode = "song" | "piano";
export type Judgement = "perfect" | "great" | "good";

interface KeyDef {
  midi: number;
  pc: number;
  name: string;
  key: string;
  code: string;
  black: boolean;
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
  key?: string;
  ticks?: number[];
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
  sound: SoundMode;
  usedPiano: boolean;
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
  sound: SoundMode;
  sync: number;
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
  private sound: SoundMode = "song";
  private sync = 0;
  private phase: "lead" | "media" | "audio" = "audio";
  private mediaArmed = 0;
  private usedPiano = false;
  private leadFrom = 0;
  private leadStamp = 0;
  private anchor = 0;
  private audioOrigin = 0;
  private pausedAt = 0;
  private lastFollow = Number.NaN;
  private pendingJump: number | null = null;
  private density: Density = "tune";
  private sectionStart = 0;
  private sectionEnd = chart.duration;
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
  private held = Array(chart.keys.length).fill(false);
  private flashUntil = Array(chart.keys.length).fill(0);
  private raf = 0;

  constructor(
    canvas: HTMLCanvasElement,
    hooks: Hooks,
    private readonly recording: Recording,
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available.");
    this.ctx2d = ctx;
    this.hooks = hooks;
    this.ticks = chart.ticks?.length
      ? chart.ticks.slice()
      : Array.from({ length: Math.ceil(chart.duration / (90 / chart.bpm)) }, (_, i) => i * (90 / chart.bpm));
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
      sound: "song",
      sync: 0,
    });
    this.draw(this.songTime());
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    const board = this.keyboard();
    const cssKeyboard = (board.whites[0].h / this.canvas.height) * rect.height;
    this.canvas.parentElement?.style.setProperty("--keyboard", `${cssKeyboard.toFixed(1)}px`);
    this.draw(this.running ? this.songTime() : this.sectionStart - chart.leadIn);
  }

  hold(lane: number, down: boolean) {
    this.held[lane] = down;
    if (!this.running || this.paused) this.draw(this.songTime());
  }

  /** Lane under a canvas pixel, or null when the key is not in this song. */
  laneAt(x: number, y: number) {
    const board = this.keyboard();
    for (const key of board.blacks) {
      if (key.lane !== null && inside(key, x, y)) return key.lane;
    }
    for (const key of board.whites) {
      if (key.lane !== null && inside(key, x, y)) return key.lane;
    }
    return null;
  }

  setSync(seconds: number) {
    this.sync = seconds;
  }

  /** Press a lane. Outside a song this just plays the note. */
  press(lane: number) {
    const midi = chart.keys[lane].midi;
    if (!this.running || this.paused || this.listen) {
      if (!this.paused) {
        this.piano.unlock();
        this.piano.play(midi, this.piano.now, 0.85, 0.5);
        this.flashUntil[lane] = this.piano.now + 0.32;
        this.hooks.onFlash(lane);
        if (!this.running) this.pulseIdle();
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
      this.piano.play(midi, this.piano.now, 0.28, 0.28);
      this.punishStray(heard);
      return;
    }
    const judgement: Judgement = bestAbs <= PERFECT ? "perfect" : bestAbs <= GREAT ? "great" : "good";
    this.resolveHit(best, judgement);
  }

  start(opts: StartOptions) {
    this.piano.unlock();
    this.prepare(opts);
    this.piano.stopAll();
    this.running = true;
    this.paused = false;
    this.ended = false;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.misses = 0;
    this.perfects = 0;
    this.usedPiano = false;
    this.lastFollow = Number.NaN;
    this.pendingJump = null;
    this.bedIndex = this.firstIndex(chart.bed, this.sectionStart - 0.25);
    this.tickIndex = this.ticks.findIndex((t) => t >= this.sectionStart - 0.05);
    if (this.tickIndex < 0) this.tickIndex = this.ticks.length;
    this.noteScan = 0;
    this.beginClock();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.frame());
  }

  togglePause() {
    if (!this.running || this.ended) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.pausedAt = this.songTime();
      this.piano.stopAll();
      if (this.sound === "song") this.recording.pause();
      return;
    }
    if (this.sound === "song") {
      this.phase = "media";
      this.recording.play();
    } else {
      this.anchor = this.pausedAt;
      this.audioOrigin = this.piano.now;
    }
  }

  stop() {
    this.running = false;
    this.paused = false;
    this.piano.stopAll();
    if (this.sound === "song") this.recording.pause();
  }

  private prepare(opts: StartOptions) {
    this.density = opts.density;
    this.speed = opts.speed;
    this.listen = opts.listen;
    this.backing = opts.backing;
    this.loop = opts.loop;
    this.calibrate = opts.calibrate;
    this.sound = opts.sound;
    this.sync = opts.sync;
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

  private beginClock() {
    const from = this.sectionStart - chart.leadIn;
    if (this.sound === "song") {
      this.usedPiano = false;
      this.recording.arm();
      this.recording.setRate(this.speed);
      this.recording.seek(Math.max(0, this.sectionStart + this.sync));
      this.recording.pause();
      this.phase = "lead";
      this.leadFrom = from;
      this.leadStamp = performance.now();
      return;
    }
    this.phase = "audio";
    this.anchor = from;
    this.audioOrigin = this.piano.now;
  }

  private songTime() {
    if (!this.running) return this.sectionStart - chart.leadIn;
    if (this.paused) return this.pausedAt;
    if (this.phase === "lead") {
      const elapsed = ((performance.now() - this.leadStamp) / 1000) * this.speed;
      const t = this.leadFrom + elapsed;
      if (t >= this.sectionStart - 0.03) {
        const timedOut = !this.recording.ok && performance.now() - this.leadStamp > 8000;
        if (this.recording.errorCode || timedOut) {
          this.fallbackToPiano(this.sectionStart);
          return this.sectionStart;
        }
        if (!this.recording.ok) return this.sectionStart - 0.03;
        this.phase = "media";
        this.mediaArmed = performance.now();
        this.recording.seek(Math.max(0, this.sectionStart + this.sync));
        this.recording.play();
        return this.sectionStart;
      }
      return t;
    }
    if (this.phase === "media") {
      this.recording.poll();
      if (this.recording.ended) return chart.duration + 1;
      const stalled = !this.recording.everPlayed && performance.now() - this.mediaArmed > 2500;
      if (this.recording.errorCode || stalled) {
        const at = Math.max(this.sectionStart, this.recording.songTime(this.sync));
        this.fallbackToPiano(at);
        return at;
      }
      if (!this.recording.everPlayed) return this.sectionStart;
      return this.recording.songTime(this.sync);
    }
    return this.anchor + (this.piano.now - this.audioOrigin) * this.speed;
  }

  private heard() {
    return this.songTime() - this.calibrate;
  }

  private fallbackToPiano(at: number) {
    this.sound = "piano";
    this.usedPiano = true;
    this.phase = "audio";
    this.anchor = at;
    this.audioOrigin = this.piano.now;
    this.bedIndex = this.firstIndex(chart.bed, at - 0.05);
    const tickAt = this.ticks.findIndex((t) => t >= at - 0.05);
    this.tickIndex = tickAt < 0 ? this.ticks.length : tickAt;
    this.recording.pause();
  }

  private when(songT: number) {
    return this.audioOrigin + (songT - this.anchor) / this.speed;
  }

  private firstIndex(bed: Chart["bed"], time: number) {
    let i = 0;
    while (i < bed.length && bed[i][0] < time) i++;
    return i;
  }

  private frame() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.frame());
    if (this.paused) {
      this.draw(this.pausedAt);
      return;
    }
    const songTime = this.songTime();
    this.follow(songTime);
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
    if (this.sound === "song" || !this.backing || !this.piano.ctx) return;
    const horizon = this.piano.now + 0.18;
    const bed = chart.bed;
    while (this.bedIndex < bed.length) {
      const [t, midi, durMs, gainPct, part] = bed[this.bedIndex];
      const at = this.when(t);
      if (at > horizon) break;
      this.bedIndex++;
      if (at < this.piano.now - 0.06) continue;
      const voice: Voice = part === 0 ? "bass" : part === 2 ? "pad" : "piano";
      this.piano.play(midi, at, durMs / 1000, (gainPct / 100) * 2.4, voice);
    }
    while (this.tickIndex < this.ticks.length) {
      const t = this.ticks[this.tickIndex];
      const at = this.when(t);
      if (at > horizon) break;
      this.tickIndex++;
      if (at < this.piano.now - 0.05) continue;
      this.piano.tick(at, this.tickIndex % 2 === 1);
    }
    while (this.noteScan < this.notes.length && this.notes[this.noteScan].t < songTime + 0.25) {
      const note = this.notes[this.noteScan];
      if (note.state === "auto" && !note.sounded && this.backing) {
        const at = this.when(note.t);
        if (at <= horizon) {
          note.sounded = true;
          this.playNote(note, at);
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

  private playNote(note: LiveNote, when: number) {
    const dur = Math.max(0.28, note.dur / 1000);
    const gain = this.sound === "song" ? 0.72 : 0.55;
    if (note.grace) this.piano.play(note.grace, when, 0.12, gain * 0.45);
    this.piano.play(note.midi, when + (note.grace ? 0.028 : 0), dur, gain);
  }

  private resolveHit(note: LiveNote, judgement: Judgement, fromListen = false) {
    note.state = "hit";
    note.judgement = judgement;
    note.resolvedAt = this.songTime();
    if (!(fromListen && this.sound === "song")) this.playNote(note, this.piano.now);
    this.flashUntil[note.lane] = this.piano.now + 0.32;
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
    this.leadFrom = this.sectionStart - 0.45;
    this.leadStamp = performance.now();
    if (this.sound === "song") {
      this.phase = "lead";
      this.recording.arm();
      this.recording.seek(Math.max(0, this.sectionStart + this.sync));
      this.recording.pause();
    } else {
      this.phase = "audio";
      this.anchor = this.sectionStart - 0.45;
      this.audioOrigin = this.piano.now;
    }
    for (const note of this.notes) {
      if (note.t < this.sectionStart - 0.05) note.state = "skip";
      else note.state = note.base === "skip" ? "wait" : note.base;
      note.sounded = false;
      note.judgement = undefined;
      note.resolvedAt = undefined;
    }
    this.bedIndex = this.firstIndex(chart.bed, this.sectionStart - 0.2);
    this.lastFollow = Number.NaN;
    this.pendingJump = null;
    this.tickIndex = Math.max(0, this.ticks.findIndex((t) => t >= this.sectionStart - 0.05));
    this.noteScan = 0;
    this.combo = 0;
  }

  private follow(songTime: number) {
    const prev = this.lastFollow;
    if (!Number.isFinite(prev) || Math.abs(songTime - prev) < 0.35) {
      this.lastFollow = songTime;
      this.pendingJump = null;
      return;
    }
    if (this.pendingJump === null || Math.abs(songTime - this.pendingJump) > 0.25) {
      this.pendingJump = songTime;
      return;
    }
    this.lastFollow = songTime;
    this.pendingJump = null;
    for (const note of this.notes) {
      if (note.base === "auto") continue;
      if (note.t < songTime - GOOD) {
        if (note.state === "wait") note.state = "skip";
      } else if (note.t > songTime + 0.05 && note.base !== "skip") {
        note.state = note.base;
        note.sounded = false;
        note.judgement = undefined;
        note.resolvedAt = undefined;
      }
    }
    this.bedIndex = this.firstIndex(chart.bed, songTime - 0.2);
    this.noteScan = 0;
    while (this.noteScan < this.notes.length && this.notes[this.noteScan].t < songTime - 0.05) {
      this.noteScan++;
    }
  }

  private finish() {
    this.ended = true;
    this.running = false;
    if (this.sound === "song") this.recording.pause();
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
    const next = this.lyrics[current + 1];
    const upcoming = next ? next.t - songTime : Infinity;
    const from = Math.max(0, current - 3);
    const lyric =
      current < 0 && upcoming > 3.2
        ? []
        : this.lyrics.slice(from, Math.min(this.lyrics.length, from + 8)).map((item, index) => ({
            text: item.text,
            on: from + index === current && current >= 0,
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
      sound: this.sound,
      usedPiano: this.usedPiano,
    };
  }

  private pulseIdle() {
    this.draw(this.songTime());
    window.setTimeout(() => {
      if (!this.running) this.draw(this.songTime());
    }, 340);
  }

  private keyboard() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const whiteH = Math.min(h * 0.28, Math.max(h * 0.2, w * 0.11));
    const margin = Math.max(6, w * 0.012);
    const whitesSrc = chart.keys.map((key, lane) => ({ key, lane })).filter((item) => !item.key.black);
    const gap = Math.max(1, w * 0.0016);
    const whiteW = (w - margin * 2 - gap * (whitesSrc.length - 1)) / whitesSrc.length;
    const top = h - whiteH;
    const whites: PianoKey[] = whitesSrc.map(({ key, lane }, index) => ({
      x: margin + index * (whiteW + gap),
      y: top,
      w: whiteW,
      h: whiteH,
      midi: key.midi,
      lane,
      black: false,
      name: key.name,
      letter: key.key.toUpperCase(),
    }));
    const whiteByMidi = new Map(whites.map((key) => [key.midi, key]));
    const blacks: PianoKey[] = chart.keys.flatMap((key, lane) => {
      if (!key.black) return [];
      const left = whiteByMidi.get(key.midi - 1);
      const right = whiteByMidi.get(key.midi + 1);
      if (!left || !right) return [];
      const bw = whiteW * 0.62;
      const x = (left.x + left.w + right.x) / 2 - bw / 2;
      return [
        {
          x,
          y: top,
          w: bw,
          h: whiteH * 0.62,
          midi: key.midi,
          lane,
          black: true,
          name: key.name,
          letter: key.key.toUpperCase(),
        },
      ];
    });
    return { whites, blacks, top, whiteH };
  }

  private keyForLane(lane: number, board = this.keyboard()) {
    return [...board.whites, ...board.blacks].find((key) => key.lane === lane) ?? board.whites[0];
  }

  private draw(songTime: number) {
    const ctx = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const board = this.keyboard();
    const landY = board.top;
    const vanishY = h * 0.04;
    const now = this.piano.now;

    const wash = ctx.createLinearGradient(0, 0, 0, landY);
    wash.addColorStop(0, "rgba(244,239,230,0.015)");
    wash.addColorStop(1, "rgba(244,239,230,0)");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, landY);

    const travel = chart.leadIn;
    const yOf = (remain: number) => landY - (remain / travel) * (landY - vanishY);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const note of this.notes) {
      if (note.state === "auto" || note.state === "skip") continue;
      const dur = Math.max(0.09, note.dur / 1000);
      const bottomRemain = note.t - songTime;
      const topRemain = bottomRemain + dur;
      if (bottomRemain > travel || topRemain < -0.35) continue;
      const key = this.keyForLane(note.lane, board);
      const yTop = yOf(Math.min(topRemain, travel));
      const yBot = yOf(Math.max(bottomRemain, -0.35));
      const missed = note.state === "miss";
      const hit = note.state === "hit";
      ctx.globalAlpha = missed ? 0.28 : hit ? Math.max(0, 1 - (songTime - (note.resolvedAt ?? songTime)) * 3.2) : 1;
      if (ctx.globalAlpha <= 0.02 || yBot - yTop < 2) {
        ctx.globalAlpha = 1;
        continue;
      }
      const inset = key.black ? key.w * 0.08 : key.w * 0.14;
      const x = key.x + inset;
      const bw = key.w - inset * 2;
      roundRect(ctx, x, yTop, bw, yBot - yTop, Math.min(6, bw * 0.2));
      const grad = ctx.createLinearGradient(x, yTop, x, yBot);
      if (missed) {
        grad.addColorStop(0, "#6a5a68");
        grad.addColorStop(1, "#3a3038");
      } else {
        grad.addColorStop(0, "#d7ecff");
        grad.addColorStop(0.18, "#7ec4ff");
        grad.addColorStop(1, "#2f7fe0");
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = Math.max(1, bw * 0.06);
      ctx.strokeStyle = missed ? "transparent" : "rgba(255,255,255,0.55)";
      ctx.stroke();
      ctx.fillStyle = missed ? "#efe8e4" : "#f7fbff";
      ctx.font = `700 ${Math.max(10, bw * 0.72)}px Outfit, sans-serif`;
      ctx.fillText(key.letter, x + bw / 2, Math.min(yBot - 10, yTop + Math.max(12, (yBot - yTop) * 0.72)));
      ctx.globalAlpha = 1;
    }

    this.drawKeyboard(ctx, board, now);
  }

  private drawKeyboard(
    ctx: CanvasRenderingContext2D,
    board: ReturnType<Game["keyboard"]>,
    now: number,
  ) {
    ctx.fillStyle = "#9c2b32";
    ctx.fillRect(board.whites[0].x, board.top - 3, board.whites[board.whites.length - 1].x + board.whites[0].w - board.whites[0].x, 3);

    const lit = (lane: number) => this.held[lane] || now < this.flashUntil[lane];

    for (const key of board.whites) {
      const on = lit(key.lane);
      const grad = ctx.createLinearGradient(key.x, key.y, key.x, key.y + key.h);
      if (on) {
        grad.addColorStop(0, "#fff6df");
        grad.addColorStop(0.45, "#ffd78a");
        grad.addColorStop(1, "#e7b15a");
      } else {
        grad.addColorStop(0, "#fffaf3");
        grad.addColorStop(1, "#e6dfd2");
      }
      roundRect(ctx, key.x, key.y, key.w, key.h, Math.min(10, key.w * 0.12));
      ctx.fillStyle = grad;
      ctx.fill();
      if (on) {
        ctx.save();
        ctx.shadowColor = "rgba(90,170,255,0.85)";
        ctx.shadowBlur = 16;
        ctx.strokeStyle = "#8ec8ff";
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
    }

    for (const key of board.blacks) {
      const on = lit(key.lane);
      roundRect(ctx, key.x, key.y, key.w, key.h, Math.min(7, key.w * 0.16));
      const grad = ctx.createLinearGradient(key.x, key.y, key.x, key.y + key.h);
      if (on) {
        grad.addColorStop(0, "#5a4a32");
        grad.addColorStop(0.4, "#2c2418");
        grad.addColorStop(1, "#1a140e");
      } else {
        grad.addColorStop(0, "#3a3444");
        grad.addColorStop(0.35, "#1c1824");
        grad.addColorStop(1, "#100e14");
      }
      ctx.fillStyle = grad;
      ctx.fill();
      if (on) {
        ctx.save();
        ctx.shadowColor = "rgba(90,170,255,0.9)";
        ctx.shadowBlur = 14;
        ctx.strokeStyle = "#9fd4ff";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const key of board.whites) {
      const on = lit(key.lane);
      ctx.save();
      ctx.beginPath();
      ctx.rect(key.x, key.y + key.h * 0.62, key.w, key.h * 0.38);
      ctx.clip();
      ctx.fillStyle = on ? "#1c3f68" : "#3a3128";
      ctx.font = `700 ${Math.max(9, key.w * 0.34)}px Outfit, sans-serif`;
      ctx.fillText(key.letter, key.x + key.w / 2, key.y + key.h * 0.76);
      ctx.font = `500 ${Math.max(7, key.w * 0.16)}px Outfit, sans-serif`;
      ctx.fillText(key.name, key.x + key.w / 2, key.y + key.h * 0.9);
      ctx.restore();
    }
    for (const key of board.blacks) {
      const on = lit(key.lane);
      ctx.save();
      ctx.beginPath();
      ctx.rect(key.x, key.y, key.w, key.h);
      ctx.clip();
      ctx.fillStyle = on ? "#e7f3ff" : "#f4efe6";
      ctx.font = `700 ${Math.min(16, Math.max(7, key.w * 0.46))}px Outfit, sans-serif`;
      ctx.fillText(key.letter, key.x + key.w / 2, key.y + key.h * 0.58);
      ctx.font = `500 ${Math.min(10, Math.max(5, key.w * 0.22))}px Outfit, sans-serif`;
      ctx.fillText(key.name, key.x + key.w / 2, key.y + key.h * 0.82);
      ctx.restore();
    }
  }
}

interface PianoKey {
  x: number;
  y: number;
  w: number;
  h: number;
  midi: number;
  lane: number;
  black: boolean;
  name: string;
  letter: string;
}

function inside(key: PianoKey, x: number, y: number) {
  return x >= key.x && x <= key.x + key.w && y >= key.y && y <= key.y + key.h;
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
