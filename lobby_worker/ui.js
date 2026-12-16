// DOM and UI controller — renders FSM state, scoreboard, telemetry, and
// lobby/invite controls without holding FSM transition rules or socket logic.
import { isMuted, playSound, toggleMuted } from "./audio.js";
import { isTextInputFocused } from "./input.js";

let lastScore = [0, 0];
let scoreFlashTimer = null;
let copyFeedbackTimer = null;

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
  const codeDisplay = document.getElementById("gameCodeDisplay");
  if (codeDisplay) codeDisplay.textContent = code;

  const shareInput = document.getElementById("shareLinkInput");
  if (shareInput) shareInput.value = shareUrl;

  if (feedbackText !== undefined) {
    setCopyFeedback(feedbackText, tone);
  }
}

function setCopyFeedback(text, tone = "accent") {
  const feedback = document.getElementById("copyFeedback");
  if (!feedback) return;
  feedback.textContent = text;
  feedback.dataset.tone = tone;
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

function getStateUiConfig(state, GameState) {
  switch (state) {
    case GameState.IDLE:
      return {
        playText: "Play Now",
        showLobby: true,
        pill: ["Ready", "ready"],
        side: "local",
        gameActive: false,
      };
    case GameState.COUNTDOWN_LOCAL:
      return {
        playText: "Starting...",
        playDisabled: true,
        quitText: "Quit Game",
        pill: ["VS AI", "local"],
        side: "local",
      };
    case GameState.PLAYING_LOCAL:
      return {
        playText: "Playing vs AI",
        playing: true,
        pauseText: "Pause",
        quitText: "Quit Game",
        pill: ["VS AI", "local"],
        side: "local",
        gameActive: true,
      };
    case GameState.PAUSED:
      return {
        playText: "Paused",
        pauseText: "Resume",
        quitText: "Quit Game",
        pill: ["Paused", "warn"],
      };
    case GameState.CONNECTING:
      return {
        playText: "Connecting...",
        playDisabled: true,
        showActiveMatch: true,
        pill: ["Connecting", "warn"],
        side: "multi",
      };
    case GameState.WAITING:
      return {
        playText: "Waiting...",
        playDisabled: true,
        showActiveMatch: true,
        pill: ["Waiting", "waiting"],
        side: "multi",
      };
    case GameState.COUNTDOWN_MULTI:
      return {
        playText: "Get Ready!",
        playDisabled: true,
        pill: ["Starting", "live"],
        side: "multi",
      };
    case GameState.PLAYING_MULTI:
      return {
        playText: "In Match",
        playing: true,
        pill: ["Live", "live"],
        side: "multi",
        gameActive: true,
      };
    case GameState.GAME_OVER_LOCAL:
    case GameState.GAME_OVER_MULTI:
      return {
        playText: "Game Over",
        pill: ["Finished", "ready"],
      };
    case GameState.RECONNECTING:
      return {
        playText: "Reconnecting...",
        playDisabled: true,
        pill: ["Reconnecting", "warn"],
      };
    case GameState.DISCONNECTED:
      return {
        playText: "Disconnected",
        quitText: "Back to Menu",
        pill: ["Disconnected", "error"],
        gameActive: false,
      };
    default:
      return null;
  }
}

export function updateUIForState(state, GameState, { playerId = null } = {}) {
  const cfg = getStateUiConfig(state, GameState);
  if (!cfg) return;

  const playBtn = document.getElementById("playBtn");
  const lobbyControls = document.getElementById("lobbyControls");
  const activeMatchControls = document.getElementById("activeMatchControls");
  const quitBtn = document.getElementById("quitBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const statusPill = document.getElementById("matchStatusPill");

  playBtn.textContent = cfg.playText;
  playBtn.disabled = Boolean(cfg.playDisabled);
  playBtn.classList.toggle("playing", Boolean(cfg.playing));
  lobbyControls.hidden = !cfg.showLobby;
  activeMatchControls.hidden = !cfg.showActiveMatch;

  pauseBtn.hidden = !cfg.pauseText;
  if (cfg.pauseText) pauseBtn.textContent = cfg.pauseText;

  quitBtn.hidden = !cfg.quitText;
  quitBtn.textContent = cfg.quitText ?? "Quit Game";

  if (statusPill && cfg.pill) {
    [statusPill.textContent, statusPill.dataset.tone] = cfg.pill;
  }
  if (cfg.side) {
    updateSideLabels({
      isLocal: cfg.side === "local",
      playerId: cfg.side === "local" ? 0 : playerId,
    });
  }
  if (typeof cfg.gameActive === "boolean") {
    document.body.classList.toggle("game-active", cfg.gameActive);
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
    try {
      await navigator.clipboard?.writeText(code);
      setCopyFeedback("Code copied", "accent");
    } catch {
      const link = document.getElementById("shareLinkInput")?.value ?? "";
      try {
        await navigator.clipboard?.writeText(link);
        setCopyFeedback("Link copied", "accent");
      } catch {
        setCopyFeedback("Share the code above", "muted");
      }
    }
    if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = setTimeout(() => {
      setCopyFeedback("", "accent");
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
    if (isTextInputFocused(e.target)) return;
    if (e.key === "Escape" || e.key === "p" || e.key === "P") {
      onTogglePause();
    }
  });
}
