/* ==========================================================================
   domain/model.js
   ========================================================================== */

import { D, NAMES, RJW_BY_DOLL, RJW_BY_ID, RJW_PARTS } from '../core/data.js';
import { hitboxBadReason, repairBadHitboxes } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { CUSTOM, RT, S, uid } from '../core/state.js';
import { clamp } from '../core/utils.js';
import { normalizeBodyScopes } from './canvas-scope.js';
import { HAIR_FIT_KEY, hairFits, hairSetId } from './hair.js';
import { restoreCustomAssets } from './part-actions.js';
import { migrateGlowVariantPathsSync, variantExtraPart, variantState } from './variant.js';
import { CANVAS_SIG_VER, canvasSig, mergeAboutFrom, saveSettings } from '../services/exporter.js';
import { normalizeCanvasNames } from '../ui/canvas-list.js';
import { migrateWinSizes, renderWins, selVarPart } from '../ui/detail-windows.js';
import { toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

/* ---------- model ---------- */
function makePart(raw) {
  const nm = NAMES[String(raw.bid)];
  return {
    uid: uid(),
    id: raw.id,
    name: raw.name || (nm ? nm.zh : raw.id),
    nameEn: raw.nameEn || (nm ? nm.en : raw.id),
    kind: raw.k,
    bid: raw.bid,
    img: raw.img,
    x: raw.x, y: raw.y,
    sx: raw.sx == null ? 1 : raw.sx,
    sy: raw.sy == null ? 1 : raw.sy,
    flip: !!raw.flip,
    rot: 0,
    layer: raw.l || 0,
    extra: raw.extra || 0,
    hb: raw.hb ? [raw.hb[0], raw.hb[1]] : [1, 1],
    hbPx: !!raw.hbPx,
    armor: !!raw.armor,
    vis: raw.vis !== false,
    locked: false,
    state: 'ok', sev: 0, wound: 'cut', prosth: null, overHair: false,
    atlas: raw.atlas || null,
    uv: raw.uv || null,
    custom: raw.k === 'custom' || !!raw.custom,
    source: raw.source || 'mod'
  };
}

export function canvasFromBodytype(bt) {
  const c = {
    id: bt.id, title: bt.title, sub: bt.en, kind: 'default',
    doll: bt.doll, bodytype: bt.bodytype, gender: bt.gender, xenotype: bt.xenotype,
    bounds: { x: bt.bounds[0], y: bt.bounds[1], w: bt.bounds[2], h: bt.bounds[3] },
    outline: bt.outline, desc: bt.desc, base: bt.id,
    parts: bt.parts.map(makePart), detached: [],
    race: null, notes: '',
    rjw: false
  };
  return c;
}

/* ---------- RJW genitalia layer ---------- */
export function rjwSourceDoll(c) {
  if (!c) return 'Male';
  if (RJW_BY_DOLL.has(c.doll)) return c.doll;
  const bt = D.bodytypes.find(b => b.id === c.base);
  const d = bt ? bt.doll : 'Male';
  return RJW_BY_DOLL.has(d) ? d : 'Male';
}

function rjwPartId(def, c) {
  if (c.doll === def.doll) return def.id;
  return def.id.replace(new RegExp('_' + def.doll + '$'), '_' + c.doll);
}

function rjwImgFor(def, formName, size) {
  const form = def.forms.find(f => f.f === formName) || def.forms[0];
  if (!form) return def.img;
  const idx = clamp(Math.round(size), 0, Math.max(0, form.n - 1));
  return `${form.p}_${idx}`;
}

function makeRJWPart(def, c) {
  const form = def.forms.find(f => f.f === def.form) || def.forms[0] || { f: '', n: 1, p: def.defImg };
  const size = clamp(def.size || 0, 0, Math.max(0, form.n - 1));
  return {
    uid: uid(),
    id: rjwPartId(def, c),
    name: def.zh,
    nameEn: def.en,
    kind: def.k,
    bid: def.bid,
    img: rjwImgFor(def, form.f, size),
    x: def.x, y: def.y, sx: def.sx, sy: def.sy,
    flip: !!def.flip, rot: 0,
    layer: def.l, extra: def.extra || 0,
    hb: [def.hb[0], def.hb[1]],
    armor: !!def.armor,
    vis: def.vis !== false,
    locked: false,
    state: 'ok', sev: 0, wound: 'cut', prosth: null,
    atlas: null, uv: null,
    custom: false, source: 'rjw',
    rjw: { base: def.base, defId: def.id, form: form.f, size }
  };
}

export function ensureRJW(c) {
  if (!RJW_PARTS.length || !c || c.rjw !== true) return 0;
  const defs = RJW_BY_DOLL.get(rjwSourceDoll(c)) || [];
  const have = new Set(c.parts.filter(p => p.source === 'rjw' && p.rjw).map(p => p.rjw.base));
  let n = 0;
  defs.forEach(def => {
    if (have.has(def.base)) return;
    c.parts.push(makeRJWPart(def, c));
    n++;
  });
  return n;
}

export function removeRJW(c) {
  if (!c) return 0;
  const before = c.parts.length + c.detached.length;
  c.parts = c.parts.filter(p => p.source !== 'rjw');
  c.detached = c.detached.filter(p => p.source !== 'rjw');
  return before - (c.parts.length + c.detached.length);
}

export function rjwDefOfPart(p) {
  if (!p || !p.rjw) return null;
  return RJW_BY_ID.get(p.rjw.defId) || RJW_PARTS.find(d => d.base === p.rjw.base) || null;
}

const RJW_BODYPART_RE = /^(Chest|Genitals|Anus|Gonads|Ovaries|Womb|WombFluid|OuterGenitals|OuterAnus)$/i;

export function isRjwBodyPartDef(def) {
  return RJW_BODYPART_RE.test(String(def || '').trim());
}

export function setCanvasRJW(c, on) {
  if (!c || !RJW_PARTS.length) return;
  c.rjw = !!on;
  let n = 0;
  if (on) {
    n = ensureRJW(c);            // 打开：补齐缺少的 RJW 部位
  } else {
    removeRJW(c);                // 关闭：彻底移除画布里的 RJW 部位，不显示、不干涉
    S.sel = null;
  }
  // RJW layer and the organ (x-ray) layer are independent: switching RJW must not
  // change what the 器官 button shows.
  renderAll();
  fitView();
  pushHistory();
  if (on) toast(n ? `已显示 / 补齐 ${n} 个 RJW 部位` : 'RJW 部位已全部在画布上');
  else toast('已关闭 RJW 器官（编辑器不再显示或干涉 RJW 部位）');
}

function normalizeCanvas(c) {
  if (c.locked == null) c.locked = true;      // 默认锁定，防止误删
  c.bounds = c.bounds || { x: -180, y: -465, w: 360, h: 910 };
  ['x', 'y', 'w', 'h'].forEach(k => { if (!Number.isFinite(c.bounds[k])) c.bounds[k] = { x: -180, y: -465, w: 360, h: 910 }[k]; });
  // hairFit 只接受"身高"单位（±1 以内）；历史数据里可能混进像素值，这里换算回来
  if (c.hairFit && typeof c.hairFit === 'object') {
    const fix = v => (Math.abs(v) > 5 ? v / 1024 : v);
    c.hairFit.offsetX = fix(Number(c.hairFit.offsetX) || 0);
    c.hairFit.offsetY = fix(Number(c.hairFit.offsetY) || 0);
    const sc = Number(c.hairFit.scale);
    c.hairFit.scale = Number.isFinite(sc) && sc > 0 ? Math.min(3, Math.max(0.1, sc)) : 0.78;
  }
  if (c.noExportCenter == null) c.noExportCenter = true;   // 自动居中默认关闭
  if (c.globalScale == null) c.globalScale = 1;             // t145：整体缩放默认 1
  c.globalScale = clamp(Number(c.globalScale) || 1, 0.1, 3);
  if (c.scaleHair == null) c.scaleHair = true;              // t145：发型跟着整体缩放
  // t150：发型组合卡片（每张卡独立匹配 HairDef / addon）
  if (!Array.isArray(c.hairSets)) {
    c.hairSets = [];
    const old = Array.isArray(c.hairLayers) ? c.hairLayers.filter(l => l && l.p) : [];
    if (old.length) c.hairSets.push({ id: hairSetId(), name: '默认组合', of: 'hairDef', key: '',
      nativeFront: false, scale: 1, offsetX: 0, offsetY: 0, layers: old.map(l => ({ p: l.p, role: l.role || 'front' })) });
  }
  c.hairSets.forEach((h, i) => {
    if (!h.id) h.id = hairSetId();
    h.name = String(h.name || ('组合 ' + (i + 1)));
    h.of = h.of === 'addon' ? 'addon' : (h.of === 'fixed' ? 'fixed' : 'hairDef');
    h.key = String(h.key || '');
    h.nativeFront = !!h.nativeFront;
    h.scale = Number.isFinite(+h.scale) ? +h.scale : 1;
    h.offsetX = Number.isFinite(+h.offsetX) ? +h.offsetX : 0;
    h.offsetY = Number.isFinite(+h.offsetY) ? +h.offsetY : 0;
    h.customFit = !!h.customFit
      || Math.abs(h.scale - 1) > 0.0005
      || Math.abs(h.offsetX) > 0.0005
      || Math.abs(h.offsetY) > 0.0005;
    h.layers = (Array.isArray(h.layers) ? h.layers : []).filter(l => l && l.p)
      .map(l => ({ p: l.p, role: l.role === 'back' ? 'back' : 'front' }));
  });
  if (!c.hairSets.some(h => h.id === c.hairSetActive)) c.hairSetActive = c.hairSets[0] ? c.hairSets[0].id : '';
  if (c.rjw == null) c.rjw = false;                        // RJW 默认不启用
  // 轮廓贴图手动偏移/缩放（编辑器预览与游戏内 Outline 同步）
  if (!c.outlineTransform || typeof c.outlineTransform !== 'object') {
    c.outlineTransform = { x: 0, y: 0, sx: 1, sy: 1 };
  } else {
    c.outlineTransform = {
      x: Number.isFinite(Number(c.outlineTransform.x)) ? Number(c.outlineTransform.x) : 0,
      y: Number.isFinite(Number(c.outlineTransform.y)) ? Number(c.outlineTransform.y) : 0,
      sx: (Number.isFinite(Number(c.outlineTransform.sx)) && Number(c.outlineTransform.sx) > 0.01) ? Number(c.outlineTransform.sx) : 1,
      sy: (Number.isFinite(Number(c.outlineTransform.sy)) && Number(c.outlineTransform.sy) > 0.01) ? Number(c.outlineTransform.sy) : 1,
    };
  }
  // 适用体型（Male / Female / Fat / Hulk / Kid）与设为默认画布开关；默认全部 5 个体型均启用
  if (typeof normalizeBodyScopes === 'function') {
    c.bodyScopes = normalizeBodyScopes(c.bodyScopes);
  } else if (!Array.isArray(c.bodyScopes) || !c.bodyScopes.length) {
    c.bodyScopes = ['Male', 'Female', 'Fat', 'Hulk', 'Kid'];
  }
  c.isDefault = !!c.isDefault;
  c.alwaysShowEyes = !!c.alwaysShowEyes;
  // 第二套骨骼（兼容旧数据）：套用状态 / 未匹配根数 / 被换过的贴图
  if (c.skel2 && typeof c.skel2 !== 'object') c.skel2 = null;
  if (c.skel2 && (!c.skel2.tex || typeof c.skel2.tex !== 'object')) c.skel2.tex = {};
  // 骨骼源头画布：只当模板，不导出
  if (c.skel2Src == null) c.skel2Src = false;
  // 来源画布配置：体型 / 器官 / 骨骼 三个独立开关 + 自定义来源名称
  if (!c.tplSrc || typeof c.tplSrc !== 'object') c.tplSrc = {};
  ['body', 'organ', 'bone'].forEach(k => {
    const cur = c.tplSrc[k];
    if (!cur || typeof cur !== 'object') {
      c.tplSrc[k] = { on: (k === 'bone' && c.skel2Src === true), name: (k === 'bone' && c.skel2Src === true) ? String(c.title || '第二套骨骼') : '' };
    } else {
      c.tplSrc[k] = { on: !!cur.on, name: String(cur.name || '') };
    }
  });
  // 当前画布已应用的来源画布标签（按体型 / 器官 / 骨骼分类记录）
  if (!c.tplApplied || typeof c.tplApplied !== 'object') c.tplApplied = {};
  ['body', 'organ', 'bone'].forEach(k => {
    const v = c.tplApplied[k];
    if (!v || typeof v !== 'object' || !v.id) c.tplApplied[k] = null;
    else c.tplApplied[k] = {
      id: String(v.id),
      name: String(v.name || ''),
      at: String(v.at || ''),
      count: Number(v.count) || 0,
      added: Number(v.added) || 0,
      unmatched: Number(v.unmatched) || 0,
      prev: (v.prev && typeof v.prev === 'object') ? v.prev : undefined,
    };
  });
  // 旧版已套用第二套骨骼的画布自动迁入已应用标签
  if (c.skel2 && c.skel2.on && !c.tplApplied.bone) {
    c.tplApplied.bone = {
      id: String(c.skel2.from || 'skel2src'),
      name: '第二套骨骼',
      at: String(c.skel2.at || ''),
      count: Number(c.skel2.bones) || 0,
      added: Number(c.skel2.bones) || 0,
      unmatched: Number(c.skel2.unmatched) || 0,
    };
  }
  c.parts = Array.isArray(c.parts) ? c.parts : [];
  // 兼容旧数据：曾经把贴纸存进 c.notes（那本来是画布描述文本）
  if (Array.isArray(c.notes)) { c.stickers = c.notes; c.notes = ''; }
  c.stickers = Array.isArray(c.stickers) ? c.stickers.filter(n => n && typeof n === 'object') : [];
  c.guides = Array.isArray(c.guides) ? c.guides.filter(g => g && (g.o === 'h' || g.o === 'v')) : [];
  c.stickers.forEach(n => { n.x = Number.isFinite(n.x) ? n.x : 0; n.y = Number.isFinite(n.y) ? n.y : 0; n.text = String(n.text || ''); });
  c.guides.forEach(g => { g.p = Number.isFinite(g.p) ? g.p : 0; });
  c.detached = Array.isArray(c.detached) ? c.detached : [];
  [...c.parts, ...c.detached].forEach(p => {
    p.uid = p.uid || uid();
    p.img = p.img || 'HediffTab/Prosthesis/Placeholder';
    p.x = Number.isFinite(p.x) ? p.x : 0;
    p.y = Number.isFinite(p.y) ? p.y : 0;
    p.sx = Number.isFinite(p.sx) && p.sx > 0 ? p.sx : 1;
    p.sy = Number.isFinite(p.sy) && p.sy > 0 ? p.sy : 1;
    p.rot = Number.isFinite(p.rot) ? p.rot : 0;
    p.layer = Number.isFinite(p.layer) ? p.layer : 0;
    p.extra = Number.isFinite(p.extra) ? p.extra : 0;
    p.hb = Array.isArray(p.hb) ? p.hb : [1, 1];
    p.bid = Number.isFinite(p.bid) ? p.bid : -1;
    p.kind = p.kind || 'custom';
    p.state = p.state || 'ok';
    p.sev = Number.isFinite(p.sev) ? p.sev : 0;
    p.wound = p.wound || 'cut';
    p.vis = p.vis !== false;
    p.custom = !!p.custom || p.kind === 'custom';
    p.name = p.name || p.id || '部位';
    p.nameEn = p.nameEn || p.name;
    p.id = p.id || ('Part_' + p.uid);
    if (p.source === 'rjw' && !p.rjw) p.rjw = { base: p.nameEn || p.name, defId: p.id, form: '', size: 0 };
  });
  if (c.rjw === undefined) c.rjw = false;
  return c;
}

/* 模组文件夹改过名时：把保存路径里的旧前缀换成实际文件夹名（/__self 读到的） */
export function migrateModPaths() {
  try {
    const paths = (S.settings && S.settings.paths) || {};
    let touched = false;
    Object.keys(paths).forEach(k => {
      const v = String(paths[k] || '');
      if (/^NHT_CustomDolls\//.test(v) && RT.SELF.name && RT.SELF.name !== 'NHT_CustomDolls') {
        paths[k] = RT.SELF.name + v.slice('NHT_CustomDolls'.length);
        touched = true;
      }
    });
    return touched;
  } catch (e) { return false; }
}

export function pruneGlowLayers(c) {
  if (!c || !Array.isArray(c.parts)) return 0;
  const by = new Map(c.parts.map(p => [p && p.uid, p]));
  const before = c.parts.length;
  c.parts = c.parts.filter(p => {
    if (!p || !p.glowLayer) return true;
    const base = by.get(p.glowFor);
    return !!(base && !base.glowLayer);
  });
  return before - c.parts.length;
}

/* t16：旧项目的「非 HAR 微调」存在 vanillaFit 里，而游戏默认不读这组（ApplyVanillaRect 被
   vanillaHairUseEditor 门控，默认关）。这里做一次性停用：hairFit 现值原样保留（= 游戏当前值），
   vanillaFit 置 identity，并提示要保留放大效果的人手动改 scale —— 绝不把旧倍数偷偷折进 hairFit。 */
function migrateVanillaFitStop(c) {
  if (!c || c.vanillaFitStoppedV1) return null;
  const vf = c.vanillaFit;
  c.vanillaFit = { scale: 1, offsetX: 0, offsetY: 0 };
  c.vanillaFitStoppedV1 = true;
  if (!vf || typeof vf !== 'object') return null;
  const s = Number(vf.scale) || 1, ox = Number(vf.offsetX) || 0, oy = Number(vf.offsetY) || 0;
  const identity = Math.abs(s - 1) < 1e-6 && Math.abs(ox) < 1e-6 && Math.abs(oy) < 1e-6;
  if (identity) return null;
  const hf = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
  const sug = ((Number(hf.scale) || 0.78) * s).toFixed(3);
  return { title: c.title || c.doll || c.id || '?', old: s, sug: sug };
}

export function applyProject(st) {
  S.trash = Array.isArray(st.trash) ? st.trash : (S.trash || []);
  const prevProject = Object.assign({}, S.project || {});
  const incomingProj = (st && st.project && typeof st.project === 'object') ? st.project : {};
  S.project = Object.assign({}, S.project, incomingProj);
  if (!('aboutXml' in incomingProj)) S.project.aboutXml = '';
  if (!('aboutUpdatedAt' in incomingProj)) S.project.aboutUpdatedAt = 0;
  if (!('publishedFileId' in incomingProj)) delete S.project.publishedFileId;
  mergeAboutFrom(prevProject);
  S.canvases = (st.canvases || []).map(normalizeCanvas);
  S.canvases.forEach(c => {
    try { pruneGlowLayers(c); } catch (e) { }
    try { migrateGlowVariantPathsSync(c); } catch (e) { }
    // RJW 关闭时彻底清理残留的 RJW 部位与 RJW 身体槽位，确保不显示、不干涉
    if (c.rjw === true) {
      if (RJW_PARTS.length && !c.parts.some(p => p.source === 'rjw')) ensureRJW(c);
    } else {
      removeRJW(c);
      if (c.race && Array.isArray(c.race.bodyParts)) {
        c.race.bodyParts = c.race.bodyParts.filter(x => !(x && isRjwBodyPartDef(x.def)));
      }
    }
    // canvases made from the mod's body types follow the newest defs the page ships with,
    // so a canvas saved against an old version picks up the new BoundingBox
    if (c.kind !== 'race' && c.kind !== 'custom') {
      const bt = D.bodytypes.find(b => b.doll === c.doll) || D.bodytypes.find(b => b.id === c.base);
      if (bt && bt.bounds && bt.bounds.length === 4) {
        const nb = { x: bt.bounds[0], y: bt.bounds[1], w: bt.bounds[2], h: bt.bounds[3] };
        if (!c.bounds || c.bounds.w !== nb.w || c.bounds.h !== nb.h || c.bounds.x !== nb.x || c.bounds.y !== nb.y) {
          c.bounds = nb;
        }
      }
    }
  });
  try { normalizeCanvasNames(); } catch (e) { }
  // t16：一次性停用旧的 vanillaFit 微调（详见 migrateVanillaFitStop 注释）；提示/落盘放到函数末尾
  var vfitNotes = [];
  var vfitMarked = false;   // t18：identity 项目也要落盘标记，否则每次打开都重跑迁移判断
  try {
    S.canvases.forEach(c => {
      const had = !!(c && c.vanillaFitStoppedV1);
      const n = migrateVanillaFitStop(c);
      if (n) vfitNotes.push(n);
      if (!had && c && c.vanillaFitStoppedV1) vfitMarked = true;
    });
  } catch (e) { }
  // t30：一次性修复历史坏命中框（旧版乘法没有上限，手工输入也没有上限，框能被炸到几万甚至 1e26 px）。
  // 先记一份历史快照再改，保证用户能撤销；只改内存，随下一次 persist() 落盘。修过的不再命中（幂等）。
  try {
    // t32-D1：先探测「是否存在坏框」，再把 pushHistory() 压在修复之前调用。
    // t30 是在修复之后才 pushHistory，快照里已经是修好的数据，撤销等于没撤销。
    const canvases = S.canvases || [];
    let needFix = false;
    canvases.forEach(c => {
      if (needFix || !c) return;
      const list = [].concat(c.parts || [], c.detached || []);
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p && p.hbox && !p.hbBig && hitboxBadReason(p)) { needFix = true; break; }
      }
    });
    if (needFix) {
      pushHistory();
      const hbFixes = [];
      canvases.forEach(c => {
        try { repairBadHitboxes(c).forEach(x => hbFixes.push(x)); } catch (e) { }
      });
      if (hbFixes.length) {
        // t33-B1：修复前已 push 一次（pre），这里再 push 一次（post），history=[pre,post]、hi=1，
        // 这样启动期加载后的第一次 undo 才能真正回到「修复前」；否则 hi=0 会让撤销按钮恒灰。
        try { pushHistory(); } catch (e) { }
        const s0 = hbFixes[0];
        console.warn('[NHT 编辑器] 已修复 ' + hbFixes.length + ' 个异常命中框（如 ' + s0.name + ' ' + s0.before + ' → ' + s0.after + '）');
        try {
          toast('已修复 ' + hbFixes.length + ' 个异常命中框（如 ' + s0.name + ' ' + s0.before + ' → ' + s0.after + '）；可用撤销回退');
        } catch (e) { }
      }
    }
  } catch (e) { }
  // 记录每张画布的“干净基线”：只有之后改动过才会被判定为「已修改」
  try {
  S.canvases.forEach(c => {
    if (!c) return;
    if (c.sigVer !== CANVAS_SIG_VER) { c.savedSig = canvasSig(c); c.sigVer = CANVAS_SIG_VER; c.sigVer = CANVAS_SIG_VER; }
    else if (!c.savedSig) c.savedSig = canvasSig(c);
  });
} catch (e) { }
  S.wins = (st.wins && typeof st.wins === 'object') ? st.wins : {};
  try { migrateWinSizes(); renderWins(activeCanvas()); } catch (e) { }
  if (st.flags && typeof st.flags === 'object') {
    const f = Object.assign({}, st.flags);
    Object.assign(S.flags, f);
  }
  if (st.kinds && typeof st.kinds === 'object') {
    Object.keys(S.kinds).forEach(k => { if (k in st.kinds) S.kinds[k] = !!st.kinds[k]; });
  }
  if (st.ui && st.ui.open && typeof st.ui.open === 'object') S.ui.open = st.ui.open;
  if (st.ui && typeof st.ui === 'object') {
    if (Array.isArray(st.ui.cvGroups) && st.ui.cvGroups.length) S.ui.cvGroups = st.ui.cvGroups;
    if (st.ui.cvCollapsed && typeof st.ui.cvCollapsed === 'object') S.ui.cvCollapsed = st.ui.cvCollapsed;
    if (st.ui.linkOpen && typeof st.ui.linkOpen === 'object') S.ui.linkOpen = st.ui.linkOpen;
    if (st.ui.panels && typeof st.ui.panels === 'object') S.ui.panels = st.ui.panels;
    if (st.ui.cvBaseSeeded) S.ui.cvBaseSeeded = true;
    if (st.ui.cat) S.ui.cat = st.ui.cat;
    if (typeof st.ui.q === 'string') S.ui.q = st.ui.q;
  }
  if (st.settings && typeof st.settings === 'object') {
    S.settings = Object.assign(saveSettings(), st.settings);
    S.settings.paths = Object.assign({}, saveSettings().paths, st.settings.paths || {});
    if (migrateModPaths()) { try { persist(); } catch (e) { } }
  }
  if (st.view && typeof st.view === 'object') {
    if (Number.isFinite(st.view.z)) S.view.z = st.view.z;
    if (Number.isFinite(st.view.px)) S.view.px = st.view.px;
    if (Number.isFinite(st.view.py)) S.view.py = st.view.py;
  }
  if (typeof st.tab === 'string') S.tab = st.tab;
  S.customAssets = Array.isArray(st.customAssets) ? st.customAssets : [];
  S.hairRef = (st.hairRef && st.hairRef.img) ? { img: st.hairRef.img } : null;
  if (st.hairFits && typeof st.hairFits === 'object') {
    // saved alignments of the hairstyle references (position, scale, lock, layer, visibility)
    const all = hairFits();
    Object.keys(st.hairFits).forEach(k => { if (!all[k]) all[k] = st.hairFits[k]; });
    try { localStorage.setItem(HAIR_FIT_KEY, JSON.stringify(all)); } catch (e) { }
  }
  S.mine = (st.mine && Array.isArray(st.mine.folders)) ? st.mine : { folders: [{ id: 'f1', name: '未分类', paths: [] }], seq: 2 };
  CUSTOM.clear();
  restoreCustomAssets();
  S.winSel = null;
  S.active = st.active && S.canvases.some(c => c.id === st.active) ? st.active : (S.canvases[0] || {}).id;
  S.sel = null;
  try { migrateWinSizes(); } catch (e) { }
  // t16：状态全部载入后再提示并落盘标记（避免把半载入的工程整体回写）
  // t18：即便全部是 identity（无提示），只要本次新置了标记就落盘一次。
  if (vfitNotes.length || vfitMarked) {
    if (vfitNotes.length) {
      vfitNotes.forEach(n => console.warn('[NHT 编辑器] ' + n.title + ' 旧的非 HAR 微调 scale=' + n.old
        + ' 已停用（游戏不读它）；要保留该放大效果请把缩放改为 ' + n.sug));
      try {
        toast(vfitNotes.map(n => n.title + ' 旧微调 ' + n.old + ' 已停用；要保留请把缩放调到 ' + n.sug).join('；'));
      } catch (e) { }
    }
    try { persist(); } catch (e) { }
  }
}

