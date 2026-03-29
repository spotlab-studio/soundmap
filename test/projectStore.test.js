// Tests for src/projectStore.js
// Run with: node --test test/projectStore.test.js

const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs/promises');
const os     = require('node:os');
const path   = require('node:path');

const store = require('../src/projectStore');

// ── Mock electron-store ───────────────────────────────────────────────────────
// Returns a simple in-memory store with the same get/set interface.
function makeMockStore() {
  const data = {};
  return {
    get: (key, def) => (key in data ? data[key] : def),
    set: (key, val) => { data[key] = val; },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// createProject
// ─────────────────────────────────────────────────────────────────────────────

test('createProject — shape with explicit args', () => {
  const p = store.createProject({ projectName: 'Harbour Pass', fps: 25 });

  assert.equal(p.version, '0.3.0');
  assert.equal(p.projectName, 'Harbour Pass');
  assert.equal(p.fps, 25);
  assert.ok(p.createdAt,    'createdAt should be set');
  assert.ok(p.lastModified, 'lastModified should be set');
  assert.deepEqual(p.scenes, []);
  assert.equal(p.scriptSource.filename,   null);
  assert.equal(p.scriptSource.format,     null);
  assert.equal(p.scriptSource.importedAt, null);
});

test('createProject — defaults: fps 23.976, name Untitled', () => {
  const p = store.createProject();
  assert.equal(p.projectName, 'Untitled');
  assert.equal(p.fps, 23.976);
});

test('createProject — createdAt and lastModified are ISO strings', () => {
  const p = store.createProject({ projectName: 'Dates' });
  assert.doesNotThrow(() => new Date(p.createdAt));
  assert.doesNotThrow(() => new Date(p.lastModified));
  assert.ok(new Date(p.createdAt).getTime() > 0);
});

// ─────────────────────────────────────────────────────────────────────────────
// createScene
// ─────────────────────────────────────────────────────────────────────────────

test('createScene — EXT heading at index 0', () => {
  const sc = store.createScene('EXT. HARBOUR - DAWN', 0);

  assert.equal(sc.id,           'scene_001');
  assert.equal(sc.sceneNumber,  '1');
  assert.equal(sc.heading,      'EXT. HARBOUR - DAWN');
  assert.equal(sc.intExt,       'EXT');
  assert.equal(sc.status,       'not_started');
  assert.equal(sc.brief,        null);
  assert.equal(sc.completedAt,  null);
  assert.equal(sc.actionText,   '');
  assert.equal(sc.notes,        '');
  assert.deepEqual(sc.soundscapeTags, []);
  assert.deepEqual(sc.dominantLayers, []);
  assert.deepEqual(sc.frameRange, { start: null, end: null, fps: null });
});

test('createScene — INT heading at index 2', () => {
  const sc = store.createScene('INT. CABIN - NIGHT', 2);
  assert.equal(sc.id,          'scene_003');
  assert.equal(sc.sceneNumber, '3');
  assert.equal(sc.intExt,      'INT');
});

test('createScene — unrecognised heading sets intExt null', () => {
  const sc = store.createScene('SMASH CUT TO:', 9);
  assert.equal(sc.id,     'scene_010');
  assert.equal(sc.intExt, null);
});

test('createScene — createdAt is set', () => {
  const sc = store.createScene('EXT. A - DAY', 0);
  assert.ok(sc.createdAt);
  assert.doesNotThrow(() => new Date(sc.createdAt));
});

// ─────────────────────────────────────────────────────────────────────────────
// updateScene
// ─────────────────────────────────────────────────────────────────────────────

test('updateScene — applies updates to the correct scene', () => {
  const p   = store.createProject({ projectName: 'Update Test' });
  const sc1 = store.createScene('EXT. A - DAY',   0);
  const sc2 = store.createScene('INT. B - NIGHT', 1);
  const proj = { ...p, scenes: [sc1, sc2] };

  const updated = store.updateScene(proj, sc1.id, {
    status:        'complete',
    notes:         'All done',
    soundscapeTags: ['wind', 'rain'],
  });

  assert.equal(updated.scenes[0].status,        'complete');
  assert.equal(updated.scenes[0].notes,         'All done');
  assert.deepEqual(updated.scenes[0].soundscapeTags, ['wind', 'rain']);
  assert.equal(updated.scenes[1].status,        'not_started'); // untouched
});

test('updateScene — original project is not mutated', () => {
  const p  = store.createProject({ projectName: 'Immutable' });
  const sc = store.createScene('EXT. A - DAY', 0);
  const proj = { ...p, scenes: [sc] };

  store.updateScene(proj, sc.id, { status: 'in_progress' });

  assert.equal(proj.scenes[0].status, 'not_started');
});

test('updateScene — updates lastModified', async () => {
  const p  = store.createProject({ projectName: 'LM' });
  const sc = store.createScene('EXT. A - DAY', 0);
  const proj = { ...p, scenes: [sc] };

  await new Promise(r => setTimeout(r, 2)); // ensure clock advances
  const updated = store.updateScene(proj, sc.id, { status: 'complete' });

  assert.ok(updated.lastModified >= proj.lastModified);
});

test('updateScene — unknown sceneId leaves scenes unchanged', () => {
  const p  = store.createProject({ projectName: 'NoMatch' });
  const sc = store.createScene('EXT. A - DAY', 0);
  const proj = { ...p, scenes: [sc] };

  const updated = store.updateScene(proj, 'scene_999', { status: 'complete' });
  assert.equal(updated.scenes[0].status, 'not_started');
});

// ─────────────────────────────────────────────────────────────────────────────
// saveProject / loadProject
// ─────────────────────────────────────────────────────────────────────────────

test('saveProject / loadProject — round-trip preserves all fields', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-store-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  const sc  = store.createScene('EXT. DOCKS - DUSK', 0);
  const p   = {
    ...store.createProject({ projectName: 'Round-trip', fps: 25 }),
    scriptSource: { filename: 'test.fountain', format: 'fountain', importedAt: new Date().toISOString() },
    scenes: [sc],
  };

  await store.saveProject(p, tmpFile);
  const loaded = await store.loadProject(tmpFile);

  assert.equal(loaded.version,              '0.3.0');
  assert.equal(loaded.projectName,          'Round-trip');
  assert.equal(loaded.fps,                  25);
  assert.equal(loaded.scriptSource.filename,'test.fountain');
  assert.equal(loaded.scriptSource.format,  'fountain');
  assert.equal(loaded.scenes.length,        1);
  assert.equal(loaded.scenes[0].heading,   'EXT. DOCKS - DUSK');
  assert.equal(loaded.scenes[0].intExt,    'EXT');
  assert.equal(loaded.scenes[0].status,    'not_started');
  assert.deepEqual(loaded.scenes[0].frameRange, { start: null, end: null, fps: null });
});

test('saveProject — stamps lastModified at write time', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-lm-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  const p   = store.createProject({ projectName: 'LM Test' });
  const old = p.lastModified;
  await new Promise(r => setTimeout(r, 2));

  const saved = await store.saveProject(p, tmpFile);
  assert.ok(saved.lastModified >= old, 'lastModified should be updated on save');

  const loaded = await store.loadProject(tmpFile);
  assert.equal(loaded.lastModified, saved.lastModified);
});

