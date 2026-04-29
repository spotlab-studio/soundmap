const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog } = require('electron');
const { execFile } = require('child_process');
const path = require('path');
const fs   = require('fs');
const os   = require('os');
const util = require('util');
const execFileAsync = util.promisify(execFile);

// ── New v0.3.0 deps ───────────────────────────────────────────────────────────
const projectStore  = require('./projectStore');
const pdfExporter   = require('./pdfExporter');
const csvExporter   = require('./csvExporter');
const { framesToTimecode } = require('./timecode');
let pdfParse;
// Lazy-loaded to avoid startup cost; loaded on first use
async function getStore() {
  if (!getStore._inst) {
    const { default: Store } = await import('electron-store');
    getStore._inst = new Store({ name: 'soundmap-prefs' });
  }
  return getStore._inst;
}
async function getPdfParse() {
  if (!pdfParse) pdfParse = require('pdf-parse');
  return pdfParse;
}

// ── Constants ─────────────────────────────────────────────────────────────────
const SFXSCOUT_TIMEOUT_MS      = 4000;   // max ms for SFXScout CLI child process before it is killed
const API_FETCH_TIMEOUT_MS     = 30000;  // ElevenLabs HTTP timeout; audio gen is fast so 30s is plenty
const KEY_VALIDATE_TIMEOUT_MS  = 8000;   // timeout for key-validation pings to Anthropic / ElevenLabs
const BRIEF_STREAM_TIMEOUT_MS  = 90000;  // generous limit for streaming brief generation; allows slow Sonnet responses
const ENRICH_TIMEOUT_MS        = 60000;  // per-scene enrich timeout; Haiku is fast but may queue at rate limits
const CLAUDE_MAX_TOKENS        = 2400;   // max output tokens for brief generation; fits a 6-10 layer JSON response
const ENRICH_MAX_TOKENS        = 300;    // Haiku enrich returns only a small JSON object (tags + mood + layers)
const PDF_PARSE_MAX_TOKENS     = 8000;   // PDF scene extraction may produce large arrays for long scripts
const ENRICH_QUEUE_DELAY_MS    = 300;    // 300ms gap between enrichment calls to avoid Anthropic rate limits
const PDF_CSS_SETTLE_MS        = 300;    // wait for inline styles to apply before printToPDF renders
const EL_DURATION_MIN          = 0.5;    // ElevenLabs minimum audio duration (API hard lower bound)
const EL_DURATION_MAX          = 22;     // ElevenLabs maximum audio duration (API hard upper bound)
const EL_DURATION_FALLBACK_S   = 5;      // default duration when no frame range is set
const EL_INFLUENCE_DEFAULT     = 0.3;    // default prompt influence when not supplied by the renderer
const CLAUDE_ENRICH_MODEL      = 'claude-haiku-4-5-20251001'; // fast/cheap model for background tag enrichment
const CLAUDE_BRIEF_MODEL       = 'claude-sonnet-4-5';          // primary model for full sound design brief generation

// ── Export cancellation state ─────────────────────────────────────────────────
const exportState = { cancelled: false };

// ── Background enrichment queue ───────────────────────────────────────────────
// Scenes are enqueued by the renderer after import; processed here so the
// renderer stays fully responsive. Progress events fire per-scene.
const enrichQueue = [];   // { id, heading, actionText, sender }
let   enrichQueueActive = false;

/**
 * Processes the in-memory enrichment queue sequentially until empty.
 *
 * Uses the module-level `enrichQueueActive` flag to prevent concurrent runs —
 * returns immediately if already active. Dequeues items of the form
 * `{ id, heading, actionText, sender }` one at a time.
 *
 * For each item, fires `scene:enrich-progress` back to the renderer via
 * `sender.send()` (wrapped in try/catch so a destroyed sender is silently ignored):
 * - `{ id, status: 'enriching' }` before the API call.
 * - `{ id, status: 'done', enrichment }` on success, where enrichment is
 *   `{ soundscapeTags: string[], suggestedMood: string, dominantLayers: string[] }`.
 * - `{ id, status: 'failed', reason: string }` on missing key ('missing_key'),
 *   non-2xx API response ('API error N'), JSON parse failure ('PARSE_ERROR'),
 *   or 60 s request timeout ('TIMEOUT').
 *
 * Inserts a `ENRICH_QUEUE_DELAY_MS` (300 ms) pause between items when the queue
 * is non-empty after each call, to rate-limit the Anthropic API.
 */
async function drainEnrichQueue() {
  if (enrichQueueActive) return;
  enrichQueueActive = true;

  while (enrichQueue.length > 0) {
    const { id, heading, actionText, sender } = enrichQueue.shift();

    const safeSend = (payload) => { try { sender.send('scene:enrich-progress', payload); } catch (_) {} };

    safeSend({ id, status: 'enriching' });

    const keys = loadKeys();
    if (!keys.claude) {
      safeSend({ id, status: 'failed', reason: 'missing_key' });
    } else {
      const prompt = `Given this scene from a screenplay:

HEADING: ${asTrimmedString(heading, 200)}
ACTION: ${asTrimmedString(actionText, 4000) || '(no action text)'}

Return a JSON object with:
- soundscapeTags: array of 3-5 short descriptive tags (e.g. "maritime", "industrial")
- suggestedMood: one word
- dominantLayers: array of which layers from ["BG","AMB","SFX","FOLEY","MX"] are likely most prominent

Return ONLY valid JSON. No preamble.`;

      const controller = new AbortController();
      const timeoutId  = setTimeout(() => controller.abort(), ENRICH_TIMEOUT_MS);

      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': keys.claude,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: CLAUDE_ENRICH_MODEL,
            max_tokens: ENRICH_MAX_TOKENS,
            stream: false,
            messages: [{ role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          safeSend({ id, status: 'failed', reason: `API error ${res.status}` });
        } else {
          const data       = await res.json();
          const text       = data.content?.[0]?.text || '';
          const enrichment = extractJSON(text);
          if (enrichment) {
            safeSend({ id, status: 'done', enrichment });
          } else {
            safeSend({ id, status: 'failed', reason: 'PARSE_ERROR' });
          }
        }
      } catch (e) {
        clearTimeout(timeoutId);
        safeSend({ id, status: 'failed', reason: e.name === 'AbortError' ? 'TIMEOUT' : (e.message || 'unknown') });
      }

      if (enrichQueue.length > 0) {
        await new Promise(r => setTimeout(r, ENRICH_QUEUE_DELAY_MS));
      }
    }
  }

  enrichQueueActive = false;
}

