export function newScene(name) {
  return {
    id:         'sc_' + Date.now() + '_' + Math.random().toString(36).slice(2,6),
    name:       name || 'Scene 1',
    desc:       '',
    fps:        '23.976',
    style:      '',
    result:     null,
    layerData:  {},
    frameRange: { start: null, end: null, fps: null },
  };
}

export const S = {
  keyStatus:    { claude: false, el: false },
  sessionId:    null,
  sfxAvailable: false,
  scenes:       [newScene()],
  activeScene:  0,

  // v0.3.0 Project state
  projectMode:       false,
  projectFilePath:   null,
  projectData:       null,
  projectDirty:      false,
  sceneFilter:       '',
  sceneStatusFilter: '',
  pendingImport:     null,
  pendingReimport:   null,
};

export function scene() { return S.scenes[S.activeScene]; }

export const state = {
  activeAnalyzeRequestId: null,
  activeAnalyzeText:      '',
  exportCancelled:        false,
};
