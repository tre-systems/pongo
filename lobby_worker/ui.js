// DOM and UI controller — renders FSM state, scoreboard, telemetry, and
// lobby/invite controls without holding FSM transition rules or socket logic.
import { isMuted, playSound, toggleMuted } from "./audio.js";

let lastScore = [0, 0];
let scoreFlashTimer = null;
let copyFeedbackTimer = null;

export function getLastScore() {
  return lastScore;
}

export function syncScoreDisplay(left, right, { silent = false } = {}) {
  const el = document.getElementById("score");
  if (!el) return;

  if (!silent && (left !== lastScore[0] || right !== lastScore[1])) {
    playSound("score");
    el.classList.add("flash");
    if (scoreFlashTimer) clearTimeout(scoreFlashTimer);
    scoreFlashTimer = setTimeout(() => {
      el.classList.remove("flash");
      scoreFlashTimer = null;
    }, 220);
  }
  lastScore = [left, right];
  el.textContent = `${left} : ${right}`;
}

export function resetScoreDisplay() {
  lastScore = [0, 0];
  if (scoreFlashTimer) {
    clearTimeout(scoreFlashTimer);
    scoreFlashTimer = null;
  }
  const el = document.getElementById("score");
  if (el) {
    el.classList.remove("flash");
    el.textContent = "0 : 0";
  }
}

export function updateMetricsDisplay(fps, pingMs) {
  const fpsEl = document.getElementById("fps");
  const pingEl = document.getElementById("ping");
  if (fpsEl) fpsEl.textContent = fps > 0 ? String(Math.round(fps)) : "--";
  if (pingEl) pingEl.textContent = pingMs > 0 ? String(Math.round(pingMs)) : "--";
}

export function updateSideLabels({ isLocal, playerId }) {
  const leftEl = document.getElementById("leftSideLabel");
  const rightEl = document.getElementById("rightSideLabel");
  if (!leftEl || !rightEl) return;

  if (isLocal) {
    leftEl.textContent = "YOU";
    rightEl.textContent = "AI";
    leftEl.classList.add("side-active");
    rightEl.classList.remove("side-active");
  } else if (playerId === 1) {
    leftEl.textContent = "FOE";
    rightEl.textContent = "YOU";
    leftEl.classList.remove("side-active");
    rightEl.classList.add("side-active");
  } else {
    leftEl.textContent = "YOU";
    rightEl.textContent = "FOE";
    leftEl.classList.add("side-active");
    rightEl.classList.remove("side-active");
  }
}

export function announceStatus(message) {
  const el = document.getElementById("statusAnnouncement");
  if (el) el.textContent = message;
}

export function setInviteDetails({ code, shareUrl, feedbackText, tone = "accent" }) {
  document.getElementById("matchCode").value = code;
  const codeDisplay = document.getElementById("gameCodeDisplay");
  if (codeDisplay) codeDisplay.textContent = code;

  const shareInput = document.getElementById("shareLinkInput");
  if (shareInput) shareInput.value = shareUrl;

  const feedback = document.getElementById("copyFeedback");
  if (feedback && feedbackText !== undefined) {
    feedback.textContent = feedbackText;
    feedback.dataset.tone = tone;
  }
}

export function setJoinFormOpen(open) {
  const toggle = document.getElementById("joinCodeToggle");
  const form = document.getElementById("joinCodeForm");
  if (!toggle || !form) return;

  form.classList.toggle("show", open);
  toggle.setAttribute("aria-expanded", String(open));
  toggle.textContent = open ? "Cancel" : "Join with Code";
  if (open) {
    document.getElementById("joinCodeInput")?.focus();
  }
}