test('saveProject — does not mutate the input object', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-mut-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  const p   = store.createProject({ projectName: 'No Mutation' });
  const lm  = p.lastModified;
  await new Promise(r => setTimeout(r, 2));

  await store.saveProject(p, tmpFile);
  assert.equal(p.lastModified, lm, 'input should not be mutated');
});

test('saveProject — writes valid JSON to disk', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-json-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  await store.saveProject(store.createProject({ projectName: 'JSON' }), tmpFile);
  const raw = await fs.readFile(tmpFile, 'utf8');
  assert.doesNotThrow(() => JSON.parse(raw));
});

test('loadProject — throws on missing version field', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-bad-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  await fs.writeFile(tmpFile, JSON.stringify({ projectName: 'No version' }), 'utf8');
  await assert.rejects(
    () => store.loadProject(tmpFile),
    /missing version/
  );
});

test('loadProject — throws ENOENT for missing file', async () => {
  await assert.rejects(
    () => store.loadProject('/tmp/soundmap-does-not-exist-xyzzy.soundmap'),
    { code: 'ENOENT' }
  );
});

test('loadProject — throws on malformed JSON', async (t) => {
  const tmpFile = path.join(os.tmpdir(), `sm-malformed-${Date.now()}.soundmap`);
  t.after(() => fs.unlink(tmpFile).catch(() => {}));

  await fs.writeFile(tmpFile, '{ bad json }', 'utf8');
  await assert.rejects(() => store.loadProject(tmpFile));
});

