/* ==========================================================================
   domain/part-actions.js
   ========================================================================== */

import { ASSETMAP, ASSETS } from '../core/data.js';
import { canvasBounds } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { CUSTOM, EXT, RT, S, uid } from '../core/state.js';
import { imgDim, prettyAsset } from '../core/texture-cache.js';
import { $$, round } from '../core/utils.js';
import { applyAutoPartId } from './body-map.js';
import { ensurePngDataAndSize } from './hair.js';
import { activeCanvas, byUid } from './model.js';
import { TEX_ON_DISK } from './validation.js';
import { variantPartRec, variantRecActive } from './variant.js';
import { artLoadIndex, artSaveIndex, fileToDataURL, safeSeg } from '../services/art-store.js';
import { customCat, customPartSubDir } from '../services/custom-textures.js';
import { LOCAL_HTTP, apiSave } from '../services/host-api.js';
import { activeInspectorPart } from '../ui/detail-windows.js';
import { renderInspector } from '../ui/inspector.js';
import { PRESETS, renderLibrary } from '../ui/library-pane.js';
import { toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderAll, renderTabs } from '../ui/render-root.js';
import { fitView, renderOverlay, renderSelInfo } from '../ui/stage.js';
import { closeVariantGeomFloat } from '../ui/variant-pane.js';

/* ==========================================================================
   RENDER: part tree
   ========================================================================== */
export const KGROUPS = [
  { k: 'body', label: '外形', icon: 'body' },
  { k: 'deco', label: '装饰', icon: 'dna' },
  { k: 'bone', label: '骨骼', mask: 'HediffTab/Common/BoneIcon' },
  { k: 'organ', label: '器官', mask: 'HediffTab/Common/OrganIcon' },
  { k: 'eye', label: '眼睛', mask: 'HediffTab/Common/EyeIcon' },
  { k: 'rjw', label: 'RJW', tag: 'RJW' }
];

const KGROUP_KEYS = new Set(KGROUPS.map(g => g.k));

export const KGROUP_LABEL = Object.fromEntries(KGROUPS.map(g => [g.k, g.label]));

export function groupOf(p) {
  if (p.source === 'rjw') return 'rjw';
  if (p.group && KGROUP_KEYS.has(p.group)) return p.group;
  if (p.custom) return 'deco';           // race extras / user-added decorations
  return KGROUP_KEYS.has(p.kind) ? p.kind : 'body';
}

/* move a part into another group (its exported tag follows the group) */
function setPartGroup(p, g) {
  if (!p || p.source === 'rjw' || !KGROUP_KEYS.has(g) || g === 'rjw') return;
  p.group = g;
  if (g === 'body' || g === 'bone' || g === 'organ' || g === 'eye') p.kind = g;
  p.custom = true;
}

export function sortTree(list) {
  const key = p => (p.bid >= 0 ? p.bid : 900);
  return list.slice().sort((a, b) => {
    const oa = typeof a.order === 'number' ? a.order : null;
    const ob = typeof b.order === 'number' ? b.order : null;
    if (oa != null && ob != null && oa !== ob) return oa - ob;
    if (oa != null && ob == null) return -1;
    if (oa == null && ob != null) return 1;
    return key(a) - key(b) || (a.layer || 0) - (b.layer || 0) || String(a.name).localeCompare(String(b.name), 'zh');
  });
}

/* drag a row onto another row: reorder, and move it between groups */
export function movePartTo(dragUid, targetUid, before) {
  const c = activeCanvas(); if (!c) return false;
  const drag = byUid(dragUid), target = byUid(targetUid);
  if (!drag || !target || drag === target) return false;
  const g = groupOf(target);
  if (drag.source === 'rjw' && g !== 'rjw') return false;
  setPartGroup(drag, g);
  const list = sortTree(c.parts.filter(p => groupOf(p) === g && p !== drag));
  let idx = list.indexOf(target);
  if (idx < 0) idx = list.length;
  if (!before) idx++;
  list.splice(idx, 0, drag);
  list.forEach((p, i) => { p.order = (i + 1) * 10; });
  // keep the old order values out of the way for parts that never got one
  c.parts.forEach(p => { if (typeof p.order !== 'number' && p !== drag) p.order = undefined; });
  renderAll();
  pushHistory();
  return true;
}

