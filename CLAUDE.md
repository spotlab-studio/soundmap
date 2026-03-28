# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start          # Run the app (electron .)
npm test           # Run tests (Node.js native test runner)
npm run rebuild    # Rebuild native modules (better-sqlite3) for Electron
npm run dist       # Build macOS arm64 distribution
npm run make-icns  # Regenerate macOS icon from assets/icon.png
```

Run a single test file:
```bash
node --test test/main-validation.test.js
```

There is no lint command configured.

## Architecture

SoundMap is a macOS Electron app that turns screenplays into AI-generated sound design briefs. Users import a Fountain or PDF screenplay, describe each scene, and Claude generates layered sound specs (BG/AMB/SFX/FOLEY/MX). Briefs can be exported as PDF/CSV/TXT, with optional audio generation via ElevenLabs and local SFX search via SFXScout CLI.

**Current state:** v0.2.0 ships as a single-scene scratch pad. v0.3.0 (in development) adds the full multi-scene script pipeline and `.soundmap` project files. The spec is in `SoundMap-v0.3.0-Spec.md`.

### Process structure

- **`src/main.js`** — Electron main process. Owns all API calls (Anthropic, ElevenLabs, SFXScout CLI), file I/O, IPC handlers (40+), API key storage, screenplay parsing, and export logic.
- **`src/preload.js`** — Security bridge. Exposes a controlled `window.soundmap` API to the renderer via `contextBridge`. The renderer has no direct Node.js access.
- **`src/renderer.js`** — All UI logic. Manages DOM, a single global state object `S`, event delegation via `data-action` attributes, and streaming text display from Claude responses.
- **`src/index.html`** — DOM structure and all CSS (inline, using CSS custom properties for dark/light theming). No external stylesheets.

### State model

All renderer state lives in a single `S` object:
```javascript
const S = { keyStatus, scenes, activeScene, projectMode, projectFilePath, sceneFilter, sceneStatusFilter }
```

Each scene holds `id`, `desc`, `result` (Claude JSON output), `layerData` (user edits), `range`, `fps`, `style`.

Project files are `.soundmap` JSON with version, `projectName`, `scriptSource`, and `scenes[]`.

### IPC channels (main ↔ renderer)

Key channel groups: `keys:*`, `sessions:*`, `anthropic:analyze` (streaming), `elevenlabs:generate`, `sfxscout:*`, `script:parse-fountain`, `script:parse-pdf-scenes`, `project:*`, `export:*`, `scene:enrich`.

### External integrations

- **Anthropic** — `claude-sonnet-4-5`, streaming, 2400 max tokens. System prompt poses Claude as a 20-year sound design expert.
- **ElevenLabs** — `/v1/sound-generation`, returns audio/mpeg buffer.
- **SFXScout CLI** — external child process. Searched in order: `$SFXSCOUT_CLI_PATH`, `/Applications/SFXScout.app/Contents/MacOS/sfxscout-cli`, `~/developer/sfxscout/.build/`, Homebrew paths. 4s timeout.

### API key storage

Keys are encrypted via macOS `safeStorage.encryptString()` and stored at `~/.config/SoundMap/userData/keys.enc`. Falls back to plaintext on non-macOS.