ipcMain.on('scene:enrich-queue', (event, scenes) => {
  if (!Array.isArray(scenes)) return;
  for (const sc of scenes) {
    if (!sc?.id) continue;
    enrichQueue.push({
      id:         asTrimmedString(sc.id, 120),
      heading:    sc.heading,
      actionText: sc.actionText,
      sender:     event.sender,
    });
  }
  drainEnrichQueue().catch(err => console.error('enrichQueue drain error:', err));
});

// ── JSON extraction utility ───────────────────────────────────────────────────

/**
 * Extracts and parses the first complete JSON object or array from a string.
 *
 * Strips ` ```json ` and ` ``` ` markdown fences before searching.
 * Finds the first occurrence of `{` (or `[` for type 'array') and the last
 * matching closer, then JSON.parses that slice.
 *
 * @param {string}              text       - Raw text, potentially with markdown fences.
 * @param {'object'|'array'}   [type='object'] - Whether to extract an object or array.
 * @returns {*} The parsed value, or `null` if no valid JSON structure is found
 *   or JSON.parse throws.
 */
function extractJSON(text, type = 'object') {
  const clean = String(text || '').replace(/```json|```/g, '').trim();
  const open  = type === 'array' ? '[' : '{';
  const close = type === 'array' ? ']' : '}';
  const start = clean.indexOf(open);
  const end   = clean.lastIndexOf(close);
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(clean.slice(start, end + 1));
  } catch (_) {
    return null;
  }
}

// ── SFXScout CLI integration ──────────────────────────────────────────────────
let sfxCLIPath = null;

function getSFXScoutCLICandidates() {
  return [
    process.env.SFXSCOUT_CLI_PATH,
    '/Applications/SFXScout.app/Contents/MacOS/sfxscout-cli',
    path.join(os.homedir(), 'developer/sfxscout/SFXScout/.build/debug/sfxscout'),
    path.join(os.homedir(), 'developer/sfxscout/SFXScout/.build/release/sfxscout'),
    '/opt/homebrew/bin/sfxscout',
    '/usr/local/bin/sfxscout',
  ].filter(Boolean);
}

function findSFXScoutCLI() {
  if (sfxCLIPath && fs.existsSync(sfxCLIPath)) return sfxCLIPath;
  for (const candidate of getSFXScoutCLICandidates()) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      sfxCLIPath = candidate;
      return candidate;
    } catch (_) {}
  }
  return null;
}