export function raceBodyPartSet(c) {
  const list = c && c.race && Array.isArray(c.race.bodyParts) ? c.race.bodyParts : null;
  if (!list || !list.length) return null;
  const set = new Set();
  list.forEach(x => { const i = Number(x && x.i); if (Number.isFinite(i)) set.add(i); });
  const hasTorso = list.some(x => /torso/i.test(String((x && x.def) || '')));
  return { set, hasTorso };
}

export function isDecorPart(p) {
  if (!p || p.source === 'rjw' || p.skel2Missing || p.injectMissing) return false;
  if (p._winId) return p.decor === true;
  return p.decor === true || (p.bid != null && p.bid < 0);
}

export function decorFollowBidOf(p) {
  if (!p || !p.decorFollowDmg) return -1;
  const v = Number(p.decorFollowBid);
  return (Number.isFinite(v) && v >= 0) ? Math.round(v) : 0;
}

export function missingHideBidOf(p) {
  if (!p || !p.hideOnMissing) return -1;
  const v = Number(p.hideOnMissingBid);
  if (Number.isFinite(v) && v >= 0) return Math.round(v);
  if (isDecorPart(p) && p.decorFollowDmg) return decorFollowBidOf(p);
  return 13;
}

export function decorModeOf(p) {
  return (p && p.decorMode === 'named') ? 'named' : 'sticker';
}

export function applyRaceBodyPartValidity(c) {
  if (!c) return;
  const info = raceBodyPartSet(c);
  if (!info) {
    (c.parts || []).forEach(p => {
      if (!p || !p.injectMissing || p.raceForced) return;
      if (p.bid == null || p.bid < 0) {
        p.raceMissing = true;
        p.raceOff = true;
        p.raceOffAuto = true;
      }
    });
    return;
  }
  (c.parts || []).forEach(p => {
    if (!p) return;
    if (p.injectMissing && (p.bid == null || p.bid < 0)) {
      if (p.raceForced) return;
      p.raceMissing = true;
      p.raceOff = true;
      p.raceOffAuto = true;
      return;
    }
    if (isDecorPart(p) || p.bid == null || p.bid < 0) {
      if (p.decor === true) {
        p.raceMissing = false;
        p.raceOff = false;
        p.raceOffAuto = false;
        p.injectMissing = false;
      }
      return;
    }
    if (p.source === 'rjw') return;
    if (p.raceForced) return;
    let ok = info.set.has(Number(p.bid));
    if (!ok && /Torso$/i.test(String(p.id || '')) && info.hasTorso) ok = true;
    p.raceMissing = !ok;
    if (!ok) {
      p.raceOff = true;
      p.raceOffAuto = true;
    } else if (p.raceOffAuto) {
      p.raceOff = false;
      p.raceOffAuto = false;
    }
  });
}

/* ==========================================================================
   actions
   ========================================================================== */
export function select(uidVal) {
  S.winSel = null;
  if (S.varSel) {
    const cv = activeCanvas();
    const vv = cv && S.varSel.cid === cv.id ? (cv.colorVariants || []).find(x => x && x.id === S.varSel.vid) : null;
    if (!uidVal || !vv) {
      S.varSel = null;
    } else if (uidVal !== S.varSel.uid) {
      if (vv.extraParts && vv.extraParts[uidVal]) {
        S.varSel = { cid: cv.id, vid: vv.id, uid: uidVal, isExtra: true };
      } else if (variantRecActive(variantPartRec(vv, uidVal))) {
        S.varSel = { cid: cv.id, vid: vv.id, uid: uidVal, isExtra: false };
      } else {
        S.varSel = null;
      }
    }
  }
  S.sel = uidVal;
  if (uidVal) { S.lastSel = uidVal; if (S.tab !== 'assets') S.tab = 'inspect'; }
  else if (S.tab === 'inspect') { S.tab = 'global'; }
  try { renderTabs(); } catch (e) { }
  $$('.part').forEach(el => el.classList.toggle('is-selected', el.dataset.uid === uidVal));
  renderOverlay();
  renderSelInfo();
  renderInspector();
  renderTree();
  $$('.dollwin .wpart.is-sel').forEach(el => el.classList.remove('is-sel'));
}