// ─────────────────────────────────────────────────────────────────────────────
// Recent projects
// ─────────────────────────────────────────────────────────────────────────────

test('addRecentProject — adds entry and getRecentProjects returns it', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  // __filename is a real file so getRecentProjects won't filter it out
  await store.addRecentProject(__filename, 'My Project');

  const recent = await store.getRecentProjects();
  assert.equal(recent.length, 1);
  assert.equal(recent[0].filePath,    __filename);
  assert.equal(recent[0].projectName, 'My Project');
  assert.ok(typeof recent[0].openedAt === 'number', 'openedAt should be a timestamp');
});

test('addRecentProject — deduplicates by filePath, newest wins', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  await store.addRecentProject(__filename, 'First');
  await store.addRecentProject(__filename, 'Second');

  const recent = await store.getRecentProjects();
  assert.equal(recent.length, 1);
  assert.equal(recent[0].projectName, 'Second');
});

test('addRecentProject — newest entry is first', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  // Seed two distinct existing paths: this test file and its directory
  mock.set('recentProjects', [
    { filePath: path.join(__dirname), projectName: 'Older', openedAt: Date.now() - 1000 },
  ]);
  await store.addRecentProject(__filename, 'Newer');

  const raw = mock.get('recentProjects', []);
  assert.equal(raw[0].filePath, __filename);
});

test('addRecentProject — caps list at 5 entries', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  // Seed mock with 5 fake entries (paths don't need to exist for the raw cap test)
  mock.set('recentProjects', [
    { filePath: '/a.soundmap', projectName: 'A', openedAt: 1 },
    { filePath: '/b.soundmap', projectName: 'B', openedAt: 2 },
    { filePath: '/c.soundmap', projectName: 'C', openedAt: 3 },
    { filePath: '/d.soundmap', projectName: 'D', openedAt: 4 },
    { filePath: '/e.soundmap', projectName: 'E', openedAt: 5 },
  ]);

  // Adding a 6th should push the list to 6, then slice to 5
  await store.addRecentProject(__filename, 'New');

  const raw = mock.get('recentProjects', []);
  assert.equal(raw.length, 5, 'raw store should be capped at 5');
  assert.equal(raw[0].filePath, __filename, 'newest entry should be first');
});

test('getRecentProjects — filters out files that no longer exist', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  mock.set('recentProjects', [
    { filePath: '/nonexistent/gone.soundmap', projectName: 'Gone',   openedAt: 1 },
    { filePath: __filename,                   projectName: 'Exists', openedAt: 2 },
  ]);

  const recent = await store.getRecentProjects();
  assert.equal(recent.length, 1);
  assert.equal(recent[0].projectName, 'Exists');
});

test('getRecentProjects — returns empty array when store is empty', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  const recent = await store.getRecentProjects();
  assert.deepEqual(recent, []);
});

// ─────────────────────────────────────────────────────────────────────────────
// removeRecentProject
// ─────────────────────────────────────────────────────────────────────────────

test('removeRecentProject — removes matching entry', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  mock.set('recentProjects', [
    { filePath: '/keep.soundmap',   projectName: 'Keep',   openedAt: 1 },
    { filePath: '/remove.soundmap', projectName: 'Remove', openedAt: 2 },
  ]);

  await store.removeRecentProject('/remove.soundmap');

  const raw = mock.get('recentProjects', []);
  assert.equal(raw.length, 1);
  assert.equal(raw[0].filePath, '/keep.soundmap');
});

test('removeRecentProject — no-op when path is not in list', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  mock.set('recentProjects', [
    { filePath: '/keep.soundmap', projectName: 'Keep', openedAt: 1 },
  ]);

  await store.removeRecentProject('/nonexistent.soundmap');

  const raw = mock.get('recentProjects', []);
  assert.equal(raw.length, 1);
});

test('removeRecentProject — empties list when last entry is removed', async (t) => {
  const mock = makeMockStore();
  store._setStoreForTest(mock);
  t.after(() => store._setStoreForTest(null));

  mock.set('recentProjects', [
    { filePath: '/only.soundmap', projectName: 'Only', openedAt: 1 },
  ]);

  await store.removeRecentProject('/only.soundmap');

  const raw = mock.get('recentProjects', []);
  assert.deepEqual(raw, []);
});
