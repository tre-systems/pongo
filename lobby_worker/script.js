// Client FSM driver — binds Rust's GameFsm transition table to DOM/UI,
// WebSocket transport, overlays, audio, and Canvas2D render loop side effects.
import { GameFsm, FsmState, WasmClient } from "./wasm.js";
import { initAudio, playSound } from "./audio.js";
import {
  showCountdown,
  showCountdownNumber,
  hideCountdownNumber,
  showVictory,
  hideVictoryOverlay,
  showReconnectOverlay,
  hideReconnectOverlay,
} from "./overlays.js";
import { setupInput } from "./input.js";
import { createMatchTransport } from "./network.js";
import {
  announceStatus,
  bindUIEvents,
  resetScoreDisplay,
  setInviteDetails,
  syncScoreDisplay,
  updateMetricsDisplay,
  updateSideLabels,
  updateUIForState,
} from "./ui.js";

const GameState = {
  IDLE: FsmState.Idle,
  COUNTDOWN_LOCAL: FsmState.CountdownLocal,
  PLAYING_LOCAL: FsmState.PlayingLocal,
  PAUSED: FsmState.Paused,
  CONNECTING: FsmState.Connecting,
  WAITING: FsmState.Waiting,
  COUNTDOWN_MULTI: FsmState.CountdownMulti,
  PLAYING_MULTI: FsmState.PlayingMulti,
  GAME_OVER_LOCAL: FsmState.GameOverLocal,
  GAME_OVER_MULTI: FsmState.GameOverMulti,
  DISCONNECTED: FsmState.Disconnected,
  RECONNECTING: FsmState.Reconnecting,
};

let client = null;
let renderLoopId = null;
let currentMatchCode = null;
let currentPlayerId = null;
let canvasResizeObserved = false;

const rustFsm = new GameFsm();

const transport = createMatchTransport({
  getClient: () => client,
  getState: () => FSM.state,
  GameState,
  onConnected: () => FSM.transition("CONNECTED"),
  onConnectionFailed: () => FSM.transition("CONNECTION_FAILED"),
  onConnectionLost: () => FSM.transition("CONNECTION_LOST"),
  onDisconnected: () => FSM.transition("DISCONNECTED"),
  onReconnected: () => FSM.transition("RECONNECTED"),
  onReconnectFailed: () => FSM.transition("RECONNECT_FAILED"),
  onMatchEvent: handleMatchEvent,
  onMessageReceived: syncClientViewAfterMessage,
});

const FSM = {
  get state() {
    return rustFsm.state;
  },

  isTransitioning: false,

  async transition(action) {
    if (this.isTransitioning) {
      console.warn(`[FSM] Transition locked. Ignoring action: ${action}`);
      return false;
    }

    this.isTransitioning = true;
    try {
      const prevState = rustFsm.state;
      const result = rustFsm.transition_str(action);

      if (!result.success) {
        console.warn(`Invalid transition: ${rustFsm.state_string()} + ${action}`);
        return false;
      }

      console.log(`FSM: ${result.from_state} --[${action}]--> ${result.to_state}`);
      await this.exitState(prevState);
      await this.enterState(rustFsm.state, prevState);
      return true;
    } finally {
      this.isTransitioning = false;
    }
  },

  async exitState(state) {
    switch (state) {
      case FsmState.PlayingLocal:
      case FsmState.PlayingMulti:
        stopGameLoop();
        break;
      case FsmState.Waiting:
      case FsmState.CountdownMulti:
        transport.stopEventPolling();
        hideCountdownNumber();
        break;
      case FsmState.GameOverMulti:
        transport.stopEventPolling();
      // fallthrough
      case FsmState.GameOverLocal:
        hideVictoryOverlay();
        break;
      case FsmState.Reconnecting:
        transport.stopReconnect();
        hideReconnectOverlay();
        break;
      case FsmState.CountdownLocal:
        hideCountdownNumber();
        break;
    }
  },

  async enterState(state, prevState) {
    updateUIForState(state, GameState, { playerId: currentPlayerId });
    switch (state) {
      case FsmState.Idle:
        enterIdle();
        break;
      case FsmState.CountdownLocal:
        await enterCountdownLocal();
        break;
      case FsmState.PlayingLocal:
        enterPlayingLocal(prevState === FsmState.Paused);
        break;
      case FsmState.Connecting:
        await enterConnecting();
        break;
      case FsmState.Waiting:
        transport.startEventPolling();
        announceStatus("Waiting for opponent");
        break;
      case FsmState.CountdownMulti:
        enterCountdownMulti(prevState === FsmState.Reconnecting);
        break;
      case FsmState.PlayingMulti:
        enterPlayingMulti();
        break;
      case FsmState.GameOverLocal:
      case FsmState.GameOverMulti:
        if (state === FsmState.GameOverMulti) {
          transport.startEventPolling();
        }
        break;
      case FsmState.Reconnecting:
        enterReconnecting();
        break;
      case FsmState.Disconnected:
        enterDisconnected();
        break;
    }
  },
};

