import "./style.css";
import chart from "./chart.json";
import { Game, rankFor, type Density, type Judgement, type SoundMode, type StartOptions } from "./game";
import { Recording } from "./youtube";

const canvas = document.querySelector<HTMLCanvasElement>("#highway");
if (!canvas) throw new Error("Missing highway.");

const sectionEl = document.querySelector<HTMLElement>("#section")!;
const scoreEl = document.querySelector<HTMLElement>("#score")!;
const comboEl = document.querySelector<HTMLElement>("#combo")!;
const multEl = document.querySelector<HTMLElement>("#mult")!;
const clockEl = document.querySelector<HTMLElement>("#clock")!;
const progressEl = document.querySelector<HTMLElement>("#progress")!;
const judgeEl = document.querySelector<HTMLElement>("#judge")!;
const lyricEl = document.querySelector<HTMLElement>("#lyric")!;
const menuEl = document.querySelector<HTMLElement>("#menu")!;
const pausedEl = document.querySelector<HTMLElement>("#paused")!;
const resultsEl = document.querySelector<HTMLElement>("#results")!;
const bestEl = document.querySelector<HTMLElement>("#best")!;
const sectionsEl = document.querySelector<HTMLElement>("#sections")!;

const speedEl = document.querySelector<HTMLSelectElement>("#speed")!;
const backingEl = document.querySelector<HTMLInputElement>("#backing")!;
const loopEl = document.querySelector<HTMLInputElement>("#loop")!;
const calibrateEl = document.querySelector<HTMLInputElement>("#calibrate")!;
const calibrateLabel = document.querySelector<HTMLElement>("#calibrate-label")!;
const syncEl = document.querySelector<HTMLInputElement>("#sync")!;
const syncLabel = document.querySelector<HTMLElement>("#sync-label")!;
const unlockEl = document.querySelector<HTMLButtonElement>("#unlock")!;
const backingLabel = document.querySelector<HTMLElement>("#backing-label")!;
const recordNote = document.querySelector<HTMLElement>("#record-note")!;

const recording = new Recording("yt");
recording.load();
recording.whenReady(() => {
  recordNote.textContent = recording.ok ? "Official recording · Heist or Hit" : "Recording unavailable — piano only still works";
  document.querySelector("#yt")?.setAttribute("data-yt-ready", recording.ok ? "1" : "0");
});
recording.onBlocked = () => {
  recordNote.textContent = "YouTube blocked the player in this browser. The piano will play it instead.";
};

let sectionIndex = 0;
let judgeTimer = 0;

const game = new Game(canvas, {
  onFrame: (frame) => {
    sectionEl.textContent = frame.section;
    scoreEl.textContent = frame.score.toLocaleString();
    comboEl.textContent = `${frame.combo} combo`;
    multEl.textContent = `×${frame.mult}`;
    const shown = Math.max(0, frame.songTime);
    const min = Math.floor(shown / 60);
    const sec = Math.floor(shown % 60);
    clockEl.textContent = `${min}:${sec.toString().padStart(2, "0")}`;
    progressEl.style.width = `${Math.max(0, Math.min(1, frame.songTime / frame.duration)) * 100}%`;
    lyricEl.replaceChildren();
    frame.lyric.forEach((part, index) => {
      const previous = frame.lyric[index - 1];
      const held = previous?.text.endsWith("-") && part.text.replace(/-+$/g, "").length === 1 && !part.text.endsWith("-");
      if (held) return;
      if (index > 0 && !previous.text.endsWith("-")) lyricEl.append(document.createTextNode(" "));
      const node = document.createElement(part.on ? "b" : "span");
      node.textContent = part.text.replace(/-+$/g, "");
      lyricEl.append(node);
    });
    clockEl.dataset.t = frame.songTime.toFixed(3);
    canvas.dataset.voiced = String(frame.voiced);
    canvas.dataset.audio = game.piano.state;
    canvas.dataset.sound = frame.sound;
    if (frame.usedPiano) {
      recordNote.textContent = "The recording didn't start, so the piano is playing it.";
    }
  },
  onJudge: (label, kind) => {
    judgeEl.textContent = label;
    judgeEl.className = `judge show ${kind}`;
    window.clearTimeout(judgeTimer);
    judgeTimer = window.setTimeout(() => {
      judgeEl.className = "judge";
    }, 700);
  },
  onFlash: () => {},
  onEnd: (result) => {
    const ratio = result.total ? result.hits / result.total : 0;
    const pct = Math.round(ratio * 100);
    document.querySelector("#result-kicker")!.textContent = result.listen
      ? "Listening pass"
      : result.density === "tune"
      ? "That was the melody"
      : "The full line";
    document.querySelector("#result-rank")!.textContent = result.listen ? "You heard it through" : rankFor(ratio);
    document.querySelector("#result-detail")!.textContent = result.listen
      ? "The arrangement played itself. Your turn whenever you want it."
      : `${pct}% hit · ${result.perfects} perfect · best combo ${result.maxCombo} · ${result.score.toLocaleString()} points`;
    if (!result.listen && result.total > 0) {
      const key = `wow-best-${result.density}`;
      const prev = Number(localStorage.getItem(key) || 0);
      if (result.score > prev) localStorage.setItem(key, String(result.score));
    }
    showBest();
    resultsEl.classList.remove("hidden");
    pausedEl.classList.add("hidden");
    menuEl.classList.add("hidden");
  },
}, recording);

const pointers = new Map<number, number>();