export function switchCanvas(id) {
  S.viewOnly = null;
  if (S.preview) { S.preview = null; document.body.classList.remove('is-preview'); }
  if (S.active === id) return;
  closeVariantGeomFloat(false);
  S.varSel = null;
  S.active = id; S.sel = null;
  // the organ / bone chips are global: keep their promise on the canvas we just opened
  revealKindLayers(activeCanvas());
  renderAll();
  fitView();
  persist();
  const c = activeCanvas();
  if (c) toast(`切换画布：${c.title}`);
}

/* when the 器官 / 骨骼 layer is on, make sure that canvas actually shows those parts */
export function revealKindLayers(c) {
  if (!c) return;
  ['organ', 'bone'].forEach(k => {
    if (S.kinds[k] === false) return;
    c.parts.forEach(p => { if (p.kind === k) p.vis = true; });
  });
}

export function addPart(opts) {
  const c = activeCanvas(); if (!c) return null;
  const [w, h] = imgDim(opts.img);
  const p = {
    uid: uid(),
    id: opts.id || ('Custom_' + (c.parts.filter(x => x.custom).length + 1)),
    name: opts.name || prettyAsset(opts.img),
    nameEn: opts.name || prettyAsset(opts.img),
    kind: 'custom', bid: opts.bid == null ? -1 : opts.bid,
    img: opts.img,
    x: opts.x == null ? 0 : opts.x,
    y: opts.y == null ? 0 : opts.y,
    sx: opts.sx == null ? 1 : opts.sx,
    sy: opts.sy == null ? 1 : opts.sy,
    flip: !!opts.flip, rot: opts.rot || 0,
    layer: opts.layer == null ? 30 : opts.layer, extra: 0,
    hb: [0.9, 0.9], armor: true, vis: true, locked: false,
    state: 'ok', sev: 0, wound: 'cut', prosth: null,
    atlas: null, uv: null, custom: true, source: opts.source || 'library'
  };
  c.parts.push(p);
  return p;
}

function addAsset(path, at) {
  const c = activeCanvas(); if (!c) return;
  const p = addPart({
    img: path,
    x: at ? round(at.x, 1) : 0,
    y: at ? round(at.y, 1) : 0,
    name: prettyAsset(path)
  });
  S.sel = p.uid;
  renderAll();
  pushHistory();
  toast(`已添加自定义部位：${p.name}`);
}

/* a part is created empty (in the tree) and only then gets a texture */
export function addEmptyPart(c, gk, name, opts) {
  if (!c) return null;
  const o = opts || {};
  const p = addPart({ img: '', x: 0, y: 0, name: name || (o.decor ? '新装饰' : '新部位') });
  if (!p) return null;
  const b = canvasBounds(c);
  p.x = round(b.x + b.w / 2, 1);
  p.y = round(b.y + b.h / 2, 1);
  p.id = (o.decor ? 'Decor_' : 'Empty_') + (c.parts.filter(x => x.custom).length);
  p.name = name || (o.decor ? '新装饰' : '新部位');
  p.nameEn = '';
  p.group = KGROUP_KEYS.has(gk) && gk !== 'rjw' ? gk : 'body';
  p.kind = (p.group === 'organ' || p.group === 'bone' || p.group === 'eye') ? p.group : 'body';
  p.custom = true;
  p.bid = -1;
  if (o.decor) {
    p.decor = true;
    p.decorMode = o.decorMode === 'named' ? 'named' : 'sticker';
    p.decorFollowDmg = !!o.decorFollowDmg;
    p.armor = false;
    p.raceOff = false;
    p.raceOffAuto = false;
    p.raceMissing = false;
  }
  applyAutoPartId(c, p);
  return p;
}

/* ---- user materials: PNGs the author adds to the library ------------------ */
export function registerCustomAsset(rec) {
  if (!rec || !rec.p) return null;
  if (!rec.data) {
    const entry0 = { p: rec.p, n: rec.n || String(rec.p).split('/').pop(), w: rec.w || 0, h: rec.h || 0, cat: 'mine', g: '我的素材', custom: true, disk: true };
    ASSETMAP.set(rec.p, entry0);
    const at0 = ASSETS.findIndex(a => a.p === rec.p);
    if (at0 >= 0) ASSETS[at0] = entry0; else ASSETS.unshift(entry0);
    return entry0;
  }
  CUSTOM.set(rec.p, rec);
  // 待保存的裁剪缓存：只用于画布渲染，不作为素材展示
  if (!rec.disk && /\/Crop_[^/]+$/.test(String(rec.p))) {
    const at0 = ASSETS.findIndex(a => a.p === rec.p);
    if (at0 >= 0) ASSETS.splice(at0, 1);
    ASSETMAP.delete(rec.p);
    return null;
  }
  const entry = {
    p: rec.p, n: rec.n || String(rec.p).split('/').pop(),
    w: rec.w || 64, h: rec.h || 64,
    cat: 'mine', g: '我的素材', ab: [0, 0, rec.w || 64, rec.h || 64], custom: true,
  };
  ASSETMAP.set(rec.p, entry);
  const at = ASSETS.findIndex(a => a.p === rec.p);
  if (at >= 0) ASSETS[at] = entry; else ASSETS.unshift(entry);
  return entry;
}