function syncCanvasResolution() {
  if (!client) return;
  const canvas = document.getElementById("canvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  client.resize(rect.width, rect.height, dpr);
  if (FSM.state !== GameState.PLAYING_LOCAL && FSM.state !== GameState.PLAYING_MULTI) {
    client.draw_snapshot();
  }
}

function observeCanvasResize() {
  if (canvasResizeObserved) return;
  canvasResizeObserved = true;
  const container = document.getElementById("gameContainer");
  if (container && typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => syncCanvasResolution());
    ro.observe(container);
  }
  window.addEventListener("resize", syncCanvasResolution);
}

async function ensureClient() {
  if (!client) {
    const canvas = document.getElementById("canvas");
    client = await new WasmClient(canvas);
    observeCanvasResize();
    syncCanvasResolution();
    client.draw_snapshot();
  }
  return client;
}

// ========================================
// State Entry Handlers
// ========================================
function enterIdle() {
  transport.close();
  stopGameLoop();
  resetScoreDisplay();
  currentMatchCode = null;
  currentPlayerId = null;

  if (client) {
    client.stop_local_game();
    client.draw_snapshot();
  }

  const url = new URL(window.location);
  if (url.searchParams.has("code")) {
    url.searchParams.delete("code");
    window.history.pushState({}, "", url);
  }
  document.getElementById("matchCode").value = "";
}

async function enterCountdownLocal() {
  initAudio();
  await ensureClient();
  resetScoreDisplay();
  client.stop_local_game();
  client.draw_snapshot();

  // Do NOT await here, so the transition lock releases cleanly.
  showCountdown().then((completed) => {
    if (completed && FSM.state === GameState.COUNTDOWN_LOCAL) {
      FSM.transition("COUNTDOWN_DONE");
    }
  });
}

function enterPlayingLocal(resuming = false) {
  if (resuming) {
    client.reset_sim_timing();
  } else {
    client.start_local_game();
    resetScoreDisplay();
  }
  setupInput(client, transport.sendInput);
  startRenderLoop();
}

async function enterConnecting() {
  initAudio();
  await ensureClient();

  const code = currentMatchCode || document.getElementById("matchCode").value.trim().toUpperCase();
  if (code.length !== 5) {
    FSM.transition("CONNECTION_FAILED");
    return;
  }
  currentMatchCode = code;

  const url = new URL(window.location);
  if (url.searchParams.get("code") !== code) {
    url.searchParams.set("code", code);
    window.history.pushState({}, "", url);
  }

  transport.connect(code);
}

function enterCountdownMulti(resuming = false) {
  if (!client) return;
  if (resuming) {
    // Reconnect resume: preserve buffered snapshot and scoreboard during the countdown.
    client.reset_sim_timing();
    client.draw_snapshot();
    const score = client.get_score();
    if (score.length >= 2) {
      syncScoreDisplay(score[0], score[1], { silent: true });
    }
  } else {
    client.reset_for_multiplayer();
    client.draw_snapshot();
    resetScoreDisplay();
  }
}