export function seedProject() {
  return {
    project: { name: 'Nice Health Tab · 体型补丁', author: '', packageId: 'Andromeda.NHT.AnatomyPatch', note: '以 Nice Health Tab 模组 1.6 默认体型为基准制作的部位补丁。' },
    canvases: D.bodytypes.map(canvasFromBodytype),
    active: D.bodytypes[0].id
  };
}

export const activeCanvas = () => (S.preview && S.preview.canvas) ? S.preview.canvas : (S.canvases.find(c => c.id === (S.viewOnly || S.active)) || S.canvases.find(c => c.id === S.active) || S.canvases[0] || null);

export const byUid = u => {
  const c = activeCanvas(); if (!c) return null;
  if (S.varSel && S.varSel.cid === c.id && S.varSel.uid === u) {
    const vp = selVarPart();
    if (vp) return vp;
  }
  const hit = c.parts.find(p => p.uid === u) || c.detached.find(p => p.uid === u) || null;
  if (hit) return hit;
  // t58：异种专属部位 —— 仅当当前选中的异种就是它所属的异种时才解析，
  // 否则切到别的异种/基础态后 S.sel 会指向一个不属于当前上下文的记录。
  try {
    const v = c && variantState(c);
    if (v && v.extraParts && v.extraParts[u]) {
      const ep = variantExtraPart(v, u);
      if (ep) return ep;
    }
  } catch (e) { }
  return null;
};

export const selPart = () => (S.sel ? byUid(S.sel) : null);

export const isDetached = p => { const c = activeCanvas(); return !!c && c.detached.includes(p); };
