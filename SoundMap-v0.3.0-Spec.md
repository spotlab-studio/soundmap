# SoundMap v0.3.0 — Script Pipeline Feature Spec

**Document status:** Implementation audit updated 2026-04-29  
**Target:** Electron desktop app (macOS, arm64)  
**Builds on:** SoundMap v0.2.0 (single-scene brief generation + ElevenLabs + Freesound)

---

## 1. Overview

SoundMap v0.3.0 adds a full **Script Pipeline** — the ability to load a screenplay, have it automatically broken into scenes, and work through a sound design pass scene by scene. Each scene generates a layered brief (BG/AMB/SFX/FOLEY/MX) using the existing Claude API pipeline, with the entire project persisted to disk so work can be resumed across sessions.

The core workflow shift: SoundMap moves from a **single-scene scratch pad** to a **show-level sound design workspace**.

### Current implementation snapshot

- The core v0.3.0 script pipeline is largely implemented: Fountain import, PDF text extraction + Claude scene detection, project save/load, two-panel scene workflow, re-import merge handling, enrichment, recent projects, auto-save, and PDF/CSV/TXT exports are all present in the codebase.
- A few items are only partial: the import review tools support merge/insert/remove plus inline heading edit, but not true split tooling; style constraints are saved in the UI but are not yet included in the script-mode Claude prompt; imported projects do not consistently populate `scriptSource`.
- A few spec details remain unimplemented or differ from the original design: there is no dedicated JSON export action beyond saving the `.soundmap` file itself, no launch-screen summary of `X complete / Y remaining`, and no enforced requirement that the user must successfully Save As before continuing after import.

---

## 2. Supported Input Formats

### 2a. Fountain (`.fountain`)
Fountain is plain UTF-8 text with lightweight markup. It is the primary open format for screenwriting (used by Highland, Fade In, and as an export from Final Draft).

**Parsing strategy:** Use the open-source `fountain-js` npm library for initial tokenisation, then pass scene blocks through Claude for enrichment (location inference, time-of-day classification, soundscape tagging).

**What we extract per scene:**
- Scene number (explicit `#1#` tag, or auto-incremented)
- INT/EXT
- Location string (e.g. `EXT. ABANDONED WAREHOUSE - NIGHT`)
- Time of day
- Full action block text
- Character names present (useful for foley/dialogue context)
- Estimated page length

### 2b. PDF (`.pdf`)
PDF is the most common delivery format for distributed scripts. Raw PDF text extraction is lossy — formatting is not guaranteed — so a two-stage approach is used.

**Parsing strategy:**
1. Extract raw text using `pdf-parse` (Node.js library, no native deps).
2. Pass extracted text to Claude with a prompt instructing it to identify and return scene headings and their associated action blocks as structured JSON.
3. Claude is robust to imperfect formatting, making this more reliable than regex-based scene detection.

**Known limitation:** Scanned/image PDFs (older scripts) cannot be text-extracted. A warning should be surfaced to the user in this case, with a suggestion to use a Fountain export if available.

---

## 3. Data Model

### Project File (`.soundmap`)
A single JSON file saved to disk representing the full show session.

```json
{
  "version": "0.3.0",
  "projectName": "HDZ - Ep 3 Sound Pass",
  "createdAt": "2026-03-13T10:00:00Z",
  "lastModified": "2026-03-13T14:32:00Z",
  "scriptSource": {
    "filename": "HDZ_ep3_v4.fountain",
    "format": "fountain",
    "importedAt": "2026-03-13T10:00:00Z"
  },
  "scenes": [ /* array of Scene objects — see below */ ]
}
```

### Scene Object
```json
{
  "id": "scene_001",
  "sceneNumber": "1",
  "heading": "EXT. HARBOUR - DAWN",
  "intExt": "EXT",
  "location": "HARBOUR",
  "timeOfDay": "DAWN",
  "actionText": "A container ship cuts through flat grey water...",
  "pageRange": "1-2",
  "frameRange": {
    "start": null,
    "end": null,
    "fps": 23.976
  },
  "status": "not_started", // not_started | in_progress | complete
  "soundscapeTags": ["maritime", "industrial", "ambient"],
  "brief": null, // populated after generation — same structure as v0.2.0 brief
  "notes": "",
  "createdAt": null,
  "completedAt": null
}
```

---

## 4. UI Architecture

### Layout Change: Two-Panel
The existing single-panel layout becomes a **two-panel layout**:

