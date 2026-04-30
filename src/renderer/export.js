import { S, state, scene } from './state.js';

let cb = {};
export function registerCallbacks(callbacks) { cb = callbacks; }

export const CAT = {
  BG:    { bg:'#0f1f0f', border:'#1e3d1e', text:'#4dff4d', bgL:'#f0fff0', borderL:'#90d090', textL:'#228822' },
  AMB:   { bg:'#0f0f1f', border:'#1e1e3d', text:'#4d4dff', bgL:'#f0f0ff', borderL:'#9090e0', textL:'#2222cc' },
  SFX:   { bg:'#1f0f0f', border:'#3d1e1e', text:'#ff4d4d', bgL:'#fff0f0', borderL:'#e09090', textL:'#cc2222' },
  FOLEY: { bg:'#1f1f0f', border:'#3d3d1e', text:'#ffcc33', bgL:'#fffff0', borderL:'#d0d080', textL:'#888800' },
  MX:    { bg:'#0f1f1f', border:'#1e3d3d', text:'#33ccff', bgL:'#f0feff', borderL:'#80c0d0', textL:'#006688' },
};

function buildBriefHTML(sc) {
  const r  = sc.result;
  const dk = cb.isDark();
  const bg = dk ? '#080808' : '#ffffff';
  const fg = dk ? '#c0c0c0' : '#1a1a1a';
  const dm = dk ? '#444'    : '#888';
  const bd = dk ? '#1a1a1a' : '#e0e0e0';

  const layersHTML = (r.layers || []).map(l => {
    const cat = CAT[l.category] || CAT.SFX;
    const tc  = dk ? cat.text : cat.textL;
    const bc  = dk ? cat.border : cat.borderL;
    const priColor = l.priority==='essential' ? '#ff4d4d' : l.priority==='important' ? '#ffcc33' : dm;
    return `<div style="margin-bottom:10px;padding:10px 12px;border:1px solid ${bd};border-left:3px solid ${priColor};border-radius:4px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
        <span style="font-size:8px;letter-spacing:2px;padding:2px 5px;border:1px solid ${bc};border-radius:2px;color:${tc}">${cb.esc(l.category)}</span>
        <strong style="font-size:12px;color:${fg}">${cb.esc(l.label)}</strong>
        <span style="font-size:8px;color:${dm};margin-left:auto">${cb.esc(l.priority)}</span>
      </div>
      <p style="font-size:11px;color:${dm};line-height:1.6;margin-bottom:3px">${cb.esc(l.description)}</p>
      <p style="font-size:9px;color:${dk?'#333':'#aaa'};font-style:italic">${cb.esc(l.timing)}</p>
    </div>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>
  body{background:${bg};color:${fg};font-family:'Courier New',monospace;padding:36px 48px;font-size:11px;line-height:1.6}
  h1{font-size:18px;letter-spacing:6px;margin-bottom:3px}
  h2{font-size:9px;letter-spacing:4px;color:${dm};margin-bottom:22px}
  .lbl{font-size:8px;letter-spacing:3px;color:${dm};margin-bottom:8px}
  .box{padding:11px 14px;border:1px solid ${bd};border-radius:4px;margin-bottom:18px}
  .ed{padding:11px 14px;border:1px solid ${bd};border-radius:4px;margin-top:10px;color:${dm};font-style:italic;font-size:11px}
</style></head><body>
<h1>SOUNDMAP</h1>
<h2>SOUND DESIGN BRIEF — ${cb.esc(sc.name).toUpperCase()}</h2>
<div class="lbl">BRIEF</div>
<div class="box">
  <p style="font-size:13px;margin-bottom:4px">${cb.esc(r.scene_summary||'')}</p>
  <p style="font-size:10px;color:${dm};font-style:italic">Tone: ${cb.esc(r.emotional_tone||'')}</p>
</div>
<div class="lbl">LAYERS</div>
${layersHTML}
${r.editorial_notes ? `<div class="lbl" style="margin-top:14px">EDITORIAL NOTES</div><div class="ed">${cb.esc(r.editorial_notes)}</div>` : ''}
</body></html>`;
}

export async function doExport() {
  const sc = scene();
  if (!sc.result) {
    cb.showToast('Nothing to export — run an analysis first.');
    return;
  }
  const pdfHtml   = buildBriefHTML(sc);
  const safeName  = cb.toSafeStem(sc.name || 'soundmap_brief');
  const pdfResult = await window.soundmap.exportPDF({ html: pdfHtml, defaultName: safeName });
  if (!pdfResult?.ok) return;

  const audioFiles = [];
  Object.entries(sc.layerData).forEach(([i, ld]) => {
    if (ld.el?.status === 'ready' && ld.el.blob) {
      const label = cb.toSafeStem(sc.result.layers[i]?.label || 'layer_' + i);
      audioFiles.push({ name: label + '.mp3', blob: ld.el.blob });
    }
  });
  if (!audioFiles.length) return;
  const files = await Promise.all(audioFiles.map(async f => ({
    name: f.name, buffer: await f.blob.arrayBuffer(),
  })));
  cb.showExportProgress(`Exporting audio (${files.length} file${files.length !== 1 ? 's' : ''})`);
  const audioResult = await window.soundmap.exportAudio(files);
  cb.hideExportProgress();
  if (!audioResult?.ok) return;
  if (audioResult.cancelled) {
    cb.showToast(`Audio export stopped — ${audioResult.written} of ${files.length} files saved`);
  } else {
    cb.showToast(`${audioResult.written} audio file${audioResult.written !== 1 ? 's' : ''} exported`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(audioResult.dir),
    });
  }
}

export function openExportMenu() {
  document.getElementById('export-menu-modal').classList.add('open');
}

export function closeExportMenu() {
  document.getElementById('export-menu-modal').classList.remove('open');
}

export function exportPDFReport() {
  closeExportMenu();
  const scopeModal = document.getElementById('pdf-scope-modal');
  const radio = document.getElementById('pdf-scope-complete');
  if (radio) radio.checked = true;
  scopeModal.classList.add('open');
}

export function closePDFScopeModal() {
  document.getElementById('pdf-scope-modal').classList.remove('open');
}

export async function confirmPDFExport() {
  const includeAll = document.getElementById('pdf-scope-all')?.checked ?? false;
  closePDFScopeModal();

  const check = includeAll ? S.scenes : S.scenes.filter(sc => sc.status === 'complete');
  if (!check.length) {
    cb.showToast(includeAll ? 'No scenes to export.' : 'No completed scenes — mark a scene complete first, or choose "All scenes".');
    return;
  }

  const project = { ...(S.projectData || {}), scenes: S.scenes, includeAll };
  cb.showExportProgress('Exporting PDF');
  const res = await window.projectAPI.exportBriefReport(project);
  cb.hideExportProgress();
  if (state.exportCancelled || res?.cancelled) return;
  if (res?.success) {
    const filePath = res.path || '';
    const filename = filePath.split('/').pop() || 'brief.pdf';
    cb.showToast(`Exported: ${filename}`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(filePath),
    });
  } else {
    cb.showToast('Export failed — check console for details.');
  }
}

