# Tasks

## Active

### 🔴 Quick Wins (Bugs & Reliability)

~~All quick wins completed 2026-03-27.~~

### 🟡 Medium Lift

- [ ] **Export progress feedback + cancellation** - Large projects with attached audio can take minutes to export with no UI feedback. Add a progress indicator and cancel button to the export flow.

### 🔵 Big Refactor (Post-v0.3.0)

- [ ] **State management with mutation tracking** - Replace direct `S.*` mutations with a `setState(path, val)` wrapper that maintains a diff log. This unblocks undo/redo, state snapshots, and time-travel debugging. Target before v0.4.0.

- [ ] **Deepen SFXScout integration** - Drag-and-drop from search results directly into layers, direct layer-to-SFX assignment. Creates lock-in that web tools can't replicate.

- [ ] **Consistent null handling audit** - Audit all `||` uses where `0` or `''` is a legitimate value and replace with `??`. Pay particular attention to `fps` and other numeric fields.

---

### 📦 Distribution & API Strategy (Spec Section 13)

- [x] **Implement BYOK settings panel** - Settings UI for Anthropic and ElevenLabs API key entry. Keys stored via `safeStorage.encryptString()` in main process; decrypted on demand, never surfaced to renderer. All checklist items complete: key entry fields, visibility toggle (eye button per field), save/clear actions, `keys:validate` IPC handler pings both APIs on save, per-key status badge (neutral/green/red). *(completed 2026-03-30)*

- [ ] **Privacy Mode — Ollama local LLM integration** - Zero-terminal-required guided setup flow for Ollama. Model manifest system for version tracking. Default model: Qwen2.5 32B. Tiered alternatives by RAM: Llama 3.3 70B, Mistral Small 3.1, Gemma 3 12B. Prompt engineering only (no fine-tuning) — explicit system prompt, inline JSON schema, few-shot examples from validated Claude output, validation/retry loop. Local models need more hand-holding on JSON output; retry logic is non-negotiable here. Privacy Mode is a product differentiator for users on NDA-protected material — surface it as such, not as a power-user toggle.

---

### 🔗 SFXScout Integration Roadmap (Spec Section 14)

**Sequencing note:** SFXScout ships first. Bundle integration follows. Do not build Phase B until HDZ has been run through the full pipeline and SFX cue output is confirmed stable.

- [x] **Phase A — URL scheme handoff** - "↗ OPEN IN SFXSCOUT" button added to each layer's SFX section. Fires `sfxscout://search?q=<encoded_query>` via `sfxscout:open-url` IPC + `shell.openExternal`. Falls back to layer label if no sfxscout_query. *(completed 2026-03-30)*

- [ ] **Phase B — Batch scene queue (gate: HDZ validation)** - `.soundmap` file ingested by SFXScout to build a scene-grouped search queue. Do not start until: (1) SFXScout V1 is shipped, and (2) HDZ pipeline run confirms SFX cue output is structured and consistent enough to be useful as a search queue. Building the SFXScout reader against a moving target wastes the effort.

## Waiting On

## Someday

## Done

### 🟡 Medium Lift (completed 2026-03-30)

- [x] **Improve re-import heading-match resilience** - Added `normalizeHeading` + two-row Levenshtein to `scriptMerger.js` as a third matching pass (after exact heading and scene-number). Handles British/American spelling variants (HARBOUR→HARBOR), period stripping, and dash normalisation. Threshold 0.85 — won't false-match headings that differ only in time-of-day. Inlined copy in `renderer.js` kept in sync. 12 new tests.
- [x] **Spotlab brand colours applied** - Dark palette updated to spec: `--bg #0d1117`, `--bg2 #12171d`, `--bg3 #181c22`, `--accent #00fdfe`. All derived variables (borders, dimmer, modal-bg) adjusted to match neutral dark stack.
- [x] **Scanned PDF: alert → modal** - `showScannedPDFWarning()` now opens the import modal with a styled `.ip-error-msg` block and hides the Confirm button. No more `alert()`.
- [x] **Import modal merge/split/edit** - Each scene row in the import modal has: inline editable heading (click to edit), ↓ MERGE with next, + INSERT blank scene after, × DELETE. `renderImportSceneList()` mutates `S.pendingImport.scenes` in place so `confirmImport()` picks up all changes.
- [x] **Replace magic numbers with named constants** - `EL_DURATION_MIN` / `EL_DURATION_MAX`, `AUTOSAVE_DEBOUNCE_MS`, `SFXSCOUT_TIMEOUT_MS`, `CLAUDE_MAX_TOKENS` added to `main.js` and `renderer.js`. All call sites updated.
- [x] **Add JSDoc to complex functions** - `parseFrameRange`, `buildBriefHTML`, `runEnrichmentQueue` in `renderer.js` now documented with params, return values, and side-effect notes.
- [x] **Enrichment progress indicators per scene** - "ENRICHING…" badge shown while queue processes each scene; "RETRY" button appears on failure. `retryEnrichScene()` clears state and re-triggers queue. Double-queue guard via `sc.enriching` check.

### 🟡 Medium Lift — Pre-v0.3.0 (completed 2026-03-27)

- [x] **Deduplicate `desc` / `actionText` fields** - `actionText` is now canonical. Fountain parser and PDF import path emit `actionText` only. `buildProjectPayload` strips `desc` before writing `.soundmap`. Backward-compat fallback (`sc.actionText ?? sc.desc`) in `loadScriptSceneIntoWorkspace`, `runEnrichmentQueue`, and `analyzeScriptScene`.
- [x] **Replace sync file I/O in `sessions:list`** - Converted to `fs.promises.readdir` + `fs.promises.readFile` with `Promise.all`. Each file read has its own try/catch so a corrupt session file doesn't abort the whole list.
- [x] **IPC integration tests for project save/load round-trip** - `test/project-roundtrip.test.js` added. 7 test cases: field integrity, `layerData` stripped, `desc` stripped, legacy `desc`-only backward compat, enrichment state persistence, brief shape, multi-scene mixed states.

### 🔴 Quick Wins (completed 2026-03-27)

- [x] **Wrap JSON.parse in try/catch + schema validation** - `extractJSON()` utility added; `anthropic:analyze`, `script:parse-pdf-scenes`, and `scene:enrich` all validate and return `{ ok: false, error: 'PARSE_ERROR' }` on failure.
- [x] **Add write lock + error toast to auto-save** - `saving` boolean flag added; `showToast()` called on catch.
- [x] **Revoke blob URLs on audio replace/delete** - `URL.revokeObjectURL()` called in `genEL` before reassignment and in `deleteLayer` delete path.
- [x] **Add `beforeunload` unsaved changes warning** - `window.addEventListener('beforeunload', ...)` checks `S.projectDirty`.
- [x] **Add AbortController + 30s timeout to all fetch calls** - Added to all four fetch sites: `anthropic:analyze`, `script:parse-pdf-scenes`, `elevenlabs:generate`, `scene:enrich`.
- [x] **Map error codes to user-friendly messages** - `friendlyError(code)` helper added; `_analyzeScene` and `analyzeScriptScene` use it.
- [x] **Extract `extractJSON(text, type)` utility function** - Single function, all call sites unified.
- [x] **Deduplicate recent projects list** - Was already implemented; confirmed no change needed.
- [x] **Validate layer bounds in `deleteLayer()`** - `i >= layers.length` guard added.
- [x] **Fix enrichment overwrite race condition** - `sc.isEditing` flag set on focus/blur; `runEnrichmentQueue` skips scenes with active edits.
