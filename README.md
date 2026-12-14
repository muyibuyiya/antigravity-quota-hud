<div align="center">

<img src="./assets/logo.svg" alt="Quota HUD Logo" width="84" height="84" />

# Quota HUD

**Real-time Quota, Token & Cache Telemetry HUD for Antigravity 2.0**

English | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-10b981.svg)](#architecture--privacy)
[![Antigravity 2.0](https://img.shields.io/badge/Antigravity-2.0%20Plugin-6366f1.svg)](#installation)

</div>

---

**Quota HUD** is a lightweight, zero-dependency plugin for **Antigravity 2.0 (AGY)** that monitors your live model quotas, burn rate, token consumption, and prompt cache hit rate right inside the Auxiliary Side Pane — plus an optional one-click **Windows bottom-right floating mini HUD**.

## Features

- **Live Model Quotas & Reset Countdowns**
  - Reads 5-hour and weekly remaining limits directly from Antigravity's local `language_server` loopback RPC (`RetrieveUserQuotaSummary` & `GetUserStatus`).
  - Live 1-second ticking countdowns until reset.
- **Tab-Title Live Sync**
  - Automatically displays live Gemini 5h & Weekly percentages right on the Aux Pane tab title (e.g. `Quota 91%·87%`) so you can glance at your limits even while working in other tabs.
- **Burn Rate, ETA & SVG Sparklines**
  - Records lightweight local quota samples to show delta since last change, session delta, estimated burn rate (`~-%/h`), depletion ETA warning when burning faster than reset, and inline SVG trend sparklines.
- **Token, Cache Hit Rate & Speed Telemetry**
  - Parses local Antigravity conversation transcripts (`transcript.jsonl`) to display:
    - **Current Session**: total tokens, output tokens, cache hit rate with bar, current context size, and turn count.
    - **Latest Turn**: model name, output tokens, cache hit rate, and end-to-end estimated speed (`~tok/s`).
    - **Today Summary**: total tokens, output tokens, average cache hit rate, and active chats across all sessions today.
- **Windows Floating Mini HUD & Collapsible Dual-Ring Orb (Optional)**
  - Toggle a sleek, rounded, semi-transparent, always-on-top WPF overlay anchored to the bottom-right corner of your screen with one click.
  - Freely switch between the **Expanded Card** and the **Collapsible Dual-Ring Mini Orb** (outer ring = 5h limit, inner ring = weekly limit, center = 5h percentage; hover over the orb to smoothly expand details, move away to collapse, or click/pin to lock open). Draggable anywhere, auto-closes cleanly with the sidecar.
- **Native Desktop Notifications & Custom Settings**
  - Configurable yellow/red warning thresholds, per-group visibility toggles, polling interval (`15s` / `30s` / `60s` / `Paused`), compact mode, low-quota alerts (with cooldown), and quota-reset alerts.
- **Built-in i18n (`Auto` / `简体中文` / `English`)**
  - Instant switching across the Aux Pane, Windows floating overlay, and desktop notifications.

## Installation

Antigravity 2.0 discovers global plugins from `~/.gemini/config/plugins/<plugin-name>/` (Note: AGY skips symlinks/junctions, so use a real directory copy or `git clone`).

### Windows (PowerShell)

```powershell
git clone https://github.com/muyibuyiya/antigravity-quota-hud.git "$env:USERPROFILE\.gemini\config\plugins\quota-hud"
```

### macOS / Linux

```bash
git clone https://github.com/muyibuyiya/antigravity-quota-hud.git ~/.gemini/config/plugins/quota-hud
```

### Enable in Antigravity 2.0

1. Open **Settings / Customizations** in Antigravity 2.0 and enable **Quota HUD**.
2. Open **Quota HUD** from the Auxiliary Side Pane (`+` menu or sidecar view).
3. *(Windows)* Click **Overlay** in the top-right header whenever you want the bottom-right floating mini HUD.

## Architecture & Privacy

- **Zero External Dependencies**: Built purely with Node.js built-ins + Antigravity's bundled `sidecar_sdk` (and built-in Windows WPF for the optional overlay).
- **100% Local**: Only communicates with `language_server` over loopback (`127.0.0.1` / `localhost`) using the host-provided `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN`, and reads local `transcript.jsonl` files in `~/.gemini/antigravity/brain/`.
- **No Cloud Telemetry, No Credentials Stored**: Never makes external HTTP requests, never reads or stores OAuth tokens, and persists only your UI settings and anonymized percentage samples under Antigravity's `ANTIGRAVITY_EXECUTABLE_DATA_DIR`.

## Project Structure

```text
quota-hud/
├── plugin.json                        # AGY plugin manifest
├── assets/logo.svg                    # Plugin icon
├── sidecars/quota-hud/
│   ├── sidecar.json                   # Sidecar Aux Pane entrypoint config
│   ├── main.mjs                       # HTTP server, RPC client & orchestrator
│   ├── telemetry.mjs                  # Local transcript.jsonl token/cache parser
│   ├── history.mjs                    # Settings persistence, burn rate & sparklines
│   ├── notifier.mjs                   # Windows native notifications (i18n)
│   ├── overlay.mjs                    # Floating overlay lifecycle manager
│   ├── overlay-win.ps1                # Windows WPF always-on-top mini HUD
│   └── public/
│       ├── index.html
│       ├── styles.css
│       ├── i18n.js                    # zh-CN / English dictionary
│       └── app.js
├── README.md
├── README.zh-CN.md
└── LICENSE
```

## License

[MIT](./LICENSE)
