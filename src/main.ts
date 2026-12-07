import "./style.css";
import { Game, LANES, rankFor, type Density, type Judgement, type StartOptions } from "./game";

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
const keysEl = document.querySelector<HTMLElement>("#keys")!;
const sectionsEl = document.querySelector<HTMLElement>("#sections")!;

const speedEl = document.querySelector<HTMLSelectElement>("#speed")!;
const backingEl = document.querySelector<HTMLInputElement>("#backing")!;
const loopEl = document.querySelector<HTMLInputElement>("#loop")!;
const calibrateEl = document.querySelector<HTMLInputElement>("#calibrate")!;
const calibrateLabel = document.querySelector<HTMLElement>("#calibrate-label")!;

let sectionIndex = 0;
let judgeTimer = 0;

const game = new Game(canvas, {
  onFrame: (frame) => {
    sectionEl.textContent = frame.section;
    scoreEl.textContent = frame.score.toLocaleString();
    comboEl.textContent = frame.combo > 1 ? `${frame.combo} combo` : "combo 0";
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
  },
  onJudge: (label, kind) => {
    judgeEl.textContent = label;
    judgeEl.className = `judge show ${kind}`;
    window.clearTimeout(judgeTimer);
    judgeTimer = window.setTimeout(() => {
      judgeEl.className = "judge";
    }, 700);
  },
  onFlash: (lane) => {
    keysEl.children[lane]?.classList.add("flash");
    window.setTimeout(() => keysEl.children[lane]?.classList.remove("flash"), 120);
  },
  onEnd: (result) => {
    const ratio = result.total ? result.hits / result.total : 0;
    const pct = Math.round(ratio * 100);
    document.querySelector("#result-kicker")!.textContent = result.listen
      ? "Listening pass"
      : result.density === "tune"
        ? "That was the tune"
        : "Every picked note";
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
});

game.keys.forEach((key, lane) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `key ${LANES[lane].black ? "black" : "white"}`;
  button.dataset.lane = String(lane);
  const letter = document.createElement("span");
  letter.className = "letter";
  letter.textContent = key.key.toUpperCase();
  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = key.name;
  button.append(letter, name);
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    game.hold(lane, true);
    button.classList.add("down");
    game.press(lane);
  });
  const up = () => {
    game.hold(lane, false);
    button.classList.remove("down");
  };
  button.addEventListener("pointerup", up);
  button.addEventListener("pointerleave", up);
  keysEl.append(button);
});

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
  };
}

function hidePanels() {
  menuEl.classList.add("hidden");
  pausedEl.classList.add("hidden");
  resultsEl.classList.add("hidden");
}

async function begin(listen: boolean) {
  hidePanels();
  await game.start(options(listen));
}

document.querySelector("#play")!.addEventListener("click", () => void begin(false));
document.querySelector("#listen")!.addEventListener("click", () => void begin(true));
document.querySelector("#again")!.addEventListener("click", () => void begin(false));
document.querySelector("#menu-back")!.addEventListener("click", () => {
  resultsEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  showBest();
});
document.querySelector("#resume")!.addEventListener("click", () => {
  pausedEl.classList.add("hidden");
  void game.togglePause();
});
document.querySelector("#retry")!.addEventListener("click", () => {
  pausedEl.classList.add("hidden");
  void begin(false);
});

calibrateEl.addEventListener("input", () => {
  const value = Number(calibrateEl.value);
  calibrateLabel.textContent = `${value > 0 ? "+" : ""}${value} ms`;
});

const byCode: Record<string, number> = {
  KeyA: 0,
  KeyS: 1,
  KeyD: 2,
  KeyF: 3,
  KeyG: 4,
  KeyH: 5,
  KeyJ: 6,
};

function laneOf(event: KeyboardEvent) {
  if (event.code in byCode) return byCode[event.code];
  const letter = event.key.toLowerCase();
  const byLetter: Record<string, number> = { a: 0, s: 1, d: 2, f: 3, g: 4, h: 5, j: 6 };
  return letter in byLetter ? byLetter[letter] : null;
}

window.addEventListener("keydown", (event) => {
  if (event.repeat) return;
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
  keysEl.children[lane]?.classList.add("down");
  game.press(lane);
});

window.addEventListener("keyup", (event) => {
  const lane = laneOf(event);
  if (lane === null) return;
  game.hold(lane, false);
  keysEl.children[lane]?.classList.remove("down");
});

window.addEventListener("resize", () => {
  game.resize();
});

function showBest() {
  const tune = Number(localStorage.getItem("wow-best-tune") || 0);
  const pick = Number(localStorage.getItem("wow-best-picking") || 0);
  const bits = [];
  if (tune) bits.push(`Tune best ${tune.toLocaleString()}`);
  if (pick) bits.push(`Picking best ${pick.toLocaleString()}`);
  bestEl.textContent = bits.join(" · ");
}

showBest();
void document.fonts?.load("700 16px Outfit");

export type { Judgement };
