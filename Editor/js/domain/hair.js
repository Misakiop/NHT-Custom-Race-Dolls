/* ==========================================================================
   domain/hair.js
   ========================================================================== */

import { ASSETS } from '../core/data.js';
import { persist, pushHistory } from '../core/history.js';
import { CUSTOM, EXT, RT, S } from '../core/state.js';
import { alphaBoxAsync, imgDim } from '../core/texture-cache.js';
import { $, clamp, esc, icon, round } from '../core/utils.js';
import { activeCanvas } from './model.js';
import { registerCustomAsset } from './part-actions.js';
import { TEX_ON_DISK } from './validation.js';
import { artLoadIndex, artPut, artSaveIndex, fileToDataURL, safeSeg } from '../services/art-store.js';
import { cropDataOfKey, customCat, customCatFor } from '../services/custom-textures.js';
import { LOCAL_HTTP, apiSave } from '../services/host-api.js';
import { cleanTitle } from '../services/race-import.js';
import { exportFit } from '../services/xml-export.js';
import { upperFirst } from '../ui/canvas-list.js';
import { refreshHairPaneIfActive, renderHairPane } from '../ui/hair-pane.js';
import { renderInspector } from '../ui/inspector.js';
import { displayGroupName, renderLibrary } from '../ui/library-pane.js';
import { toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderAll } from '../ui/render-root.js';
import { renderStage } from '../ui/stage.js';
import { syncHairNums } from '../events/pointer.js';

/* 当前画布的 HAR 头发参数（显示在素材-发型栏里） */

/* 画布里最高的部位层级：头发的层级高于它 = 画在最上面 */
function maxPartLayer(c) {
  let m = 0;
  (c && c.parts || []).forEach(p => { if (Number.isFinite(p.layer) && p.layer > m) m = p.layer; });
  return m;
}

/* ---------------- 参考发型：按画布分别记住 ---------------- */
let REF_OWNER_ID = null;

function refSnap() {
  if (!RT.HAIR_REF) return null;
  return {
    img: RT.HAIR_REF.img,
    vis: RT.HAIR_REF.vis !== false,
    locked: !!RT.HAIR_REF.locked,
    layer: RT.HAIR_REF.layer,
    backLayer: RT.HAIR_REF.backLayer != null ? RT.HAIR_REF.backLayer : 0,
    x: RT.HAIR_REF.x, y: RT.HAIR_REF.y, sx: RT.HAIR_REF.sx, sy: RT.HAIR_REF.sy,
  };
}

export function saveRefForCanvas() {
  // 必须写回当前参考所属的那张画布，不能用 activeCanvas（切画布时它已经是新画布了）
  const c = S.canvases.find(x => x.id === REF_OWNER_ID) || activeCanvas();
  if (!c || !RT.HAIR_REF) return;
  const snap = refSnap();
  c.hairRef = snap;
  // 同一张画布里，每个发型各记一份：换回来不丢参数
  if (!c.hairRefs || typeof c.hairRefs !== 'object') c.hairRefs = {};
  c.hairRefs[RT.HAIR_REF.img] = snap;
}

function applyRefForCanvas(c) {
  // 切换画布时把这张画布记住的参考发型状态套回去
  if (!c || !RT.HAIR_REF) return;
  const st = (c.hairRefs && RT.HAIR_REF && c.hairRefs[RT.HAIR_REF.img]) || c.hairRef;
  if (!st || st.img !== RT.HAIR_REF.img) return;
  RT.HAIR_REF.vis = st.vis === true;
  RT.HAIR_REF.locked = !!st.locked;
  if (Number.isFinite(st.layer)) RT.HAIR_REF.layer = st.layer;
  RT.HAIR_REF.backLayer = Number.isFinite(st.backLayer) ? st.backLayer : 0;
  if (Number.isFinite(st.x)) RT.HAIR_REF.x = st.x;
  if (Number.isFinite(st.y)) RT.HAIR_REF.y = st.y;
  if (Number.isFinite(st.sx)) { RT.HAIR_REF.sx = st.sx; RT.HAIR_REF.sy = Number.isFinite(st.sy) ? st.sy : st.sx; }
}

function applyRefState(st) {
  if (!RT.HAIR_REF || !st) return;
  RT.HAIR_REF.vis = st.vis === true;
  RT.HAIR_REF.locked = !!st.locked;
  if (Number.isFinite(st.layer)) RT.HAIR_REF.layer = st.layer;
  RT.HAIR_REF.backLayer = Number.isFinite(st.backLayer) ? st.backLayer : 0;
  if (Number.isFinite(st.x)) RT.HAIR_REF.x = st.x;
  if (Number.isFinite(st.y)) RT.HAIR_REF.y = st.y;
  if (Number.isFinite(st.sx)) { RT.HAIR_REF.sx = st.sx; RT.HAIR_REF.sy = Number.isFinite(st.sy) ? st.sy : st.sx; }
}

export function syncRefForCanvas(c) {
  if (!c || REF_OWNER_ID === c.id) return;
  saveRefForCanvas();                 // 先把上一张画布的状态存好
  REF_OWNER_ID = c.id;
  const st = c.hairRef;
  if (!st || !st.img) {
    RT.HAIR_REF = null;                  // 这张画布没有参考发型 → 什么都不显示
    return;
  }
  if (!RT.HAIR_REF || RT.HAIR_REF.img !== st.img) {
    // 这张画布用的是另一个发型：载入它自己的
    Promise.resolve(applyHair(st.img, true)).then(() => {
      applyRefState(st);
      try { renderStage(); } catch (e) { }
    }).catch(() => { });
    return;
  }
  applyRefState(st);
}

function hairFitLine(c) {
  const ref = (typeof RT.HAIR_REF !== 'undefined') ? RT.HAIR_REF : null;
  if (!ref || !ref.img) return '<div class="hairfitline">当前发型：<b>未选择</b>（点上面的发型作为参考）</div>';
  const base = ref.baseSX || ref.sx || 1;
  const scale = base ? (ref.sx || base) / base : 1;
  const dx = Math.round((ref.x || 0) - (ref.autoX != null ? ref.autoX : 0));
  const dy = Math.round((ref.y || 0) - (ref.autoY != null ? ref.autoY : 0));
  const layerN = ref.layer != null ? ref.layer : 20;
  const top = maxPartLayer(c);
  return `<div class="hairfitline">当前发型：偏移 <b>${dx}</b> / <b>${dy}</b> px`
    + ` · 缩放 <b>×${scale.toFixed(3)}</b> · 层级 <b>${layerN}</b>/${top}`
    + ` · <span style="opacity:.7">${esc(String(ref.img).split('/').pop())}</span>`
    + (() => {
      const b = findBackHair(ref.img);
      return b ? ` · <span style="opacity:.85">后背层 ${esc(b.split('/').pop())}</span>` : ' · <span style="opacity:.55">无后背层</span>';
    })()
    + ` · <b style="color:#e3b558">仅参考-NHT模组自带发型配对</b></div>`;
}

// 正在搜索时记住光标位置，重建面板后要还原

export function hairRefBarHTML() {
  return `${hairFitLine(activeCanvas())}
      <div class="hair-refbar">
        <button class="btn btn--xs" data-act="hair-reset" title="回到自动贴合">${icon('rot')}复位</button>
        <button class="btn btn--xs${RT.HAIR_REF && RT.HAIR_REF.locked ? ' btn--on' : ''}" data-act="hair-lock" title="对齐好后锁定，防止被拖走">${icon(RT.HAIR_REF && RT.HAIR_REF.locked ? 'lock' : 'unlock')}${RT.HAIR_REF && RT.HAIR_REF.locked ? '已锁定' : '锁定'}</button>
        <button class="btn btn--xs" data-act="hair-vis" title="临时隐藏 / 显示参考图，位置不会丢">${icon(RT.HAIR_REF && RT.HAIR_REF.vis === false ? 'eyeoff' : 'eye')}${RT.HAIR_REF && RT.HAIR_REF.vis === false ? '已隐藏' : '显示'}</button>
        <button class="btn btn--xs" data-act="hair-clear">${icon('x')}关掉</button>
      </div>
      <div class="hair-refbar">
        <span class="mini-note" style="margin:0;flex:0 0 auto">图层</span>
        <input class="inp hair-z" id="hairZInput" type="number" step="1" min="0" max="150" value="${RT.HAIR_REF && RT.HAIR_REF.layer != null ? RT.HAIR_REF.layer : 20}" title="发型参考的临时图层（只影响预览，不会导出）">
        <span class="mini-note" style="margin:0 0 0 6px;flex:0 0 auto">后层</span>
        <input class="inp hair-z" id="hairBackZInput" type="number" step="1" min="0" max="150" value="${RT.HAIR_REF && RT.HAIR_REF.backLayer != null ? RT.HAIR_REF.backLayer : 0}" title="后背层的临时图层（默认 0，只影响预览，不会导出）">
        <button class="btn btn--xs" data-act="hair-down" title="往下压一层">${icon('arrdn')}下移</button>
        <button class="btn btn--xs" data-act="hair-up" title="往上提一层">${icon('arrup')}上移</button>
      </div>
      <p class="mini-note" style="margin:2px 0 8px">点一个发型只是<b>放在头上做视觉参考</b>（用来对耳朵 / 角的位置），不会变成部位、也不会导出；<b>拖动微调、滚轮缩放</b>，<b>拖动时按住 Shift 会自动对齐头部中心 / 边缘</b>，对齐后点「锁定」就不会再被拖走。图层输入框和部位共用一套刻度（数值大＝盖在上面）。</p>`;
}