const laneFromPointer = (event: PointerEvent) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
  return game.laneAt(x, y);
};

canvas.addEventListener("pointerdown", (event) => {
  const lane = laneFromPointer(event);
  if (lane === null) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, lane);
  game.hold(lane, true);
  game.press(lane);
});

function releasePointer(event: PointerEvent) {
  const lane = pointers.get(event.pointerId);
  pointers.delete(event.pointerId);
  if (lane !== undefined) game.hold(lane, false);
}

canvas.addEventListener("pointerup", releasePointer);
canvas.addEventListener("pointercancel", releasePointer);

game.sections.forEach((part, index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = part.name.replace(" - Vocalisations", "");
  if (index === 0) button.classList.add("on");
  button.addEventListener("click", () => {
    sectionIndex = index;
    for (const child of Array.from(sectionsEl.children)) child.classList.remove("on");
    button.classList.add("on");
  });
  sectionsEl.append(button);
});

function soundMode(): SoundMode {
  const value = document.querySelector<HTMLInputElement>('input[name="sound"]:checked')?.value;
  return value === "piano" ? "piano" : "song";
}

function options(listen: boolean): StartOptions {
  const density = (document.querySelector<HTMLInputElement>('input[name="density"]:checked')?.value ??
    "tune") as Density;
  return {
    section: sectionIndex,
    density,
    speed: Number(speedEl.value),
    listen,
    backing: backingEl.checked,
    loop: loopEl.checked,
    calibrate: Number(calibrateEl.value) / 1000,
    sound: soundMode(),
    sync: Number(syncEl.value) / 1000,
  };
}

function hidePanels() {
  menuEl.classList.add("hidden");
  pausedEl.classList.add("hidden");
  resultsEl.classList.add("hidden");
}

function armAudio() {
  game.piano.unlock();
  const nudged = recording.nudge();
  unlockEl.classList.add("hidden");
  if (!nudged) {
    recordNote.textContent = "Still loading the recording. Piano only works until it appears.";
  }
}

function begin(listen: boolean) {
  if (!unlockEl.classList.contains("hidden")) armAudio();
  game.piano.unlock();
  if (soundMode() === "song" && !recording.hasGesture) recording.nudge();
  hidePanels();
  game.start(options(listen));
}

unlockEl.addEventListener("click", () => {
  armAudio();
});

document.querySelector("#play")!.addEventListener("click", () => begin(false));
document.querySelector("#listen")!.addEventListener("click", () => begin(true));
document.querySelector("#again")!.addEventListener("click", () => begin(false));
document.querySelector("#menu-back")!.addEventListener("click", () => {
  resultsEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  showBest();
});
document.querySelector("#resume")!.addEventListener("click", () => {
  pausedEl.classList.add("hidden");
  game.piano.unlock();
  game.togglePause();
});
document.querySelector("#retry")!.addEventListener("click", () => {
  pausedEl.classList.add("hidden");
  void begin(false);
});

calibrateEl.addEventListener("input", () => {
  const value = Number(calibrateEl.value);
  calibrateLabel.textContent = `${value > 0 ? "+" : ""}${value} ms`;
});

syncEl.addEventListener("input", () => {
  const value = Number(syncEl.value);
  syncLabel.textContent = `${value > 0 ? "+" : ""}${value} ms`;
  game.setSync(value / 1000);
});

function reflectSound() {
  const piano = soundMode() === "piano";
  backingLabel.hidden = !piano;
}
for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[name="sound"]'))) {
  input.addEventListener("change", reflectSound);
}
reflectSound();

const byCode: Record<string, number> = {};
const byLabel: Record<string, number> = {};
chart.keys.forEach((key, lane) => {
  byCode[key.code] = lane;
  byLabel[key.key.toLowerCase()] = lane;
});

function laneOf(event: KeyboardEvent) {
  if (event.code in byCode) return byCode[event.code];
  const label = event.key.toLowerCase();
  return label in byLabel ? byLabel[label] : null;
}

window.addEventListener("keydown", (event) => {
  if (event.repeat) return;
  if (!unlockEl.classList.contains("hidden")) {
    if (event.key === "Enter" || event.code === "Space") {
      event.preventDefault();
      armAudio();
    }
    return;
  }
  if (event.key === "Escape" || event.code === "Space") {
    event.preventDefault();
    if (!menuEl.classList.contains("hidden") || !resultsEl.classList.contains("hidden")) return;
    const willPause = pausedEl.classList.contains("hidden");
    void game.togglePause();
    pausedEl.classList.toggle("hidden", !willPause);
    return;
  }
  if (event.key === "Enter" && !menuEl.classList.contains("hidden")) {
    event.preventDefault();
    void begin(false);
    return;
  }
  const lane = laneOf(event);
  if (lane === null) return;
  event.preventDefault();
  game.hold(lane, true);
  game.press(lane);
});

window.addEventListener("keyup", (event) => {
  const lane = laneOf(event);
  if (lane === null) return;
  game.hold(lane, false);
});

window.addEventListener("resize", () => {
  game.resize();
});

function showBest() {
  const tune = Number(localStorage.getItem("wow-best-tune") || 0);
  const pick = Number(localStorage.getItem("wow-best-picking") || 0);
  const bits = [];
  if (tune) bits.push(`Melody best ${tune.toLocaleString()}`);
  if (pick) bits.push(`Full line best ${pick.toLocaleString()}`);
  bestEl.textContent = bits.join(" · ");
}

showBest();
void document.fonts?.load("700 16px Outfit");

export type { Judgement };
