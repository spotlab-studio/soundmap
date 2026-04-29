SoundMap Deep-Dive Audit

April 29, 2026

  Stack: Electron 31, Node.js (CommonJS), vanilla JS renderer, Anthropic API,
  ElevenLabs API
  Stage: v0.3.0 beta — multi-scene pipeline partially wired
  Audited: src/main.js (1381 lines), src/renderer.js (3208 lines),
  src/preload.js, src/projectStore.js, package.json

  ---
  Critical Risks

  1. ✅ DONE — file:read IPC handler accepts unrestricted file paths

  main.js:1063-1082 — the handler trims the input and reads whatever path the
  renderer supplies. A compromised renderer context (e.g., via a malicious
  screenplay containing a script-injection vector through pdf-parse) could read
  arbitrary files: SSH keys, .env, browser credentials, Keychain exports.

  Fix: Scope reads to paths inside app.getPath('documents') and
  app.getPath('downloads'), or require the path to come from a preceding
  dialog.showOpenDialog result stored in the main process.

  Resolved: allowedDirs allowlist added to file:read handler (Documents,
  Downloads, Desktop, tmpdir). Path traversal blocked at main.js:1028-1036.

  2. ✅ DONE — project:save and sessions:save write to attacker-controlled paths

  main.js:951 only checks that the path ends in .soundmap. A renderer-supplied
  path like ~/.ssh/authorized_keys.soundmap would pass and be overwritten with
  JSON. sessions:save has no path restriction at all — it writes to a fixed
  directory but spreads the entire session payload (...session) with no field
  whitelist, so unexpected renderer-supplied keys land on disk permanently.

  Fix: For project:save, constrain to a path returned by a previous
  dialog.showSaveDialog call stored server-side. For sessions:save, construct
  the saved object explicitly rather than spreading the payload.

  Resolved: project:save now checks against allowedDirs allowlist. sessions:save
  constructs the data object explicitly (id, name, scenes, savedAt) — no spread.

  3. ✅ DONE — Stale Claude model — API cost and quality

  CLAUDE_BRIEF_MODEL = 'claude-sonnet-4-5' (main.js:44). The current model is
  claude-sonnet-4-6. Users are paying for calls against a retired model with
  lower throughput and quality. Also inconsistent: CLAUDE_ENRICH_MODEL uses a
  date-stamped ID (claude-haiku-4-5-20251001) but the brief model doesn't,
  making it harder to spot when a model is retired.

  Fix: Update to claude-sonnet-4-6 and adopt a consistent naming convention
  (either always use the dated form or always omit it).

  Resolved: CLAUDE_BRIEF_MODEL updated to 'claude-sonnet-4-6'.

  ---
  Strategic Recommendations

  4. ⏳ DEFERRED — renderer.js at 3,208 lines is the largest single liability

  The file is currently one monolith mixing: constants, the single S state
  object, 10+ major UI sections, timecode math, streaming logic, PDF build,
  enrich queue handling, and all export flows. Adding the v0.3.0 script pipeline
  added ~1,500 lines to an already large file.

  The practical risk is not style — it's that business logic (enrichment,
  streaming, state transitions) is entangled with DOM manipulation, making any
  significant change high-risk and untestable. The existing test suite tests
  projectStore, csvExporter, timecode etc. precisely because those are isolated;
  renderer.js has only renderer-buildBriefPrompt.test.js and
  renderer-timecode.test.js.

  Recommended split (one module each): state.js, analyze.js, enrich.js,
  export.js, ui/sceneList.js, ui/layers.js. This doesn't need to happen before
  ship, but new features added to renderer.js deepen the debt.

  5. ✅ DONE — Two separate electron-store instances writing to the same file

  main.js:getStore() and projectStore.js:_getStore() both create new Store({
  name: 'soundmap-prefs' }). They're separate in-memory instances — writes
  through one won't be visible to the other until the process restarts.
  main.js:addRecentProject() uses main.js:getStore(), while project:addRecent
  routes to projectStore.addRecentProject() which uses projectStore._getStore().
  These can produce interleaved writes that clobber each other's recentProjects
  key.

  Fix: Export a single store singleton from one module and import it in both.

  Resolved: getStore() moved to projectStore.js, exported, and imported in
  main.js. addRecentProject() also consolidated into projectStore.js.

  6. ✅ DONE — Duplicated SSE stream parser — maintenance trap

  The streaming reader loop (decode chunk → split on \n → parse data: event
  lines → extract text_delta) is copy-pasted between anthropic:analyze
  (main.js:617-639) and script:parse-pdf-scenes (main.js:889-911). They're
  identical except for the IPC event name they fire. Any bug or protocol change
  has to be fixed in both.

  Fix: Extract a streamAnthropicResponse(res, onChunk) helper that both handlers
  call.

  Resolved: extracted as readSSETextDeltas(readableStream) async generator;
  both handlers now use a for-await loop over it.

  ---
  Quick Wins

  7. ✅ DONE — Remove better-sqlite3 — it's dead weight

  package.json:52 lists better-sqlite3 as a dependency. There is no
  require('better-sqlite3') anywhere in the source. It's a native module that
  adds ~15MB to the bundle, a npm run rebuild requirement on every Node/Electron
  upgrade, and a macOS universal binary complication. Delete it from
  package.json and remove the rebuild script.

  Resolved: removed from package.json; rebuild script removed from CLAUDE.md.

  8. ✅ DONE — sessionsDir() hits the filesystem on every IPC call

  main.js:344-348 — sessionsDir() calls fs.existsSync() and potentially
  fs.mkdirSync() on every invocation. It's called by sessions:list,
  sessions:save, sessions:load, and sessions:delete. Initialize the directory
  once at app startup instead.

  Resolved: replaced with module-level constant SESSIONS_DIR; directory
  created once in app.whenReady() via fs.mkdirSync(SESSIONS_DIR, {recursive: true}).

  9. ✅ DONE — Sync fs calls block the main process

  sessions:save, sessions:load, sessions:delete, export:csv, export:scene-txt,
  and project:save all use fs.readFileSync / fs.writeFileSync. These run on the
  main process thread and stall all IPC for their duration. For session and
  project files this is barely perceptible, but export:scene-txt iterates all
  scenes synchronously. All are straightforward swaps to await
  fs.promises.readFile / fs.promises.writeFile.

  Resolved: all remaining sync calls converted — export:csv (line 1100),
  export:spottingLog (line 1221), export:scene-txt for-loop (line 1141),
  project:save-dialog (line 896), project:save (line 915),
  project:open-dialog (line 932), and project:load (line 945).

  10. ✅ DONE — No confirmation on scene deletion

  removeScene() (renderer.js:713-720) deletes the active scene and its completed
  brief immediately when the user clicks ✕, with no dialog. One misclick on a
  completed brief is unrecoverable if the project hasn't been saved. A single
  confirm() call is sufficient.

  Resolved: confirm() guard added; only triggered when sc.result !== null.

  11. ✅ DONE — doExport() fails silently

  renderer.js:888-889 — if there's no sc.result, the function returns with no
  feedback. Show a toast: "Nothing to export — run an analysis first."

  Resolved: toast added.

  12. ✅ DONE — beforeunload + project dirty state needs a main-process close handler

  renderer.js:2864-2868 sets e.returnValue = '' on beforeunload, but in Electron
  the behavior changed across versions and is not reliable for preventing
  window close. Add a win.on('close', ...) handler in main.js:createWindow that
  calls event.preventDefault() and shows dialog.showMessageBox when the renderer
  reports S.projectDirty.

  Resolved: win.on('close') handler added in createWindow(); reads
  window._projectDirty via executeJavaScript and shows a Save/Discard/Cancel
  dialog. window._projectDirty and window._triggerAutoSave() exposed on window
  in renderer.js.

  ---
  Specific Code Critique

  ✅ DONE — extractJSON is fragile (main.js:176-188): uses clean.lastIndexOf(close).
  If Claude returns a valid JSON object followed by any additional text containing
  }, this finds the wrong boundary. A balanced-bracket walk is more robust and
  is ~12 lines.

  Resolved: rewritten with a brace-depth walker; correctly handles nested JSON
  and trailing text.

  ✅ DONE — Enrichment queue has no cancellation path (main.js:52-160):
  once started, the queue runs to completion even if the window is closed or the
  user reimports. The stored sender reference will throw silently (wrapped in
  safeSend), but the API calls continue, consuming quota. Track a cancellation
  flag that ipcMain.on('scene:enrich-queue') can reset on a new batch.

  Resolved: module-level enrichCancelled flag added; scene:enrich-queue sets it
  true before pushing the new batch and resets it false immediately after;
  drainEnrichQueue checks if (enrichCancelled) break at the top of its while loop
  and resets the flag when the drain finishes.

  ✅ DONE — renderSceneList() is O(n) on every enrichment progress event
  (renderer.js:1742): called once per scene per enrichment status update. For a
  120-scene import, enrichment fires ~360 full list rebuilds. Replace with a
  targeted update to the individual row's DOM node using the scene.id.

  Resolved: handleEnrichProgress() now queries the specific .scene-card by
  data-scene-index and patches only that card's badges.

  ✅ DONE — Old keys:validate IPC handler sends raw key values over IPC
  (main.js:356-386, preload.js:7): the newer settings:validate-key pattern
  (reads from storage in main, key never crosses IPC) is correct. The old
  validateKeys path should be removed.

  Resolved: keys:validate IPC handler and validateKeys preload bridge removed.

  ✅ DONE — TODO: wire to UI in production preload (preload.js:90,94,97,101,104):
  five projectAPI methods still had this comment. Removed before distribution.

  ---
  Outstanding items (0)

  All items resolved. renderer.js split remains deferred post-ship (item 4).

  ---
  TL;DR (updated April 29)

  All critical risks resolved. 15 of 16 items complete. renderer.js split
  deferred post-ship (item 4) — all other items done.