export async function exportCSV() {
  closeExportMenu();
  const project = { ...(S.projectData || {}), scenes: S.scenes };
  cb.showExportProgress('Exporting CSV', { indeterminate: true });
  const res = await window.projectAPI.exportSpottingLog(project);
  cb.hideExportProgress();
  if (state.exportCancelled || res?.cancelled) return;
  if (res?.success) {
    const filePath = res.path || '';
    const filename = filePath.split('/').pop() || 'spotting-log.csv';
    cb.showToast(`Exported: ${filename}`, 6000, {
      label: 'REVEAL',
      onClick: () => window.soundmap.showInFolder(filePath),
    });
  } else {
    cb.showToast('CSV export failed — check console for details.');
  }
}

export async function exportSceneTxt() {
  closeExportMenu();
  const completed = S.scenes.filter(sc => sc.status === 'complete' && sc.brief);
  if (!completed.length) { alert('No completed scene briefs to export.'); return; }
  const project = { ...(S.projectData || {}), scenes: S.scenes };
  const res = await window.projectAPI.exportSceneTxt(project);
  if (res?.cancelled) return;
  if (res?.success) {
    cb.showToast(`${res.count} scene brief${res.count !== 1 ? 's' : ''} exported to ${res.folderPath}`);
  } else {
    cb.showToast('TXT export failed — check console for details.');
  }
}
