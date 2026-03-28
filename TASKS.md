# Tasks

## Active

### 🔴 Quick Wins (Bugs & Reliability)

~~All quick wins completed 2026-03-27.~~

### 🟡 Medium Lift

- [ ] **Enrichment progress indicators per scene** - Add "enriching…" badge on scene cards while queue is running; "failed" state with per-scene retry button when enrichment fails. Requires wiring per-scene IPC progress events back to renderer state.


- [ ] **Improve re-import heading-match resilience** - The current `new Map(S.scenes.map(s => [s.heading, s]))` approach orphans briefs on any heading change (typo fix, location rename, production rewrite). Consider fuzzy matching or scene-ID anchoring.

- [ ] **Export progress feedback + cancellation** - Large projects with attached audio can take minutes to export with no UI feedback. Add a progress indicator and cancel button to the export flow.

- [ ] **Replace magic numbers with named constants** - Document and centralise: `0.5` / `22` (ElevenLabs duration bounds), `2000` (auto-save debounce ms), `4000` (SFXScout timeout ms), `2400` (Claude max tokens).

- [ ] **Add JSDoc to complex functions** - At minimum: `parseFrameRange`, `buildBriefHTML`, `runEnrichmentQueue`. These are the hardest to understand and have no documentation.

### 🔵 Big Refactor (Post-v0.3.0)

- [ ] **State management with mutation tracking** - Replace direct `S.*` mutations with a `setState(path, val)` wrapper that maintains a diff log. This unblocks undo/redo, state snapshots, and time-travel debugging. Target before v0.4.0.

- [ ] **Deepen SFXScout integration** - Drag-and-drop from search results directly into layers, direct layer-to-SFX assignment. Creates lock-in that web tools can't replicate.

- [ ] **Consistent null handling audit** - Audit all `||` uses where `0` or `''` is a legitimate value and replace with `??`. Pay particular attention to `fps` and other numeric fields.

## Waiting On

## Someday

## Done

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
