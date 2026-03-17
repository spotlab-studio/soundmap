const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soundmap', {
  // Keys
  getKeyStatus:    ()                  => ipcRenderer.invoke('keys:status'),
  saveKeys:        (keys)              => ipcRenderer.invoke('keys:save', keys),
  openExternal:    (url)               => ipcRenderer.invoke('open-external', url),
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

  // Scene enrichment (v0.3.0)
  enrichScene: (payload) => ipcRenderer.invoke('scene:enrich', payload),
});
