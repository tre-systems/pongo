// Multiplayer WebSocket transport, reconnect loop, and network timers.
// Emits lifecycle callbacks to the FSM driver without owning FSM rules.
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_INTERVAL_MS = 1500;
const PING_INTERVAL_MS = 2000;
const INPUT_SEND_INTERVAL_MS = 33;
const EVENT_POLL_INTERVAL_MS = 100;

export function wsUrlFor(code) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/${code}`;
}

export function createMatchTransport({
  getClient,
  getState,
  GameState,
  onConnected,
  onConnectionFailed,
  onConnectionLost,
  onDisconnected,
  onReconnected,
  onReconnectFailed,
  onMatchEvent,
  onMessageReceived,
}) {
  let ws = null;
  let intentionalClose = false;
  let reconnectAttempts = 0;
  let reconnectTimerId = null;
  let pingIntervalId = null;
  let inputIntervalId = null;
  let eventPollingId = null;

  function isOpen() {
    return Boolean(ws && ws.readyState === WebSocket.OPEN);
  }

  function sendInput() {
    const client = getClient();
    if (!isOpen() || !client) return;
    try {
      const bytes = client.get_input_bytes();
      if (bytes.length > 0) {
        ws.send(bytes);
      }
    } catch (e) {
      console.error("Send input failed:", e);
    }
  }

  function sendRestart() {
    const client = getClient();
    if (!isOpen() || !client) return false;
    try {
      ws.send(client.get_restart_bytes());
      return true;
    } catch (e) {
      console.error("Send restart failed:", e);
      return false;
    }
  }

  function handleWsMessage(event) {
    if (!(event.data instanceof ArrayBuffer)) return;
    const client = getClient();
    if (!client) return;

    try {
      client.on_message(new Uint8Array(event.data));

      const matchEvent = client.get_match_event();
      if (matchEvent) {
        onMatchEvent(matchEvent);
      }
      onMessageReceived();
    } catch (e) {
      console.error("Message error:", e);
    }
  }

  function connect(code) {
    close();
    const client = getClient();
    if (!client) {
      onConnectionFailed();
      return;
    }

    try {
      ws = new WebSocket(wsUrlFor(code));
      ws.binaryType = "arraybuffer";

      ws.onopen = () => {
        try {
          ws.send(client.get_join_bytes(code));
          onConnected();
        } catch (e) {
          console.error("Join error:", e);
          onConnectionFailed();
        }
      };

      ws.onmessage = handleWsMessage;

      ws.onerror = () => {
        if (getState() === GameState.CONNECTING) {
          onConnectionFailed();
        }
      };

      ws.onclose = () => {
        if (intentionalClose) {
          intentionalClose = false;
          return;
        }
        const state = getState();
        if (state === GameState.PLAYING_MULTI || state === GameState.COUNTDOWN_MULTI) {
          onConnectionLost();
        } else if (state === GameState.WAITING || state === GameState.GAME_OVER_MULTI) {
          onDisconnected();
        } else if (state === GameState.CONNECTING) {
          onConnectionFailed();
        }
      };
    } catch {
      onConnectionFailed();
    }
  }

  function close() {
    stopNetworkTimers();
    if (ws) {
      intentionalClose = true;
      ws.close();
      ws = null;
    }
  }

  function startPingAndInputTimers() {
    if (!pingIntervalId) {
      pingIntervalId = setInterval(() => {
        const client = getClient();
        if (isOpen() && client) {
          try {
            ws.send(client.send_ping());
          } catch (e) {
            console.error("Ping failed:", e);
          }
        }
      }, PING_INTERVAL_MS);
    }
    if (!inputIntervalId) {
      inputIntervalId = setInterval(sendInput, INPUT_SEND_INTERVAL_MS);
    }
  }

  function stopNetworkTimers() {
    if (pingIntervalId) {
      clearInterval(pingIntervalId);
      pingIntervalId = null;
    }
    if (inputIntervalId) {
      clearInterval(inputIntervalId);
      inputIntervalId = null;
    }
  }

  function startEventPolling() {
    stopEventPolling();
    eventPollingId = setInterval(() => {
      const client = getClient();
      if (client && isOpen()) {
        const matchEvent = client.get_match_event();
        if (matchEvent) {
          onMatchEvent(matchEvent);
        }
      }
    }, EVENT_POLL_INTERVAL_MS);
  }

  function stopEventPolling() {
    if (eventPollingId) {
      clearInterval(eventPollingId);
      eventPollingId = null;
    }
  }

  function startReconnect(code) {
    reconnectAttempts = 0;
    attemptReconnect(code);
  }

  function attemptReconnect(code) {
    reconnectTimerId = null;
    if (getState() !== GameState.RECONNECTING) return;

    if (!code || reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      onReconnectFailed();
      return;
    }
    reconnectAttempts += 1;

    let sock;
    try {
      sock = new WebSocket(wsUrlFor(code));
    } catch {
      scheduleReconnect(code);
      return;
    }
    sock.binaryType = "arraybuffer";

    sock.onopen = () => {
      ws = sock;
      try {
        const client = getClient();
        if (client) sock.send(client.get_join_bytes(code));
      } catch (e) {
        console.error("Reconnect join failed:", e);
      }
    };

    sock.onmessage = async (event) => {
      if (getState() === GameState.RECONNECTING) {
        await onReconnected();
      }
      handleWsMessage(event);
    };

    sock.onerror = () => {};

    sock.onclose = () => {
      if (intentionalClose) {
        intentionalClose = false;
        return;
      }
      if (getState() === GameState.RECONNECTING) {
        scheduleReconnect(code);
      }
    };
  }

  function scheduleReconnect(code) {
    if (reconnectTimerId) clearTimeout(reconnectTimerId);
    reconnectTimerId = setTimeout(() => attemptReconnect(code), RECONNECT_INTERVAL_MS);
  }

  function stopReconnect() {
    if (reconnectTimerId) {
      clearTimeout(reconnectTimerId);
      reconnectTimerId = null;
    }
  }

  return {
    connect,
    close,
    sendInput,
    sendRestart,
    startPingAndInputTimers,
    stopNetworkTimers,
    startEventPolling,
    stopEventPolling,
    startReconnect,
    stopReconnect,
  };
}
