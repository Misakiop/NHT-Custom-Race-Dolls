/* ==========================================================================
   core/history.js
   ========================================================================== */

import { LS_KEY, RT, S } from './state.js';
import { $, now } from './utils.js';
import { activeCanvas } from '../domain/model.js';
import { updateHarBadge } from '../domain/validation.js';
import { scheduleCanvasSave } from '../services/canvas-store.js';
import { projectPayload } from '../services/project-io.js';
import { toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

/* ---------- history / persist ---------- */
function snapshot() {
  return JSON.stringify({ project: S.project, canvases: S.canvases, active: S.active });
}

export function pushHistory() {
  const snap = snapshot();
  if (S.history[S.hi] === snap) return;
  S.history = S.history.slice(0, S.hi + 1);
  S.history.push(snap);
  if (S.history.length > 80) S.history.shift();
  S.hi = S.history.length - 1;
  persist();
  renderHistoryButtons();
}

function restoreHistory(i) {
  if (i < 0 || i >= S.history.length) return;
  const st = JSON.parse(S.history[i]);
  S.project = st.project; S.canvases = st.canvases; S.active = st.active; S.hi = i; S.sel = null;
  renderAll();
  fitView();
  persist();
}

export function undo() {
  if (S.preview) { S.preview = null; document.body.classList.remove('is-preview'); } if (S.hi > 0) { restoreHistory(S.hi - 1); toast('已撤销'); } }

export function redo() {
  if (S.preview) { S.preview = null; document.body.classList.remove('is-preview'); } if (S.hi < S.history.length - 1) { restoreHistory(S.hi + 1); toast('已重做'); } }

export function renderHistoryButtons() {
  const u = $('#btnUndo'), r = $('#btnRedo');
  if (u) u.disabled = S.hi <= 0;
  if (r) r.disabled = S.hi >= S.history.length - 1;
}

function markDirty() { RT.UI_DIRTY = true; scheduleHarBadgeRefresh(); }

export function scheduleHarBadgeRefresh() {
  clearTimeout(window.__harBadgeT);
  window.__harBadgeT = setTimeout(() => {
    const c = activeCanvas();
    if (c) { try { updateHarBadge(c); } catch (e) { } }
  }, 80);
}

export function persist() {
  markDirty();
  clearTimeout(RT.persistTimer);
  RT.persistTimer = setTimeout(doPersist, 350);
}

export function doPersist() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(projectPayload()));
    setSaveStatus('已自动保存 · ' + now());
    try { scheduleCanvasSave(); } catch (e) { }
  } catch (e) {
    setSaveStatus('本地存储不可用（仅本次会话）');
  }
}

export function setSaveStatus(txt, busy) {
  const el = $('#statusLeft');
  if (!el) return;
  el.textContent = txt;
  el.classList.toggle('is-busy', !!busy);
}

export function loadSaved() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const st = JSON.parse(raw);
    if (!st || !Array.isArray(st.canvases) || !st.canvases.length) return null;
    return st;
  } catch (e) { return null; }
}
