# renderer.js Split Plan

Splitting the 3,208-line renderer.js monolith into focused ES modules.
See audit item #4 in `SoundMap Deep-Dive Audit 2026-04-29.md`.

---

## To Do

- [x] **Phase 1** — Enable ES modules (1-line index.html change, smoke test)
- [x] **Phase 2** — Delete the three inline utility copies (timecode, debounce, scriptMerger)
- [x] **Phase 3** — Extract `src/renderer/state.js` (S object, newScene, scene helpers)
- [ ] **Phase 4** — Extract business logic modules (analyze.js, enrich.js, export.js)
- [ ] **Phase 5** — Extract UI modules (ui/sceneList.js, ui/layers.js)

---

## Phase Prompts

### Phase 1 — Enable ES modules

```
renderer.js is currently loaded as a classic script in src/index.html (line 1266):
  <script src="./renderer.js"></script>

Change it to:
  <script type="module" src="./renderer.js"></script>

That's the only change for this phase. Then:
1. Run `npm start` and verify the app launches and the UI renders correctly.
2. Open DevTools console and confirm no module-related errors.
3. Run `npm test` and confirm all tests still pass.

Do not touch renderer.js or any other file. The goal is purely to confirm that
switching to module mode doesn't break anything before we start splitting.
```

---

### Phase 2 — Delete the three inline utility copies

```
renderer.js currently inlines three utility modules because it "cannot require()".
Now that it's a type="module" script, replace each inline copy with a real import.

The three blocks to remove and their replacement imports:

1. Lines marked // BEGIN_FRAME_TO_TC ... // END_FRAME_TO_TC
   - Contains: frameToTC() (and any helpers it uses)
   - Source file: src/timecode.js
   - Action: add `export` to frameToTC (and any helpers it calls) in timecode.js,
     then add `import { frameToTC } from '../timecode.js'` at the top of renderer.js
     and delete the inline block.

2. Lines marked // BEGIN_DEBOUNCE ... // END_DEBOUNCE
   - Contains: debounce()
   - Source file: src/utils.js
   - Action: add `export` to debounce in utils.js, add the import in renderer.js,
     delete the inline block.

3. Lines marked // BEGIN_SCRIPT_MERGER ... // END_SCRIPT_MERGER
   - Contains: mergeScriptIntoProject() and supporting functions
   - Source file: src/scriptMerger.js
   - Action: add `export` to the public functions used by renderer.js in
     scriptMerger.js, add the imports in renderer.js, delete the inline block.

Before touching each block, grep renderer.js for every symbol the block defines to
confirm you've exported and imported all of them.

After each deletion:
- Run `npm start` and smoke-test the affected feature (timecode display, debounced
  inputs, script re-import flow).
- Run `npm test` — renderer-timecode.test.js imports timecode.js directly so it
  should still pass without changes. If any test imports the inline copy via
  renderer.js, update its import path to the source file.

Commit after all three blocks are removed and tests pass.
```

---

### Phase 3 — Extract state.js

```
Extract the shared state singleton from renderer.js into src/renderer/state.js.

Create the directory src/renderer/ and create src/renderer/state.js.

Move these items from renderer.js into state.js, adding `export` to each:
- The S object (const S = { ... })
- newScene()
- scene()
- activeAnalyzeRequestId (let)
- activeAnalyzeText (let)
- exportCancelled (let)

Because these are module-level lets, other modules that need to mutate them
(e.g. set activeAnalyzeRequestId = null) must import them as a namespace or
the owning module must export setter functions. The simplest approach: export
a single `state` namespace object that holds the mutable lets, rather than
bare lets. Example:

  export const state = { activeAnalyzeRequestId: null, activeAnalyzeText: '', exportCancelled: false };
  export const S = { ... };
  export function newScene(name) { ... }
  export function scene() { return S.scenes[S.activeScene]; }

In renderer.js, add at the top:
  import { S, state, newScene, scene } from './renderer/state.js';

Then remove the original declarations from renderer.js and replace all bare
references to activeAnalyzeRequestId, activeAnalyzeText, and exportCancelled
with state.activeAnalyzeRequestId etc.

The window._projectDirty getter and window._triggerAutoSave assignment currently
sit at module scope right after S is declared (lines ~81-82). Move these two
lines into the INIT section of renderer.js (inside the app startup block) so
they run after triggerAutoSave is defined.

After the refactor:
- Run `npm start`. Verify the scene list loads, analysis works end-to-end,
  and project dirty state is tracked (try editing a scene without saving, then
  closing the window — the Save/Discard/Cancel dialog should appear).
- Run `npm test`.

Commit.
```

