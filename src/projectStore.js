'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// ProjectStore — data model and file I/O for .soundmap project files.
// Main process only. All file operations are async.
// ─────────────────────────────────────────────────────────────────────────────

const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');

const VERSION             = '1.0.0';
const RECENT_PROJECTS_KEY = 'recentProjects';
const MAX_RECENT          = 5;

// ── Store singleton (lazy ESM import, injectable for tests) ───────────────────

let _storeOverride = null;

/** Inject a mock store object in tests to avoid the Electron/ESM dep. */
function _setStoreForTest(mock) {
  _storeOverride = mock;
}

async function getStore() {
  if (_storeOverride) return _storeOverride;
  if (!getStore._inst) {
    const { default: Store } = await import('electron-store');
    getStore._inst = new Store({ name: 'soundmap-prefs' });
  }
  return getStore._inst;
}

// ── Pure data functions ───────────────────────────────────────────────────────
// No Electron APIs, no file I/O — safe to unit-test and easy to port.

/**
 * Returns a new project object with empty scenes array.
 * @param {{ projectName?: string, fps?: number }} opts
 */
function createProject({ projectName = 'Untitled', fps = 23.976 } = {}) {
  const now = new Date().toISOString();
  return {
    version:      VERSION,
    projectName,
    createdAt:    now,
    lastModified: now,
    fps,
    scriptSource: {
      filename:   null,
      format:     null,
      importedAt: null,
    },
    scenes: [],
  };
}

/**
 * Returns a new scene object with all spec fields initialised.
 * @param {string} heading  — full scene heading, e.g. "EXT. HARBOUR - DAWN"
 * @param {number} index    — 0-based position in the script (used to derive id/sceneNumber)
 */
function createScene(heading, index) {
  const num    = String(index + 1).padStart(3, '0');
  const h      = String(heading || '');
  const intExt = h.startsWith('INT') ? 'INT'
               : h.startsWith('EXT') ? 'EXT'
               : null;

  return {
    id:             `scene_${num}`,
    sceneNumber:    String(index + 1),
    heading:        h,
    intExt,
    location:       '',
    timeOfDay:      '',
    actionText:     '',
    pageRange:      '',
    frameRange:     { start: null, end: null, fps: null },
    status:         'not_started',
    soundscapeTags: [],
    suggestedMood:  '',
    dominantLayers: [],
    brief:          null,
    notes:          '',
    createdAt:      new Date().toISOString(),
    completedAt:    null,
  };
}

/**
 * Returns a new project object with the target scene updated.
 * Immutable: the original projectData and its scenes are not mutated.
 * @param {object} projectData
 * @param {string} sceneId
 * @param {object} updates    — partial scene fields to merge
 */
function updateScene(projectData, sceneId, updates) {
  return {
    ...projectData,
    lastModified: new Date().toISOString(),
    scenes: projectData.scenes.map(sc =>
      sc.id === sceneId ? { ...sc, ...updates } : sc
    ),
  };
}

// ── File I/O ──────────────────────────────────────────────────────────────────

/**
 * Writes projectData to filePath as pretty-printed JSON.
 * Stamps lastModified before writing.
 * Returns the saved object (with updated lastModified).
 * @param {object} projectData
 * @param {string} filePath
 */
async function saveProject(projectData, filePath) {
  const data = { ...projectData, lastModified: new Date().toISOString() };
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

/**
 * Reads and parses a .soundmap file.
 * Throws if the file cannot be read, the JSON is malformed, or version is missing.
 * @param {string} filePath
 * @returns {object} parsed project data
 */
async function loadProject(filePath) {
  const raw  = await fs.readFile(filePath, 'utf8');
  const data = JSON.parse(raw);
  if (!data.version) {
    throw new Error('Invalid .soundmap file: missing version field');
  }
  return data;
}

// ── Recent projects ───────────────────────────────────────────────────────────

/**
 * Returns up to MAX_RECENT recent project entries, filtered to files that
 * still exist on disk. Shape: [{ filePath, projectName, openedAt }]
 */
async function getRecentProjects() {
  const store  = await getStore();
  const recent = store.get(RECENT_PROJECTS_KEY, []);
  return recent.filter(r => {
    try { return existsSync(r.filePath); } catch (_) { return false; }
  });
}

/**
 * Prepends an entry for filePath to the recent-projects list, deduplicating
 * by filePath and capping the list at MAX_RECENT.
 * @param {string} filePath
 * @param {string} projectName
 */
async function addRecentProject(filePath, projectName) {
  const store    = await getStore();
  const recent   = store.get(RECENT_PROJECTS_KEY, []);
  const filtered = recent.filter(r => r.filePath !== filePath);
  filtered.unshift({ filePath, projectName, openedAt: Date.now() });
  store.set(RECENT_PROJECTS_KEY, filtered.slice(0, MAX_RECENT));
}

/**
 * Removes the entry for filePath from the recent-projects list.
 * No-op if the path is not present.
 * @param {string} filePath
 */
async function removeRecentProject(filePath) {
  const store  = await getStore();
  const recent = store.get(RECENT_PROJECTS_KEY, []);
  store.set(RECENT_PROJECTS_KEY, recent.filter(r => r.filePath !== filePath));
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  getStore,
  createProject,
  createScene,
  updateScene,
  saveProject,
  loadProject,
  getRecentProjects,
  addRecentProject,
  removeRecentProject,
  // Test escape hatch — do not use in production code
  _setStoreForTest,
};
