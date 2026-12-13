export type SoundKind =
  | "click"
  | "toggle"
  | "add"
  | "delete"
  | "connect"
  | "history"
  | "play"
  | "pause"
  | "success"
  | "error";

/** Must match the literal inspected by setSoundEnabled below. */
export const SOUND_STORAGE_KEY = "buildsys.sound.v1";

const listeners = new Set<() => void>();
let enabledCache: boolean | null = null;

function readEnabled(): boolean {
  if (enabledCache !== null) return enabledCache;
  try {
    const raw =
      window.localStorage.getItem(SOUND_STORAGE_KEY) ??
      window.localStorage.getItem("archflow.sound.v1");
    enabledCache = raw !== "off";
  } catch {
    enabledCache = true;
  }
  return enabledCache;
}

export function subscribeSound(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function getSoundSnapshot(): boolean {
  return readEnabled();
}

export function getServerSoundSnapshot(): boolean {
  return true;
}

export function setSoundEnabled(next: boolean) {
  enabledCache = next;
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, next ? "on" : "off");
  } catch {
    /* storage unavailable: preference still applies for this session */
  }
  listeners.forEach((listener) => listener());
}

let context: AudioContext | null = null;

function ensureContext(): AudioContext | null {
  try {
    if (!context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      context = new Ctor();
    }
    if (context.state === "suspended") void context.resume();
    return context;
  } catch {
    return null;
  }
}

/* Short, quiet synthesized blips. One oscillator per note, exponential decay,
   gain kept low so the whole set reads as polish, not noise. */
const NOTES: Record<SoundKind, { freq: number; end?: number; ms: number; gain: number; type: OscillatorType }[]> = {
  click: [{ freq: 1250, ms: 28, gain: 0.025, type: "triangle" }],
  toggle: [{ freq: 620, end: 920, ms: 60, gain: 0.035, type: "sine" }],
  add: [
    { freq: 720, ms: 55, gain: 0.04, type: "sine" },
    { freq: 1080, ms: 70, gain: 0.035, type: "sine" },
  ],
  delete: [{ freq: 320, end: 150, ms: 85, gain: 0.04, type: "triangle" }],
  connect: [
    { freq: 880, ms: 50, gain: 0.035, type: "sine" },
    { freq: 1320, ms: 65, gain: 0.03, type: "sine" },
  ],
  history: [{ freq: 520, end: 780, ms: 50, gain: 0.03, type: "triangle" }],
  play: [{ freq: 600, end: 920, ms: 65, gain: 0.04, type: "sine" }],
  pause: [{ freq: 920, end: 600, ms: 65, gain: 0.04, type: "sine" }],
  success: [
    { freq: 840, ms: 60, gain: 0.035, type: "sine" },
    { freq: 1260, ms: 80, gain: 0.03, type: "sine" },
  ],
  error: [{ freq: 170, ms: 110, gain: 0.045, type: "sawtooth" }],
};

export function playSound(kind: SoundKind) {
  if (!readEnabled()) return;
  const ctx = ensureContext();
  if (!ctx) return;
  const notes = NOTES[kind];
  const startedAt = ctx.currentTime;
  notes.forEach((note, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const at = startedAt + index * 0.045;
    const duration = note.ms / 1000;
    osc.type = note.type;
    osc.frequency.setValueAtTime(note.freq, at);
    if (note.end) osc.frequency.exponentialRampToValueAtTime(note.end, at + duration);
    gain.gain.setValueAtTime(note.gain, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration + 0.01);
  });
}

export function isSoundKind(value: string | undefined): value is SoundKind {
  return value !== undefined && value in NOTES;
}