async function callSFXScoutCLI(args) {
  const cliPath = findSFXScoutCLI();
  if (!cliPath) return { ok: false, available: false, reason: 'no_cli', results: [] };

  try {
    const { stdout } = await execFileAsync(cliPath, args, {
      timeout: SFXSCOUT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
    const payload = JSON.parse(String(stdout || '').trim() || '{}');
    return { cliPath, ...payload };
  } catch (e) {
    return {
      ok: false,
      available: false,
      reason: e.killed ? 'timeout' : (e.message || 'cli_error'),
      results: [],
      cliPath,
    };
  }
}

// ── Key storage (encrypted via macOS Keychain) ────────────────────────────────
const keysPath = path.join(app.getPath('userData'), 'keys.enc');
const EMPTY_KEYS = { claude: '', el: '' };
const ALLOWED_EXTERNAL_ORIGINS = new Set([
  'https://console.anthropic.com',
  'https://elevenlabs.io',
]);
const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;
const FILENAME_UNSAFE_RE = /[<>:"/\\|?*\u0000-\u001F]/g;

function saveKeys(keys) {
  try {
    const normalized = {
      claude: String(keys?.claude || '').trim(),
      el:     String(keys?.el || '').trim(),
    };
    if (safeStorage.isEncryptionAvailable()) {
      const enc = safeStorage.encryptString(JSON.stringify(normalized));
      fs.writeFileSync(keysPath, enc);
    } else {
      fs.writeFileSync(keysPath, JSON.stringify(normalized));
    }
  } catch (e) { console.error('saveKeys:', e); }
}

/**
 * Reads and decrypts stored API keys from disk.
 *
 * Reads from `keysPath` (`userData/keys.enc`). When macOS Keychain encryption
 * is available (`safeStorage.isEncryptionAvailable()`), decrypts the file with
 * `safeStorage.decryptString()` then JSON-parses. On non-macOS or when
 * encryption is unavailable, reads the file as UTF-8 and JSON-parses directly.
 *
 * @returns {{ claude: string, el: string }} The stored keys, or
 *   `{ claude: '', el: '' }` if the file is absent or any read/parse error occurs.
 */
function loadKeys() {
  try {
    if (!fs.existsSync(keysPath)) return { ...EMPTY_KEYS };
    const data = fs.readFileSync(keysPath);
    if (safeStorage.isEncryptionAvailable()) {
      return JSON.parse(safeStorage.decryptString(data));
    } else {
      return JSON.parse(data.toString());
    }
  } catch (e) { return { ...EMPTY_KEYS }; }
}

function keyStatus() {
  const keys = loadKeys();
  return {
    claude: Boolean(keys.claude),
    el:     Boolean(keys.el),
  };
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && ALLOWED_EXTERNAL_ORIGINS.has(url.origin);
  } catch (_) {
    return false;
  }
}

function normalizeSessionId(rawId) {
  const id = String(rawId || '').trim();
  return SESSION_ID_RE.test(id) ? id : null;
}

function asTrimmedString(value, maxLength = 10000) {
  return String(value || '').trim().slice(0, maxLength);
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeFilename(value, fallback, ext = '') {
  const base = asTrimmedString(value, 120)
    .replace(FILENAME_UNSAFE_RE, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (base || fallback) + ext;
}

function normalizeExportAudioFiles(files) {
  if (!Array.isArray(files)) return [];
  return files
    .map(file => {
      const name = sanitizeFilename(file?.name, 'soundmap_audio');
      const buffer = file?.buffer;
      if (!name || !buffer) return null;
      try {
        return { name, buffer: Buffer.from(buffer) };
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
}

// ── Sessions directory ────────────────────────────────────────────────────────
function sessionsDir() {
  const d = path.join(app.getPath('userData'), 'sessions');
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

// ── IPC: Keys ─────────────────────────────────────────────────────────────────
ipcMain.handle('keys:status', () => keyStatus());
ipcMain.handle('keys:save', (_, keys) => {
  saveKeys(keys);
  return keyStatus();
});
ipcMain.handle('keys:validate', async (_, keys) => {
  const result = { anthropic: false, elevenlabs: false };

  if (keys?.claude) {
    try {
      const ctrl = new AbortController();
      const tid  = setTimeout(() => ctrl.abort(), KEY_VALIDATE_TIMEOUT_MS);
      const res  = await fetch('https://api.anthropic.com/v1/models', {
        headers: { 'x-api-key': keys.claude, 'anthropic-version': '2023-06-01' },
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      result.anthropic = res.ok;
    } catch (_) {}
  }

  if (keys?.el) {
    try {
      const ctrl = new AbortController();
      const tid  = setTimeout(() => ctrl.abort(), KEY_VALIDATE_TIMEOUT_MS);
      const res  = await fetch('https://api.elevenlabs.io/v1/user', {
        headers: { 'xi-api-key': keys.el },
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      result.elevenlabs = res.ok;
    } catch (_) {}
  }

  return result;
});
ipcMain.handle('open-external', async (_, url) => {
  if (!isAllowedExternalUrl(url)) return { ok: false, reason: 'blocked_url' };
  await shell.openExternal(url);
  return { ok: true };
});

// ── IPC: Settings BYOK ────────────────────────────────────────────────────────
// Key values stay in the main process. The renderer sends a plaintext key to
// save (one round trip), then never sees it again — not in memory, logs, or files.

ipcMain.handle('settings:get-key-status', (_, { keyType } = {}) => {
  const t = String(keyType || '');
  if (t !== 'anthropic' && t !== 'elevenlabs') return { set: false };
  const keys = loadKeys();
  return { set: Boolean(t === 'anthropic' ? keys.claude : keys.el) };
});

ipcMain.handle('settings:save-key', (_, { keyType, value } = {}) => {
  const t = String(keyType || '');
  if (t !== 'anthropic' && t !== 'elevenlabs') return { ok: false, error: 'invalid_key_type' };
  const keys = loadKeys();
  if (t === 'anthropic') keys.claude = String(value || '').trim();
  else                   keys.el     = String(value || '').trim();
  saveKeys(keys);
  return { ok: true };
});

ipcMain.handle('settings:clear-key', (_, { keyType } = {}) => {
  const t = String(keyType || '');
  if (t !== 'anthropic' && t !== 'elevenlabs') return { ok: false, error: 'invalid_key_type' };
  const keys = loadKeys();
  if (t === 'anthropic') keys.claude = '';
  else                   keys.el     = '';
  saveKeys(keys);
  return { ok: true };
});

ipcMain.handle('settings:validate-key', async (_, { keyType } = {}) => {
  const t = String(keyType || '');
  if (t !== 'anthropic' && t !== 'elevenlabs') return { ok: false, error: 'invalid_key_type' };
  const keys = loadKeys();
  const key  = t === 'anthropic' ? keys.claude : keys.el;
  if (!key) return { ok: true, valid: false, error: 'not_set' };

  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), KEY_VALIDATE_TIMEOUT_MS);
  try {
    const res = t === 'anthropic'
      ? await fetch('https://api.anthropic.com/v1/models', {
          headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          signal: ctrl.signal,
        })
      : await fetch('https://api.elevenlabs.io/v1/user', {
          headers: { 'xi-api-key': key },
          signal: ctrl.signal,
        });
    clearTimeout(tid);
    return { ok: true, valid: res.ok };
  } catch (e) {
    clearTimeout(tid);
    if (e.name === 'AbortError') return { ok: false, error: 'timeout' };
    return { ok: false, error: e.message || 'network_error' };
  }
});

// ── IPC: Sessions ─────────────────────────────────────────────────────────────
ipcMain.handle('sessions:list', async () => {
  const dir   = sessionsDir();
  const files = (await fs.promises.readdir(dir)).filter(f => f.endsWith('.json'));
  const entries = await Promise.all(files.map(async f => {
    try {
      const raw = JSON.parse(await fs.promises.readFile(path.join(dir, f), 'utf8'));
      return { id: f.replace('.json', ''), name: raw.name, savedAt: raw.savedAt, sceneCount: (raw.scenes || []).length };
    } catch { return null; }
  }));
  return entries.filter(Boolean).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
});

ipcMain.handle('sessions:save', (_, session) => {
  const existingId = normalizeSessionId(session?.id);
  const id = existingId || ('session_' + Date.now());
  const data = {
    ...session,
    id,
    name: asTrimmedString(session?.name, 200) || 'Untitled',
    scenes: Array.isArray(session?.scenes) ? session.scenes : [],
    savedAt: Date.now(),
  };
  fs.writeFileSync(path.join(sessionsDir(), id + '.json'), JSON.stringify(data, null, 2));
  return id;
});

ipcMain.handle('sessions:load', (_, id) => {
  const safeId = normalizeSessionId(id);
  if (!safeId) return null;
  const p = path.join(sessionsDir(), safeId + '.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
});

ipcMain.handle('sessions:delete', (_, id) => {
  const safeId = normalizeSessionId(id);
  if (!safeId) return false;
  const p = path.join(sessionsDir(), safeId + '.json');
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return true;
});

// ── IPC: Export PDF ───────────────────────────────────────────────────────────
ipcMain.handle('export:pdf', async (event, { html, defaultName }) => {
  const safeDefaultName = sanitizeFilename(defaultName, 'soundmap-brief', '.pdf');
  const { filePath } = await dialog.showSaveDialog({
    title: 'Export Sound Brief as PDF',
    defaultPath: path.join(os.homedir(), 'Desktop', safeDefaultName),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (!filePath) return { ok: false };

  const tmpHtml = path.join(os.tmpdir(), `sm-brief-${Date.now()}.html`);
  fs.writeFileSync(tmpHtml, String(html || ''), 'utf8');

  const win = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, contextIsolation: true },
  });
  await win.loadFile(tmpHtml);
  // Small delay for any inline styles to apply
  await new Promise(r => setTimeout(r, PDF_CSS_SETTLE_MS));
  const pdfBuf = await win.webContents.printToPDF({
    printBackground: true,
    margins: { marginType: 'custom', top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    pageSize: 'Letter',
  });
  win.destroy();
  try { fs.unlinkSync(tmpHtml); } catch (_) {}
  fs.writeFileSync(filePath, pdfBuf);
  shell.openPath(filePath);
  return { ok: true, filePath };
});

// ── IPC: Export Audio Folder ──────────────────────────────────────────────────
ipcMain.handle('export:audio', async (event, files) => {
  const safeFiles = normalizeExportAudioFiles(files);
  if (!safeFiles.length) return { ok: false, reason: 'no_files' };
  exportState.cancelled = false;
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Choose Folder for Audio Export',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Export Here',
  });
  if (!filePaths?.length) return { ok: false };
  const dir = filePaths[0];
  let written = 0;
  for (let i = 0; i < safeFiles.length; i++) {
    if (exportState.cancelled) break;
    const f = safeFiles[i];
    try {
      fs.writeFileSync(path.join(dir, f.name), f.buffer);
      written++;
    } catch (e) { console.error('audio export write:', e); }
    try { event.sender.send('export:audio-progress', { current: i + 1, total: safeFiles.length, name: f.name }); } catch (_) {}
  }
  return { ok: true, dir, written, cancelled: exportState.cancelled && written < safeFiles.length };
});

// ── IPC: Export SFX File ──────────────────────────────────────────────────────
ipcMain.handle('export:sfx-file', async (_, filePath) => {
  const safePath = asTrimmedString(filePath, 2000);
  if (!safePath) return { ok: false, reason: 'missing_path' };
  if (!fs.existsSync(safePath)) return { ok: false, reason: 'file_not_found' };
  const basename = path.basename(safePath);
  const { filePath: dest } = await dialog.showSaveDialog({
    title: 'Save SFX File',
    defaultPath: path.join(os.homedir(), 'Desktop', basename),
  });
  if (!dest) return { ok: false };
  fs.copyFileSync(safePath, dest);
  shell.openPath(path.dirname(dest));
  return { ok: true, dest };
});

// ── IPC: Providers ────────────────────────────────────────────────────────────
ipcMain.handle('anthropic:analyze', async (event, payload) => {
  const keys = loadKeys();
  if (!keys.claude) return { ok: false, reason: 'missing_key' };

  const requestId = asTrimmedString(payload?.requestId, 120);
  const userMsg = [
    `Scene: ${asTrimmedString(payload?.scene, 4000)}`,
    `Frame range: ${asTrimmedString(payload?.range, 120) || 'full scene'}`,
    `FPS: ${asTrimmedString(payload?.fps, 20) || '24'}`,
    asTrimmedString(payload?.durationNote, 200),
    asTrimmedString(payload?.style, 1000) ? `Style constraints: ${asTrimmedString(payload?.style, 1000)}` : '',
  ].filter(Boolean).join('\n');
  const systemPrompt = asTrimmedString(payload?.systemPrompt, 12000);

  if (!userMsg.includes('Scene: ') || !asTrimmedString(payload?.scene, 4000)) {
    return { ok: false, reason: 'missing_scene' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), BRIEF_STREAM_TIMEOUT_MS);
  let streamText = '';

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': keys.claude,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_BRIEF_MODEL,
        max_tokens: CLAUDE_MAX_TOKENS,
        stream: true,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMsg }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      clearTimeout(timeoutId);
      return {
        ok: false,
        reason: `API error ${res.status}: ${(await res.text()).slice(0, 200)}`,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const ev = JSON.parse(raw);
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            streamText += ev.delta.text;
            event.sender.send('anthropic:stream', { requestId, text: ev.delta.text });
          }
        } catch (_) {}
      }
    }

    clearTimeout(timeoutId);
    const result = extractJSON(streamText);
    if (!result || !Array.isArray(result.layers)) {
      return { ok: false, error: 'PARSE_ERROR' };
    }
    return { ok: true, result };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError') return { ok: false, code: 'TIMEOUT' };
    return { ok: false, reason: 'Failed: ' + e.message };
  }
});

ipcMain.handle('elevenlabs:generate', async (_, payload) => {
  const keys = loadKeys();
  if (!keys.el) return { ok: false, reason: 'missing_key' };

  const text = asTrimmedString(payload?.text, 1200);
  const durationSeconds = clampNumber(payload?.durationSeconds, EL_DURATION_MIN, EL_DURATION_MAX, EL_DURATION_FALLBACK_S);
  const promptInfluence = clampNumber(payload?.promptInfluence, 0, 1, EL_INFLUENCE_DEFAULT);
  if (!text) return { ok: false, reason: 'missing_text' };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': keys.el,
      },
      body: JSON.stringify({
        text,
        duration_seconds: durationSeconds,
        prompt_influence: promptInfluence,
      }),
      signal: controller.signal,
    });

    if (!res.ok) { clearTimeout(timeoutId); return { ok: false, reason: `API error ${res.status}` }; }
    const arrayBuffer = await res.arrayBuffer();
    clearTimeout(timeoutId);
    return {
      ok: true,
      buffer: Buffer.from(arrayBuffer),
      contentType: res.headers.get('content-type') || 'audio/mpeg',
    };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError') return { ok: false, code: 'TIMEOUT' };
    return { ok: false, reason: e.message };
  }
});

