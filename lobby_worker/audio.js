// Sound effects using the Web Audio API.
const AudioContext = window.AudioContext || window.webkitAudioContext;
const MUTE_STORAGE_KEY = "pongo_muted";

let audioCtx = null;
let muted = readStoredMute();

function readStoredMute() {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function isMuted() {
  return muted;
}

export function setMuted(nextMuted) {
  muted = Boolean(nextMuted);
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(muted));
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  return muted;
}

export function toggleMuted() {
  return setMuted(!muted);
}

export function initAudio() {
  if (!AudioContext) return;
  if (!audioCtx) {
    audioCtx = new AudioContext();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
}

function scheduleTone({
  freq,
  endFreq = null,
  rampDuration = null,
  wave = "triangle",
  startOffset = 0,
  duration,
  vol = 0.09,
  volEnd = 0.008,
}) {
  const start = audioCtx.currentTime + startOffset;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);

  osc.type = wave;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, start + (rampDuration ?? duration));
  }

  gain.gain.setValueAtTime(vol, start);
  gain.gain.exponentialRampToValueAtTime(volEnd, start + duration);
  osc.start(start);
  osc.stop(start + duration);
}

export function playSound(type) {
  if (muted || !audioCtx) return;

  switch (type) {
    case "paddle":
      scheduleTone({ freq: 520, duration: 0.075, vol: 0.07, volEnd: 0.006 });
      break;
    case "wall":
      scheduleTone({ freq: 260, wave: "sine", duration: 0.06, vol: 0.06, volEnd: 0.006 });
      break;
    case "score":
      scheduleTone({ freq: 400, endFreq: 800, rampDuration: 0.2, duration: 0.28 });
      break;
    case "victory":
      [523, 659, 784].forEach((freq, i) => {
        scheduleTone({ freq, startOffset: i * 0.14, duration: 0.28 });
      });
      break;
  }
}