function enterPlayingMulti() {
  if (client) {
    const score = client.get_score();
    if (score.length >= 2) {
      syncScoreDisplay(score[0], score[1], { silent: true });
    }
  }
  setupInput(client, transport.sendInput);
  startRenderLoop();
  transport.startPingAndInputTimers();
  announceStatus("Match started");
}

function enterReconnecting() {
  stopGameLoop();
  showReconnectOverlay("Connection lost — reconnecting…");
  announceStatus("Connection lost, reconnecting");
  transport.startReconnect(currentMatchCode);
}

function enterDisconnected() {
  transport.close();
  stopGameLoop();
  hideReconnectOverlay();
  announceStatus("Disconnected from match");
}

// ========================================
// Server Events & Snapshot Sync
// ========================================
function handleMatchEvent(event) {
  console.log("Match event:", event, "State:", FSM.state);

  if (event === "match_found") {
    if (FSM.state === GameState.WAITING) {
      playSound("paddle");
      announceStatus("Opponent joined");
      FSM.transition("OPPONENT_JOINED");
    }
  } else if (event.startsWith("countdown:")) {
    const seconds = parseInt(event.split(":")[1], 10);
    showCountdownNumber(seconds);

    if (FSM.state === GameState.GAME_OVER_MULTI) {
      FSM.transition("REMATCH_STARTED");
    }
  } else if (event === "game_start") {
    hideCountdownNumber();
    if (FSM.state === GameState.COUNTDOWN_MULTI) {
      FSM.transition("COUNTDOWN_DONE");
    }
  } else if (event === "opponent_disconnected") {
    if (
      FSM.state === GameState.WAITING ||
      FSM.state === GameState.COUNTDOWN_MULTI ||
      FSM.state === GameState.PLAYING_MULTI ||
      FSM.state === GameState.GAME_OVER_MULTI
    ) {
      FSM.transition("DISCONNECTED");
    }
  } else if (event === "opponent_reconnecting") {
    showReconnectOverlay("Opponent reconnecting…");
    announceStatus("Opponent reconnecting");
  } else if (event === "opponent_reconnected") {
    hideReconnectOverlay();
    announceStatus("Opponent reconnected");
  }
}

function syncClientViewAfterMessage() {
  if (!client) return;

  // Keep player-side labels synced once Welcome assigns player_id.
  const pid = client.get_player_id?.();
  if (typeof pid === "number" && pid !== currentPlayerId) {
    currentPlayerId = pid;
    updateSideLabels({ isLocal: false, playerId: currentPlayerId });
  }

  if (FSM.state === GameState.COUNTDOWN_MULTI) {
    client.draw_snapshot();
    const score = client.get_score();
    if (score.length >= 2) {
      syncScoreDisplay(score[0], score[1], { silent: true });
    }
  } else if (FSM.state === GameState.PLAYING_MULTI) {
    const score = client.get_score();
    if (score.length >= 2) {
      syncScoreDisplay(score[0], score[1]);
    }
    const winner = client.get_winner();
    if (winner) {
      showVictory(winner, score);
      announceStatus(winner === "you" ? "Victory" : "Defeat");
      FSM.transition("GAME_OVER");
    }
  }
}

// ========================================
// Render Loop
// ========================================
function startRenderLoop() {
  function render() {
    if (FSM.state !== GameState.PLAYING_LOCAL && FSM.state !== GameState.PLAYING_MULTI) {
      return;
    }
    if (client) {
      try {
        client.render();
        const soundMask = client.take_sound_events();
        if (soundMask & 1) playSound("paddle");
        if (soundMask & 2) playSound("wall");

        const metrics = client.get_metrics();
        if (metrics.length >= 2) {
          updateMetricsDisplay(metrics[0], metrics[1]);
        }

        const score = client.get_score();
        if (score.length >= 2) {
          syncScoreDisplay(score[0], score[1]);

          const winner = client.get_winner();
          if (winner) {
            showVictory(winner, score);
            announceStatus(winner === "you" ? "Victory" : "Defeat");
            FSM.transition("GAME_OVER");
            return;
          }
          if (score[0] >= 5 || score[1] >= 5) {
            const winnerName = score[0] >= 5 ? "you" : "opponent";
            showVictory(winnerName, score);
            announceStatus(winnerName === "you" ? "Victory" : "Defeat");
            FSM.transition("GAME_OVER");
            return;
          }
        }
      } catch (e) {
        console.error("Render loop error:", e);
      }
    }

    if (FSM.state === GameState.PLAYING_LOCAL || FSM.state === GameState.PLAYING_MULTI) {
      renderLoopId = requestAnimationFrame(render);
    }
  }
  render();
}

