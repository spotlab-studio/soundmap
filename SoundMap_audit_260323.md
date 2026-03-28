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

  Race condition in auto-save (renderer.js:~1740). triggerAutoSave clears the
  debounce timer but has no write lock. Two concurrent saves (auto + Cmd+S) can
  produce simultaneous writes. If the disk write fails, saveProject().catch(()
  => {}) silently discards the error. The user never knows.

  JSON.parse without try/catch (main.js:376, 625). Claude's response is
  regex-sliced and fed directly to JSON.parse. A truncated stream or malformed
  JSON throws an uncaught exception. This happens in both the brief generator
  and the PDF scene parser — two of the three most critical user flows.

  Memory leak in blob URLs (renderer.js:975, 1010). URL.createObjectURL() is
  called on every audio generation but URL.revokeObjectURL() is never called.
  Long sessions with iterative audio generation accumulate all of it. dlAudio
  creates a second object URL and also doesn't revoke it.

  Layer bounds not validated (renderer.js:916). deleteLayer(e, i) checks i < 0
  but not i >= layers.length. If DOM gets out of sync with state, the wrong
  layer is deleted silently.

  Recent projects not deduplicated (main.js:~635). Opening the same project 5
  times creates 5 entries. recent.unshift(...) without a prior filter.

  desc and actionText both exist on scene objects (renderer.js:~1465). Legacy
  field (desc) and new field (actionText) coexist. Some code reads one, some
  reads the other. This will cause a subtle data loss bug when they go out of
  sync.

  No timeout on Anthropic/ElevenLabs fetch calls. If the API hangs, the UI
  hangs. SFXScout gets a 4s timeout. External HTTP calls get nothing.

  Synchronous file I/O in IPC handlers (main.js:186-194). sessions:list uses    
  readdirSync + readFileSync inside an IPC handler. On a slow disk or network
  mount, this blocks the main thread and freezes the renderer.                  
                  
  Enrichment can overwrite pending user tag edits. The if                       
  (sc.soundscapeTags?.length) continue guard prevents overwrite only if tags are
   already set. If user starts editing while enrichment is in flight, the       
  enrichment result lands last and silently wins. The check doesn't account for
  in-progress edits.

  No unsaved changes warning on window close. newProject() has a confirm()      
  guard, but there's no beforeunload handler. Closing the window with dirty
  state loses work.                                                             
                  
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

  Inconsistent null handling. Mix of || and ?? throughout. || is wrong when the 
  falsy value (0, '') is legitimate data — e.g., fps || '23.976' would override
  a user-set fps of '' but so would fps ?? '23.976'. At least ?? is semantically
   correct; || often isn't.

  Magic numbers without documentation. 0.5 and 22 for ElevenLabs duration       
  bounds, 2000 for auto-save debounce, 4000 for SFXScout timeout, 2400 for
  Claude max tokens — none of these are in constants with explanatory comments. 
                  
  No JSDoc on complex functions. parseFrameRange, buildBriefHTML,               
  runEnrichmentQueue — the functions hardest to understand have no
  documentation.                                                                
                  
  Test coverage is thin. Tests cover input validation and timecode math. Nothing
   covers IPC contracts, project save/load round-trips, enrichment behavior, or
  export output. A confident v0.3.0 release requires more.                      
                  
  ---
  4. UX & PRODUCT GAPS
                                                                                
  Silent enrichment. Background scene enrichment starts without any visual
  indication. Tags appear out of nowhere. If enrichment fails (network error,   
  rate limit), the user sees nothing — not even a grey "enrichment failed" state
   on the scene card. They have no idea what's populated and what isn't.        
                  
  Error messages are opaque. "Failed: Failed to fetch" tells a user nothing.    
  "API error 401" doesn't suggest checking the API key. "Analysis failed"
  doesn't say whether to retry or report a bug. There's no mapping from error   
  codes to human text with next steps.

  Re-import is fragile UX. The heading-matching logic on script re-import (new  
  Map(S.scenes.map(s => [s.heading, s]))) will fail on any heading change — a
  production rewrite, a typo fix, a location change. The brief is orphaned and  
  the user doesn't know.

  No window-close warning on dirty state. Cmd+W on a dirty project loses all    
  work since last save. This will happen to every first-time user.
                                                                                
  Export has no progress feedback on large projects. A 100-scene project with   
  audio attached could take minutes to export. The UI gives no indication of
  progress and can't be cancelled.                                              
                  
  No per-scene "retry enrichment" button. If one scene's enrichment silently    
  failed, there's no way to trigger it again for just that scene without
  restarting the whole queue.                                                   
                  
  ---
  5. IMPROVEMENTS (PRIORITIZED)
                               
  1. Fix JSON.parse with try/catch + schema check — Quick win
  Two places in main.js, wrap in try/catch, add minimal field validation        
  (layers, category, label). The current code will throw on any malformed Claude
   response. This is the most likely source of silent failures in the field.    
                                                                                
  2. Add write lock + error notification to auto-save — Quick win               
  A simple boolean saving = false flag around the async write, plus a toast on
  failure. Prevents silent data loss. Two hours of work.                        
                  
  3. Revoke blob URLs on audio replace/delete — Quick win                       
  URL.revokeObjectURL(sc.layerData[i].el.audioUrl) before assigning a new one,
  and in the layer delete path. Twenty lines of code.                           
                  
  4. Add beforeunload unsaved changes warning — Quick win                       
  One window.addEventListener('beforeunload', ...) that checks S.projectDirty.
  Prevents the obvious first-time-user data loss scenario.                      
                  
  5. Add AbortController + 30s timeout to all fetch calls — Quick win           
  Five or six places in main.js. Return { ok: false, code: 'TIMEOUT' }. Prevents
   UI freeze on network issues.                                                 
                  
  6. Map error codes to user-friendly messages — Quick win                      
  Add a friendlyError(code) function in renderer, map common codes (401, 429,
  TIMEOUT, ENOENT) to actionable text. Maybe a day of work for the most common  
  paths.
                                                                                
  7. Extract extractJSON(text, type) utility — Quick win                        
  One function, three callers. Single fix point when Claude output format
  drifts. One hour of work.                                                     
                  
  8. Enrichment progress indicators — Medium lift                               
  Add an "enriching..." badge on scene cards while the queue is running, a
  "failed" state with retry button when it fails. This requires wiring IPC      
  progress events back to renderer state per-scene.
                                                                                
  9. Deduplicate desc/actionText fields — Medium lift                           
  Pick one (prefer actionText + heading), migrate all read/write sites, clean up
   the legacy desc path. Not hard, but needs care to avoid breaking existing    
  .soundmap files.
                                                                                
  10. Add IPC integration tests for save/load round-trip — Medium lift          
  Use Node's built-in test runner with Electron's --inspect mode or
  @electron/remote test harness. The v0.3.0 pipeline is untested end-to-end,    
  which is high risk for a release.
                                                                                
  11. State management with mutation tracking — Big refactor
  Zustand or a simple setState(path, val) wrapper with a diff log. This unblocks
   undo/redo, state snapshots, and time-travel debugging. Don't do this before  
  v0.3.0 ships — do it before v0.4.0.
                                                                                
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
                  