export function restoreCustomAssets() {
  (S.customAssets || []).forEach(registerCustomAsset);
}

let MINE_DISK_SUBS = {};

let MINE_DISK_SUBS2 = {};

function ensureMineImportDirs() {
  if (!S.ui) S.ui = {};
  if (!S.ui.mineImportDirs || typeof S.ui.mineImportDirs !== 'object') {
    S.ui.mineImportDirs = { cats: [], subs: {}, subs2: {} };
  }
  if (!Array.isArray(S.ui.mineImportDirs.cats)) S.ui.mineImportDirs.cats = [];
  if (!S.ui.mineImportDirs.subs || typeof S.ui.mineImportDirs.subs !== 'object') S.ui.mineImportDirs.subs = {};
  if (!S.ui.mineImportDirs.subs2 || typeof S.ui.mineImportDirs.subs2 !== 'object') S.ui.mineImportDirs.subs2 = {};
  return S.ui.mineImportDirs;
}

function recordMineImportTarget(catName, subName, sub2Name) {
  const dirs = ensureMineImportDirs();
  const rawC = safeSeg(catName || '未分类');
  const rawS = subName ? safeSeg(subName) : '';
  const rawS2 = (rawS && sub2Name) ? safeSeg(sub2Name) : '';
  const resolved = resolveMineCanonicalPath(rawC, rawS, rawS2);
  const c = resolved.cat || rawC;
  const s = resolved.sub || rawS;
  const s2 = s ? (resolved.sub2 || rawS2) : '';
  const pushUniqueCI = (arr, val) => {
    const lo = String(val || '').toLowerCase();
    if (!val || arr.some(x => String(x || '').toLowerCase() === lo)) return;
    arr.push(val);
  };
  if (c) pushUniqueCI(dirs.cats, c);
  if (c && Array.isArray(RT.MINE_DIRS)) pushUniqueCI(RT.MINE_DIRS, c);
  if (c && s) {
    if (!Array.isArray(dirs.subs[c])) dirs.subs[c] = [];
    pushUniqueCI(dirs.subs[c], s);
    if (s2) {
      const k2 = c + '/' + s;
      if (!Array.isArray(dirs.subs2[k2])) dirs.subs2[k2] = [];
      pushUniqueCI(dirs.subs2[k2], s2);
    }
  }
  const rec = { canvasId: S.active || '', cat: c, sub: s, sub2: s2 };
  S.ui.mineImportLast = rec;
  if (!S.ui.mineImportLastByCanvas || typeof S.ui.mineImportLastByCanvas !== 'object') {
    S.ui.mineImportLastByCanvas = {};
  }
  if (S.active) S.ui.mineImportLastByCanvas[S.active] = { cat: c, sub: s, sub2: s2 };
  persist();
}

