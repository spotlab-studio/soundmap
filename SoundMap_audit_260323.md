Here's the full audit:

  ---
  1. STRENGTHS

  Architecture is fundamentally sound. The main/preload/renderer split is done
  correctly — contextBridge is used properly, the renderer has no direct Node
  access, CSP is enforced. This is the part most Electron apps get wrong early
  on.

  esc() and HTML escaping discipline. User-facing strings are consistently
  escaped before DOM insertion. The discipline is there.

  Timecode implementation is genuinely good. Drop-frame support is non-trivial.
  The renderer-timecode.test.js suite shows someone thought carefully about
  this. It's one of the more impressive parts of the codebase.

  Keychain integration is correct. Using safeStorage.encryptString() with a
  graceful plaintext fallback is the right call. Most indie Electron apps just
  write keys to plaintext JSON.

  SFXScout CLI search paths are thorough. Checking env var → .app bundle → dev
  build → Homebrew is thoughtful and reduces "why doesn't SFX work" support
  questions.

  Lazy-loading pdf-parse and electron-store. Startup time is protected. Most
  devs don't bother.

  ---
  2. WEAKNESSES & BUGS

  ✅ DONE — Race condition in auto-save (renderer.js:~1740). triggerAutoSave
  clears the debounce timer but has no write lock. Two concurrent saves (auto +
  Cmd+S) can produce simultaneous writes. If the disk write fails,
  saveProject().catch(() => {}) silently discards the error. The user never knows.

  Resolved: `saving` boolean lock added around the async write; showToast fires
  on failure so the user is notified.

  ✅ DONE — JSON.parse without try/catch (main.js:376, 625). Claude's response
  is regex-sliced and fed directly to JSON.parse. A truncated stream or malformed
  JSON throws an uncaught exception. This happens in both the brief generator
  and the PDF scene parser — two of the three most critical user flows.

  Resolved: extractJSON() centralises all JSON extraction behind a
  balanced-brace walker with a try/catch; callers never call JSON.parse directly.

  ✅ DONE — Memory leak in blob URLs (renderer.js:975, 1010).
  URL.createObjectURL() is called on every audio generation but
  URL.revokeObjectURL() is never called. Long sessions with iterative audio
  generation accumulate all of it. dlAudio creates a second object URL and also
  doesn't revoke it.

  Resolved: revokeObjectURL called before replacing an existing URL and in the
  layer-delete path; dlAudio revokes its temporary URL immediately after click.

  ✅ DONE — Layer bounds not validated (renderer.js:916). deleteLayer(e, i)
  checks i < 0 but not i >= layers.length. If DOM gets out of sync with state,
  the wrong layer is deleted silently.

  Resolved: deleteLayer now checks both i < 0 and i >= layers.length and logs a
  warning on out-of-bounds rather than silently proceeding.

  ✅ DONE — Recent projects not deduplicated (main.js:~635). Opening the same
  project 5 times creates 5 entries. recent.unshift(...) without a prior filter.

  Resolved: addRecentProject() filters existing entries for the same filePath
  before unshifting, and caps the list at MAX_RECENT.

  ⚠️ PARTIAL — desc and actionText both exist on scene objects
  (renderer.js:~1465). Legacy field (desc) and new field (actionText) coexist.
  Some code reads one, some reads the other. This will cause a subtle data loss
  bug when they go out of sync.

  Progress: backward-compat fallback pattern (actionText ?? sc.desc ?? '')
  applied at all read sites; not a data loss risk now. Full field migration
  (removing desc entirely) not yet done.

  ✅ DONE — No timeout on Anthropic/ElevenLabs fetch calls. If the API hangs,
  the UI hangs. SFXScout gets a 4s timeout. External HTTP calls get nothing.

  Resolved: AbortController added to all fetch calls with named timeout
  constants: BRIEF_STREAM_TIMEOUT_MS (180 s), ENRICH_TIMEOUT_MS (60 s),
  KEY_VALIDATE_TIMEOUT_MS (8 s), API_FETCH_TIMEOUT_MS (30 s).

  ✅ DONE — Synchronous file I/O in IPC handlers (main.js:186-194).
  sessions:list uses readdirSync + readFileSync inside an IPC handler. On a slow
  disk or network mount, this blocks the main thread and freezes the renderer.

  Resolved: all sync fs calls converted to fs.promises equivalents; SESSIONS_DIR
  created once at startup rather than on every call.

  ✅ DONE — Enrichment can overwrite pending user tag edits. The if
  (sc.soundscapeTags?.length) continue guard prevents overwrite only if tags are
  already set. If user starts editing while enrichment is in flight, the
  enrichment result lands last and silently wins.

  Resolved: sc.isEditing flag set on focus/blur for all editable fields;
  handleEnrichProgress checks !sc.isEditing before applying enrichment results.

  ✅ DONE — No unsaved changes warning on window close. newProject() has a
  confirm() guard, but there's no beforeunload handler. Closing the window with
  dirty state loses work.

  Resolved: win.on('close') handler in main process reads window._projectDirty
  via executeJavaScript and shows a Save/Discard/Cancel dialog before allowing
  the window to close.

  ---
  3. CODE QUALITY

  Global state without mutation tracking. S is a plain object mutated directly
  everywhere. setProjectDirty(true) is a function, but S.activeScene = i and
  sc.status = 'complete' are just direct assignments. There's no consistent
  contract. Adding undo/redo or state snapshots to this structure would require
  touching every mutation.

  Duplicate JSON extraction logic. The pattern of clean.indexOf('{') +
  clean.lastIndexOf('}') + JSON.parse(clean.slice(...)) appears in at least 3
  places across main.js. When Claude changes its output format (it will), all 3
  need to be fixed.

  ✅ DONE — resolved by extractJSON() utility.

  Inconsistent null handling. Mix of || and ?? throughout. || is wrong when the
  falsy value (0, '') is legitimate data — e.g., fps || '23.976' would override
  a user-set fps of '' but so would fps ?? '23.976'. At least ?? is semantically
  correct; || often isn't.

  Magic numbers without documentation. 0.5 and 22 for ElevenLabs duration
  bounds, 2000 for auto-save debounce, 4000 for SFXScout timeout, 2400 for
  Claude max tokens — none of these are in constants with explanatory comments.

  ✅ DONE — all major magic numbers extracted to named constants at the top of
  main.js and renderer.js with inline comments.

  No JSDoc on complex functions. parseFrameRange, buildBriefHTML,
  runEnrichmentQueue — the functions hardest to understand have no
  documentation.

  Test coverage is thin. Tests cover input validation and timecode math. Nothing
  covers IPC contracts, project save/load round-trips, enrichment behavior, or
  export output. A confident v0.3.0 release requires more.

  ⚠️ PARTIAL — project-roundtrip.test.js added; covers data-layer
  serialisation/deserialisation. No true Electron IPC test harness yet.

  ---
  4. UX & PRODUCT GAPS

  ✅ DONE — Silent enrichment. Background scene enrichment starts without any
  visual indication. Tags appear out of nowhere. If enrichment fails (network
  error, rate limit), the user sees nothing.

  Resolved: ENRICHING… and FAILED badges rendered per scene card during
  enrichment; FAILED badge is clickable to retry that scene individually.

  ✅ DONE — Error messages are opaque. "Failed: Failed to fetch" tells a user
  nothing. "API error 401" doesn't suggest checking the API key.

  Resolved: friendlyError() maps common codes (401, 429, TIMEOUT, ENOENT) to
  actionable text; used in all analysis and export error paths.

  Re-import is fragile UX. The heading-matching logic on script re-import (new
  Map(S.scenes.map(s => [s.heading, s]))) will fail on any heading change — a
  production rewrite, a typo fix, a location change. The brief is orphaned and
  the user doesn't know.

  ✅ DONE — No window-close warning on dirty state. Cmd+W on a dirty project
  loses all work since last save.

  Resolved: see win.on('close') handler above.

  Export has no progress feedback on large projects. A 100-scene project with
  audio attached could take minutes to export. The UI gives no indication of
  progress and can't be cancelled.

  ✅ DONE — No per-scene "retry enrichment" button. If one scene's enrichment
  silently failed, there's no way to trigger it again for just that scene without
  restarting the whole queue.

  Resolved: FAILED badge on each scene card triggers retry-enrich-scene action
  for that scene only.

  ---
  5. IMPROVEMENTS (PRIORITIZED)

  1. ✅ DONE — Fix JSON.parse with try/catch + schema check
  Resolved: extractJSON() with brace-depth walker and try/catch; used in all
  three Claude response paths.

  2. ✅ DONE — Add write lock + error notification to auto-save
  Resolved: saving boolean flag; showToast on failure.

  3. ✅ DONE — Revoke blob URLs on audio replace/delete
  Resolved: revokeObjectURL in delete and replace paths; dlAudio revokes after use.

  4. ✅ DONE — Add beforeunload unsaved changes warning
  Resolved: win.on('close') with Save/Discard/Cancel dialog in main process.

  5. ✅ DONE — Add AbortController + 30s timeout to all fetch calls
  Resolved: AbortController + named timeout constants on all Anthropic and
  ElevenLabs calls.

  6. ✅ DONE — Map error codes to user-friendly messages
  Resolved: friendlyError() in renderer.js.

  7. ✅ DONE — Extract extractJSON(text, type) utility
  Resolved: single function with balanced-brace walker; three callers.

  8. ✅ DONE — Enrichment progress indicators
  Resolved: per-scene ENRICHING… / FAILED badges with per-scene retry.

  9. ⚠️ PARTIAL — Deduplicate desc/actionText fields
  Backward-compat fallback at all read sites; full removal of desc not yet done.

  10. ⚠️ PARTIAL — Add IPC integration tests for save/load round-trip
  project-roundtrip.test.js covers data-layer serialisation. No Electron IPC
  harness.

  11. ❌ DEFERRED — State management with mutation tracking
  Zustand or setState() wrapper deferred to v0.4.0.

  ---
  6. POTENTIAL & CEILING

  The core idea is compelling and underserved. Sound design briefs for film are
  genuinely tedious to write; a tool that turns a screenplay into a layered
  brief with ElevenLabs previews is something that could get a real foothold in
  post-production pipelines. No one has built this well yet.

  The most compelling version of SoundMap isn't a tool you use per-scene — it's
  a tool you hand a script to, walk away, come back to a complete brief, then
  spend your time editing rather than generating. The v0.3.0 spec is moving in
  exactly that direction. The enrichment pass, scene status tracking, and
  .soundmap project format are the right bets.

  What would actually get it there:

  - Reliability over features. The silent failures (JSON parse, auto-save,
  enrichment) will destroy trust faster than any missing feature will build it.
  Sound designers working on real productions cannot afford to lose work or get
  silent garbage output.
  - Export is the money path. The PDF export and scene TXT export are where the
  brief becomes something a director or producer can hold. That flow needs to be
  robust and polished — right now it's fragile on malformed brief data and has
  no progress feedback.
  - Re-import fidelity is a power user retention feature. Scripts change
  throughout a production. If a user can re-import a revised Fountain file and
  have SoundMap intelligently merge new scenes while preserving existing briefs,
  that's a workflow that creates daily-active users. The current heading-match
  approach is too fragile to be that.
  - The SFXScout integration is a genuine moat. No cloud tool has local SFX
  library search. If that integration deepens — drag-and-drop from search
  results, direct layer-to-SFX assignment — it creates lock-in that's very hard
  for a web app to replicate.
  - The ceiling is a professional tool. Not a toy, not a demo. With 3-4 months
  of focused work on reliability, export quality, and re-import fidelity, this
  could be something post-production houses actually pay for. The technical
  foundation is there.

  ---
  TL;DR (updated 2026-04-29)

  14 of 17 trackable items complete. Three partial or deferred:
  - desc/actionText field cleanup (⚠️ backward-compat in place, migration pending)
  - IPC integration tests (⚠️ data-layer round-trip covered, no Electron harness)
  - State management refactor (❌ deferred to v0.4.0)
