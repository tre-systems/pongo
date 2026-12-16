// Countdown, victory, and reconnect overlays — pure DOM, no game/FSM state.
import { playSound } from "./audio.js";

let localCountdownGen = 0;
let numberHideTimer = null;
let previousFocus = null;

// Animated 3-2-1-GO! countdown for local games. Resolves true if completed,
// or false if cancelled early (e.g. player quit mid-countdown).
export async function showCountdown() {
  const token = ++localCountdownGen;
  const el = document.getElementById("countdown");
  for (const text of ["3", "2", "1", "GO!"]) {
    if (token !== localCountdownGen) return false;
    el.textContent = text;
    el.classList.add("show");
    playSound("paddle");
    await new Promise((r) => setTimeout(r, 600));
    if (token !== localCountdownGen) return false;
    el.classList.remove("show");
    await new Promise((r) => setTimeout(r, 100));
  }
  return token === localCountdownGen;
}

// Single countdown number flashed on a server-driven multiplayer countdown.
export function showCountdownNumber(n) {
  const el = document.getElementById("countdown");
  if (numberHideTimer) {
    clearTimeout(numberHideTimer);
    numberHideTimer = null;
  }
  el.textContent = n > 0 ? n.toString() : "GO!";
  el.classList.add("show");
  playSound("paddle");
  numberHideTimer = setTimeout(() => {
    el.classList.remove("show");
    numberHideTimer = null;
  }, 800);
}

export function hideCountdownNumber() {
  localCountdownGen += 1;
  if (numberHideTimer) {
    clearTimeout(numberHideTimer);
    numberHideTimer = null;
  }
  const el = document.getElementById("countdown");
  if (el) el.classList.remove("show");
}

export function showVictory(winner, scores = null) {
  playSound("victory");
  const overlay = document.getElementById("victoryOverlay");
  const text = document.getElementById("victoryText");
  const scoreEl = document.getElementById("victoryScore");

  if (winner === "you") {
    text.textContent = "VICTORY";
    text.className = "status-win";
  } else {
    text.textContent = "DEFEAT";
    text.className = "status-lose";
  }

  if (scoreEl) {
    scoreEl.textContent = scores ? `FINAL ${scores[0]} : ${scores[1]}` : "";
  }

  const btn = document.getElementById("playAgainBtn");
  btn.textContent = "Play Again";
  btn.disabled = false;

  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  overlay.classList.add("show");
  document.body.classList.remove("game-active");
  btn.focus();
}

export function hideVictoryOverlay() {
  const overlay = document.getElementById("victoryOverlay");
  if (!overlay) return;
  const focusWasInside = overlay.contains(document.activeElement);
  overlay.classList.remove("show");
  if (focusWasInside && previousFocus && previousFocus.isConnected && !previousFocus.disabled) {
    previousFocus.focus();
  }
  previousFocus = null;
}

export function showReconnectOverlay(text) {
  const overlay = document.getElementById("reconnectOverlay");
  if (!overlay) return;
  document.getElementById("reconnectText").textContent = text;
  overlay.classList.add("show");
}

export function hideReconnectOverlay() {
  const overlay = document.getElementById("reconnectOverlay");
  if (overlay) overlay.classList.remove("show");
}
