/* ==========================================================================
   services/canvas-store.js
   ========================================================================== */

import { persist, setSaveStatus } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { now } from '../core/utils.js';
import { activeCanvas } from '../domain/model.js';
import { noteCanvasSaved } from '../domain/validation.js';
import { saveAboutStore } from './exporter.js';
import { LOCAL_HTTP } from './host-api.js';
import { projectPayload } from './project-io.js';
import { isCommonCanvas } from '../ui/canvas-list.js';
import { toast } from '../ui/modal-toast.js';

/* ==========================================================================
   画布分文件存储：Editor/canvases/<分组>/<标题>__<id>.json
   - index.json 里放非画布数据（项目信息 / 设置 / 界面状态 / 顺序）
   - 每个画布单独一个 json，便于按种族归档、单独对比、单独推送
   ========================================================================== */
const CANVAS_DIR = 'Editor/canvases/';

const CANVAS_BAK_DIR = 'Editor/canvases/.backup/';

function canvasSlug(txt, fallback) {
  const t = String(txt || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
  return (t || fallback || 'canvas').slice(0, 60);
}

/* 分组目录：种族画布 → 种族名；默认体型 → Default；其它 → Other */
function canvasGroupDir(c) {
  if (!c) return 'Other';
  if (isCommonCanvas(c)) return 'Common';              // Common 来源画布：模板画布统一归到 Common 目录
  if (c.kind === 'race') {
    const name = (c.race && (c.race.defName || c.race.name)) || c.doll || c.title;
    return canvasSlug(name, 'Race');
  }
  if (c.kind === 'default') return 'Default';
  return 'Other';
}

function canvasFileRel(c) {
  return canvasGroupDir(c) + '/' + canvasSlug(c.title, c.doll) + '__' + String(c.id || '').replace(/[^\w-]/g, '') + '.json';
}

export function canvasIndexPayload() {
  const p = projectPayload();
  delete p.canvases;
  p.v = 5;
  p.canvasFiles = S.canvases.map(c => ({ rel: canvasFileRel(c), id: c.id, title: c.title, kind: c.kind, doll: c.doll }));
  return p;
}

export async function canvasPut(rel, text) {
  if (RT.HOST) {
    const ok = await RT.HOST.SaveCanvasRel(rel, text);
    if (!ok) throw new Error('write failed');
    return true;
  }
  const r = await fetch('/__canvas-put?rel=' + encodeURIComponent(rel), {
    method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: text,
  });
  const j = await r.json();
  if (!j || !j.ok) throw new Error((j && j.error) || 'write failed');
  return true;
}

export async function canvasGet(rel) {
  if (RT.HOST) {
    const t = await RT.HOST.ReadCanvas(rel);
    return t || null;
  }
  const r = await fetch('/__canvas-get?rel=' + encodeURIComponent(rel), { cache: 'no-store' });
  const j = await r.json();
  if (!j || !j.ok) return null;
  return j.text;
}

async function canvasDelete(rel) {
  try {
    if (RT.HOST) { await RT.HOST.DeleteCanvas(rel); return; }
    await fetch('/__canvas-del?rel=' + encodeURIComponent(rel), { method: 'POST', cache: 'no-store' });
  } catch (e) { }
}

async function canvasList() {
  if (RT.HOST) {
    try {
      const arr = JSON.parse(await RT.HOST.ListCanvases()) || [];
      // HOST 返回的是相对路径字符串数组；统一成 { rel }，否则 loadCanvasFiles 里的
      // f.rel 全是 undefined，index.json 会被判成不存在，磁盘上的新画布永远读不到。
      return arr.map(x => (typeof x === 'string' ? { rel: x } : x));
    } catch (e) { return []; }
  }
  try {
    const r = await fetch('/__canvas-list', { cache: 'no-store' });
    const j = await r.json();
    return (j && j.files) || [];
  } catch (e) { return []; }
}

/* 写单个画布 */
export async function saveCanvasFile(c) {
  if (!LOCAL_HTTP || !c) return false;
  if (S.preview) return false;
  try {
    await canvasPut(canvasFileRel(c), JSON.stringify(c));
    noteCanvasSaved();
    return true;
  } catch (e) { return false; }
}

/* 写全部画布 + index */
export async function saveAllCanvasFiles(quiet) {
  if (!LOCAL_HTTP) return false;
  try {
    const keep = new Set();
    for (const c of S.canvases) {
      const rel = canvasFileRel(c);
      keep.add(rel);
      await canvasPut(rel, JSON.stringify(c));
    }
    await canvasPut('index.json', JSON.stringify(canvasIndexPayload()));
    // 删掉已经不存在于项目里的画布文件（只删 canvases 下的 .json，不动 index）
    try {
      const files = await canvasList();
      for (const f of files) {
        if (f.rel === 'index.json') continue;
        if (String(f.rel).indexOf('.backup/') === 0) continue;
        if (!keep.has(f.rel)) await canvasDelete(f.rel);
      }
    } catch (e) { }
    if (!quiet) setSaveStatus('已保存 ' + S.canvases.length + ' 个画布文件 · ' + now());
    return true;
  } catch (e) {
    if (!quiet) toast('画布文件保存失败：' + (e && e.message), true);
    return false;
  }
}

let canvasSaveTimer = null;

export function scheduleCanvasSave() {
  if (!LOCAL_HTTP) return;
  if (S.preview) return;                        // 预览的是仓库里的版本，不能写回项目文件
  clearTimeout(canvasSaveTimer);
  canvasSaveTimer = setTimeout(() => {
    const c = activeCanvas();
    if (c) saveCanvasFile(c);
  }, 900);
}

export async function saveProjectIndexNow() {
  clearTimeout(RT.indexSaveTimer);
  RT.indexSaveTimer = null;
  if (!LOCAL_HTTP || S.preview) return false;
  RT.indexDirty = false;
  try {
    await canvasPut('index.json', JSON.stringify(canvasIndexPayload()));
    noteCanvasSaved();
    return true;
  } catch (e) {
    RT.indexDirty = true;
    return false;
  }
}

export function scheduleIndexSave() {
  RT.indexDirty = true;
  if (!LOCAL_HTTP || S.preview) return;
  clearTimeout(RT.indexSaveTimer);
  RT.indexSaveTimer = setTimeout(() => { saveProjectIndexNow(); }, 350);
}

export function persistAboutNow(immediateDisk) {
  if (!S.project || typeof S.project !== 'object') S.project = {};
  S.project.aboutUpdatedAt = Date.now();
  saveAboutStore();
  persist();
  if (immediateDisk) {
    saveProjectIndexNow();
  } else {
    scheduleIndexSave();
  }
}

/* 增量更新 index.json 中单个画布条目，不改动其它画布在磁盘的索引与文件 */
export function mergeCanvasEntryInIndex(diskIdx, c, rel) {
  const curPayload = canvasIndexPayload();
  const baseFiles = (diskIdx && Array.isArray(diskIdx.canvasFiles))
    ? diskIdx.canvasFiles.slice()
    : (curPayload.canvasFiles || []).slice();
  const nextEntry = { rel, id: c.id, title: c.title, kind: c.kind, doll: c.doll };
  let oldRel = '';
  const hitIdx = baseFiles.findIndex(x => x && x.id === c.id);
  if (hitIdx >= 0) {
    if (baseFiles[hitIdx] && baseFiles[hitIdx].rel && baseFiles[hitIdx].rel !== rel) {
      oldRel = baseFiles[hitIdx].rel;
    }
    baseFiles[hitIdx] = nextEntry;
  } else {
    baseFiles.push(nextEntry);
  }
  curPayload.canvasFiles = baseFiles;
  curPayload.v = 5;
  curPayload.savedAt = Date.now();
  return { payload: curPayload, oldRel };
}

/* 只把当前画布写到 canvases/*.json 并增量更新 index.json */
export async function saveSingleCanvasAndIndex(c, quiet) {
  if (!LOCAL_HTTP || !c) return false;
  if (S.preview) return false;
  clearTimeout(RT.indexSaveTimer);
  RT.indexSaveTimer = null;
  RT.indexDirty = false;
  try {
    const rel = canvasFileRel(c);
    await canvasPut(rel, JSON.stringify(c));
    let diskIdx = null;
    try {
      const idxText = await canvasGet('index.json');
      if (idxText) diskIdx = JSON.parse(idxText);
    } catch (e) { diskIdx = null; }
    const merged = mergeCanvasEntryInIndex(diskIdx, c, rel);
    await canvasPut('index.json', JSON.stringify(merged.payload));
    if (merged.oldRel) {
      try { await canvasDelete(merged.oldRel); } catch (e) { }
    }
    noteCanvasSaved();
    if (!quiet) setSaveStatus('已保存画布「' + (c.title || c.doll || c.id) + '」· ' + now());
    return true;
  } catch (e) {
    if (!quiet) toast('画布文件保存失败：' + (e && e.message), true);
    return false;
  }
}

/* 异种编辑：短防抖落盘时只保存当前画布，不重写其它画布文件。 */
let variantCanvasTimer = null;

export function scheduleVariantCanvasSave() {
  if (!LOCAL_HTTP || S.preview) return;
  clearTimeout(variantCanvasTimer);
  variantCanvasTimer = setTimeout(() => {
    const c = activeCanvas();
    if (c) saveSingleCanvasAndIndex(c, true);
  }, 600);
}

/* 启动时从 canvases/index.json 读回；返回 {payload, canvases} 或 null */
export async function loadCanvasFiles() {
  if (!LOCAL_HTTP) return null;
  try {
    const files = await canvasList();
    const hasIndex = files.some(f => f.rel === 'index.json');
    if (!hasIndex) return null;
    const idxText = await canvasGet('index.json');
    if (!idxText) return null;
    const payload = JSON.parse(idxText);
    const canvases = [];
    for (const meta of payload.canvasFiles || []) {
      const text = await canvasGet(meta.rel);
      if (!text) continue;
      try { canvases.push(JSON.parse(text)); } catch (e) { }
    }
    if (!canvases.length) return null;
    return { payload, canvases };
  } catch (e) { return null; }
}