---

### Phase 4 — Extract business logic modules

```
Extract three business-logic modules from renderer.js. Create each file under
src/renderer/. Do one at a time, smoke-testing between each.

─── analyze.js ───────────────────────────────────────────────────────────────

Create src/renderer/analyze.js. Move into it (with `export`):
- _analyzeScene()
- buildBriefPrompt()
- The GENERATE ALL section: generateAll() (and anything it calls that lives only
  in this section)

These functions reference: S, state, scene(), setMode(), renderResults(),
showErr(), openSettings(), CLAUDE_SYSTEM (constant), friendlyError().
Import what you need from state.js and from renderer.js.

Note: avoid circular imports at the top level. setMode, renderResults, showErr
etc. are defined in renderer.js. If importing them back creates a cycle, use a
late-binding pattern: pass them as parameters, or import renderer.js only inside
function bodies. The cleanest cut is to accept that renderer.js imports analyze.js
(one direction only) and analyze.js receives UI callbacks via a registerCallbacks()
init call rather than importing them.

In renderer.js, replace the moved function bodies with:
  import { _analyzeScene, buildBriefPrompt, generateAll } from './renderer/analyze.js';

─── enrich.js ────────────────────────────────────────────────────────────────

Create src/renderer/enrich.js. Move into it:
- handleEnrichProgress() and any helpers called only from it
- The IPC listener wiring for scene:enrich-progress (or leave the listener in
  renderer.js and just import handleEnrichProgress)

─── export.js ────────────────────────────────────────────────────────────────

There are two EXPORT sections in renderer.js (around lines 890 and 3020).
Create src/renderer/export.js and move all export functions from both sections:
- doExport(), doProjectExport(), and any helpers they call exclusively.

Import window.soundmap (it's a browser global — no import needed).
Import S and scene() from state.js.

─── After all three ──────────────────────────────────────────────────────────

- Run `npm start`. Test: analysis, project export (PDF/CSV/TXT), enrichment
  progress badges updating, generate-all.
- Run `npm test`.
- Check renderer.js line count — should be noticeably smaller.

Commit.
```

---

### Phase 5 — Extract UI modules

```
Extract the two UI rendering modules from renderer.js. These have the highest
coupling so do them last and test carefully.

─── ui/sceneList.js ──────────────────────────────────────────────────────────

Create src/renderer/ui/sceneList.js. Move into it:
- renderSceneList() and all DOM builder helpers it calls that are exclusive to
  the scene list (scene card HTML, filter badge logic, etc.)
- onSceneFilterText(), onSceneFilterStatus()
- Any scene-list-specific event handlers wired inside renderSceneList

renderSceneList() calls scene-level helpers and may trigger layer renders.
Import S, scene() from ../../renderer/state.js.
If it calls renderLayers or similar, import from ui/layers.js — ESM handles
circular references between ui/sceneList.js and ui/layers.js via live bindings
as long as the calls are inside function bodies (not at import time).

In renderer.js, add:
  import { renderSceneList } from './renderer/ui/sceneList.js';

─── ui/layers.js ─────────────────────────────────────────────────────────────

Create src/renderer/ui/layers.js. Move into it:
- The layer-rendering part of the RENDER section (renderLayers(), refreshLayer(),
  buildLayerCard() or equivalent)
- LAYER OPERATIONS section (lines ~1286–1360): setLayerEnabled(), editLayerField(),
  any layer mutation helpers

─── Final check ──────────────────────────────────────────────────────────────

After both UI modules are extracted:
1. Run `npm start`. Test the golden path end to end:
   - Import a Fountain file
   - Run analysis on a scene
   - Check layers render correctly and toggles work
   - Export a brief
   - Save and reload a .soundmap project
   - Close with unsaved changes and confirm the dialog fires
2. Run `npm test`.
3. Report the final line count of renderer.js.

Update renderer-buildBriefPrompt.test.js to import buildBriefPrompt from
src/renderer/analyze.js instead of renderer.js if the test's import path broke.

Commit.
```