/* hairstyles from a mod folder, merged into the HAIR shelf */
export function setHairs(res, label) {
  // t144：分组按「模组」而不是按种族名 —— 一个模组里的多个种族共用同一个发型组；
  // 名称优先用 HairDef 的 label（Angel Hair / Angel Hair 2），避免出现空白或只有数字的条目。
  const modKey = upperFirst(cleanTitle(res.modName || label || '模组'));
  const defLabel = new Map();
  ((res && res.hairDefs) || []).forEach(d => {
    if (!d || !d.texPath) return;
    defLabel.set(String(d.texPath).replace(/\\/g, '/').replace(/^.*?Textures\//, '').replace(/\.png$/i, '').toLowerCase(), d.label || d.defName || '');
  });
  // 北向图只作为后备层素材写入，不加入发型列表
  const add = (res.hairs || []).filter(h => EXT.has(h.key));
  if (!add.length) return 0;
  const have = new Set(RT.HAIRS.map(h => h.p));
  const byKey = new Map(RT.HAIRS.map(h => [h.p, h]));
  let n = 0;
  // 检查同目录下是否存在多个朝向同名文件（如 Front_south / Front_east / Front_north）：
  // 存在多朝向时保留朝向后缀，避免在发型选择器里显示重名或被去重误吞
  const dirBaseCount = new Map();
  add.forEach(h => {
    const segs = String(h.key || '').split('/');
    const base0 = segs.pop().replace(/\.png$/i, '');
    const stripped = base0.replace(/^Hair_?/i, '').replace(/_(north|south|east|west)$/i, '').toLowerCase();
    const k0 = segs.join('/').toLowerCase() + '|' + stripped;
    dirBaseCount.set(k0, (dirBaseCount.get(k0) || 0) + 1);
  });
  add.forEach(h => {
    const segs = String(h.key || '').split('/');
    const base = segs[segs.length - 1].replace(/\.png$/i, '');
    const dir = segs.slice(-2, -1)[0] || '';
    const strippedKey = segs.slice(0, -1).join('/').toLowerCase() + '|' + base.replace(/^Hair_?/i, '').replace(/_(north|south|east|west)$/i, '').toLowerCase();
    const multiDir = (dirBaseCount.get(strippedKey) || 0) > 1;
    let name = upperFirst(base
      .replace(/^Hair_?/i, '')
      .replace(/(_back|_mawei)$/i, '')
      .replace(multiDir ? /(?!)/ : /_(north|south|east|west)$/i, ''));
    if (!name || /^\d+$/.test(name)) name = upperFirst(dir + ' ' + base);
    const lb = defLabel.get(String(h.key).toLowerCase()) || defLabel.get(String(h.path || '').replace(/\\/g, '/').replace(/^.*?Textures\//, '').replace(/\.png$/i, '').toLowerCase()) || '';
    if (lb && !multiDir) name = lb;
    const group = displayGroupName(modKey);
    // t144：之前导入过的条目可能名字是空的（Hair / Hair2 被剥成空串），重新导入时顺手修正，
    // 不再因为“key 已存在”就跳过 —— 否则用户永远看不到可读的发型名。
    const isSideDir = hairIsSideDirName(h.key);
    const isBack = !isSideDir && (!!h.back || hairPathIsBackDir(h.key) || hairIsBackName(base));
    const ex = byKey.get(h.key);
    if (ex) { ex.n = name; ex.g = group; ex.modKey = modKey; if (isBack) ex.b = true; else if (isSideDir) ex.b = false; return; }
    if (isBack) HAIR_BACK_KEYS.add(h.key);
    if (h.mask && !EXT.has(h.mask)) {
      try {
        if (h.maskFile) EXT.set(h.mask, { url: URL.createObjectURL(h.maskFile), w: 0, h: 0 });
      } catch (e) { }
    }
    RT.HAIRS.push({ p: h.key, n: name, modKey, g: group, a: !!h.ahoge, b: isBack, m: h.mask || '' });
    have.add(h.key);
    byKey.set(h.key, RT.HAIRS[RT.HAIRS.length - 1]);
    n++;
    const dim = EXT.get(h.key) || {};
    if (h.file) artPut({ key: h.key, blob: h.file, w: dim.w | 0, h: dim.h | 0, name, cat: 'hair', modKey, group, mask: h.mask || '', ab: (EXT.get(h.key) || {}).ab || null });
    if (h.mask && h.maskFile && !EXT.has(h.mask)) { try { EXT.set(h.mask, { url: URL.createObjectURL(h.maskFile), w: 0, h: 0 }); } catch (e) { } }
    if (h.mask && h.maskFile) artPut({ key: h.mask, blob: h.maskFile, w: 256, h: 256, name: name + '_mask', cat: 'mask', modKey, group });
  });
  return n;
}

/* 发型子分类提取：优先读取显式 sub，其次解析路径里的 hair(s)/<分类>/<文件> */
export function hairSubCatOf(h) {
  if (!h) return '';
  if (typeof h === 'object' && h.sub) return String(h.sub).trim();
  const raw = typeof h === 'string' ? h : String(h.p || h.key || '');
  const clean = raw.replace(/\\/g, '/').replace(/^assets\/[^/]+\//i, '');
  const m = clean.match(/(?:^|\/)[a-z0-9_-]*hairs?\/([^/]+)\/[^/]+$/i);
  return m ? m[1].trim() : '';
}

function ensureHairImportDirs() {
  if (!S.ui) S.ui = {};
  if (!S.ui.hairImportDirs || typeof S.ui.hairImportDirs !== 'object') {
    S.ui.hairImportDirs = { mods: [], subs: {} };
  }
  if (!Array.isArray(S.ui.hairImportDirs.mods)) S.ui.hairImportDirs.mods = [];
  if (!S.ui.hairImportDirs.subs || typeof S.ui.hairImportDirs.subs !== 'object') S.ui.hairImportDirs.subs = {};
  return S.ui.hairImportDirs;
}

function recordHairImportTarget(modName, subName) {
  const dirs = ensureHairImportDirs();
  const m = safeSeg(modName);
  if (m && !dirs.mods.includes(m)) dirs.mods.push(m);
  const s = subName ? safeSeg(subName) : '';
  if (m && s) {
    if (!Array.isArray(dirs.subs[m])) dirs.subs[m] = [];
    if (!dirs.subs[m].includes(s)) dirs.subs[m].push(s);
  }
  S.ui.hairImportLast = { mod: m, sub: s };
  persist();
}

export function collectHairImportFolders() {
  const modSet = new Set();
  const subMap = new Map();
  const addMod = m => { const v = String(m || '').trim(); if (v && v !== 'HediffTab' && !/^nht-art/i.test(v)) modSet.add(v); };
  const addSub = (m, s) => {
    const mv = String(m || '').trim(), sv = String(s || '').trim();
    if (!mv) return;
    addMod(mv);
    if (!sv) return;
    if (!subMap.has(mv)) subMap.set(mv, new Set());
    subMap.get(mv).add(sv);
  };
  const dirs = ensureHairImportDirs();
  dirs.mods.forEach(addMod);
  Object.keys(dirs.subs).forEach(m => (dirs.subs[m] || []).forEach(s => addSub(m, s)));
  (RT.HAIR_DISK_FOLDERS.mods || []).forEach(addMod);
  Object.keys(RT.HAIR_DISK_FOLDERS.subs || {}).forEach(m => (RT.HAIR_DISK_FOLDERS.subs[m] || []).forEach(s => addSub(m, s)));
  (RT.DISK_ART || []).forEach(r => {
    if (!r) return;
    const m = r.modKey || r.mod || (String(r.src || '').match(/^assets\/([^/]+)\//i) || [])[1] || '';
    addMod(m);
    if (r.cat === 'hair') addSub(m, r.sub || hairSubCatOf(r.key || r.src));
  });
  (RT.HAIRS || []).forEach(h => {
    if (!h) return;
    const m = h.modKey || '';
    addMod(m);
    addSub(m, hairSubCatOf(h));
  });
  (ASSETS || []).forEach(a => { if (a && a.modKey) addMod(a.modKey); });
  const mods = [...modSet].sort((a, b) => a.localeCompare(b, 'zh'));
  const subs = {};
  subMap.forEach((set, m) => { subs[m] = [...set].sort((a, b) => a.localeCompare(b, 'zh')); });
  return { mods, subs };
}

export async function refreshHairDiskFolders() {
  if (!LOCAL_HTTP) return;
  try {
    const r = await fetch('/__assetindex?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    const files = Array.isArray(j && j.files) ? j.files : [];
    const mods = new Set();
    const subs = {};
    files.forEach(rel => {
      const segs = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean);
      if (segs.length < 2) return;
      const m = segs[0];
      if (!m || m === 'HediffTab' || /^nht-art/i.test(m)) return;
      mods.add(m);
      if (segs.length >= 4 && /^hair$/i.test(segs[1])) {
        if (!subs[m]) subs[m] = new Set();
        subs[m].add(segs[2]);
      }
    });
    RT.HAIR_DISK_FOLDERS = {
      mods: [...mods],
      subs: Object.fromEntries(Object.entries(subs).map(([k, v]) => [k, [...v]])),
    };
  } catch (e) { }
}

/* hairstyles picked straight from this computer */
export async function addHairFiles(files, target) {
  let n = 0;
  const list = (files || []).filter(f => /^image\//.test(f.type || ''));
  const isMask = f => /_(north|south|east|west)m\.[^.]+$/i.test(f.name || '');
  const masks = list.filter(isMask);
  const modName = safeSeg((target && target.mod) || customCat() || '本地发型');
  const subName = (target && target.sub && String(target.sub).trim()) ? safeSeg(String(target.sub).trim()) : '';
  recordHairImportTarget(modName, subName);

  // t148：不再过滤方向，north/south/east/west 全部导入，供手动前后层组合使用
  const frames = list.filter(f => !isMask(f));
  const usedKeys = new Set(RT.HAIRS.map(h => h.p));
  for (const f of frames) {
    const rawName = f.name.replace(/\.[^.]+$/, '');
    const dirMatch = rawName.match(/_(north|south|east|west)$/i);
    const dir = dirMatch ? dirMatch[1].toLowerCase() : '';
    const baseName = rawName.replace(/_(north|south|east|west)$/i, '');
    const name = (baseName.replace(/^.*?Hair[_-]?/i, '').replace(/^Hair_?/i, '') || rawName || 'hair') + (dir ? ' · ' + dir : '');
    const fileStem = safeSeg(rawName || name);
    const prefix = subName ? ('hair/' + subName + '/') : 'hair/';
    let key = prefix + fileStem;
    let dupIdx = 2;
    while (usedKeys.has(key) || EXT.has(key)) {
      key = prefix + fileStem + '_' + (dupIdx++);
    }
    usedKeys.add(key);

    const url = URL.createObjectURL(f);
    const dim = await new Promise(r => {
      const im = new Image();
      im.onload = () => r([im.naturalWidth, im.naturalHeight]);
      im.onerror = () => r([64, 64]);
      im.src = url;
    });
    EXT.set(key, { url, w: dim[0], h: dim[1] });
    let maskKey = '';
    const maskFile = masks.find(mf => mf.name.replace(/\.[^.]+$/, '').replace(/_(north|south|east|west)m$/i, '') === baseName);
    if (maskFile) {
      maskKey = key + '_mask';
      const murl = URL.createObjectURL(maskFile);
      EXT.set(maskKey, { url: murl, w: dim[0], h: dim[1] });
      artPut({ key: maskKey, blob: maskFile, w: dim[0], h: dim[1], name: name + '_mask', cat: 'mask', modKey: modName, group: subName });
    }
    RT.HAIRS.push({ p: key, n: name, modKey: modName, sub: subName, m: maskKey, manualMod: true });
    artPut({ key, blob: f, w: dim[0], h: dim[1], name, cat: 'hair', modKey: modName, group: subName, mask: maskKey });
    n++;
  }
  if (n) {
    // 导入后自动展开「发型 HAIR → 模组名 → 分类」方便直接勾选并点击「保存选择的素材」
    if (!S.ui.open) S.ui.open = {};
    const dispMod = displayGroupName(modName);
    S.ui.open['__hair'] = true;
    S.ui.open['__hair:' + dispMod] = true;
    if (subName) S.ui.open['__hair:' + dispMod + '|' + subName] = true;
    renderLibrary();
    toast(`已导入 ${n} 个发型到「${modName}/hair${subName ? '/' + subName : ''}」，勾选对应栏点「保存选择的素材」即可落盘`);
  }
  else toast('没有可用的图片', true);
  return n;
}

/* one hair at a time, snapped to the head, not draggable */
/* a hairstyle is only a visual reference (to place ears / horns): it never becomes a part.
   Fitting uses the hair's visible pixel box, so transparent padding in the png doesn't
   push the art off the head (that is what NHT works around with its hair clip rect). */
export async function applyHair(path, silent) {
  const c = activeCanvas();
  if (!c) return;
  if (!silent && RT.HAIR_REF && RT.HAIR_REF.img === path) {
    RT.HAIR_REF = null;
    S.hairRef = null;
    persist();
    renderStage(); renderLibrary(); toast('已关掉发型参考'); return;
  }
  // older builds pushed a real part for hair — drop those so they never get exported
  const stale = c.parts.filter(p => p.hair);
  if (stale.length) {
    c.parts = c.parts.filter(p => !p.hair);
    renderTree();
    pushHistory();
  }
  const head = c.parts.find(p => p.bid === 13) || c.parts.find(p => /head/i.test(p.id || '')) || null;
  const hb = head && head.img ? await alphaBoxAsync(head.img) : null;
  const [hdW, hdH] = head ? imgDim(head.img) : [120, 120];
  const headSX = head ? head.sx : 1, headSY = head ? head.sy : 1;
  const headW = (hb && hb.ok ? hb.w : hdW) * headSX;
  const headH = (hb && hb.ok ? hb.h : hdH) * headSY;
  const headCX = head ? head.x + ((hb && hb.ok ? (hb.x0 + hb.w / 2) : hdW / 2) - hdW / 2) * headSX : 0;
  const headCY = head ? head.y + ((hb && hb.ok ? (hb.y0 + hb.h / 2) : hdH / 2) - hdH / 2) * headSY : -300;

  // 之前在「素材-发型」里调过的位置/缩放：只在画布还没有参数时套用（否则会覆盖补丁读回来的值）
  const savedFit = (hairFits() || {})[path];
  const hasFit = c.hairFit && (c.hairFit.scale || c.hairFit.offsetX || c.hairFit.offsetY);
  if (savedFit && !hasFit && (savedFit.s != null || savedFit.dx != null || savedFit.dy != null)) {
    c.hairFit = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
    if (savedFit.s != null && Math.abs(savedFit.s) < 10) c.hairFit.scale = savedFit.s;
    if (savedFit.dx != null) c.hairFit.offsetX += (Number(savedFit.dx) || 0) / 1024;
    if (savedFit.dy != null) c.hairFit.offsetY += (Number(savedFit.dy) || 0) / 1024;
  }

  const bxRaw = EXT.get(path) || {};
  const bx = bxRaw.ab
    ? { x0: bxRaw.ab[0], y0: bxRaw.ab[1], w: bxRaw.ab[2], h: bxRaw.ab[3], iw: bxRaw.w, ih: bxRaw.h, ok: true }
    : await alphaBoxAsync(path);
  const [iw, ih] = [bx.iw || imgDim(path)[0], bx.ih || imgDim(path)[1]];
  // scale by the visible width only
  const baseSX = Math.max(0.02, (headW * 1.16) / (bx.w || iw));
  const visCX = bx.x0 + bx.w / 2, visCY = bx.y0 + bx.h / 2;
  // manual nudges the author made for this hair are remembered and re-applied
  const fit = hairFit(path);
  const sx = baseSX * fit.s;
  const keepRefVis = !!(RT.HAIR_REF && RT.HAIR_REF.vis !== false);   // 换发型时保持显示状态
  RT.HAIR_REF = {
    img: path,
    baseSX,
    fitKey: path,
    autoX: headCX - (visCX - iw / 2) * sx,
    autoY: (headCY - headH * 0.16) - (visCY - ih / 2) * sx,
    x: headCX - (visCX - iw / 2) * sx + fit.dx,
    y: (headCY - headH * 0.16) - (visCY - ih / 2) * sx + fit.dy,
    z: fit.z || ((c.parts || []).length + 4),
    vis: silent ? keepRefVis : true,   // 手动选发型：直接显示；静默恢复：沿用原状态
    needsFit: false,
    sx, sy: sx,
    locked: !!fit.lock,
    headCX, headCY, headW, headH,
    // layer uses the same scale as the parts (head + 3); fit.layer can override it
    layer: fit.layer != null ? fit.layer : ((head ? head.layer : 20) + 3),
    // 后背层层级：默认 0
    backLayer: fit.backLayer != null ? fit.backLayer : 0
  };
  // 同一张画布上换回这个发型：恢复它上次的参数
  try {
    const cA = activeCanvas();
    const memo = cA && cA.hairRefs && cA.hairRefs[path];
    if (memo && memo.img === path) {
      applyRefState(memo);
      RT.HAIR_REF.needsFit = false;
      if (!silent) RT.HAIR_REF.vis = true;     // 手动点选：一定要看得见
    }
  } catch (e) { }
  // remember it in the project so a refresh brings the reference back
  S.hairRef = { img: path };
  persist();
  renderStage(); renderLibrary(); refreshHairPaneIfActive();
  if (silent) return;
  const precise = !!(bxRaw.ab || (bx && bx.ok));
  toast('发型参考：' + path.split('/').pop() + (precise ? '（可拖动微调，滚轮缩放）' : '（可拖动微调，滚轮缩放；重导一次会更准）'));
}

/* show / hide the reference without losing the alignment */
export function toggleHairVis() {
  if (!RT.HAIR_REF) return;
  const show = !(RT.HAIR_REF.vis !== false);
  if (!show) {
    RT.HAIR_REF.vis = false;
    saveRefForCanvas();
    renderStage(); renderLibrary();
    toast('发型参考已隐藏（仅这张画布）');
    return;
  }
  if (RT.HAIR_REF.needsFit) {
    const key = RT.HAIR_REF.img;
    Promise.resolve(applyHair(key, true)).then(() => {
      if (!RT.HAIR_REF) return;
      RT.HAIR_REF.vis = true;
      RT.HAIR_REF.needsFit = false;
      saveRefForCanvas();
      renderStage(); renderLibrary();
    }).catch(() => { });
    return;
  }
  RT.HAIR_REF.vis = true;
  saveRefForCanvas();
  renderStage(); renderLibrary();
  toast('发型参考已显示（仅这张画布）');
}

/* layer of the reference: same scale as the parts (head + 3 by default) */
export function setHairZ(delta) {
  if (!RT.HAIR_REF) return;
  applyHairZ((RT.HAIR_REF.layer != null ? RT.HAIR_REF.layer : 20) + delta);
}

function applyHairZ(layer) {
  if (!RT.HAIR_REF) return null;
  const z = Math.max(0, Math.min(150, Math.round(Number(layer)) || 0));
  RT.HAIR_REF.layer = z;
  const fit = hairFit(RT.HAIR_REF.fitKey);
  fit.layer = z;
  saveHairFit(RT.HAIR_REF.fitKey, fit);
  const inp = $('#hairZInput');
  if (inp) inp.value = z;
  renderStage();
  saveRefForCanvas();
  return z;
}

function applyHairBackZ(layer) {
  if (!RT.HAIR_REF) return null;
  const z = Math.max(0, Math.min(150, Math.round(Number(layer)) || 0));
  RT.HAIR_REF.backLayer = z;
  const fit = hairFit(RT.HAIR_REF.fitKey);
  fit.backLayer = z;
  saveHairFit(RT.HAIR_REF.fitKey, fit);
  const inp = $('#hairBackZInput');
  if (inp) inp.value = z;
  renderStage();
  saveRefForCanvas();
  return z;
}

export function setHairBackZFromInput(v) {
  if (!RT.HAIR_REF) return;
  const z = applyHairBackZ(v);
  if (z != null) toast('后背层图层：' + z + '（只影响预览）');
}

/* typed layer number */
export function setHairZFromInput(v) {
  if (!RT.HAIR_REF) return;
  const z = applyHairZ(v);
  if (z != null) toast('发型参考图层：' + z + '（部位同刻度：数值越大越靠上）');
}

export function clearHairRef() {
  RT.HAIR_REF = null;
  S.hairRef = null;
  persist();
  renderStage(); renderLibrary();
}

/* per-hair manual fit (dx / dy / scale), kept in localStorage */
export const HAIR_FIT_KEY = 'nht.hairfit.v1';

export function hairFits() {
  if (RT.HAIR_FITS) return RT.HAIR_FITS;
  try { RT.HAIR_FITS = JSON.parse(localStorage.getItem(HAIR_FIT_KEY) || '{}') || {}; } catch (e) { RT.HAIR_FITS = {}; }
  return RT.HAIR_FITS;
}

function hairFit(path) {
  const f = hairFits()[path];
  return {
    s: f && f.s ? f.s : 1, dx: f && f.dx ? f.dx : 0, dy: f && f.dy ? f.dy : 0,
    lock: !!(f && f.lock), z: f && f.z ? f.z : 0, layer: f && f.layer != null ? f.layer : null,
    vis: !(f && f.vis === false)
  };
}

function saveHairFit(path, fit) {
  const all = hairFits();
  all[path] = fit;
  RT.HAIR_FITS = all;
  try { localStorage.setItem(HAIR_FIT_KEY, JSON.stringify(all)); } catch (e) { }
}

function hairLocked() {
  return !!(RT.HAIR_REF && RT.HAIR_REF.locked);
}

/* align once, then lock it so nothing moves it by accident */
export function toggleHairLock() {
  if (!RT.HAIR_REF) return;
  const fit = hairFit(RT.HAIR_REF.fitKey);
  fit.lock = !fit.lock;
  saveHairFit(RT.HAIR_REF.fitKey, fit);
  RT.HAIR_REF.locked = fit.lock;
  renderStage(); renderLibrary();
  toast(fit.lock ? '发型参考已锁定，拖不动了' : '发型参考已解锁，可以继续调整');
  saveRefForCanvas();
}

/* nudge the reference: drag to move, wheel to scale (remembered per hairstyle) */
export function hairFitTarget(c) {
  // t16：拖动/滚轮一律改「游戏实际生效」的 hairFit（HF 三元组，画布单位）。
  // 非 HAR 种族不再写 vanillaFit：游戏只在 vanillaHairUseEditor 打开时才读它，默认是死路。
  if (!c.hairFit || typeof c.hairFit !== 'object') c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 };
  return { obj: c.hairFit };
}

export function syncHairFitLive(c) {
  if (!c) return;
  const t = hairFitTarget(c);
  const pane = document.getElementById('paneHair');
  if (!pane) return;
  // t16：HF 输入框在非 HAR 面板里也会出现（同一 data-f），所以按集合更新，别只改第一个
  const set = (sel, v) => {
    pane.querySelectorAll(sel).forEach(inp => {
      if (inp && document.activeElement !== inp) inp.value = v;
    });
  };
  set('[data-f="c.hfs"]', (Number(t.obj.scale) || 0.78).toFixed(3));
  set('[data-f="c.hfx"]', (Number(t.obj.offsetX) || 0).toFixed(3));
  set('[data-f="c.hfy"]', (Number(t.obj.offsetY) || -0.21).toFixed(3));
  try { syncHairNums(c); } catch (e) { }
}

export function hairMaskOf(path) {
  if (!path) return '';
  const h = (RT.HAIRS || []).find(x => x.p === path);
  return (h && h.m) ? h.m : '';
}

export function nudgeHair(dx, dy, ds) {
  if (!RT.HAIR_REF) return;
  if (hairLocked()) { toast('参考图已锁定，先点「解锁」再调'); return; }
  const base = RT.HAIR_REF.baseSX || RT.HAIR_REF.sx;
  const oldSX = RT.HAIR_REF.sx || base;
  if (ds) RT.HAIR_REF.sx = Math.max(0.2, Math.min(4, oldSX * (1 + ds)));
  RT.HAIR_REF.sy = RT.HAIR_REF.sx;
  if (ds && oldSX > 0) {
    const c = activeCanvas();
    const t = hairFitTarget(c);
    t.obj.scale = clamp((Number(t.obj.scale) || 0.78) * (RT.HAIR_REF.sx / oldSX), 0.05, 3);   // t18：与 ValidHarValues 同口径
    syncHairFitLive(c);
  }
  RT.HAIR_REF.x += dx || 0;
  RT.HAIR_REF.y += dy || 0;
  saveRefForCanvas();
  renderStage();
  renderLibrary();
}

export function resetHairFit() {
  if (!RT.HAIR_REF) return;
  const c = activeCanvas();
  if (c) delete c.hairRef;             // 只重置这张画布的参考位置
  applyHair(RT.HAIR_REF.img, true);
  if (c) c.hairRef = null;
  renderStage(); renderLibrary(); saveRefForCanvas();
  toast('已复位（仅这张画布）');
}

/* ====== HAR 头发（独立分栏） ====== */
/* 非 HAR 发型种族（原版 HairDef）：上色/坐标/跟随偏移统一由模组设置控制 */
export function isVanillaHairRace(c) {
  return !!(c && c.kind === 'race' && c.race && !harHairOf(c));
}

export function lockVanillaHairControls(c, pane) {
  if (!pane || !isVanillaHairRace(c)) return;
  try {
    ['hairfit-toggle', 'hairfit-useoff', 'hair-follow'].forEach(act => {
      const btn = pane.querySelector('[data-act="' + act + '"]');
      if (!btn) return;
      const row = btn.closest('.swrow') || btn.closest('.field');
      if (row) row.style.display = 'none';
    });
    const sec = pane.querySelector('.sec');
    if (sec && !sec.querySelector('.vanillahairlock')) {
      const p = document.createElement('p');
      p.className = 'mini-note warnline vanillahairlock';
      p.textContent = '非 HAR 发型种族：是否上色、跟随偏移由模组设置「非 HAR 发型按发色重绘」统一控制；'
        + '下面的坐标就是游戏实际生效的 HairFitDef 值（<scale>/<offsetX>/<offsetY>），与游戏一致。';
      const rows = sec.querySelector('.swrow');
      if (rows) sec.insertBefore(p, rows); else sec.appendChild(p);

      // t16：非 HAR 面板显示/编辑「游戏实际生效」的 hairFit 三元组（导出成 <scale/offsetX/offsetY>）。
      // 以前这里绑的是 vanillaFit（导出成 <vanilla*>），而游戏默认不读那组，所以改了没反应。
      pane.querySelectorAll('.haronly').forEach(x => { x.style.display = 'none'; });
      const hf = c.hairFit || (c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 });
      const box = document.createElement('div');
      box.className = 'field vfitbox';
      box.style.marginTop = '6px';
      box.innerHTML = '<label>非 HAR 坐标（游戏实际生效）</label><div class="ctl num3">'
        // t18：min/max 与 HairTuning.ValidHarValues 同口径（scale 0.05–3、偏移 ±2），
        // 否则面板能输入 0.02，导入游戏后会被校验判为非法直接丢弃。
        + '<input class="inp" type="number" step="0.001" min="0.05" max="3" data-f="c.hfs" value="' + (Number(hf.scale) || 0.78).toFixed(3) + '" title="缩放（画布单位，0.05–3，与游戏一致）">'
        + '<input class="inp" type="number" step="0.001" min="-2" max="2" data-f="c.hfx" value="' + (Number(hf.offsetX) || 0).toFixed(3) + '" title="左右偏移（画布单位，±2）">'
        + '<input class="inp" type="number" step="0.001" min="-2" max="2" data-f="c.hfy" value="' + (Number(hf.offsetY) || -0.21).toFixed(3) + '" title="上下偏移（画布单位，±2）">'
        + '</div>';
      sec.insertBefore(box, p.nextSibling);
    }
  } catch (e) { }
}

export function hairTintPartsInfo(c) {
  if (!c) return '';
  const n = (c.parts || []).filter(p => p && p.hairTint && !p.raceOff).length;
  if (!n) return '当前画布没有开启「跟随发色」的部位';
  return c.hairTintPartsSync !== false
    ? `有 ${n} 个部位跟随发色：预览按发色染色`
    : `有 ${n} 个部位跟随发色：预览用原贴图`;
}

export function hairFlagsHTML(c) {
  const main = c && (c.hairPreviewImg || (S.hairRef && S.hairRef.img));
  if (!main) return '<span class="hair-flags is-empty">无预览</span>';
  const hb = !!findBackHair(main);
  const ha = !!ahogeKeyOf(main);
  if (!hb && !ha) return '<span class="hair-flags is-empty">无附加层</span>';
  const bOn = c.hairBackShow !== false, aOn = c.hairAhogeShow !== false;
  return `<span class="hair-flags">${hb ? `<button type="button" class="hf hf--b${bOn ? '' : ' is-off'}" data-act="hair-back-toggle" title="显示 / 隐藏后脑层">B</button>` : ''}${ha ? `<button type="button" class="hf hf--d${aOn ? '' : ' is-off'}" data-act="hair-ahoge-toggle" title="显示 / 隐藏呆毛">D</button>` : ''}</span>`;
}

/* 默认开色彩（发型单独关色）：内置种族默认开启，用户可逐画布覆盖 */
const HAIR_COLOR_MODE_BUILTIN = new Set(['Alien_Unicorn', 'MNRace', 'Monolyn']);

export function hairColorModeDefaultOn(c) {
  try {
    const keys = []
      .concat((c && c.hairRaceKeys) || [], (c && c.race && (c.race.defName || c.race.name)) || [],
              (c && c.xenotype) || '', (c && c.doll) || '');
    return keys.some(k => HAIR_COLOR_MODE_BUILTIN.has(String(k || '')));
  } catch (e) { return false; }
}

export function hairColorModeOn(c) {
  const v = c && c.hairColorMode;
  return v === undefined ? hairColorModeDefaultOn(c) : !!v;
}

export function hairSetId() {
  return 'hs_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

export function hairSetsOf(c) {
  if (!c) return [];
  if (!Array.isArray(c.hairSets)) c.hairSets = [];
  return c.hairSets;
}

export function hairSetBy(c, id) {
  return (hairSetsOf(c) || []).find(s => s && s.id === id) || null;
}

export function activeHairSet(c) {
  if (c && c.hairSetPreview === false) return null;   // t162：取消预览 → 画布不显示任何头发
  const sets = hairSetsOf(c);
  let s = sets.find(x => x.id === c.hairSetActive);
  if (!s && sets.length) { s = sets[0]; c.hairSetActive = s.id; }
  return s || null;
}

export function hairSetEffFit(c, s) {
  const hf = (c && c.hairFit) || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
  const baseScale = Number.isFinite(+hf.scale) && +hf.scale > 0 ? +hf.scale : 0.78;
  const baseX = Number.isFinite(+hf.offsetX) ? +hf.offsetX : 0;
  const baseY = Number.isFinite(+hf.offsetY) ? +hf.offsetY : -0.21;
  if (!s || !s.customFit) return { scale: baseScale, offsetX: baseX, offsetY: baseY };
  const sc = Number.isFinite(+s.scale) && +s.scale > 0 ? +s.scale : 1;
  const ox = Number.isFinite(+s.offsetX) ? +s.offsetX : 0;
  const oy = Number.isFinite(+s.offsetY) ? +s.offsetY : 0;
  return { scale: baseScale * sc, offsetX: baseX + ox, offsetY: baseY + oy };
}

export function syncHairSetFitLive(c, s) {
  if (!c) return;
  const list = s ? [s] : hairSetsOf(c).filter(x => x && x.customFit);
  if (!list.length) return;
  const panes = [document.getElementById('paneHair'), document.getElementById('paneInspect')].filter(Boolean);
  if (!panes.length) return;
  list.forEach(item => {
    if (!item || !item.id) return;
    const sc = Number.isFinite(+item.scale) && +item.scale > 0 ? +item.scale : 1;
    const ox = Number.isFinite(+item.offsetX) ? +item.offsetX : 0;
    const oy = Number.isFinite(+item.offsetY) ? +item.offsetY : 0;
    const eff = hairSetEffFit(c, item);
    const sid = String(item.id);
    const setVal = (f, v) => {
      panes.forEach(pane => {
        pane.querySelectorAll(`[data-f="${f}"]`).forEach(inp => {
          if (inp && inp.dataset.s === sid && document.activeElement !== inp) inp.value = v;
        });
      });
    };
    setVal('hs.s', sc.toFixed(3));
    setVal('hs.x', ox.toFixed(3));
    setVal('hs.y', oy.toFixed(3));
    panes.forEach(pane => {
      pane.querySelectorAll('[data-role="hs-eff"]').forEach(el => {
        if (el && el.dataset.s === sid) {
          el.textContent = `生效 ${eff.scale.toFixed(3)} / ${eff.offsetX.toFixed(3)} / ${eff.offsetY.toFixed(3)}`;
        }
      });
    });
  });
}

function hairSetRowsHTML(c, s) {
  const a = (s.layers || []).filter(l => l && l.p);
  if (!a.length) return '<p class="mini-note" style="margin:2px 0">这张卡还没有层。</p>';
  return a.map((l, i) => {
    const back = l.role === 'back';
    return `<div class="swrow" style="margin-top:4px;align-items:center;gap:5px">
      <span class="tagx" style="flex:0 0 30px;text-align:center;color:${back ? '#8fb7d9' : '#e2a13c'}">${back ? '后' : '前'}</span>
      <div style="min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(l.p)}">${esc(String(l.p).split('/').pop())}</div>
      <button class="btn btn--sm" data-act="hair-layer-role" data-s="${esc(s.id)}" data-i="${i}" title="切换前层/后层">${back ? '改前' : '改后'}</button>
      <button class="btn btn--sm" data-act="hair-layer-move" data-s="${esc(s.id)}" data-i="${i}" data-d="-1" title="上移" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn btn--sm" data-act="hair-layer-move" data-s="${esc(s.id)}" data-i="${i}" data-d="1" title="下移" ${i === a.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="btn btn--sm" data-act="hair-layer-del" data-s="${esc(s.id)}" data-i="${i}" title="删除该层">✕</button>
    </div>`;
  }).join('');
}

export function hairLayersHTML(c) {
  const sets = hairSetsOf(c);
  if (!sets.length) return '<p class="mini-note" style="margin:0">还没有发型组合。点下方「新建组合」创建一张卡，再往卡里加前/后层。</p>';
  const previewOff = c.hairSetPreview === false;   // t162：取消预览后按钮回到「预览」，卡片仍高亮
  return sets.map((s, si) => {
    const sel = c.hairSetActive === s.id;
    const on = !previewOff && sel;
    const n = (s.layers || []).filter(l => l && l.p).length;
    return `<div class="hset" data-s="${esc(s.id)}" style="border:1px solid ${sel ? '#e2a13c' : '#ffffff22'};border-radius:8px;padding:7px;margin-top:7px;background:${sel ? '#e2a13c0f' : '#00000018'}">
      <div style="display:flex;align-items:center;gap:5px">
        <button class="btn btn--sm${on ? ' btn--on' : ''}" data-act="hair-set-active" data-s="${esc(s.id)}" title="${sel && !on ? '再点一次恢复这张卡的预览' : '把这张卡设为本画布的预览组合（再点取消）'}">${on ? '预览中' : '预览'}</button>
        <b style="flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(s.name)}">${esc(s.name)}</b>
        <span class="tagx">${n} 层</span>
        <button class="btn btn--sm" data-act="hair-set-rename" data-s="${esc(s.id)}" title="重命名">✎</button>
        <button class="btn btn--sm" data-act="hair-set-dup" data-s="${esc(s.id)}" title="复制这张卡">⎘</button>
        <button class="btn btn--sm" data-act="hair-set-del" data-s="${esc(s.id)}" title="删除这张卡">✕</button>
      </div>
      <div class="mini-note" style="margin:5px 0 2px;display:flex;flex-wrap:wrap;gap:4px;align-items:center">
        ${s.of === 'fixed'
          ? `<span>适用：<b style="color:#6ad1a6">固定(画布)</b></span>
        <span style="color:#8fd9b6">跟随画布保存，不匹配游戏发型</span>`
          : `<span>适用：<b>${s.of === 'addon' ? 'Addon' : 'HairDef'}</b></span>
        <span style="color:#e3b558">${s.key ? esc(s.key) : '任意发型'}</span>
        <button class="btn btn--sm" data-act="hair-set-key" data-s="${esc(s.id)}">设置</button>`}
        <button class="btn btn--sm" data-act="hair-set-of" data-s="${esc(s.id)}" title="切换适用模式：HairDef / Addon / 固定(画布)">切类型</button>
        <button class="btn btn--sm${s.nativeFront ? ' btn--on' : ''}" data-act="hair-set-native" data-s="${esc(s.id)}" title="开启后保留游戏原生正面头发，只画后层；关闭则屏蔽游戏原生头发，由本卡前层接管">原生${s.nativeFront ? '保留' : '已屏蔽'}</button>
        <button class="btn btn--sm${s.customFit ? ' btn--on' : ''}" data-act="hair-set-customfit" data-s="${esc(s.id)}" title="开启后本卡独立调整缩放与偏移（拖动/滚轮仅改本卡）；关闭则跟随全局发型参数">${s.customFit ? '单独参数' : '跟随全局'}</button>
      </div>
      ${s.customFit ? (() => {
        const sc = Number.isFinite(+s.scale) && +s.scale > 0 ? +s.scale : 1;
        const ox = Number.isFinite(+s.offsetX) ? +s.offsetX : 0;
        const oy = Number.isFinite(+s.offsetY) ? +s.offsetY : 0;
        const eff = hairSetEffFit(c, s);
        return `<div style="margin:5px 0 3px;padding:5px 6px;border-radius:6px;background:#ffffff09;border:1px solid #ffffff16">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
            <span class="mini-note" style="margin:0;color:#e3b558">本卡参数（相对全局）</span>
            <span class="mini-note" data-role="hs-eff" data-s="${esc(s.id)}" style="margin:0 0 0 auto;opacity:.85">生效 ${eff.scale.toFixed(3)} / ${eff.offsetX.toFixed(3)} / ${eff.offsetY.toFixed(3)}</span>
            <button class="btn btn--sm" data-act="hair-set-fit-reset" data-s="${esc(s.id)}" title="恢复为 1.000 / 0.000 / 0.000（回到全局基准）">重置</button>
          </div>
          <div class="ctl num3">
            <input class="inp" type="number" data-f="hs.s" data-s="${esc(s.id)}" value="${sc.toFixed(3)}" step="0.001" min="0.05" max="5" title="本卡缩放倍率（1.000 = 跟随全局，拖动/滚轮仅改本卡）">
            <input class="inp" type="number" data-f="hs.x" data-s="${esc(s.id)}" value="${ox.toFixed(3)}" step="0.001" min="-2" max="2" title="本卡左右偏移增量（0.000 = 跟随全局）">
            <input class="inp" type="number" data-f="hs.y" data-s="${esc(s.id)}" value="${oy.toFixed(3)}" step="0.001" min="-2" max="2" title="本卡上下偏移增量（0.000 = 跟随全局）">
          </div>
        </div>`;
      })() : ''}
      ${hairSetRowsHTML(c, s)}
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:5px">
        <button class="btn btn--sm" data-act="hair-layer-add" data-s="${esc(s.id)}" title="从发型库选择贴图加入本卡">＋ 添加层</button>
        <button class="btn btn--sm" data-act="hair-layer-import" data-s="${esc(s.id)}" title="直接从本机选择图片，自动存入 Textures/${esc(hairCustomFolderOf(c))}/">＋ 导入图片</button>
        <button class="btn btn--sm" data-act="hair-layer-clear" data-s="${esc(s.id)}" title="只清空这张卡">清空卡</button>
      </div>
    </div>`;
  }).join('');
}

/* 多层发型：按命名规律找同款的后背层贴图（只用于编辑器预览） */
const BACK_HAIR_CACHE = new Map();

let BACK_IDX = null, BACK_IDX_N = -1;

/* 从种族 XML 自动学到的“后层目录”（layerOffset < 0） */
export const HAIR_BACK_DIRS = new Set();

const HAIR_BACK_KEYS = new Set();

export function hairIsSideDirName(name) {
  const stem = String(name || '').replace(/\\/g, '/').split('/').pop().replace(/\.(?:png|webp|jpe?g|gif|dds)$/i, '');
  if (!stem) return false;
  // 名称带 east / west 朝向词的图片为侧视图，绝不能识别为后脑层发型（同时避免误伤 Beast/Feast/Eastern/Western 等普通词）
  return /(?:^|[^a-zA-Z])(?:east|west)m?(?:[^a-zA-Z]|$)/i.test(stem)
    || /(?:^|[a-z0-9]|[^a-zA-Z])(?:East|West)m?(?=[A-Z]|[^a-zA-Z]|$)/.test(stem);
}

function hairDirScore(p) {
  const stem = String(p || '').replace(/\\/g, '/').split('/').pop().replace(/\.(?:png|webp|jpe?g|gif|dds)$/i, '');
  if (/_south$/i.test(stem)) return 2;
  if (/_north$/i.test(stem)) return 0;
  return 1;
}

export function hairPathIsBackDir(k) {
  const s = String(k || '').toLowerCase();
  if (!s || hairIsSideDirName(k)) return false;
  // Mincho 这类：后脑层文件夹直接叫 Lower / Lower_north
  if (/[\/_-]lower([\/_-]|$)/i.test(s)) return true;
  for (const d of HAIR_BACK_DIRS) if (s.startsWith(d)) return true;
  return false;
}

export function hairNormBase(name) {
  return String(name || '')
    .replace(/\.png$/i, '')
    .replace(/_(north|south|east|west)$/i, '')
    // Yuran 这类：后脑层是「数值前面加 A」（YR_hairA5 / YR_hairA），归一后要和前层 YR_hair5 同名
    .replace(/(hair)[_-]?a(?=\d*$)/i, '$1')
    // Koelime 这类：后层文件名是 Koelime_BackHair（BackHair = 前层 Hair 的后层）
    .replace(/(^|[_-])back(?=[_-]?hair)/i, '$1')
    // Milira Imperium 这类：MiliraHairBGAmy ↔ MiliraHairAmy（BG/Back 紧跟 Hair 后、角色名前）
    .replace(/(hair)[_-]?(?:bg|back)(?=[A-Z]|[_-])/i, '$1')
    // Monolyn 这类：HairF / HairB + 编号（HairF1 / HairB1）→ 都归一成 Hair + 编号
    .replace(/(hair)[_-]?[fb](?=\d*$)/i, '$1')
    // 注意：必须用可选分隔符 [_-]? 一次性剥离，避免先剥 Back/BG 留下尾随下划线导致 _back_south / _bg_south 无法配对
    .replace(/[_-]?BackGround(?=\d*$)/i, '')
    .replace(/[_-]?BG(?=\d*$)/i, '')
    .replace(/[_-]?Back(?=\d*$)/i, '')
    .replace(/[_-]b(?=\d*$)/i, '');
}

export function hairIsBackName(name) {
  if (hairIsSideDirName(name)) return false;
  const n = String(name || '').replace(/\.png$/i, '').replace(/_(north|south)$/i, '');
  if (/back/i.test(n) || /(?:^|[_-]|hair)bg(?=[A-Z0-9_-]|$)/i.test(n) || /bg\d*$/i.test(n)) return true;
  if (/^lower(\d|_|$)/i.test(n)) return true;          // Mincho: Lower0 / Lower_north0
  if (/_b\d*$/i.test(n)) return true;                 // hair1_b
  if (/\d+b$/i.test(n)) return true;                  // hair1b
  if (/hair[_-]?b\d*$/i.test(n)) return true;         // Monolyn / Maru: HairB / MRHairB10
  if (/(^|[_-])hair[_-]?a\d*$/i.test(n)) return true; // Yuran: InHair/YR_hairA5（数值前加 A = 后脑层）
  return false;
}

let _hairBackIdx = null, _hairBackIdxKey = '';

export function hairBackIndex() {
  const key = RT.HAIRS.length + '|' + EXT.size;
  if (_hairBackIdx && _hairBackIdxKey === key) return _hairBackIdx;
  // 素材是异步载入的（大文件夹 + localStorage 两波）；按数量失效
  const idx = new Map();
  const all = new Set(RT.HAIRS.map(h => h.p));
  EXT.forEach((v, k) => all.add(k));
  const hairKeys = new Set(RT.HAIRS.map(h => h.p));
  all.forEach(k => {
    const name = k.split('/').pop();
    if (!/hair/i.test(name) && !hairKeys.has(k)) return;
    if (hairIsSideDirName(name)) return;
    const base = hairNormBase(name);
    if (!base || !/\d*$/.test(base)) return;
    const rec = idx.get(base) || { front: null, back: null, backs: [], fronts: [] };
    if (hairIsBackName(name) || hairPathIsBackDir(k) || HAIR_BACK_KEYS.has(k)) {
      if (!rec.back) rec.back = k;
      rec.backs.push(k);
    } else {
      if (!rec.front) rec.front = k;
      rec.fronts.push(k);
    }
    idx.set(base, rec);
  });
  _hairBackIdx = idx; _hairBackIdxKey = key;
  return idx;
}

function hairKeyExists(k) {
  return EXT.has(k) || RT.HAIRS.some(h => h.p === k);
}

export function hairIsSideName(name) {
  const n = String(name || '').replace(/\.png$/i, '').replace(/_(north|south|east|west)$/i, '');
  if (/(^|[_-])hair[_-]?a\d*$/i.test(n)) return false;       // A = 后脑层
  return /(^|[_-])hair[_-]?b\d*$/i.test(n);                  // B = 侧层（Yuran SideHair）
}

const _HAIR_PATH_ROOTS = new Set(['things', 'pawn', 'pawns', 'races', 'race', 'custom', 'textures', 'assets', 'hairs', 'hair', 'addon', 'addons', 'humanlike']);

function hairSameModOk(keyA, keyB) {
  const ea = EXT.get(keyA), eb = EXT.get(keyB);
  const ma = String((ea && (ea.modKey || ea.group)) || '').trim().toLowerCase();
  const mb = String((eb && (eb.modKey || eb.group)) || '').trim().toLowerCase();
  if (ma && mb) return ma === mb;
  const pa = String(keyA || '').split('/').slice(0, -1).map(s => s.toLowerCase());
  const pb = String(keyB || '').split('/').slice(0, -1).map(s => s.toLowerCase());
  let n = 0;
  while (n < pa.length && n < pb.length && pa[n] === pb[n]) {
    if (!_HAIR_PATH_ROOTS.has(pa[n])) return true;
    n++;
  }
  const ta = _hairTokens(keyA), tb = _hairTokens(keyB);
  for (const t of ta) {
    if (!_HAIR_PATH_ROOTS.has(t) && tb.has(t)) return true;
  }
  return false;
}

export function findSideHair(key) {
  if (!key) return null;
  const name = String(key).split('/').pop();
  if (hairIsSideDirName(name) || hairIsSideName(name) || hairIsBackName(name)) return null;
  const base = hairNormBase(name);
  const rec = hairBackIndex().get(base);
  if (!rec || !rec.backs || !rec.backs.length) return null;
  const cands = rec.backs.filter(k => k !== key && !hairIsSideDirName(k) && hairIsSideName(String(k).split('/').pop()) && hairSameModOk(key, k));
  if (!cands.length) return null;
  const parts = String(key).split('/');
  const keyTokens = _hairTokens(key);
  let best = null, bestScore = -1;
  for (const k of cands) {
    const op = String(k).split('/');
    let n = 0;
    while (n < parts.length - 1 && n < op.length - 1 && parts[n] === op[n]) n++;
    const ct = _hairTokens(k);
    let shared = 0;
    keyTokens.forEach(t => { if (!_HAIR_PATH_ROOTS.has(t) && ct.has(t)) shared++; });
    const score = shared * 1000 + n * 10 + hairDirScore(k);
    if (score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

export function findBackHair(key) {
  if (!key) return null;
  const name = String(key).split('/').pop();
  if (hairIsSideDirName(name) || hairIsBackName(name)) return null;
  const baseKey = hairNormBase(name);
  // Mincho / 分层命名：先直接试 UpperN → LowerN，避免每次重建全量索引
  {
    let direct = String(key).replace(/_(north|south|east|west)m?$/i, '');
    direct = direct.replace(/\/(UpperMore|Upper)\//i, '/Lower/');
    direct = direct.replace(/\/(UpperMore|Upper)(\d+)(\.png)?$/i, '/Lower$2$3');
    // 只接受「换了层」的直通：Yuran 去掉方向后缀后还是同一张前层图，不能当后层
    if (direct !== key && !hairIsSideDirName(direct) && hairKeyExists(direct)
        && hairNormBase(String(direct).split('/').pop()) !== hairNormBase(name)) return direct;
  }
  const idx = hairBackIndex();
  // 同名后层候选：直接查表，不能每个发型都遍历整个索引
  const rec0 = idx.get(baseKey);
  const cands = [];
  if (rec0) (rec0.backs && rec0.backs.length ? rec0.backs : (rec0.back ? [rec0.back] : []))
    .filter(k => k !== key && !hairIsSideDirName(k) && hairSameModOk(key, k))
    .slice().sort((a, b) => (hairIsSideName(String(a).split('/').pop()) ? 1 : 0) - (hairIsSideName(String(b).split('/').pop()) ? 1 : 0))
    .forEach(x => cands.push(x));
  if (!cands.length) {
    // Mincho / 分层命名：Upper0 → Lower0，UpperMore0 → Lower0
    let direct = String(key).replace(/_(north|south|east|west)m?$/i, '');
    direct = direct.replace(/\/(UpperMore|Upper)\//i, '/Lower/');
    direct = direct.replace(/\/(UpperMore|Upper)(\d+)$/i, '/Lower$2');
    if (direct !== key && !hairIsSideDirName(direct) && hairKeyExists(direct)
        && hairNormBase(String(direct).split('/').pop()) !== hairNormBase(name)) return direct;
    return null;
  }
  const parts = String(key).split('/');
  const common = (other) => {
    const op = String(other).split('/');
    let n = 0;
    while (n < parts.length - 1 && n < op.length - 1 && parts[n] === op[n]) n++;
    return n;
  };
  let best = null, bestScore = -1e9;
  const keyTokens = _hairTokens(key);
  cands.forEach(c => {
    const len = common(c);
    const ct = _hairTokens(c);
    let shared = 0;
    keyTokens.forEach(t => { if (ct.has(t)) shared++; });
    // 同模组/同名前缀优先，其次目录重合长度，同级优先非侧层与 _south（避免 _north 盖过 _south）
    const sidePenalty = hairIsSideName(String(c).split('/').pop()) ? -5 : 0;
    const score = shared * 1000 + len * 10 + sidePenalty + hairDirScore(c);
    if (score > bestScore) { bestScore = score; best = c; }
  });
  return best;
}

/* 呆毛配对：按编号（hair3 ↔ Ahoge3），没有编号就用 Ahoge */
let _ahogeMap = null, _ahogeMapKey = '';

const _HAIR_GENERIC = new Set(['hair', 'ahoge', 'pawn', 'bodyaddon', 'special', 'large', 'medium', 'small', 'humanlike', 'south', 'north', 'east', 'west', 'assets', 'textures', 'addon', 'head', 'body', 'style', 'null']);

function _hairTokens(p) {
  const out = new Set();
  String(p || '').replace(/\.png$/i, '').split('/').forEach(seg => {
    seg.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).forEach(t => {
      t = t.toLowerCase();
      if (t.length >= 3 && !/^\d+$/.test(t) && !_HAIR_GENERIC.has(t)) out.add(t);
    });
  });
  return out;
}

function ahogeMap() {
  const key = RT.HAIRS.length + '|' + EXT.size;
  if (_ahogeMap && _ahogeMapKey === key) return _ahogeMap;
  const list = [];
  const all = new Set(RT.HAIRS.map(h => h.p));
  EXT.forEach((v, k) => all.add(k));
  all.forEach(k => {
    const n = k.split('/').pop();
    if (!/ahoge/i.test(n)) return;
    // 只取朝向正面的呆毛；north/east/west 在正面画布上不可见
    if (/_(north|east|west)m?$/i.test(n)) return;
    const nn = n.replace(/_(north|south|east|west)m?$/i, '');
    const m = (nn.match(/(\d+)$/) || [])[1] || '';
    list.push({ k, num: m, tokens: _hairTokens(k) });
  });
  _ahogeMap = { list }; _ahogeMapKey = key;
  return _ahogeMap;
}

export function ahogeKeyOf(key) {
  if (!key) return null;
  const base = String(key).replace(/_(north|south|east|west)m?$/i, '');
  const name0 = String(base).split('/').pop();
  if (/upper_?more/i.test(name0)) return null;
  const nums = base.match(/\d+/g) || [];
  const num = nums.length ? nums[nums.length - 1] : '';
  const tokens = _hairTokens(base);
  if (!tokens.size) return null;
  let best = null, bestScore = -1;
  ahogeMap().list.forEach(c => {
    let shared = 0;
    tokens.forEach(t => { if (c.tokens.has(t)) shared++; });
    if (!shared) return;
    if (num && c.num && c.num !== num) return;
    let score = shared * 10;
    if (num && c.num === num) score += 30;
    if (!c.num) score += 1;
    if (score > bestScore) { bestScore = score; best = c.k; }
  });
  return best;
}

export function backHairOf(c) {
  if (!c) return null;
  const main = c.hairPreviewImg || (S.hairRef && S.hairRef.img) || null;
  if (!main || c.hairBackShow === false) return null;
  const saved = (c.hairBackImg && !hairIsSideDirName(c.hairBackImg)) ? c.hairBackImg : null;
  return saved || findBackHair(main);
}

export function sideHairOf(c) {
  if (!c) return null;
  const main = c.hairPreviewImg || (S.hairRef && S.hairRef.img) || null;
  if (!main || c.hairSideShow === false) return null;
  const saved = (c.hairSideImg && !hairIsSideDirName(c.hairSideImg)) ? c.hairSideImg : null;
  return saved || findSideHair(main);
}

function backHairLabel(c) {
  const main = c && (c.hairPreviewImg || (S.hairRef && S.hairRef.img));
  if (!main) return '选了预览头发后自动匹配';
  if (RT.HAIRS.length + EXT.size < 50) return '素材载入中…';   // 刷新后贴图是异步载入的
  const saved = (c.hairBackImg && !hairIsSideDirName(c.hairBackImg)) ? c.hairBackImg : null;
  const b = saved || findBackHair(main);
  return b ? `已匹配：${b.split('/').pop()}` : '这发型没有单独的后背层';
}

export function hairOffsetShift(c) {
  const off = (c && c.exportOffset) || { x: 0, y: 0 };
  const ox = Number(off.x) || 0, oy = Number(off.y) || 0;
  const ft = (typeof exportFit === 'function' && c) ? exportFit(c) : { cx: 0, cy: 0, k: 1, ax: 0, ay: 0 };
  const autoOx = (-ft.cx * ft.k) + (ft.ax || 0);
  const autoOy = (-ft.cy * ft.k) + (ft.ay || 0);
  return {
    ox, oy,
    dx: ox / 1024, dy: oy / 1024,
    autoOx, autoOy,
    autoDx: autoOx / 1024, autoDy: autoOy / 1024,
  };
}

export function hairOffsetInfo(c) {
  const sh = hairOffsetShift(c);
  const en = RT.LANG === 'en';
  const hasAuto = Math.abs(sh.autoOx) > 0.05 || Math.abs(sh.autoOy) > 0.05;
  const autoNote = hasAuto
    ? (en ? ` (auto-center X ${(sh.autoOx >= 0 ? '+' : '') + round(sh.autoOx, 1)} / Y ${(sh.autoOy >= 0 ? '+' : '') + round(sh.autoOy, 1)})`
      : `（自动居中 X ${(sh.autoOx >= 0 ? '+' : '') + round(sh.autoOx, 1)} / Y ${(sh.autoOy >= 0 ? '+' : '') + round(sh.autoOy, 1)} 已自动对齐）`)
    : '';
  if (!sh.ox && !sh.oy) return (en ? 'Canvas has no export offset (0 / 0)' : '画布没有设置导出偏移（0 / 0）') + autoNote;
  const dirX = sh.ox === 0 ? '' : (sh.ox > 0 ? (en ? 'right' : '右') : (en ? 'left' : '左'));
  const dirY = sh.oy === 0 ? '' : (sh.oy > 0 ? (en ? 'down' : '下') : (en ? 'up' : '上'));
  const sign = v => (v > 0 ? '+' : '') + round(v, 1);
  const word = v => (v >= 0 ? (en ? '+' : '加') : (en ? '-' : '减'));
  const follow = c && c.hairFollowOffset !== false
    ? (en
      ? ` → hair follows offset (X ${word(sh.dx)} ${Math.abs(sh.dx).toFixed(3)} / Y ${word(sh.dy)} ${Math.abs(sh.dy).toFixed(3)} on export)`
      : ` → 发型已跟随偏移（导出时 X ${word(sh.dx)} ${Math.abs(sh.dx).toFixed(3)} / Y ${word(sh.dy)} ${Math.abs(sh.dy).toFixed(3)}）`)
    : '';
  return (en
    ? `Canvas offset X ${sign(sh.ox)}${dirX ? ' (' + dirX + ')' : ''} / Y ${sign(sh.oy)}${dirY ? ' (' + dirY + ')' : ''}${follow}`
    : `画布偏移 X ${sign(sh.ox)}${dirX ? '（' + dirX + '）' : ''} / Y ${sign(sh.oy)}${dirY ? '（' + dirY + '）' : ''}${follow}`) + autoNote;
}

export function detectHarHair(res, title) {
  const list = (res && res.hairs) || [];
  if (!list.length) return null;
  const names = [];
  let back = 0;
  list.forEach(h => {
    const p = String(h.path || h.key || '');
    if (!hairIsSideDirName(p) && /hair_?back|\/hairback\//i.test(p)) back++;
    const base = p.split('/').pop().replace(/\.png$/i, '').replace(/_(north|south|east|west)$/i, '');
    if (base && !/^(change|style|null|add|remove|delete|button|btn|icon|bg|background|none|edit|random|reset)$/i.test(base)) names.push(base);
  });
  return {
    mod: (res && res.modName) || title || '模组',
    count: list.length,
    back,
    samples: [...new Set(names)].slice(0, 6),
  };
}

/* 老画布没存过 harHair：按"发型贴图的模组/路径"反推 */
/* 游戏运行时写出的权威判定：Editor/hair-map.js（window.__NHT_HAIRMAP） */
export function applyHairMap() {
  const m = (typeof window !== 'undefined' && window.__NHT_HAIRMAP) || null;
  if (!m) return 0;
  let n = 0;
  (S.canvases || []).forEach(c => {
    if (!c || c.kind !== 'race' || !c.race) return;
    const keys = [c.race.defName, c.doll, c.title].filter(Boolean);
    let e = null;
    for (const k of keys) { if (m[k]) { e = m[k]; break; } }
    if (!e) return;
    c.harHairChecked = true;
    c.race.hairAddon = !!e.addon;
    c.harHair = e.addon
      ? { mod: c.race.modName || '', count: Number(e.count) || 0, samples: [], addon: true }
      : null;
    n++;
  });
  return n;
}

export function loadHairMap() {
  // 新路径：Editor/history/hair-map.js（本地，默认锁定）；旧路径兜底
  const load = src => new Promise(resolve => {
    try {
      const sc = document.createElement('script');
      sc.src = src + '?t=' + Date.now();
      sc.onload = () => resolve(true);
      sc.onerror = () => resolve(false);
      document.head.appendChild(sc);
    } catch (e) { resolve(false); }
  });
  return new Promise(async resolve => {
    if (!LOCAL_HTTP) { resolve(0); return; }
    let ok = await load('/history/hair-map.js');
    if (!ok) ok = await load('/hair-map.js');
    const n = ok ? applyHairMap() : 0;
    try { if (n) { renderAll(); renderHairPane(); } } catch (e) { }
    resolve(n);
  });
}

export function isAddonHairPath(p) {
  const t = String(p || '').replace(/\\/g, '/').toLowerCase();
  return /\/addon[^/]*hair\//.test(t) || (/\/addon\//.test(t) && t.indexOf('hair') >= 0);
}

export function harHairOf(c) {
  if (!c) return null;
  if (c.harHair && c.harHair.addon) { if (c.race) c.race.hairAddon = true; return c.harHair; }
  // t154：旧画布的 harHair 可能没有 addon 标记；用预览路径/样本补判并自愈，避免要求重导。
  if (c.harHair) {
    const probe = [c.hairPreviewImg].concat(c.harHair.samples || []).filter(Boolean).map(x => String(x));
    if (probe.some(isAddonHairPath)) {
      c.harHair.addon = true;
      if (c.race) c.race.hairAddon = true;
    }
    return c.harHair;
  }
  if (c.kind !== 'race') return null;
  const keys = [c.race && c.race.modName, c.title, c.race && c.race.defName].filter(Boolean).map(x => String(x).toLowerCase());
  const hits = (typeof RT.HAIRS !== 'undefined' ? RT.HAIRS : []).filter(h => {
    const mk = String(h.modKey || '').toLowerCase();
    const p = String(h.p || '').toLowerCase();
    return keys.some(k => (mk && mk === k) || (k.length > 2 && p.startsWith(k + '/')));
  });
  // 只认 bodyAddon 的头发（.../Addon/Hair.../），原版 HairDef 的 Textures/Hair/ 不算
  const addon = hits.filter(h => isAddonHairPath(h.p));
  if (!addon.length) return c.harHairChecked ? (c.harHair || null) : null;
  const hit = detectHarHair({ hairs: addon.map(h => ({ path: h.p })), modName: c.title }, c.title);
  if (hit) hit.addon = true;
  return hit;
}

/* 通用识别画布在 Textures/Custom/ 下的所属根目录：
   - 优先识别三级结构（例如 Custom/The Dead Man's Switch/Lady/... → 返回 "The Dead Man's Switch/Lady"）
   - 否则保持二级默认结构（返回 "<画布目录>"，例如 "Milian" / "Ratkin"） */
function canvasCustomRootOf(c) {
  const cat = customCatFor(c);
  const lowCat = String(cat || '').toLowerCase();
  const skipTop = /^(NHTCD_Gray|Icons|Rot|NHTCD)$/i;
  const matchNested = key => {
    const raw = String(key || '');
    if (raw.indexOf('Custom/') !== 0) return '';
    const parts = raw.split('/');
    // 形如 Custom/<大分类>/<画布名>/...（至少 4 段，即 Custom/Parent/Cat/file 或 Custom/Parent/Cat/Sub/file）
    if (parts.length >= 4 && !skipTop.test(parts[1]) && String(parts[2] || '').toLowerCase() === lowCat) {
      return parts[1] + '/' + parts[2];
    }
    return '';
  };
  if (c && lowCat) {
    // 1. 先看本画布已有部位 / 轮廓 / 固定发型的 Custom 路径
    const ownKeys = [];
    (c.parts || []).concat(c.detached || []).forEach(p => { if (p && p.img) ownKeys.push(p.img); });
    if (c.outline) ownKeys.push(c.outline);
    (c.hairSets || []).forEach(h => (h && h.layers || []).forEach(l => { if (l && l.p) ownKeys.push(l.p); }));
    for (const k of ownKeys) {
      const hit = matchNested(k);
      if (hit) return hit;
    }
    // 2. 再看磁盘索引与素材库里是否已经存在 Custom/<大分类>/<画布名>/
    if (RT.DISK_TEX_KEYS && typeof RT.DISK_TEX_KEYS.forEach === 'function') {
      let found = '';
      RT.DISK_TEX_KEYS.forEach(k => { if (!found) found = matchNested(k); });
      if (found) return found;
    }
    if (TEX_ON_DISK && typeof TEX_ON_DISK.forEach === 'function') {
      let found = '';
      TEX_ON_DISK.forEach(k => { if (!found) found = matchNested(k); });
      if (found) return found;
    }
    for (const a of (S.customAssets || [])) {
      const hit = matchNested(a && a.p);
      if (hit) return hit;
    }
    for (const a of (ASSETS || [])) {
      const hit = matchNested(a && a.p);
      if (hit) return hit;
    }
    const saved = (S.ui && S.ui.mineImportDirs && S.ui.mineImportDirs.subs) || {};
    for (const [parent, list] of Object.entries(saved)) {
      if (skipTop.test(parent)) continue;
      const m = (list || []).find(s => String(s || '').toLowerCase() === lowCat);
      if (m) return parent + '/' + m;
    }
  }
  return cat;
}

/* 固定发型贴图保存目录：
   - 若画布已归入三级目录（Custom/<大分类>/<画布名>/），存到 Custom/<大分类>/<画布名>/<画布名>Hair
   - 否则（二级结构或目录尚未建立），存到 Custom/<画布名>/<画布名>Hair */
export function hairCustomFolderOf(c) {
  const cat = customCatFor(c);
  const root = canvasCustomRootOf(c);
  return 'Custom/' + root + '/' + cat + 'Hair';
}

export async function ensurePngDataAndSize(rawUrl) {
  const im = await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('图片读取失败'));
    img.src = rawUrl;
  });
  const w = im.naturalWidth || 256, h = im.naturalHeight || 256;
  let pngData = rawUrl;
  if (!/^data:image\/png/i.test(rawUrl)) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(im, 0, 0);
    pngData = cv.toDataURL('image/png');
  }
  return { data: pngData, w, h };
}

async function saveCustomHairPng(c, baseName, pngData, w, h) {
  const cat = customCatFor(c);
  const safeBase = String(baseName || 'Hair').replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'Hair';
  const folder = hairCustomFolderOf(c);
  const aidx = artLoadIndex();
  let key = folder + '/' + safeBase;
  let n = 2;
  while (true) {
    const existData = (aidx[key] && aidx[key].d)
      || (CUSTOM.get(key) && CUSTOM.get(key).data)
      || (EXT.get(key) && /^data:/.test(EXT.get(key).url || '') ? EXT.get(key).url : '');
    if (!existData || existData === pngData) break;
    key = folder + '/' + safeBase + '_' + (n++);
  }
  const stem = key.split('/').pop();
  const topCat = String(folder).split('/')[1] || cat;
  const rec = { p: key, n: stem, w: w | 0, h: h | 0, cat: 'mine', g: '我的素材', catName: topCat, data: pngData };
  if (!S.customAssets) S.customAssets = [];
  const ci = S.customAssets.findIndex(x => x && x.p === key);
  if (ci >= 0) S.customAssets[ci] = rec; else S.customAssets.push(rec);
  registerCustomAsset(rec);
  EXT.set(key, { url: pngData, w: w | 0, h: h | 0 });
  try {
    aidx[key] = { d: pngData, w: w | 0, h: h | 0 };
    artSaveIndex();
  } catch (e) { }
  if (LOCAL_HTTP) {
    try {
      const ok = await apiSave('to=texture&key=' + encodeURIComponent(key), pngData);
      if (ok) {
        TEX_ON_DISK.add(key);
        if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
      }
    } catch (e) { }
  }
  return key;
}

export async function archiveHairTextureToCustom(c, srcKey) {
  if (!c || !srcKey) return srcKey || '';
  const folderPrefix = hairCustomFolderOf(c) + '/';
  if (String(srcKey).indexOf(folderPrefix) === 0) return srcKey;
  try {
    const raw = await cropDataOfKey(srcKey);
    if (!raw) return srcKey;
    const { data, w, h } = await ensurePngDataAndSize(raw);
    const stem = String(srcKey).replace(/\.[^.]+$/, '').split('/').pop() || 'Hair';
    return await saveCustomHairPng(c, stem, data, w, h);
  } catch (e) {
    return srcKey;
  }
}

export async function archiveHairSetToCustom(c, hs) {
  if (!c || !hs || !Array.isArray(hs.layers) || !hs.layers.length) return 0;
  let moved = 0;
  for (const l of hs.layers) {
    if (!l || !l.p) continue;
    const next = await archiveHairTextureToCustom(c, l.p);
    if (next && next !== l.p) { l.p = next; moved++; }
  }
  renderStage(); renderHairPane(); renderInspector(); persist();
  toast(moved
    ? `已切换为「固定(画布)」，并将 ${moved} 张发型贴图存入 Textures/${hairCustomFolderOf(c)}/`
    : `已切换为「固定(画布)」（贴图位于 Textures/${hairCustomFolderOf(c)}/）`);
  return moved;
}

export async function importHairLayerFiles(files, setId) {
  const c = activeCanvas();
  if (!c) { toast('先在左边选一张画布', true); return; }
  const hs = hairSetBy(c, setId) || activeHairSet(c);
  if (!hs) { toast('找不到目标发型组合卡', true); return; }
  hs.layers = Array.isArray(hs.layers) ? hs.layers : [];
  let added = 0;
  for (const file of (files || [])) {
    if (!file || (!/^image\//.test(file.type || '') && !/\.(png|webp|gif|jpe?g)$/i.test(file.name || ''))) continue;
    try {
      const rawUrl = await fileToDataURL(file);
      const { data, w, h } = await ensurePngDataAndSize(rawUrl);
      const key = await saveCustomHairPng(c, file.name || 'Hair', data, w, h);
      hs.layers.push({ p: key, role: 'front' });
      added++;
    } catch (e) { }
  }
  if (!added) { toast('未导入任何有效图片（仅支持 PNG / WebP / JPG）', true); return; }
  c.hairSetActive = hs.id; c.hairSetPreview = true;
  c.hairPreviewShow = true;
  renderStage(); renderHairPane(); renderInspector(); renderLibrary(); persist(); pushHistory();
  toast(`已导入 ${added} 张发型图到「${hs.name}」，并保存到 Textures/${hairCustomFolderOf(c)}/`);
}