export function updateUIForState(state, GameState, { playerId = null } = {}) {
  const playBtn = document.getElementById("playBtn");
  const lobbyControls = document.getElementById("lobbyControls");
  const activeMatchControls = document.getElementById("activeMatchControls");
  const quitBtn = document.getElementById("quitBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const statusPill = document.getElementById("matchStatusPill");

  const setStatusPill = (label, tone) => {
    if (!statusPill) return;
    statusPill.textContent = label;
    statusPill.dataset.tone = tone;
  };

  pauseBtn.hidden = true;
  quitBtn.hidden = true;
  quitBtn.textContent = "Quit Game";

  switch (state) {
    case GameState.IDLE:
      playBtn.textContent = "Play Now";
      playBtn.disabled = false;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = false;
      activeMatchControls.hidden = true;
      setStatusPill("Ready", "ready");
      updateSideLabels({ isLocal: true, playerId: 0 });
      document.body.classList.remove("game-active");
      break;

    case GameState.COUNTDOWN_LOCAL:
      playBtn.textContent = "Starting...";
      playBtn.disabled = true;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      quitBtn.hidden = false;
      setStatusPill("VS AI", "local");
      updateSideLabels({ isLocal: true, playerId: 0 });
      break;

    case GameState.PLAYING_LOCAL:
      playBtn.textContent = "Playing vs AI";
      playBtn.disabled = false;
      playBtn.classList.add("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      pauseBtn.hidden = false;
      pauseBtn.textContent = "Pause";
      quitBtn.hidden = false;
      setStatusPill("VS AI", "local");
      updateSideLabels({ isLocal: true, playerId: 0 });
      document.body.classList.add("game-active");
      break;

    case GameState.PAUSED:
      playBtn.textContent = "Paused";
      playBtn.disabled = false;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      pauseBtn.hidden = false;
      pauseBtn.textContent = "Resume";
      quitBtn.hidden = false;
      setStatusPill("Paused", "warn");
      break;

    case GameState.CONNECTING:
      playBtn.textContent = "Connecting...";
      playBtn.disabled = true;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = false;
      setStatusPill("Connecting", "warn");
      updateSideLabels({ isLocal: false, playerId });
      break;

    case GameState.WAITING:
      playBtn.textContent = "Waiting...";
      playBtn.disabled = true;
      lobbyControls.hidden = true;
      activeMatchControls.hidden = false;
      setStatusPill("Waiting", "waiting");
      updateSideLabels({ isLocal: false, playerId });
      break;

    case GameState.COUNTDOWN_MULTI:
      playBtn.textContent = "Get Ready!";
      playBtn.disabled = true;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      setStatusPill("Starting", "live");
      updateSideLabels({ isLocal: false, playerId });
      break;

    case GameState.PLAYING_MULTI:
      playBtn.textContent = "In Match";
      playBtn.disabled = false;
      playBtn.classList.add("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      setStatusPill("Live", "live");
      updateSideLabels({ isLocal: false, playerId });
      document.body.classList.add("game-active");
      break;

    case GameState.GAME_OVER_LOCAL:
    case GameState.GAME_OVER_MULTI:
      playBtn.textContent = "Game Over";
      playBtn.disabled = false;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      setStatusPill("Finished", "ready");
      break;

    case GameState.RECONNECTING:
      playBtn.textContent = "Reconnecting...";
      playBtn.disabled = true;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      setStatusPill("Reconnecting", "warn");
      break;

    case GameState.DISCONNECTED:
      playBtn.textContent = "Disconnected";
      playBtn.disabled = false;
      playBtn.classList.remove("playing");
      lobbyControls.hidden = true;
      activeMatchControls.hidden = true;
      quitBtn.hidden = false;
      quitBtn.textContent = "Back to Menu";
      setStatusPill("Disconnected", "error");
      document.body.classList.remove("game-active");
      break;
  }
}

export function bindUIEvents({
  onPlayClick,
  onCreateMatch,
  onJoinWithCode,
  onQuitClick,
  onTogglePause,
  onPlayAgain,
  onQuitVictory,
  onLeave,
}) {
  if (navigator.maxTouchPoints > 0 || "ontouchstart" in window) {
    document.body.classList.add("touch-enabled");
  }

  // Sound mute toggle
  const muteBtn = document.getElementById("muteBtn");
  const syncMuteButton = () => {
    if (!muteBtn) return;
    const muted = isMuted();
    muteBtn.setAttribute("aria-pressed", String(muted));
    muteBtn.setAttribute("aria-label", muted ? "Unmute sound effects" : "Mute sound effects");
    muteBtn.classList.toggle("is-muted", muted);
    const label = muteBtn.querySelector(".utility-label");
    if (label) label.textContent = muted ? "Muted" : "Sound";
  };
  syncMuteButton();
  muteBtn?.addEventListener("click", () => {
    toggleMuted();
    syncMuteButton();
  });

  // Pop-out window button
  const popOutBtn = document.getElementById("popOutBtn");
  if (popOutBtn) {
    if (window.opener && window.innerWidth < 600) {
      popOutBtn.hidden = true;
    }
    popOutBtn.addEventListener("click", () => {
      window.open(
        "/",
        "GamePopout",
        "width=400,height=780,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes"
      );
    });
  }

  // Primary match & lobby actions
  document.getElementById("playBtn")?.addEventListener("click", onPlayClick);
  document.getElementById("createBtn")?.addEventListener("click", onCreateMatch);
  document.getElementById("pauseBtn")?.addEventListener("click", onTogglePause);
  document.getElementById("quitBtn")?.addEventListener("click", onQuitClick);
  document.getElementById("leaveBtn")?.addEventListener("click", onLeave);
  document.getElementById("playAgainBtn")?.addEventListener("click", onPlayAgain);
  document.getElementById("quitGameBtn")?.addEventListener("click", onQuitVictory);

  // Copy code button
  document.getElementById("copyCodeBtn")?.addEventListener("click", async () => {
    const code = document.getElementById("gameCodeDisplay")?.textContent ?? "";
    const feedback = document.getElementById("copyFeedback");
    try {
      await navigator.clipboard?.writeText(code);
      if (feedback) {
        feedback.textContent = "Code copied";
        feedback.dataset.tone = "accent";
      }
    } catch {
      const link = document.getElementById("shareLinkInput")?.value ?? "";
      try {
        await navigator.clipboard?.writeText(link);
        if (feedback) {
          feedback.textContent = "Link copied";
          feedback.dataset.tone = "accent";
        }
      } catch {
        if (feedback) {
          feedback.textContent = "Share the code above";
          feedback.dataset.tone = "muted";
        }
      }
    }
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(() => {
      if (feedback) feedback.textContent = "";
      copyFeedbackTimer = null;
    }, 2000);
  });

  // Native Web Share button
  const shareBtn = document.getElementById("shareLinkBtn");
  if (shareBtn && navigator.share) {
    shareBtn.hidden = false;
    shareBtn.addEventListener("click", async () => {
      const link = document.getElementById("shareLinkInput")?.value ?? "";
      try {
        await navigator.share({
          title: "Let's Play Pongo",
          text: "Join me for a match of Pongo!",
          url: link,
        });
      } catch {
        // User cancelled share sheet or share unavailable.
      }
    });
  }

  // Join with Code toggle + input
  const joinToggle = document.getElementById("joinCodeToggle");
  const joinForm = document.getElementById("joinCodeForm");
  const joinInput = document.getElementById("joinCodeInput");
  const joinBtn = document.getElementById("joinCodeBtn");

  joinToggle?.addEventListener("click", () => {
    const isOpen = joinForm?.classList.contains("show") ?? false;
    setJoinFormOpen(!isOpen);
  });

  joinInput?.addEventListener("input", (e) => {
    const value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    e.target.value = value;
    if (joinBtn) joinBtn.disabled = value.length !== 5;
  });

  const submitJoinCode = () => {
    const code = (joinInput?.value ?? "").trim().toUpperCase();
    if (code.length === 5) {
      setJoinFormOpen(false);
      onJoinWithCode(code);
    }
  };

  joinBtn?.addEventListener("click", submitJoinCode);
  joinInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitJoinCode();
    }
  });

  // Pause shortcut (local games only; ignore while typing in inputs).
  window.addEventListener("keydown", (e) => {
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
      return;
    }
    if (e.key === "Escape" || e.key === "p" || e.key === "P") {
      onTogglePause();
    }
  });
}
