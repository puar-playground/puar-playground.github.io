/* exportdlg.js — "Export…" dialog: file name, format, bitrate, and (where the browser allows it) where to save.
 * Chrome / Edge can open a real Save dialog (File System Access API). Safari and Firefox cannot, so there the file
 * is downloaded under the chosen name into the browser's download folder. */
import { FORMATS, m4aSupported } from './codecs.js';

const $ = (id) => document.getElementById(id);
const PREF = 'studio.export.v1';
export const canPickFile = () => typeof window.showSaveFilePicker === 'function';
export const canShareFiles = () => { try { return matchMedia('(pointer: coarse)').matches && !canPickFile() && !!navigator.canShare && navigator.canShare({ files: [new File([''], 'a.wav', { type: 'audio/wav' })] }); } catch { return false; } };
export const canPickDir = () => typeof window.showDirectoryPicker === 'function';
export const cleanName = (s) => (s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);

function loadPref() { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; } }
function savePref(p) { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch { /* private mode: ignore */ } }

/**
 * Ask how to export. opts: { name, multiple, sr, channels, note }
 * Resolves to { name, fmt, kbps, handle?, dir? } or null if cancelled. Must be called from a click handler.
 */
export async function askExport(opts) {
  const dlg = $('exportDlg'), nameEl = $('exName'), fmtEl = $('exFmt'), kbpsEl = $('exKbps'), note = $('exNote');
  const pref = loadPref();
  fmtEl.innerHTML = Object.entries(FORMATS).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('');
  const aacOk = await m4aSupported(opts.sr || 48000, Math.min(2, opts.channels || 2));
  fmtEl.querySelector('option[value="m4a"]').disabled = !aacOk;
  if (!aacOk) fmtEl.querySelector('option[value="m4a"]').textContent += ' — not supported in this browser';
  fmtEl.value = pref.fmt && FORMATS[pref.fmt] && !(pref.fmt === 'm4a' && !aacOk) ? pref.fmt : 'wav16';
  kbpsEl.value = String(pref.kbps || 192);
  nameEl.value = cleanName(opts.name) || 'audio';
  $('exNameRow').hidden = !!opts.multiple;
  const refresh = () => {
    const f = FORMATS[fmtEl.value];
    $('exKbpsRow').hidden = !f.lossy;
    const where = opts.multiple
      ? (canPickDir() ? 'You will pick a folder, and each section is saved into it as 01_…, 02_… .' : 'Your browser saves each section to its download folder (it may ask once to allow several downloads).')
      : (canPickFile() ? 'You will pick where to save it.' : canShareFiles() ? 'When it is encoded you can save it to the Files app or share it.' : 'This browser saves to its download folder. (Chrome and Edge let you choose the folder.)');
    note.textContent = (opts.note ? opts.note + ' ' : '') + where;
  };
  fmtEl.onchange = refresh; refresh();

  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; $('exSave').onclick = $('exCancel').onclick = nameEl.onkeydown = null; dlg.onclose = null; if (dlg.open) dlg.close(); resolve(v); };
    dlg.onclose = () => finish(null);
    $('exCancel').onclick = () => finish(null);
    const save = async () => {
      const fmt = fmtEl.value, f = FORMATS[fmt], kbps = +kbpsEl.value, name = cleanName(nameEl.value) || 'audio';
      savePref({ fmt, kbps });
      try {
        if (opts.multiple) {
          const dir = canPickDir() ? await window.showDirectoryPicker({ mode: 'readwrite' }) : null;
          finish({ fmt, kbps, dir });
        } else if (canPickFile()) {
          const handle = await window.showSaveFilePicker({ suggestedName: `${name}.${f.ext}`, types: [{ description: f.label, accept: { [f.mime]: ['.' + f.ext] } }] });
          finish({ fmt, kbps, handle, name: handle.name.replace(/\.[^.]+$/, '') });
        } else finish({ fmt, kbps, name });
      } catch (e) {
        if (e && e.name === 'AbortError') return;      // closed the Save dialog: stay in this dialog
        console.error(e); note.textContent = 'Could not open the Save dialog: ' + (e.message || e);
      }
    };
    $('exSave').onclick = save;
    nameEl.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
    dlg.showModal(); (opts.multiple ? fmtEl : nameEl).focus(); if (!opts.multiple) nameEl.select();
  });
}

/** Write an encoded Blob to where the user chose. Returns the file name used. */
export async function writeOut(blob, opt, baseName) {
  const ext = FORMATS[opt.fmt].ext, fileName = `${cleanName(baseName) || 'audio'}.${ext}`;
  if (opt.handle) { const w = await opt.handle.createWritable(); await w.write(blob); await w.close(); return opt.handle.name; }
  if (opt.dir) { const fh = await opt.dir.getFileHandle(fileName, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); return fileName; }
  if (canShareFiles()) { await offerShare(new File([blob], fileName, { type: FORMATS[opt.fmt].mime })); return fileName; }
  download(blob, fileName); return fileName;
}
function download(blob, fileName) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}
/** Phones: the share sheet (Save to Files, AirDrop, …) needs a fresh tap, so ask for one after encoding. */
function offerShare(file) {
  const dlg = $('shareDlg');
  $('shName').textContent = `${file.name} · ${(file.size / 1048576).toFixed(1)} MB`;
  return new Promise((resolve) => {
    const end = () => { dlg.onclose = null; if (dlg.open) dlg.close(); resolve(); };
    $('shClose').onclick = end; dlg.onclose = end;
    $('shDl').onclick = () => { download(file, file.name); end(); };
    $('shShare').onclick = async () => { try { await navigator.share({ files: [file] }); end(); } catch (e) { if (!e || e.name !== 'AbortError') { download(file, file.name); end(); } } };
    dlg.showModal();
  });
}
