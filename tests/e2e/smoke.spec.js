const { test, expect } = require("@playwright/test");

test.describe("Pongo smoke & accessibility", () => {
  test("menu loads, WASM initialises, branding and zoomable viewport are valid", async ({
    page,
  }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    const response = await page.goto("/");
    expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
    expect(response?.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(response?.headers()["x-frame-options"]).toBe("DENY");
    expect(response?.headers()["permissions-policy"]).toContain("camera=()");

    await expect(page).toHaveTitle(/Pongo/);
    await expect(page.locator("h1.game-title")).toHaveText("PONGO");

    const ogImage = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage).toMatch(/\/icons\/og-card\.png$/);
    const ogRes = await page.request.get("/icons/og-card.png");
    expect(ogRes.status()).toBe(200);

    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(viewportContent).not.toMatch(/user-scalable\s*=\s*no/i);
    expect(viewportContent).not.toMatch(/maximum-scale\s*=\s*1(\.0)?\b/i);

    // The Play button is disabled until the WASM module has initialised.
    await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow).toBe(false);
    expect(errors, `unexpected page errors: ${errors.join("; ")}`).toHaveLength(0);
  });

  test("'Challenge a friend' generates a 5-character match code", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

    await page.locator("#createBtn").click();

    await expect(page.locator("#gameCodeDisplay")).toHaveText(/^[A-Z0-9]{5}$/, {
      timeout: 15000,
    });
  });

  test("'Join with code' form toggles open and accepts W/S after local play", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

    // Start local play briefly, then quit back to Idle to verify global key capture stays scoped.
    await page.locator("#playBtn").click();
    await expect(page.locator("#pauseBtn")).toBeVisible({ timeout: 15000 });
    await page.locator("#quitBtn").click();
    await expect(page.locator("#joinCodeToggle")).toBeVisible();

    await page.locator("#joinCodeToggle").click();
    await expect(page.locator("#joinCodeForm")).toHaveClass(/show/);

    await page.locator("#joinCodeInput").fill("ws123");
    await expect(page.locator("#joinCodeInput")).toHaveValue("WS123");
    await expect(page.locator("#joinCodeBtn")).toBeEnabled();
  });

  test("sound mute button toggles aria-pressed state", async ({ page }) => {
    await page.goto("/");
    const muteBtn = page.locator("#muteBtn");
    await expect(muteBtn).toHaveAttribute("aria-pressed", "false");
    await muteBtn.click();
    await expect(muteBtn).toHaveAttribute("aria-pressed", "true");
    await muteBtn.click();
    await expect(muteBtn).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("Pongo responsive layout", () => {
  test("desktop uses two-column stage with telemetry, controls legend, and HiDPI canvas", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    try {
      await page.goto("/");
      await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

      await expect(page.locator("#metrics")).toBeVisible();
      await expect(page.locator(".controls-info")).toBeVisible();
      await expect(page.locator("#popOutBtn")).toBeVisible();

      const gameBox = await page.locator("#gameContainer").boundingBox();
      const panelBox = await page.locator("#sidePanel").boundingBox();
      expect(gameBox).not.toBeNull();
      expect(panelBox).not.toBeNull();
      expect(gameBox.x + gameBox.width).toBeLessThanOrEqual(panelBox.x + 2);

      // Backing store scales by devicePixelRatio for sharp Retina rendering.
      const canvasBackingWidth = await page.locator("#canvas").evaluate((c) => c.width);
      expect(canvasBackingWidth).toBeGreaterThanOrEqual(Math.round(gameBox.width * 1.9));

      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(hasOverflow).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("mobile stacks cleanly, preserves 320px reflow, and shows touch controls during play", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    try {
      await page.goto("/");
      await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

      const gameBox = await page.locator("#gameContainer").boundingBox();
      const panelBox = await page.locator("#sidePanel").boundingBox();
      expect(gameBox).not.toBeNull();
      expect(panelBox).not.toBeNull();
      expect(gameBox.y + gameBox.height).toBeLessThanOrEqual(panelBox.y + 2);

      // Touch controls stay hidden in the lobby menu so the card has full width.
      await expect(page.locator(".touch-controls.left")).toBeHidden();

      // Narrow 320px phone check (WCAG 1.4.10 Reflow).
      await page.setViewportSize({ width: 320, height: 568 });
      const overflow320 = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(overflow320).toBe(false);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#playBtn").click();
      await expect(page.locator("#pauseBtn")).toBeVisible({ timeout: 15000 });

      // Touch controls appear once gameplay starts, with >= 44px touch targets.
      const touchUp = page.locator('.touch-controls.left .touch-btn[data-dir="up"]');
      await expect(touchUp).toBeVisible();
      const touchBox = await touchUp.boundingBox();
      expect(touchBox.width).toBeGreaterThanOrEqual(44);
      expect(touchBox.height).toBeGreaterThanOrEqual(44);

      // Direct touch-drag on the court canvas drives the paddle without errors.
      await page.locator("#canvas").evaluate((canvas) => {
        const rect = canvas.getBoundingClientRect();
        const mkTouch = (y) =>
          new Touch({
            identifier: 1,
            target: canvas,
            clientX: rect.left + 40,
            clientY: rect.top + y,
          });
        const t1 = mkTouch(rect.height * 0.25);
        canvas.dispatchEvent(
          new TouchEvent("touchstart", {
            touches: [t1],
            changedTouches: [t1],
            cancelable: true,
          })
        );
        const t2 = mkTouch(rect.height * 0.75);
        canvas.dispatchEvent(
          new TouchEvent("touchmove", {
            touches: [t2],
            changedTouches: [t2],
            cancelable: true,
          })
        );
        canvas.dispatchEvent(
          new TouchEvent("touchend", {
            touches: [],
            changedTouches: [t2],
            cancelable: true,
          })
        );
      });
      await page.waitForTimeout(150);
      expect(errors, `unexpected mobile errors: ${errors.join("; ")}`).toHaveLength(0);
    } finally {
      await context.close();
    }
  });
});

test.describe("Pongo gameplay", () => {
  test("start a local game, then pause and resume", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

    await page.locator("#playBtn").click();

    const pauseBtn = page.locator("#pauseBtn");
    await expect(pauseBtn).toBeVisible({ timeout: 15000 });
    await expect(pauseBtn).toHaveText("Pause");

    await pauseBtn.click();
    await expect(pauseBtn).toHaveText("Resume");
    await expect(page.locator("#playBtn")).toHaveText("Paused");

    await pauseBtn.click();
    await expect(pauseBtn).toHaveText("Pause");
  });

  test("two players match via Join with Code and deduplicate stationary input", async ({
    browser,
  }) => {
    const host = await browser.newContext();
    const guest = await browser.newContext();
    const hostPage = await host.newPage();
    const guestPage = await guest.newPage();

    let hostSentFrames = 0;
    hostPage.on("websocket", (ws) => {
      ws.on("framesent", () => {
        hostSentFrames += 1;
      });
    });

    try {
      await hostPage.goto("/");
      await expect(hostPage.locator("#playBtn")).toBeEnabled({ timeout: 15000 });

      await hostPage.locator("#createBtn").click();
      const codeLoc = hostPage.locator("#gameCodeDisplay");
      await expect(codeLoc).toHaveText(/^[A-Z0-9]{5}$/, { timeout: 15000 });
      const code = (await codeLoc.textContent()).trim();

      // Guest joins using the interactive Join with Code form.
      await guestPage.goto("/");
      await expect(guestPage.locator("#playBtn")).toBeEnabled({ timeout: 15000 });
      await guestPage.locator("#joinCodeToggle").click();
      await guestPage.locator("#joinCodeInput").fill(code);
      await guestPage.locator("#joinCodeBtn").click();

      await expect(hostPage.locator("#playBtn")).toHaveText("In Match", { timeout: 20000 });
      await expect(guestPage.locator("#playBtn")).toHaveText("In Match", { timeout: 20000 });
      await expect(hostPage.locator("#leftSideLabel")).toHaveText("YOU");
      await expect(guestPage.locator("#rightSideLabel")).toHaveText("YOU");

      // Observe stationary WebSocket traffic for 1.2s: without input dedup this
      // would stream ~36 frames; with dedup it only emits <= 2 (initial input + ping).
      const framesAtStart = hostSentFrames;
      await hostPage.waitForTimeout(1200);
      const stationaryDelta = hostSentFrames - framesAtStart;
      expect(stationaryDelta).toBeLessThanOrEqual(4);
    } finally {
      await host.close();
      await guest.close();
    }
  });
});