```
┌─────────────────────────────────────────────────────────────┐
│  SOUNDMAP                              [New] [Open] [Save]  │
├───────────────┬─────────────────────────────────────────────┤
│               │                                             │
│  SCENE LIST   │         SCENE WORKSPACE                     │
│  (left panel) │         (right panel — existing UI)         │
│               │                                             │
│  ● Sc 1  EXT  │  Scene 1 — EXT. HARBOUR - DAWN             │
│    HARBOUR    │  ─────────────────────────────────          │
│    DAWN       │  Action text preview...                     │
│               │                                             │
│  ○ Sc 2  INT  │  Frame Range: [____] → [____]  @ 23.976    │
│    WAREHOUSE  │  Timecode:    00:00:00:00 → 00:00:00:00     │
│    NIGHT      │                                             │
│               │  Style/Notes: [________________________]    │
│  ○ Sc 3  EXT  │                                             │
│    ...        │  [  GENERATE SOUND BRIEF  ]                 │
│               │                                             │
│  ─────────    │  ┌─────────────────────────────────────┐   │
│  [Load Script]│  │  BG  │  AMB  │  SFX  │ FOLEY │  MX  │  │
│               │  │                                     │   │
│               │  │  (generated brief layers)           │   │
│               │  └─────────────────────────────────────┘   │
└───────────────┴─────────────────────────────────────────────┘
```

**Scene List Panel (left)**
- Fixed width (~260px), scrollable
- Each scene card shows: scene number, INT/EXT badge, location, time of day, status dot (grey/amber/green)
- Active scene highlighted
- Search/filter bar at top (filter by status, or text search location)
- "Load Script" button at bottom
- Scene count summary: `14 scenes · 3 complete · 11 remaining`

**Scene Workspace Panel (right)**
- Extends the existing v0.2.0 UI
- Scene heading displayed at top (read-only, from script)
- Action text block shown in a collapsed/expandable panel (reference while working)
- Frame range inputs (manual entry — editor knows their timeline)
- Computed timecode display (derived from frame range + fps)
- Style/notes field for steering the Claude prompt
- Generate button
- Brief output panel (existing tabbed BG/AMB/SFX/FOLEY/MX layout)
- Mark Complete button — sets status, timestamps, collapses to next scene

---

## 5. Script Import Flow

1. User clicks **Load Script** (or File > Import Script)
2. Native macOS file picker opens, filtered to `.fountain` and `.pdf`
3. File is read and parsed (Fountain via `fountain-js`; PDF via `pdf-parse` + Claude)
4. Parsed scenes displayed in a **Review & Confirm** modal:
   - List of detected scenes with headings
   - Total count
   - Any parsing warnings (e.g. "Scene numbers not found — auto-numbered")
   - Option to merge or split scenes if parser made errors
5. User confirms → scenes populate the Scene List
6. User is prompted to **Save Project As** (`.soundmap` file) before proceeding

**Re-import:** If the script is revised and re-imported, SoundMap should attempt to match existing scenes by heading and preserve any existing briefs. New scenes are inserted; removed scenes are flagged (not deleted).

---

## 6. Claude Prompt Enrichment for Script Scenes

When a scene is imported, a lightweight **enrichment pass** runs in the background (low priority, non-blocking):

```
Given this scene from a screenplay:

HEADING: EXT. HARBOUR - DAWN
ACTION: [full action text]

Return a JSON object with:
- soundscapeTags: array of 3-5 short descriptive tags (e.g. "maritime", "industrial")
- suggestedMood: one word
- dominantLayers: which of BG/AMB/SFX/FOLEY/MX are likely most prominent in this scene

Return ONLY valid JSON. No preamble.
```

This pre-populates `soundscapeTags` on each scene card and gives the workspace panel useful context before generation is triggered.

---

## 7. Brief Generation — Prompt Additions for Script Mode

When generating a brief from a script scene, the existing v0.2.0 prompt is extended with:

- The scene heading (INT/EXT, location, time of day)
- The full action text from the script
- Any manual notes/style input from the editor
- Frame range (if entered)
- The `suggestedMood` and `soundscapeTags` from enrichment

This means the editor gets a contextually richer brief without having to manually re-describe the scene — the script does the describing.

---

## 8. Session Persistence