function stopGameLoop() {
  if (renderLoopId) {
    cancelAnimationFrame(renderLoopId);
    renderLoopId = null;
  }
  transport.stopNetworkTimers();
}

// ========================================
// User Actions
// ========================================
async function handlePlayClick() {
  if (FSM.state === GameState.IDLE) {
    await FSM.transition("START_LOCAL");
  } else if (FSM.state === GameState.GAME_OVER_LOCAL) {
    await FSM.transition("PLAY_AGAIN");
  } else if (FSM.state === GameState.DISCONNECTED) {
    await FSM.transition("LEAVE");
  }
}

async function createMatch() {
  if (FSM.state !== GameState.IDLE) return;
  try {
    const response = await fetch("/create");
    const data = await response.json();
    currentMatchCode = data.code;

    const url = new URL(window.location);
    url.searchParams.set("code", data.code);
    const linkStr = url.toString();

    let feedbackText = "Share the code above";
    let tone = "muted";
    try {
      await navigator.clipboard?.writeText(linkStr);
      feedbackText = "Invite link copied to clipboard";
      tone = "accent";
    } catch {
      // Clipboard unavailable without permission/focus.
    }

    setInviteDetails({
      code: data.code,
      shareUrl: linkStr,
      feedbackText,
      tone,
    });

    await FSM.transition("CREATE_MATCH");
  } catch (e) {
    console.error("Create match error:", e);
  }
}

async function joinWithCode(code) {
  if (FSM.state !== GameState.IDLE) return;
  document.getElementById("matchCode").value = code;
  currentMatchCode = code;
  await FSM.transition("JOIN_MATCH");
}

function togglePause() {
  if (FSM.state === GameState.PLAYING_LOCAL) {
    FSM.transition("PAUSE");
  } else if (FSM.state === GameState.PAUSED) {
    FSM.transition("RESUME");
  }
}

function quitCurrentGame() {
  if (FSM.state === GameState.DISCONNECTED) {
    FSM.transition("LEAVE");
    return;
  }
  stopGameLoop();
  if (client) client.stop_local_game();
  FSM.transition("QUIT");
}

function playAgain() {
  if (FSM.state === GameState.GAME_OVER_LOCAL) {
    FSM.transition("PLAY_AGAIN");
  } else if (FSM.state === GameState.GAME_OVER_MULTI) {
    if (transport.sendRestart() && client) {
      client.reset_local_state();
      client.draw_snapshot();
      resetScoreDisplay();
      hideVictoryOverlay();
    }
  }
}

async function quitFromVictory() {
  transport.close();
  stopGameLoop();
  hideVictoryOverlay();
  await FSM.transition("LEAVE");
}

function leaveMatch() {
  FSM.transition("LEAVE");
}

// ========================================
// Boot
// ========================================
async function main() {
  try {
    await ensureClient();

    bindUIEvents({
      onPlayClick: handlePlayClick,
      onCreateMatch: createMatch,
      onJoinWithCode: joinWithCode,
      onQuitClick: quitCurrentGame,
      onTogglePause: togglePause,
      onPlayAgain: playAgain,
      onQuitVictory: quitFromVictory,
      onLeave: leaveMatch,
    });

    updateUIForState(FSM.state, GameState, { playerId: currentPlayerId });
    document.getElementById("playBtn").disabled = false;

    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get("code")?.trim().toUpperCase();
    if (code && code.length === 5) {
      document.getElementById("matchCode").value = code;
      currentMatchCode = code;
      await FSM.transition("JOIN_MATCH");
    }
  } catch (error) {
    console.error("Init error:", error);
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
});
