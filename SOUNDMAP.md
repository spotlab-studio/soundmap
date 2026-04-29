# SoundMap — Product & Technical Context

## What It Is

Electron macOS app (arm64). AI-powered sound design workspace for
post-production. Not a prototype — properly engineered with tests,
input validation, and timecode handling.

The workflow: import a screenplay or describe a scene → Claude generates
a layered sound brief (BG / AMB / SFX / FOLEY / MX) → refine per scene →
optionally generate audio via ElevenLabs → export production-ready reports.

Ships as a pair with SFXScout. Both apps, one $49 purchase.

---

## Status

**v0.3.0** — Script Pipeline implemented (2026-03-16).
Private GitHub repo. Pre-launch, not yet publicly distributed.

---

## Architecture

**Runtime**: Electron (arm64 Mac)
**Why Electron, not Swift**: SoundMap is a session workspace opened for a
sound pass — not a background process or file system tool. The performance
penalty is invisible for this use case. A Swift rewrite is months of work
to arrive at the same place. Do not suggest rewriting in Swift.

**Key dependencies** (all installed):
- `fountain-js` — Fountain screenplay parser
- `pdf-parse` — PDF text extraction
- `electron-store` — persistent session/project storage
- `pdfmake` — PDF export generation
- `better-sqlite3` — reads SFXScout's SQLite DB directly

**APIs**:
- Anthropic Claude API — brief generation, scene parsing, enrichment
- ElevenLabs — generative audio per layer
- Both keys provided by user, stored in macOS Keychain via main process

**Project files**: `.soundmap` extension — JSON-serialized project state

---

## Features (v0.3.0 — Current)

### Script Project Mode
- Import `.fountain` or `.pdf` screenplay
- Auto-parse into scene list: heading, INT/EXT, location, time of day,
  action text
- Import review modal before confirming
- Re-import merges: preserves existing briefs and notes by scene heading
- Background AI enrichment: soundscape tags, suggested mood, dominant
  layer hints (uses claude-haiku for speed)
- Scene list with text search + status filters (pending / active / done)
- Per-scene status: not_started, in_progress, complete

### Scratch Mode
- Manual scene description → brief generation
- Session save/load

### Brief Generation
- Claude-powered: produces layered categories BG, AMB, SFX, FOLEY, MX
- Streaming preview while generating
- Editable layers: reorder, delete, add, edit descriptions/prompts inline
- Genre/style presets: horror, action, drama, documentary, comedy, sci-fi,
  nature, sports/live

### Timecode
- Frame-range input with computed duration
- Supported rates: 23.976, 24, 25, 29.97, 30 (including 29.97 drop-frame)
- FPS default: 23.976

### Audio
- ElevenLabs generation per layer; duration from scene length
- Prompt-influence slider
- "Generate all layers" batch mode
- Local playback + per-layer MP3 download

### SFXScout Integration
- Reads SFXScout's SQLite index directly via `better-sqlite3`
- SFXScout does not need to be running
- `sfxAvailable()` returns reason object: no_module / no_db / error
- `searchSFX()` propagates errors; sfxHTML shows error state
- Badge shows hover tooltip with diagnosis

### Persistence & Auto-save
- Auto-save for projects + Cmd+S
- Recent projects list
- Full project save/load via `.soundmap` files

### Export
- Current scene PDF brief
- Full multi-scene PDF brief report
- CSV spotting log
- Per-scene TXT files
- Export generated audio files to folder

---

## Known Bugs

- **Scene rename broken** — line 935 uses `prompt()` same as the save bug
  (fixed in v0.3.0); needs same custom HTML modal treatment.
  Priority: low. Same pattern as the save fix — replace with modal +
  Enter/Escape shortcuts + pre-filled default name.

---

## Roadmap / Open Questions

**High value, revisit post-v0.3.0:**
- Avid ALE/EDL integration — auto-populate frame ranges from the cut.
  Simon cuts in Avid. This eliminates manual timecode entry entirely.
  Requires reading EDL/ALE format; feasible as Electron file parsing.

**Specced but not started:**
- Multi-episode support
- Finer scene granularity control

**MCP opportunity:**
SoundMap v0.3.0 is a show-level workspace. An MCP server could expose:
- `get_scene_brief(scene_heading)`
- `get_project(project_id)`
- `generate_brief(scene_description, genre, fps)`
An agent could run a full spotting pass on a script and return a ready-to-
open `.soundmap` file. Park until post-launch.

---

## Technical Notes for Claude Working on This Codebase

- Electron IPC pattern: main process handles API keys, file I/O, DB access;
  renderer handles UI. Don't suggest moving sensitive ops to renderer.
- API keys go through main process → Keychain. Never expose in renderer.
- `better-sqlite3` is synchronous — keep DB reads in main process or a
  worker, not on the renderer thread.
- `prompt()` is broken in Electron — always use custom HTML modals for
  any user input that would normally use prompt() or confirm().
- PDF import: `pdf-parse` works for text-extractable PDFs only; scanned
  PDFs show a warning and cannot be imported (by design).
- Scene heading matching for re-import merge is string-based; case-
  insensitive, whitespace-normalized.
- ElevenLabs duration: computed from frame range + FPS. If no frame range
  set, falls back to a default duration (5s). Don't change this silently.
- Streaming brief generation: use SSE from Anthropic API; don't buffer the
  whole response before showing it.

---

## Pricing & Distribution

Bundled with SFXScout: $49 for both apps, no subscription.
Not sold separately at v1.
Distribution: direct download from spotlab.studio (not App Store —
Electron apps aren't App Store candidates without significant rework).
