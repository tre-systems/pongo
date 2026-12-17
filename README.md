# Pongo

[![CI/CD](https://github.com/tre-systems/pongo/actions/workflows/ci.yml/badge.svg)](https://github.com/tre-systems/pongo/actions/workflows/ci.yml)

A multiplayer Pong game built with **Rust + WebAssembly** (client) and **Cloudflare Durable Objects** (server).

**[Play now →](https://pongo.tre.systems)**

![Pongo gameplay](screenshot.png)

<div align="center">
  <a href='https://ko-fi.com/N4N31DPNUS' target='_blank'><img height='36' style='border:0px;height:36px;' src='https://storage.ko-fi.com/cdn/kofi2.png?v=6' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>
</div>

## Quick Start

```bash
cargo install wasm-pack       # Prerequisites: Rust, Node 20+
npx wrangler login            # One-time Cloudflare auth
npm run build && npm run dev  # http://localhost:8787
```

## How to Play

| Mode            | How                                                            |
| --------------- | -------------------------------------------------------------- |
| **Multiplayer** | Click **Challenge a Friend** → share link → **Join with Code** |
| **VS AI**       | Click **Play Now**                                             |

**Controls:** Arrow keys or W/S (`P`/`Esc` to pause VS AI) · Touch buttons or drag directly on the court on mobile  
**Rules:** First to 5. Hit position and paddle velocity spin the ball.

## Architecture

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the system diagram and component deep dive.

**Key design decisions:**

- **Shared `game_core`** — The same deterministic physics runs the offline game and the authoritative server
- **Binary protocol** — Minimal `postcard` serialization over WebSocket
- **Durable Objects** — Each match is a stateful instance running a 60Hz fixed-timestep simulation on a 20Hz alarm loop
- **Installable PWA** — A service worker caches the app shell, so the menu and VS-AI game work offline; an in-app prompt offers updates

## Project Structure

```
pongo/
├── game_core/       # Game logic (plain structs) — shared by client/server
├── proto/           # Network protocol (postcard)
├── client_wasm/     # Canvas2D renderer + client
├── server_do/       # Durable Object server
├── lobby_worker/    # HTTP routing + static front-end (PWA)
└── worker/          # Built WASM + assets
```

## Commands

```bash
npm run build        # Build WASM
npm run dev          # Local server
npm run test         # Run Rust unit tests
npm run test:all     # Full pre-push gate (prettier, Node + Rust tests, fmt, check, clippy, diagrams)
npm run test:e2e     # End-to-end browser suite (Playwright)
npm run deploy       # Deploy to Cloudflare
```

## Troubleshooting

| Issue       | Fix                                  |
| ----------- | ------------------------------------ |
| Build fails | `cargo install wasm-pack`            |
| Port in use | Kill process or edit `wrangler.toml` |
| Reset state | Delete `.wrangler/state/`            |

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for technical details and game constants.

## Contributing

- **[AGENTS.md](AGENTS.md)** — workflow, verification gate, architecture rules, and code map (start here).
- **[docs/STATE_MACHINE.md](docs/STATE_MACHINE.md)** — the client finite state machine.
- **[docs/BACKLOG.md](docs/BACKLOG.md)** — known limitations and forward-looking work.

## License

MIT