// ── IPC: SFXScout ─────────────────────────────────────────────────────────────
ipcMain.handle('sfxscout:available', () => {
  return callSFXScoutCLI(['available']);
});

ipcMain.handle('sfxscout:open-url', (_, rawQuery) => {
  const query = asTrimmedString(rawQuery, 500);
  if (!query) return { ok: false, reason: 'missing_query' };
  shell.openExternal('sfxscout://search?q=' + encodeURIComponent(query));
  return { ok: true };
});

ipcMain.handle('sfxscout:search', (_, rawQuery) => {
  const query = asTrimmedString(rawQuery, 200);
  if (!query) return { ok: false, reason: 'missing_query', results: [] };
  return callSFXScoutCLI(['search', query]);
});

// ── IPC: Fountain Parser ──────────────────────────────────────────────────────
ipcMain.handle('script:parse-fountain', (_, text) => {
  try {
    const { Fountain } = require('fountain-js/dist/fountain');

    // Production drafts prefix scene headings with a number (e.g. "A2 INT./EXT. CABIN - DAY").
    // fountain-js doesn't recognise these — strip the leading number and store it for later.
    const sceneNumMap = {};
    const PROD_HEADING = /^([A-Z]?\d+[A-Z]?)\s+((?:INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.?|EXT\.?|I\/E|EST\.?)[\s\S]*)/i;
    const normalised = asTrimmedString(text, 200000)
      .split('\n')
      .map(line => {
        const m = line.match(PROD_HEADING);
        if (m) {
          sceneNumMap[m[2].trim().toUpperCase()] = m[1];
          return m[2];          // return heading without the leading number
        }
        return line;
      })
      .join('\n');

    const rawText  = normalised;
    const output   = new Fountain().parse(rawText, true);
    const scenes   = [];
    let   sceneNum = 0;
    let   currentScene = null;
    let   hasAnyExplicitNum = false;

    for (const token of (output.tokens || [])) {
      if (token.type === 'scene_heading') {
        if (currentScene) scenes.push(currentScene);
        sceneNum++;
        const heading = (token.text || '').trim().toUpperCase();

        // Parse INT/EXT, location, time of day
        const headMatch = heading.match(/^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.?|EXT\.?|I\/E)\s*[.\-\s]+\s*(.+?)(?:\s*[-–—]\s*(.+))?$/);
        const intExt    = headMatch ? headMatch[1].replace(/\./g, '').split('/')[0] : '';
        const location  = headMatch ? headMatch[2].trim() : heading;
        const timeOfDay = headMatch && headMatch[3] ? headMatch[3].trim() : '';

        // Use explicit scene number if present, otherwise check production map, then auto-number
        const wasExplicit = token.scene_number || sceneNumMap[heading];
        if (wasExplicit) hasAnyExplicitNum = true;
        const explicitNum = wasExplicit || String(sceneNum);

        currentScene = {
          id:          'scene_' + String(explicitNum).padStart(3, '0'),
          sceneNumber: explicitNum,
          heading,
          intExt,
          location,
          timeOfDay,
          actionText:  '',
          pageRange:   '',
          status:      'not_started',
          soundscapeTags: [],
          suggestedMood:  '',
          dominantLayers: [],
          brief:       null,
          notes:       '',
          createdAt:   null,
          completedAt: null,
          frameRange:  { start: null, end: null, fps: 23.976 },
          range:     '',
          fps:       '23.976',
          style:     '',
          layerData: {},
        };
      } else if (currentScene && (token.type === 'action' || token.type === 'centered')) {
        if (currentScene.actionText) currentScene.actionText += '\n';
        currentScene.actionText += (token.text || '').trim();
      }
    }
    if (currentScene) scenes.push(currentScene);
    const warnings = [];
    if (scenes.length > 0 && !hasAnyExplicitNum) {
      warnings.push('Scene numbers not found — scenes have been auto-numbered');
    }
    return { ok: true, scenes, total: scenes.length, warnings };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

// ── IPC: Script Import ────────────────────────────────────────────────────────

// Open a native file picker and return the raw text of a .fountain or .pdf file.
// For Fountain: just returns the UTF-8 text.
// For PDF: extracts text via pdf-parse, returns { text, pageCount, isScanned }.
ipcMain.handle('script:open-dialog', async () => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Import Script',
    properties: ['openFile'],
    filters: [
      { name: 'Screenplay', extensions: ['fountain', 'pdf'] },
      { name: 'Fountain', extensions: ['fountain'] },
      { name: 'PDF', extensions: ['pdf'] },
    ],
  });
  if (!filePaths?.length) return { ok: false };
  const filePath = filePaths[0];
  const ext = path.extname(filePath).toLowerCase();
  const filename = path.basename(filePath);

  if (ext === '.fountain') {
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      return { ok: true, format: 'fountain', filename, text };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  if (ext === '.pdf') {
    try {
      const pdfP = await getPdfParse();
      const buf  = fs.readFileSync(filePath);
      const data = await pdfP(buf, { max: 0 });
      const text = data.text || '';
      const isScanned = text.replace(/\s/g, '').length < 50;
      return { ok: true, format: 'pdf', filename, text, pageCount: data.numpages, isScanned };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  return { ok: false, reason: 'unsupported_format' };
});

// Lightweight Claude call to parse PDF text into structured scene JSON.
// The renderer handles building the full prompt; main.js does the API call.
ipcMain.handle('script:parse-pdf-scenes', async (event, payload) => {
  const keys = loadKeys();
  if (!keys.claude) return { ok: false, reason: 'missing_key' };

  const rawText = asTrimmedString(payload?.text, 50000);
  const requestId = asTrimmedString(payload?.requestId, 120);
  if (!rawText) return { ok: false, reason: 'missing_text' };

  const systemPrompt = `You are a screenplay parser. Given raw text extracted from a PDF screenplay, identify all scene headings (sluglines) and their associated action blocks. Return ONLY a valid JSON array with no preamble:
[
  {
    "sceneNumber": "1",
    "heading": "EXT. HARBOUR - DAWN",
    "intExt": "EXT",
    "location": "HARBOUR",
    "timeOfDay": "DAWN",
    "actionText": "full action block text for this scene"
  }
]
Auto-number scenes if no explicit numbers are present. Return ONLY valid JSON.`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), BRIEF_STREAM_TIMEOUT_MS);
  let streamText = '';
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': keys.claude,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_BRIEF_MODEL,
        max_tokens: PDF_PARSE_MAX_TOKENS,
        stream: true,
        system: systemPrompt,
        messages: [{ role: 'user', content: `Parse this screenplay into scenes:\n\n${rawText}` }],
      }),
      signal: controller.signal,
    });

    if (!res.ok) { clearTimeout(timeoutId); return { ok: false, reason: `API error ${res.status}` }; }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const ev = JSON.parse(raw);
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            streamText += ev.delta.text;
            event.sender.send('script:parse-stream', { requestId, text: ev.delta.text });
          }
        } catch (_) {}
      }
    }

    clearTimeout(timeoutId);
    const scenes = extractJSON(streamText, 'array');
    if (!scenes) return { ok: false, error: 'PARSE_ERROR' };
    return { ok: true, scenes, warnings: ['Scenes detected via AI — review headings before confirming'] };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError') return { ok: false, code: 'TIMEOUT' };
    return { ok: false, reason: e.message };
  }
});