- Auto-save on every brief generation and every status change
- Manual save via Cmd+S
- Project file stored wherever user chooses (recommended: alongside the project's Avid/media folder)
- On launch, "Recent Projects" shown (last 5, stored in Electron's `userData`)
- On quit with unsaved changes: standard "Save changes?" dialog

---

## 9. Export

At any point, the user can export:

| Format | Contents |
|---|---|
| **PDF Report** | All completed scenes with their full briefs, formatted for sharing with a sound supervisor or composer |
| **CSV** | Scene list with status, tags, frame ranges — for use in a spotting log or spreadsheet |
| **JSON** | Raw `.soundmap` project data |
| **Per-scene TXT** | Individual brief text files, named by scene number (for dropping into a shared drive) |

---

## 10. Implementation Phases

### Phase 1 — Foundation (v0.3.0-alpha)
- [x] Fountain parser integration (`fountain-js`)
- [x] PDF text extraction (`pdf-parse`)
- [x] Claude-based PDF scene detection prompt
- [x] Scene data model + project file I/O (save/load `.soundmap`)
- [x] Two-panel layout (scene list + existing workspace)
- [x] Scene status tracking (not started / in progress / complete)
- [x] Basic scene navigation (click scene → load into workspace)

### Phase 2 — Enrichment & Workflow (v0.3.0-beta)
- [x] Background enrichment pass (soundscape tags, mood)
- [x] Re-import / script revision handling (normalizeHeading + Levenshtein ≥ 0.85 fuzzy match; 12 tests)
- [x] Frame range → timecode computation
- [~] Style/notes field wired into prompt
  Notes are included in `buildBriefPrompt()`, but `style-constraints` are currently saved to scene state only and not passed into the script-mode Claude request.
- [x] Auto-save + Cmd+S
- [x] Recent projects on launch screen
- [x] Search/filter in scene list

### Phase 3 — Export & Polish (v0.3.0)
- [x] PDF export (brief report)
- [x] CSV spotting log export
- [x] Per-scene TXT export
- [x] Review & Confirm modal on import
- [~] Merge/split scene tools (merge ↓, insert +, remove × per row; inline heading edit)
  Merge/insert/remove and inline heading edit are implemented; true split tooling is still missing.
- [x] Scanned PDF warning (in-modal error state, Confirm button hidden)
- [x] SFXScout Phase A — URL scheme (↗ OPEN IN SFXSCOUT per layer; `sfxscout://search?q=` via `shell.openExternal`; IPC validates query)

### Still to do for spec parity

- [ ] Pass `style-constraints` into the script-mode prompt so the generated brief reflects both notes and style steering.
- [ ] Populate and persist `scriptSource` consistently on imported projects and re-imports.
- [ ] Add true split-scene tooling in the import review flow, or revise the spec to treat `+ INSERT` plus manual heading/action edits as the intended workflow.
- [ ] Decide whether `.soundmap` save is sufficient for the spec's "JSON export" requirement; if not, add a dedicated JSON export action.
- [ ] Decide whether import must force a successful `Save Project As` before project mode continues; current behavior prompts to save but allows work to continue if the user cancels.
- [ ] Optionally add the original scene summary UX from the spec: `N scenes · X complete · Y remaining`.

---

## 11. Dependencies to Add

| Package | Purpose |
|---|---|
| `fountain-js` | Fountain screenplay parser |
| `pdf-parse` | PDF text extraction (no native deps) |
| `electron-store` | Persistent app settings / recent projects |
| `pdfmake` | PDF report export |

All are lightweight and npm-installable. No breaking changes to existing Electron setup.

---

## 12. Open Questions / Decisions Needed

1. **FPS default** — Should SoundMap default to 23.976 or ask on project creation? (Recommend: selectable at project level, defaulting to 23.976)
2. **Scene granularity** — Some editors may want sub-scene splits (e.g. splitting a long INT scene into units). Should SoundMap support manual scene splitting in the list?
3. **Multi-episode projects** — Is per-episode (one script per project) the right model, or should a project be able to hold an entire series? (Recommend: one script per project for v0.3.0, series support later)
4. **Avid integration** — Long-term: could SoundMap read an Avid sequence export (ALE or EDL) to auto-populate frame ranges from the cut? This would eliminate manual frame entry entirely.

---

## 13. Branding & Visual Design

### Colour Scheme Update ✓ DONE
SoundMap's UI should be updated to align with SFXScout and the broader Spotlab brand, as the two apps are designed as a paired suite.

**Confirmed CSS variables (from spotlab.studio/sfxscout):**
```css
:root {
  /* Primary Brand Colors */
  --brand-cyan: #00fdfe;
  --brand-glow: rgba(0, 253, 254, 0.35);

  /* Background Neutrals */
  --bg-dark: #0d1117;       /* Deepest background */
  --bg-surface: #12171d;    /* Inner card/square color */
  --bg-elevated: #181c22;   /* Subtle highlight for UI elements */

  /* Text Accents */
  --text-primary: #ffffff;
  --text-muted: #8b949e;
}
```

These should replace any hardcoded or placeholder colours in SoundMap's stylesheet. Define them as CSS custom properties in the global stylesheet so they stay consistent as the suite grows.

### Logo
SoundMap logo finalised at v3. Icon concept: waveform (left) transitioning through a map pin into a 5-row brief grid (right), representing the BG/AMB/SFX/FOLEY/MX layers. Same stroke weight, rounded caps, and colour as SFXScout — reads as a suite.

- Source file: `soundmap-logo-v3.svg`
- Colours: `--brand-cyan` on `--bg-surface`
- macOS `.icns` set to be generated from SVG at packaging time — check pin legibility at 32px and below.

**Target:** Apply updated colour scheme and logo as part of Phase 3 polish, after core functionality is stable.

*Spec written March 2026. Ready for Phase 1 implementation.*
