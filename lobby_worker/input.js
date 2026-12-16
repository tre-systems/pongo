// Keyboard, touch, and mouse input wiring. `client` is the WasmClient and
// `sendInput` flushes the current input to the server; both are injected so this
// module stays decoupled from the FSM/networking core. Listeners attach once.
let inputSetup = false;

function isTextInputFocused(target) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
  );
}

export function setupInput(client, sendInput) {
  if (inputSetup) return;
  inputSetup = true;

  const pressedKeys = new Set();
  const gameKeys = ["ArrowUp", "ArrowDown", "w", "W", "s", "S"];
  const upKeys = ["ArrowUp", "w", "W"];
  const downKeys = ["ArrowDown", "s", "S"];

  window.addEventListener(
    "keydown",
    (e) => {
      if (isTextInputFocused(e.target) || !document.body.classList.contains("game-active")) {
        return;
      }
      if (gameKeys.includes(e.key)) {
        e.preventDefault();
        if (upKeys.includes(e.key)) {
          downKeys.forEach((key) => {
            if (pressedKeys.has(key)) {
              pressedKeys.delete(key);
              if (client) client.handle_key_string(key, false);
            }
          });
          pressedKeys.add(e.key);
        } else if (downKeys.includes(e.key)) {
          upKeys.forEach((key) => {
            if (pressedKeys.has(key)) {
              pressedKeys.delete(key);
              if (client) client.handle_key_string(key, false);
            }
          });
          pressedKeys.add(e.key);
        }
      }
      if (client) {
        client.on_key_down(e);
        sendInput();
      }
    },
    { capture: true, passive: false }
  );

  window.addEventListener(
    "keyup",
    (e) => {
      if (isTextInputFocused(e.target) && !pressedKeys.has(e.key)) {
        return;
      }
      if (gameKeys.includes(e.key) && document.body.classList.contains("game-active")) {
        e.preventDefault();
      }
      pressedKeys.delete(e.key);
      if (client) {
        client.on_key_up(e);
        sendInput();
      }
    },
    { capture: true, passive: false }
  );

  // --- Touch & Mouse Slide Controls ---
  const UP_KEY = "ArrowUp";
  const DOWN_KEY = "ArrowDown";
  let currentTouchDir = 0;
  let isPointerDown = false;

  const findTouchBtn = (target) =>
    target instanceof Element ? target.closest(".touch-btn") : null;

  const handlePointerUpdate = (x, y) => {
    const target = findTouchBtn(document.elementFromPoint(x, y));

    let newDir = 0;
    if (target) {
      newDir = target.dataset.dir === "up" ? -1 : 1;
    }

    document.querySelectorAll(".touch-btn").forEach((btn) => {
      if (newDir !== 0 && btn.dataset.dir === (newDir === -1 ? "up" : "down")) {
        btn.classList.add("pressed");
      } else {
        btn.classList.remove("pressed");
      }
    });

    if (newDir !== currentTouchDir) {
      if (!client) return;

      if (currentTouchDir === -1) client.handle_key_string(UP_KEY, false);
      if (currentTouchDir === 1) client.handle_key_string(DOWN_KEY, false);

      if (newDir === -1) client.handle_key_string(UP_KEY, true);
      if (newDir === 1) client.handle_key_string(DOWN_KEY, true);

      currentTouchDir = newDir;
      sendInput();
    }
  };

  const handlePointerEnd = () => {
    isPointerDown = false;

    document.querySelectorAll(".touch-btn").forEach((btn) => {
      btn.classList.remove("pressed");
    });

    if (currentTouchDir !== 0 && client) {
      if (currentTouchDir === -1) client.handle_key_string(UP_KEY, false);
      if (currentTouchDir === 1) client.handle_key_string(DOWN_KEY, false);
      currentTouchDir = 0;
      sendInput();
    }
  };

  document.addEventListener(
    "touchstart",
    (e) => {
      if (findTouchBtn(e.target)) {
        e.preventDefault();
        isPointerDown = true;
        if (e.touches.length > 0) {
          handlePointerUpdate(e.touches[0].clientX, e.touches[0].clientY);
        }
      }
    },
    { passive: false }
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (isPointerDown || findTouchBtn(e.target)) {
        e.preventDefault();
        if (e.touches.length > 0) {
          handlePointerUpdate(e.touches[0].clientX, e.touches[0].clientY);
        }
      }
    },
    { passive: false }
  );

  document.addEventListener("touchend", () => {
    if (isPointerDown) handlePointerEnd();
  });

  document.addEventListener("touchcancel", () => {
    if (isPointerDown) handlePointerEnd();
  });

  document.addEventListener("mousedown", (e) => {
    if (findTouchBtn(e.target)) {
      isPointerDown = true;
      handlePointerUpdate(e.clientX, e.clientY);
    }
  });

  document.addEventListener("mousemove", (e) => {
    if (isPointerDown) {
      e.preventDefault();
      handlePointerUpdate(e.clientX, e.clientY);
    }
  });

  document.addEventListener("mouseup", () => {
    if (isPointerDown) handlePointerEnd();
  });

  // --- Direct Touch-Drag on the Court Canvas ---
  const canvas = document.getElementById("canvas");
  let activeCanvasTouchId = null;

  const updateCanvasTouch = (touch) => {
    if (!canvas || !client) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.height <= 0) return;
    const normalizedY = (touch.clientY - rect.top) / rect.height;
    client.set_pointer_y(normalizedY);
    sendInput();
  };

  if (canvas) {
    canvas.addEventListener(
      "touchstart",
      (e) => {
        if (!document.body.classList.contains("game-active")) return;
        if (activeCanvasTouchId !== null || e.changedTouches.length === 0) return;
        e.preventDefault();
        const touch = e.changedTouches[0];
        activeCanvasTouchId = touch.identifier;
        updateCanvasTouch(touch);
      },
      { passive: false }
    );

    canvas.addEventListener(
      "touchmove",
      (e) => {
        if (activeCanvasTouchId === null) return;
        for (const touch of e.changedTouches) {
          if (touch.identifier === activeCanvasTouchId) {
            e.preventDefault();
            updateCanvasTouch(touch);
            break;
          }
        }
      },
      { passive: false }
    );

    const endCanvasTouch = (e) => {
      if (activeCanvasTouchId === null) return;
      for (const touch of e.changedTouches) {
        if (touch.identifier === activeCanvasTouchId) {
          activeCanvasTouchId = null;
          if (client) client.clear_pointer_y();
          break;
        }
      }
    };

    canvas.addEventListener("touchend", endCanvasTouch);
    canvas.addEventListener("touchcancel", endCanvasTouch);
  }
}