// ── IPC: Project File (.soundmap) ─────────────────────────────────────────────

const RECENT_PROJECTS_KEY = 'recentProjects';
const MAX_RECENT = 5;

async function addRecentProject(filePath, projectName) {
  const store = await getStore();
  const recent = store.get(RECENT_PROJECTS_KEY, []);
  const filtered = recent.filter(r => r.filePath !== filePath);
  filtered.unshift({ filePath, projectName, openedAt: Date.now() });
  store.set(RECENT_PROJECTS_KEY, filtered.slice(0, MAX_RECENT));
}

ipcMain.handle('project:save-dialog', async (_, project) => {
  const safeName = sanitizeFilename(project?.projectName, 'untitled', '.soundmap');
  const { filePath } = await dialog.showSaveDialog({
    title: 'Save SoundMap Project',
    defaultPath: path.join(os.homedir(), 'Documents', safeName),
    filters: [{ name: 'SoundMap Project', extensions: ['soundmap'] }],
  });
  if (!filePath) return { ok: false };
  const data = { ...project, lastModified: new Date().toISOString() };
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  await addRecentProject(filePath, project?.projectName || 'Untitled');
  return { ok: true, filePath };
});

ipcMain.handle('project:save', async (_, { filePath, project }) => {
  try {
    const safeFilePath = String(filePath || '');
    if (!safeFilePath || !safeFilePath.endsWith('.soundmap')) return { ok: false, reason: 'invalid_path' };
    const data = { ...project, lastModified: new Date().toISOString() };
    fs.writeFileSync(safeFilePath, JSON.stringify(data, null, 2), 'utf8');
    await addRecentProject(safeFilePath, project?.projectName || 'Untitled');
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

ipcMain.handle('project:open-dialog', async () => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Open SoundMap Project',
    properties: ['openFile'],
    filters: [{ name: 'SoundMap Project', extensions: ['soundmap'] }],
  });
  if (!filePaths?.length) return { ok: false };
  try {
    const filePath = filePaths[0];
    const project  = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    await addRecentProject(filePath, project?.projectName || 'Untitled');
    return { ok: true, filePath, project };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

ipcMain.handle('project:load', async (_, filePath) => {
  try {
    const safeFilePath = String(filePath || '');
    if (!safeFilePath || !safeFilePath.endsWith('.soundmap')) return { ok: false, reason: 'invalid_path' };
    if (!fs.existsSync(safeFilePath)) return { ok: false, reason: 'not_found' };
    const project = JSON.parse(fs.readFileSync(safeFilePath, 'utf8'));
    await addRecentProject(safeFilePath, project?.projectName || 'Untitled');
    return { ok: true, filePath: safeFilePath, project };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

ipcMain.handle('project:list-recent', async () => {
  const store  = await getStore();
  const recent = store.get(RECENT_PROJECTS_KEY, []);
  return recent.map(r => {
    let exists = false;
    let lastModified = null;
    try {
      exists = fs.existsSync(r.filePath);
      if (exists) lastModified = fs.statSync(r.filePath).mtime.toISOString();
    } catch (_) {}
    return { ...r, exists, lastModified };
  });
});

ipcMain.handle('project:removeRecent', async (_, filePath) => {
  try {
    const safeFilePath = String(filePath || '').trim();
    if (!safeFilePath) return { success: false, error: 'missing_path' };
    const store = await getStore();
    const recent = store.get(RECENT_PROJECTS_KEY, []);
    store.set(RECENT_PROJECTS_KEY, recent.filter(r => r.filePath !== safeFilePath));
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── IPC: ProjectStore API (v0.3.0) ───────────────────────────────────────────
// These handlers expose src/projectStore.js to the renderer via window.projectAPI.
//
// NOTE: project:save, project:load, and project:list-recent are already registered
// above (inline handlers). window.projectAPI routes to those existing channels
// rather than duplicating them here.

ipcMain.handle('project:create', async (_, { projectName, fps } = {}) => {
  try {
    return { success: true, project: projectStore.createProject({ projectName, fps }) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('project:createScene', async (_, { heading, index } = {}) => {
  try {
    return { success: true, scene: projectStore.createScene(heading, index) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('project:updateScene', async (_, { projectData, sceneId, updates } = {}) => {
  try {
    return { success: true, project: projectStore.updateScene(projectData, sceneId, updates) };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('project:addRecent', async (_, { filePath, projectName } = {}) => {
  try {
    await projectStore.addRecentProject(filePath, projectName);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── IPC: File read ────────────────────────────────────────────────────────────
// Reads a file at the given path and returns its contents.
// For .pdf: extracts text via pdf-parse. For everything else: UTF-8 string.
ipcMain.handle('file:read', async (_, filePath) => {
  try {
    const safePath = asTrimmedString(filePath, 2000);
    if (!safePath) return { ok: false, reason: 'missing_path' };
    if (!fs.existsSync(safePath)) return { ok: false, reason: 'not_found' };
    const ext = path.extname(safePath).toLowerCase();
    if (ext === '.pdf') {
      const pdfP = await getPdfParse();
      const buf  = fs.readFileSync(safePath);
      const data = await pdfP(buf, { max: 0 });
      const text = data.text || '';
      const isScanned = text.replace(/\s/g, '').length < 50;
      return { ok: true, format: 'pdf', text, pageCount: data.numpages, isScanned };
    }
    const text = fs.readFileSync(safePath, 'utf8');
    return { ok: true, format: ext.slice(1) || 'text', text };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
});

// Separate from script:open-dialog (which also reads file content).
// This handler returns only the selected file path so the caller controls
// whether to read as Fountain text or pass to the PDF parser.
ipcMain.handle('dialog:openScript', async () => {
  try {
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Open Script',
      properties: ['openFile'],
      filters: [
        { name: 'Screenplay', extensions: ['fountain', 'pdf'] },
        { name: 'Fountain',   extensions: ['fountain'] },
        { name: 'PDF',        extensions: ['pdf'] },
      ],
    });
    return { success: true, filePath: filePaths?.[0] ?? null };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// ── IPC: Export CSV (spotting log) ────────────────────────────────────────────

ipcMain.handle('export:csv', async (_, payload) => {
  const projectName = asTrimmedString(payload?.projectName, 200) || 'soundmap';
  const safeName    = sanitizeFilename(projectName, 'soundmap-spotting-log', '.csv');
  const { filePath } = await dialog.showSaveDialog({
    title: 'Export Spotting Log as CSV',
    defaultPath: path.join(os.homedir(), 'Desktop', safeName),
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (!filePath) return { ok: false };

  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const header = ['Scene', 'Heading', 'INT/EXT', 'Location', 'Time of Day', 'Status', 'Tags', 'Frame In', 'Frame Out', 'TC In', 'TC Out', 'Notes'];
  const escapeCSV = v => {
    const s = String(v == null ? '' : v);
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    header.map(escapeCSV).join(','),
    ...rows.map(r => header.map((_, i) => escapeCSV([
      r.sceneNumber, r.heading, r.intExt, r.location, r.timeOfDay,
      r.status, (r.soundscapeTags || []).join(' | '),
      r.frameIn, r.frameOut, r.tcIn, r.tcOut, r.notes,
    ][i])).join(',')),
  ];
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  shell.openPath(path.dirname(filePath));
  return { ok: true, filePath };
});

// ── IPC: Export per-scene TXT ─────────────────────────────────────────────────

ipcMain.handle('export:scene-txt', async (_, payload) => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Choose Folder for Scene TXT Export',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Export Here',
  });
  if (!filePaths?.length) return { ok: false };
  const dir    = filePaths[0];
  const scenes = Array.isArray(payload?.scenes) ? payload.scenes : [];
  let written  = 0;
  for (const sc of scenes) {
    if (!sc.brief) continue;
    const num  = String(sc.sceneNumber || '').padStart(3, '0');
    const loc  = sanitizeFilename(sc.location || 'UNKNOWN', 'scene');
    const tod  = sanitizeFilename(sc.timeOfDay || '', '');
    const name = `scene_${num}_${loc}${tod ? '_' + tod : ''}.txt`;
    const lines = [
      `SCENE ${sc.sceneNumber} — ${sc.heading}`,
      '='.repeat(60),
      '',
      sc.brief.scene_summary || '',
      sc.brief.emotional_tone ? `Tone: ${sc.brief.emotional_tone}` : '',
      '',
      ...(sc.brief.layers || []).map(l => [
        `[${l.category}] ${l.label}`,
        `  ${l.description}`,
        `  Timing: ${l.timing}`,
        `  EL Prompt: ${l.elevenlabs_prompt}`,
        `  SFX Query: ${l.sfxscout_query}`,
        `  Priority: ${l.priority}`,
        '',
      ].join('\n')),
      sc.brief.editorial_notes ? `EDITORIAL NOTES\n${sc.brief.editorial_notes}` : '',
    ].filter(l => l !== '');
    fs.writeFileSync(path.join(dir, name), lines.join('\n'), 'utf8');
    written++;
  }
  shell.openPath(dir);
  return { ok: true, dir, written };
});

// ── IPC: Scene Enrichment ─────────────────────────────────────────────────────
// Lightweight non-blocking Claude call to generate soundscapeTags + suggestedMood
// for a single scene. Called per-scene from the renderer after import.
ipcMain.handle('scene:enrich', async (_, payload) => {
  const keys = loadKeys();
  if (!keys.claude) return { ok: false, reason: 'missing_key' };

  const heading    = asTrimmedString(payload?.heading, 200);
  const actionText = asTrimmedString(payload?.actionText, 4000);
  if (!heading) return { ok: false, reason: 'missing_heading' };

  const prompt = `Given this scene from a screenplay:

HEADING: ${heading}
ACTION: ${actionText || '(no action text)'}

Return a JSON object with:
- soundscapeTags: array of 3-5 short descriptive tags (e.g. "maritime", "industrial")
- suggestedMood: one word
- dominantLayers: array of which layers from ["BG","AMB","SFX","FOLEY","MX"] are likely most prominent

Return ONLY valid JSON. No preamble.`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ENRICH_TIMEOUT_MS);

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': keys.claude,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: CLAUDE_ENRICH_MODEL,
        max_tokens: ENRICH_MAX_TOKENS,
        stream: false,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) { clearTimeout(timeoutId); return { ok: false, reason: `API error ${res.status}` }; }
    const data = await res.json();
    clearTimeout(timeoutId);
    const text = data.content?.[0]?.text || '';
    const enrichment = extractJSON(text);
    if (!enrichment) return { ok: false, error: 'PARSE_ERROR' };
    return { ok: true, enrichment };
  } catch (e) {
    clearTimeout(timeoutId);
    if (e.name === 'AbortError') return { ok: false, code: 'TIMEOUT' };
    return { ok: false, reason: e.message };
  }
});

// ── IPC: Export CSV Spotting Log ──────────────────────────────────────────────

ipcMain.handle('export:spottingLog', async (_, { project } = {}) => {
  if (!project || !Array.isArray(project.scenes)) {
    return { success: false, error: 'invalid_project' };
  }
  exportState.cancelled = false;
  const safeName = sanitizeFilename(project.projectName, 'soundmap', '_spotting_log.csv');
  const { filePath } = await dialog.showSaveDialog({
    title:       'Export Spotting Log as CSV',
    defaultPath: path.join(os.homedir(), 'Desktop', safeName),
    filters:     [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (!filePath) return { success: false, cancelled: true };
  if (exportState.cancelled) return { success: false, cancelled: true };

  const csv = csvExporter.exportSpottingLog(project);
  fs.writeFileSync(filePath, csv, 'utf8');
  return { success: true, path: filePath };
});

// ── IPC: Export Per-Scene TXT Briefs ─────────────────────────────────────────

ipcMain.handle('export:sceneTxt', async (_, { project } = {}) => {
  if (!project || !Array.isArray(project.scenes)) {
    return { success: false, error: 'invalid_project' };
  }
  const { filePaths } = await dialog.showOpenDialog({
    title:      'Choose Folder for Scene TXT Export',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Export Here',
  });
  if (!filePaths?.length) return { success: false, cancelled: true };

  const folderPath = filePaths[0];
  const scenes = (project.scenes || []).filter(sc => sc.status === 'complete' && sc.brief);
  let count = 0;

  for (const sc of scenes) {
    const safeLoc = (sc.location || 'UNKNOWN')
      .replace(/[^a-zA-Z0-9 _-]/g, '')
      .replace(/\s+/g, '_');
    const filename = `Scene_${sc.sceneNumber || '?'}_${safeLoc || 'UNKNOWN'}.txt`;

    const fr  = sc.frameRange || {};
    const fps = fr.fps != null ? Number(fr.fps) : null;
    const tcLines = [];
    if (fr.start != null && fr.end != null && fps) {
      const tcIn  = framesToTimecode(fr.start, fps);
      const tcOut = framesToTimecode(fr.end, fps);
      tcLines.push(`FRAMES ${fr.start}–${fr.end}  ·  TC ${tcIn} → ${tcOut}  ·  ${fps} fps`);
    }

    const r = sc.brief;
    const layerLines = (r.layers || []).flatMap(l => [
      `[${l.category}] ${l.label}`,
      `  ${l.description || ''}`,
      l.timing  ? `  Timing:   ${l.timing}`   : '',
      l.priority ? `  Priority: ${l.priority}` : '',
      '',
    ]).filter(ln => ln !== undefined);

    const lines = [
      `SCENE ${sc.sceneNumber} — ${sc.heading}`,
      ...tcLines,
      '='.repeat(60),
      '',
      r.scene_summary  || '',
      r.emotional_tone ? `Tone: ${r.emotional_tone}` : '',
      '',
      ...layerLines,
      ...(r.editorial_notes ? ['EDITORIAL NOTES', r.editorial_notes, ''] : []),
      ...(sc.notes ? ['NOTES', sc.notes] : []),
    ].filter(ln => ln !== undefined);

    fs.writeFileSync(path.join(folderPath, filename), lines.join('\n'), 'utf8');
    count++;
  }

  shell.openPath(folderPath);
  return { success: true, count, folderPath };
});

// ── IPC: Export PDF Brief Report ──────────────────────────────────────────────

ipcMain.handle('export:briefReport', async (event, { project } = {}) => {
  if (!project || !Array.isArray(project.scenes)) {
    return { success: false, error: 'invalid_project' };
  }
  exportState.cancelled = false;
  const includeAll = Boolean(project.includeAll);
  const safeName  = sanitizeFilename(project.projectName, 'soundmap-brief', '') + ' — Sound Brief.pdf';
  const { filePath } = await dialog.showSaveDialog({
    title:       'Export Sound Brief Report',
    defaultPath: path.join(os.homedir(), 'Desktop', safeName),
    filters:     [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (!filePath) return { success: false, cancelled: true };

  const result = await pdfExporter.exportBriefReport(project, filePath, {
    includeAll,
    onProgress: (p) => { try { event.sender.send('export:pdf-progress', p); } catch (_) {} },
    isCancelled: () => exportState.cancelled,
  });

  if (result.cancelled) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (_) {}
    return { success: false, cancelled: true };
  }

  return result;
});

ipcMain.handle('export:cancel', () => {
  exportState.cancelled = true;
  return { ok: true };
});

ipcMain.handle('shell:showInFolder', (_, filePath) => {
  const safePath = asTrimmedString(filePath, 2000);
  if (safePath) shell.showItemInFolder(safePath);
  return { ok: true };
});

// ── Window ────────────────────────────────────────────────────────────────────
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#080808',
    icon: path.join(__dirname, '../assets/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
