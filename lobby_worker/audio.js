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

export function playSound(type) {
  if (muted || !audioCtx) return;

  const playTone = (freq, waveType, duration, vol = 0.09, volEnd = 0.008) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (Array.isArray(freq)) {
      freq.forEach((f, i) => {
        osc.frequency.setValueAtTime(f, audioCtx.currentTime + i * 0.15);
      });
    } else {
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    }

    osc.type = waveType;
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(volEnd, audioCtx.currentTime + duration);

    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  };

  switch (type) {
    case "paddle":
      playTone(520, "triangle", 0.075, 0.07, 0.006);
      break;
    case "wall":
      playTone(260, "sine", 0.06, 0.06, 0.006);
      break;
    case "score": {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.frequency.setValueAtTime(400, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(800, audioCtx.currentTime + 0.2);
      osc.type = "triangle";
      gain.gain.setValueAtTime(0.09, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.008, audioCtx.currentTime + 0.28);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.28);
      break;
    }
    case "victory":
      [0, 0.14, 0.28].forEach((delay, i) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.frequency.setValueAtTime([523, 659, 784][i], audioCtx.currentTime + delay);
        osc.type = "triangle";
        gain.gain.setValueAtTime(0.09, audioCtx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.008, audioCtx.currentTime + delay + 0.28);
        osc.start(audioCtx.currentTime + delay);
        osc.stop(audioCtx.currentTime + delay + 0.28);
      });
      break;
  }
}