export function collectMineImportFolders() {
  const catCanon = new Map();
  const subCanon = new Map();
  const sub2Canon = new Map();
  const skipTop = /^(NHTCD_Gray|Icons|Rot|NHTCD)$/i;
  const addCat = c => {
    const v = String(c || '').trim();
    if (!v || skipTop.test(v)) return '';
    const lo = v.toLowerCase();
    if (catCanon.has(lo)) return catCanon.get(lo);
    catCanon.set(lo, v);
    return v;
  };
  const addSub = (c, s) => {
    const cv = addCat(c);
    const sv = String(s || '').trim();
    if (!cv || !sv) return '';
    let sm = subCanon.get(cv);
    if (!sm) { sm = new Map(); subCanon.set(cv, sm); }
    const lo = sv.toLowerCase();
    if (sm.has(lo)) return sm.get(lo);
    sm.set(lo, sv);
    return sv;
  };
  const addSub2 = (c, s, s2) => {
    const cv = addCat(c);
    const sv = cv ? addSub(cv, s) : '';
    const sv2 = String(s2 || '').trim();
    if (!cv || !sv || !sv2) return '';
    const k2 = cv + '/' + sv;
    let s2m = sub2Canon.get(k2);
    if (!s2m) { s2m = new Map(); sub2Canon.set(k2, s2m); }
    const lo = sv2.toLowerCase();
    if (s2m.has(lo)) return s2m.get(lo);
    s2m.set(lo, sv2);
    return sv2;
  };
  const scanKey = k => {
    const raw = String(k || '').replace(/\\/g, '/');
    if (!/^Custom\//i.test(raw)) return;
    const parts = raw.split('/');
    if (parts.length < 3) return;
    const top = parts[1];
    if (skipTop.test(top)) return;
    addCat(top);
    if (parts.length >= 4) addSub(top, parts[2]);
    if (parts.length >= 5) addSub2(top, parts[2], parts[3]);
  };
  // 磁盘实际目录与已有贴图命名优先作为规范大小写（如 Custom/vivi/BodyPart 优先于画布名 Vivi）
  (Array.isArray(RT.MINE_DIRS) ? RT.MINE_DIRS : []).forEach(addCat);
  Object.entries(MINE_DISK_SUBS || {}).forEach(([c, list]) => (list || []).forEach(s => addSub(c, s)));
  Object.entries(MINE_DISK_SUBS2 || {}).forEach(([k2, list]) => {
    const idx = k2.indexOf('/');
    if (idx > 0) (list || []).forEach(s2 => addSub2(k2.slice(0, idx), k2.slice(idx + 1), s2));
  });
  if (RT.DISK_TEX_KEYS && typeof RT.DISK_TEX_KEYS.forEach === 'function') {
    RT.DISK_TEX_KEYS.forEach(scanKey);
  }
  (S.customAssets || []).forEach(a => a && scanKey(a.p));
  (ASSETS || []).forEach(a => a && scanKey(a.p));
  const saved = ensureMineImportDirs();
  (saved.cats || []).forEach(addCat);
  Object.entries(saved.subs || {}).forEach(([c, list]) => (list || []).forEach(s => addSub(c, s)));
  Object.entries(saved.subs2 || {}).forEach(([k2, list]) => {
    const idx = k2.indexOf('/');
    if (idx > 0) (list || []).forEach(s2 => addSub2(k2.slice(0, idx), k2.slice(idx + 1), s2));
  });
  const curC = customCat();
  if (curC) addCat(curC);
  const cats = [...catCanon.values()].sort((a, b) => (a === '未分类' ? 1 : b === '未分类' ? -1 : a.localeCompare(b, 'zh')));
  const subs = {};
  cats.forEach(c => {
    const sm = subCanon.get(c);
    subs[c] = sm ? [...sm.values()].sort((a, b) => a.localeCompare(b, 'zh')) : [];
  });
  const subs2 = {};
  sub2Canon.forEach((s2m, k2) => {
    subs2[k2] = [...s2m.values()].sort((a, b) => a.localeCompare(b, 'zh'));
  });
  return { cats, subs, subs2 };
}

export function resolveMineCanonicalPath(cat, sub, sub2, folders) {
  const f = folders || collectMineImportFolders();
  const trimCat = String(cat || '').trim();
  const trimSub = String(sub || '').trim();
  const trimSub2 = String(sub2 || '').trim();
  const findCI = (list, target) => {
    if (!target || !Array.isArray(list)) return '';
    const lo = target.toLowerCase();
    return list.find(x => String(x || '').toLowerCase() === lo) || '';
  };
  const matchedCat = findCI(f.cats, trimCat);
  const effCat = matchedCat || trimCat;
  const subList = matchedCat ? (f.subs && f.subs[matchedCat]) : null;
  const matchedSub = findCI(subList, trimSub);
  const effSub = matchedSub || trimSub;
  const sub2List = (matchedCat && matchedSub && f.subs2) ? f.subs2[matchedCat + '/' + matchedSub] : null;
  const matchedSub2 = findCI(sub2List, trimSub2);
  const effSub2 = matchedSub2 || trimSub2;
  return {
    cat: effCat,
    sub: effSub,
    sub2: effSub2,
    matchedCat,
    matchedSub,
    matchedSub2,
  };
}

export async function refreshMineDiskFolders() {
  if (!LOCAL_HTTP) return;
  try {
    const r = await fetch('/__texindex?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    const keys = Array.isArray(j && j.keys) ? j.keys : [];
    const subMap = new Map();
    const sub2Map = new Map();
    const skipTop = /^(NHTCD_Gray|Icons|Rot|NHTCD)$/i;
    keys.forEach(k => {
      const s = String(k || '');
      if (s.indexOf('Custom/') !== 0) return;
      const parts = s.split('/');
      if (parts.length < 3) return;
      const top = parts[1];
      if (!top || skipTop.test(top)) return;
      if (Array.isArray(RT.MINE_DIRS) && !RT.MINE_DIRS.includes(top)) RT.MINE_DIRS.push(top);
      if (parts.length >= 4) {
        if (!subMap.has(top)) subMap.set(top, new Set());
        subMap.get(top).add(parts[2]);
      }
      if (parts.length >= 5) {
        const k2 = top + '/' + parts[2];
        if (!sub2Map.has(k2)) sub2Map.set(k2, new Set());
        sub2Map.get(k2).add(parts[3]);
      }
    });
    const out = {};
    subMap.forEach((set, k) => { out[k] = [...set]; });
    MINE_DISK_SUBS = out;
    const out2 = {};
    sub2Map.forEach((set, k) => { out2[k] = [...set]; });
    MINE_DISK_SUBS2 = out2;
  } catch (e) { }
}

export async function addAssetFiles(files, target) {
  const list = Array.from(files || []).filter(f => /^image\//.test(f.type || '') || /\.(png|webp|gif|jpe?g)$/i.test(f.name || ''));
  if (!list.length) { toast('请选择 PNG / WebP / JPG 图片', true); return; }
  const pSel = activeInspectorPart();
  const fallbackCat = customCat() || '未分类';
  const rawCat = safeSeg((target && target.cat) || fallbackCat);
  const rawSub = (target && target.sub && String(target.sub).trim())
    ? safeSeg(String(target.sub).trim())
    : (!target && pSel ? customPartSubDir(pSel) : '');
  const rawSub2 = (rawSub && target && target.sub2 && String(target.sub2).trim())
    ? safeSeg(String(target.sub2).trim()) : '';
  const resolved = resolveMineCanonicalPath(rawCat, rawSub, rawSub2);
  const catName = resolved.cat || rawCat;
  const subName = resolved.sub || rawSub;
  const sub2Name = subName ? (resolved.sub2 || rawSub2) : '';
  const catPath = catName + (subName ? '/' + subName : '') + (sub2Name ? '/' + sub2Name : '');
  recordMineImportTarget(catName, subName, sub2Name);

  let ok = 0, diskSaved = 0;
  for (const f of list) {
    try {
      const rawUrl = await fileToDataURL(f);
      const { data: pngData, w, h } = await ensurePngDataAndSize(rawUrl);
      const name = String(f.name || '素材').replace(/\.[^.]+$/, '');
      const fileStem = name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'asset';
      const key = 'Custom/' + catPath + '/' + fileStem;
      const rec = { p: key, n: name, w, h, cat: 'mine', g: '我的素材', catName, sub: subName, sub2: sub2Name, data: pngData };
      if (!S.customAssets) S.customAssets = [];
      const i = S.customAssets.findIndex(x => x && x.p === key);
      if (i >= 0) S.customAssets[i] = rec; else S.customAssets.push(rec);
      registerCustomAsset(rec);
      EXT.set(key, { url: pngData, w, h });
      try {
        const idx = artLoadIndex();
        idx[key] = { d: pngData, w, h };
        artSaveIndex();
      } catch (e) { }
      if (LOCAL_HTTP) {
        try {
          const saved = await apiSave('to=texture&key=' + encodeURIComponent(key), pngData);
          if (saved) {
            diskSaved++;
            rec.disk = true;
            TEX_ON_DISK.add(key);
            if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
          }
        } catch (e) { }
      }
      ok++;
    } catch (e) { }
  }
  if (!ok) { toast('没有可用的图片', true); return; }
  try {
    if (!S.ui.open) S.ui.open = {};
    S.ui.open['我的素材'] = true;
    S.ui.open['mine:' + catName] = true;
    if (subName) S.ui.open['mine:' + catName + '|' + subName] = true;
    if (sub2Name) S.ui.open['mine:' + catName + '|' + subName + '|' + sub2Name] = true;
  } catch (e) { }
  renderLibrary();
  persist();
  const big = list.filter(f => f.size > 1.2e6).length;
  toast(`已导入 ${ok} 个素材到「我的素材 → ${catPath}」${diskSaved ? '（已写入 Textures/Custom/' + catPath + '/）' : ''}${big ? `（有 ${big} 张超过 1MB，建议压到 512px 内）` : ''}`);
}

/* give a texture to an existing part - never creates one */
export function assignAssetTo(p, path) {  if (!p || !path) return false;
  if (p.source === 'rjw') {
    toast('RJW 部位的贴图由模组形态决定，不能直接替换', true);
    return false;
  }
  const wasEmpty = !p.img;
  if (p.img !== path) { delete p.texRef; p.grayImg = ''; }
  p.img = path;
  if (wasEmpty || !p.name || p.name === '新部位') {
    p.name = prettyAsset(path);
    p.nameEn = p.name;
    p.custom = true;
    p.kind = 'custom';
  }
  if (wasEmpty) { p.sx = 1; p.sy = 1; }
  S.sel = p.uid;
  renderAll();
  pushHistory();
  toast(`「${p.name}」已加上贴图：${prettyAsset(path)}`);
  return true;
}

export function addPreset(i) {
  const pr = PRESETS[i]; if (!pr) return;
  const c = activeCanvas(); if (!c) return;
  const base = { img: pr.img, sx: pr.sx, sy: pr.sy, layer: pr.layer, name: pr.label };
  const created = [];
  if (pr.pair) {
    created.push(addPart({ ...base, x: -pr.x, y: pr.y, flip: true }));
    created.push(addPart({ ...base, x: pr.x, y: pr.y, flip: false }));
  } else {
    created.push(addPart({ ...base, x: pr.x, y: pr.y, flip: false }));
  }
  S.sel = created[created.length - 1].uid;
  renderAll();
  pushHistory();
  toast(pr.pair ? `已添加成对部位：${pr.label}` : `已添加部位：${pr.label}`);
}

export function detachPart(p) {
  const c = activeCanvas(); if (!c || !p) return;
  const i = c.parts.indexOf(p);
  if (i < 0) return;
  c.parts.splice(i, 1);
  c.detached.push(p);
  S.sel = null;
  renderAll();
  pushHistory();
  toast(`已拆卸：${p.name} · 可在下方「已拆卸」中装回`);
}

export function reattachPart(p) {
  const c = activeCanvas(); if (!c || !p) return;
  const i = c.detached.indexOf(p);
  if (i < 0) return;
  c.detached.splice(i, 1);
  c.parts.push(p);
  S.sel = p.uid;
  renderAll();
  pushHistory();
  toast(`已装回：${p.name}`);
}

export function deletePart(p, hard) {
  const c = activeCanvas(); if (!c || !p) return;
  let i = c.parts.indexOf(p);
  if (i >= 0) c.parts.splice(i, 1);
  i = c.detached.indexOf(p);
  if (i >= 0) c.detached.splice(i, 1);
  S.sel = null;
  renderAll();
  pushHistory();
  toast(`已删除：${p.name}`);
}

export function duplicatePart(p) {
  const c = activeCanvas(); if (!c || !p) return;
  const copy = JSON.parse(JSON.stringify(p));
  copy.uid = uid();
  copy.id = p.id + '_copy';
  copy.name = p.name + ' 副本';
  copy.x = p.x + 18; copy.y = p.y + 18;
  c.parts.push(copy);
  S.sel = copy.uid;
  renderAll(); pushHistory();
  toast('已复制部位');
}

export function mirrorPart(p) {
  const c = activeCanvas(); if (!c || !p) return;
  const copy = JSON.parse(JSON.stringify(p));
  copy.uid = uid();
  copy.id = p.id + '_L';
  copy.name = p.name.replace(/(右|左)/, m => (m === '右' ? '左' : '右')) + '（镜像）';
  copy.x = -p.x; copy.flip = !p.flip;
  c.parts.push(copy);
  S.sel = copy.uid;
  renderAll(); pushHistory();
  toast('已生成镜像部位');
}
