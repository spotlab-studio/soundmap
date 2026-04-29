const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soundmap', {
  // Keys (legacy bulk API — kept for badge refresh)
  getKeyStatus:    ()                  => ipcRenderer.invoke('keys:status'),
  saveKeys:        (keys)              => ipcRenderer.invoke('keys:save', keys),
  validateKeys:    (keys)              => ipcRenderer.invoke('keys:validate', keys),
  openExternal:    (url)               => ipcRenderer.invoke('open-external', url),

  // Settings BYOK — per-key; key values never return to the renderer
  settingsGetKeyStatus: (keyType)        => ipcRenderer.invoke('settings:get-key-status', { keyType }),
  settingsSaveKey:      (keyType, value) => ipcRenderer.invoke('settings:save-key',       { keyType, value }),
  settingsClearKey:     (keyType)        => ipcRenderer.invoke('settings:clear-key',       { keyType }),
  settingsValidateKey:  (keyType)        => ipcRenderer.invoke('settings:validate-key',    { keyType }),
  onAnalyzeStream: (callback)          => {
    ipcRenderer.removeAllListeners('anthropic:stream');
    ipcRenderer.on('anthropic:stream', (_, payload) => callback(payload));
  },

  // Sessions (v0.2.0 — kept for backward compat)
  listSessions:  ()        => ipcRenderer.invoke('sessions:list'),
  saveSession:   (s)       => ipcRenderer.invoke('sessions:save', s),
  loadSession:   (id)      => ipcRenderer.invoke('sessions:load', id),
  deleteSession: (id)      => ipcRenderer.invoke('sessions:delete', id),

  // Export
  exportPDF:      (payload) => ipcRenderer.invoke('export:pdf', payload),
  exportAudio:    (files)   => ipcRenderer.invoke('export:audio', files),
  exportCSV:      (payload) => ipcRenderer.invoke('export:csv', payload),
  exportSceneTxt: (payload) => ipcRenderer.invoke('export:scene-txt', payload),

  // Providers
  analyzeScene:    (payload) => ipcRenderer.invoke('anthropic:analyze', payload),
  generateSound:   (payload) => ipcRenderer.invoke('elevenlabs:generate', payload),

  // SFXScout
  sfxAvailable:  ()         => ipcRenderer.invoke('sfxscout:available'),
  sfxSearch:     (query)    => ipcRenderer.invoke('sfxscout:search', query),
  sfxOpenUrl:    (query)    => ipcRenderer.invoke('sfxscout:open-url', query),
  exportSfxFile: (filePath) => ipcRenderer.invoke('export:sfx-file', filePath),

  // Script import (v0.3.0)
  scriptOpenDialog:    ()        => ipcRenderer.invoke('script:open-dialog'),
  scriptParseFountain: (text)    => ipcRenderer.invoke('script:parse-fountain', text),
  scriptParsePDF:      (payload) => ipcRenderer.invoke('script:parse-pdf-scenes', payload),
  onScriptParseStream: (cb)      => {
    ipcRenderer.removeAllListeners('script:parse-stream');
    ipcRenderer.on('script:parse-stream', (_, payload) => cb(payload));
  },

  // Project file (v0.3.0)
  projectSaveDialog: (project)            => ipcRenderer.invoke('project:save-dialog', project),
  projectSave:       (filePath, project)  => ipcRenderer.invoke('project:save', { filePath, project }),
  projectOpenDialog: ()                   => ipcRenderer.invoke('project:open-dialog'),
  projectLoad:       (filePath)           => ipcRenderer.invoke('project:load', filePath),
  projectListRecent: ()                   => ipcRenderer.invoke('project:list-recent'),

  // Export control
  cancelExport:          ()         => ipcRenderer.invoke('export:cancel'),
  showInFolder:          (filePath) => ipcRenderer.invoke('shell:showInFolder', filePath),
  onExportPDFProgress:   (cb)       => {
    ipcRenderer.removeAllListeners('export:pdf-progress');
    ipcRenderer.on('export:pdf-progress', (_, payload) => cb(payload));
  },
  onExportAudioProgress: (cb)       => {
    ipcRenderer.removeAllListeners('export:audio-progress');
    ipcRenderer.on('export:audio-progress', (_, payload) => cb(payload));
  },

  // Scene enrichment (v0.3.0)
  enrichScene: (payload) => ipcRenderer.invoke('scene:enrich', payload),

  // Background enrichment queue — fire-and-forget; progress arrives via onEnrichProgress
  queueEnrichment: (scenes) => ipcRenderer.send('scene:enrich-queue', scenes),
  onEnrichProgress: (cb) => {
    ipcRenderer.removeAllListeners('scene:enrich-progress');
    ipcRenderer.on('scene:enrich-progress', (_, payload) => cb(payload));
  },
});

// ── ProjectStore API (v0.3.0) ─────────────────────────────────────────────────
// Exposes src/projectStore.js to the renderer as window.projectAPI.
//
// save / load / getRecent route to existing inline handlers already registered
// in main.js (project:save, project:load, project:list-recent). The channel
// names and call signatures are adapted here so the renderer always uses this
// one object regardless of which side owns the implementation.
contextBridge.exposeInMainWorld('projectAPI', {
  // Pure data — returns new project object
  create: (projectName, fps) =>                        // TODO: wire to UI
    ipcRenderer.invoke('project:create', { projectName, fps }),

  // File I/O — routes to existing inline handlers
  save: (projectData, filePath) =>                     // TODO: wire to UI
    ipcRenderer.invoke('project:save', { filePath, project: projectData }),

  load: (filePath) =>                                  // TODO: wire to UI
    ipcRenderer.invoke('project:load', filePath),

  // Scene helpers
  createScene: (heading, index) =>                     // TODO: wire to UI
    ipcRenderer.invoke('project:createScene', { heading, index }),

  updateScene: (projectData, sceneId, updates) =>      // TODO: wire to UI
    ipcRenderer.invoke('project:updateScene', { projectData, sceneId, updates }),

  // Recent projects — routes to existing inline handler
  getRecent: () =>
    ipcRenderer.invoke('project:list-recent'),

  addRecent: (filePath, projectName) =>
    ipcRenderer.invoke('project:addRecent', { filePath, projectName }),

  removeRecent: (filePath) =>
    ipcRenderer.invoke('project:removeRecent', filePath),

  // File picker — returns { success, filePath } without reading file content
  openScriptDialog: () =>
    ipcRenderer.invoke('dialog:openScript'),

  // Read a file at the given path (fountain → text, pdf → { text, isScanned })
  readFile: (filePath) =>
    ipcRenderer.invoke('file:read', filePath),

  // Export PDF brief report (v0.3.0)
  exportBriefReport: (project) =>
    ipcRenderer.invoke('export:briefReport', { project }),

  // Export CSV spotting log (v0.3.0)
  exportSpottingLog: (project) =>
    ipcRenderer.invoke('export:spottingLog', { project }),

  // Export per-scene TXT briefs (v0.3.0)
  exportSceneTxt: (project) =>
    ipcRenderer.invoke('export:sceneTxt', { project }),
});
