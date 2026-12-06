/* ==========================================================================
   domain/gene-bake.js
   ========================================================================== */

import { persist } from '../core/history.js';
import { EXT, RT, S, uid } from '../core/state.js';
import { alphaBoxAsync, imgDim, loadTextureEl } from '../core/texture-cache.js';
import { clamp, esc, icon, levDist, norm, round } from '../core/utils.js';
import { activeCanvas, pruneGlowLayers } from './model.js';
import { groupOf } from './part-actions.js';
import { TEX_ON_DISK } from './validation.js';
import { glowTint, variantNameFolder, variantTextureFolder } from './variant.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { apiSave } from '../services/host-api.js';
import { measureAlpha, parseRaceMod, textureKey } from '../services/race-import.js';
import { upperFirst } from '../ui/canvas-list.js';
import { renderInspector } from '../ui/inspector.js';
import { openModal, toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderAll } from '../ui/render-root.js';
import { renderStage } from '../ui/stage.js';
import { renderVariantPane } from '../ui/variant-pane.js';

/* ==========================================================================
   基因外观 / HAR bodyAddons → 烘焙组合贴图 + 带基因条件的异种
   ========================================================================== */
export function geneShortName(defName, labels) {
  const raw = String(defName || '');
  const lb = labels && labels.get ? (labels.get(raw) || '') : '';
  if (lb) {
    let s = lb.replace(/\bmoyo\b/gi, '').replace(/\bbioluminescence\b/gi, '')
      .replace(/\bskin pattern\b/gi, '').replace(/\bpattern\b/gi, '').trim();
    if (s) return upperFirst(s);
  }
  const tail = raw.split('_').filter(Boolean).pop() || raw;
  return upperFirst(tail.replace(/([a-z])([A-Z])/g, '$1 $2'));
}

function geneGroupLabel(genes, labels) {
  const txt = (genes || []).join(' ');
  if (/glow/i.test(txt)) return '发光';
  if (/skin|chemskin/i.test(txt)) return '皮肤';
  return '基因';
}

function geneStateActive(c) {
  const set = new Set();
  Object.keys((c && c.geneState) || {}).forEach(k => { const v = c.geneState[k]; if (v) set.add(v); });
  return set;
}

export function pickGeneVariant(c) {
  const active = geneStateActive(c);
  let best = null, bestP = -1;
  ((c && c.colorVariants) || []).forEach(v => {
    if (!v || !v.gen || !Array.isArray(v.genes) || !v.genes.length) return;
    if (!v.genes.every(g => active.has(g))) return;
    const p = Number(v.priority) || 0;
    if (p > bestP) { bestP = p; best = v; }
  });
  return best;
}

export function applyGeneState(c) {
  if (!c) return null;
  const v = pickGeneVariant(c);
  if (!S.ui.variantSel) S.ui.variantSel = {};
  S.ui.variantSel[c.id] = v ? v.id : null;
  try { renderVariantPane(); renderStage(); } catch (e) { }
  return v;
}

/* "Moyo/Head/MoyoAtenna_Left" -> 模组 Texture 索引里的 Moyo/Head/MoyoAtenna_Left_south */
function resolveAddonTexture(path, texFiles, dir) {
  const base = String(path || '').replace(/\.png$/i, '');
  if (!base) return '';
  const tries = dir ? [dir, 'south', ''] : ['south', ''];
  for (const d of tries) {
    const k = d ? base + '_' + d : base;
    if (texFiles.has(k)) return k;
  }
  const want = norm(base.split('/').pop());
  if (!want) return '';
  let best = '', bestScore = 0;
  texFiles.forEach((f, k) => {
    const bn = norm(String(k).split('/').pop().replace(/_(south|north|east|west)$/i, ''));
    if (!bn) return;
    let score;
    if (bn === want) score = 1;
    else if (bn.indexOf(want) >= 0 || want.indexOf(bn) >= 0) score = 0.88;
    else score = 1 - levDist(bn, want) / Math.max(bn.length, want.length);
    if (score > bestScore) { bestScore = score; best = k; }
  });
  return bestScore >= 0.55 ? best : '';
}

async function ensureExtTexture(key, file) {
  if (!key || !file) return '';
  if (!EXT.has(key)) {
    const url = URL.createObjectURL(file);
    const dim = await new Promise(r => {
      const im = new Image();
      im.onload = () => r([im.naturalWidth, im.naturalHeight]);
      im.onerror = () => r([64, 64]);
      im.src = url;
    });
    EXT.set(key, { url, w: dim[0], h: dim[1] });
  }
  return key;
}

function addonGlow(a) {
  return /glow/i.test(String((a && a.shaderType) || '')) || /glow/i.test(String((a && a.name) || ''));
}

async function bakeAddonLayers(layerDefs) {
  const imgs = [];
  let w = 0, h = 0;
  for (const L of layerDefs) {
    const im = await loadTextureEl(L.key);
    if (!im || !im.naturalWidth) continue;
    let src = im;
    if (L.tint) {
      try {
        const t = document.createElement('canvas');
        t.width = im.naturalWidth; t.height = im.naturalHeight;
        const tg = t.getContext('2d');
        tg.drawImage(im, 0, 0);
        tg.globalCompositeOperation = 'source-in';
        tg.fillStyle = L.tint;
        tg.fillRect(0, 0, t.width, t.height);
        src = t;
      } catch (e) { src = im; }
    }
    imgs.push({ im: src, glow: !!L.glow });
    w = Math.max(w, im.naturalWidth);
    h = Math.max(h, im.naturalHeight);
  }
  if (!imgs.length) return null;
  const cvs = document.createElement('canvas');
  cvs.width = w; cvs.height = h;
  const g = cvs.getContext('2d');
  imgs.forEach(({ im, glow }) => {
    g.globalCompositeOperation = glow ? 'lighter' : 'source-over';
    g.globalAlpha = 1;
    g.drawImage(im, 0, 0);
    if (glow) {
      // 轻微泛光，让烘焙图看起来“亮”，NHT 不跑 MoteGlow 着色器
      try {
        g.globalAlpha = 0.45;
        g.filter = 'blur(2px)';
        g.drawImage(im, 0, 0);
        g.filter = 'none';
      } catch (e) { }
    }
  });
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  // 裁到可见区域：NHT 的判定框是居中的，留着 512×512 透明边会让判定框盖住整个头
  let ax0 = w, ay0 = h, ax1 = -1, ay1 = -1;
  try {
    const d = g.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (d[(row + x) * 4 + 3] > 8) {
          if (x < ax0) ax0 = x; if (x > ax1) ax1 = x;
          if (y < ay0) ay0 = y; if (y > ay1) ay1 = y;
        }
      }
    }
  } catch (e) { }
  if (ax1 < ax0 || ay1 < ay0) return { data: cvs.toDataURL('image/png'), w, h, artW: w, artH: h };
  const pad = 2;
  const x0 = Math.max(0, ax0 - pad), y0 = Math.max(0, ay0 - pad);
  const x1 = Math.min(w - 1, ax1 + pad), y1 = Math.min(h - 1, ay1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  if (cw === w && ch === h) return { data: cvs.toDataURL('image/png'), w, h, artW: ax1 - ax0 + 1, artH: ay1 - ay0 + 1 };
  const c2 = document.createElement('canvas');
  c2.width = cw; c2.height = ch;
  c2.getContext('2d').drawImage(cvs, x0, y0, cw, ch, 0, 0, cw, ch);
  return { data: c2.toDataURL('image/png'), w: cw, h: ch, artW: ax1 - ax0 + 1, artH: ay1 - ay0 + 1 };
}

export async function saveBakedTexture(key, data, w, h) {
  let ok = false;
  try { ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data); } catch (e) { }
  EXT.set(key, { url: data, w: w || 64, h: h || 64 });
  if (ok) {
    try { TEX_ON_DISK.add(key); } catch (e) { }
    try { if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key); } catch (e) { }
  }
  return ok;
}

/* 第二层发光用的全透明底图 */
async function ensureEmptyTexture() {
  const key = 'Custom/NHTCD/Empty';
  if (!EXT.has(key)) {
    const cvs = document.createElement('canvas');
    cvs.width = 1; cvs.height = 1;
    const data = cvs.toDataURL('image/png');
    await saveBakedTexture(key, data, 1, 1);
  }
  return key;
}

/* 把 raw glow 做成“亮一点”的独立发光层：主层保留颜色，再叠一层模糊 bloom */
async function softGlowTexture(rawKey, outKey, alpha) {
  const im = await loadTextureEl(rawKey);
  if (!im || !im.naturalWidth) return '';
  const cvs = document.createElement('canvas');
  cvs.width = im.naturalWidth; cvs.height = im.naturalHeight;
  const g = cvs.getContext('2d');
  g.globalAlpha = alpha == null ? 0.8 : alpha;
  g.drawImage(im, 0, 0);
  // 模糊光晕：让发光层在游戏里也显得更亮，而不是单纯变透明
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = 0.5;
  try { g.filter = 'blur(4px)'; } catch (e) { }
  g.drawImage(im, 0, 0);
  try { g.filter = 'none'; } catch (e) { }
  const data = cvs.toDataURL('image/png');
  await saveBakedTexture(outKey, data, cvs.width, cvs.height);
  return outKey;
}

/* 直接把部位换成原始贴图（不裁剪），用于 base / Chemskin 天线 */
async function updatePartTextureRaw(p, newKey) {
  const oldKey = p.img;
  let oldBox = null, oldDim = [0, 0];
  try {
    if (oldKey) { oldDim = imgDim(oldKey); oldBox = await alphaBoxAsync(oldKey); }
  } catch (e) { }
  p.img = newKey;
  let nb = null, nd = [0, 0];
  try { nd = imgDim(newKey); nb = await alphaBoxAsync(newKey); } catch (e) { }
  if (oldBox && oldBox.ok !== false && nb && nb.ok !== false && nd[0]) {
    const osx = Number(p.sx) || 1, osy = Number(p.sy) || 1;
    const visW = oldBox.w * Math.abs(osx), visH = oldBox.h * Math.abs(osy);
    p.sx = round(clamp(visW / nb.w, 0.05, 12), 3);
    p.sy = round(clamp(visH / nb.h, 0.05, 12), 3);
    const ocx = p.x + ((oldBox.x0 + oldBox.w / 2) - oldDim[0] / 2) * osx;
    const ocy = p.y + ((oldBox.y0 + oldBox.h / 2) - oldDim[1] / 2) * osy;
    p.x = round(ocx - ((nb.x0 + nb.w / 2) - nd[0] / 2) * p.sx, 2);
    p.y = round(ocy - ((nb.y0 + nb.h / 2) - nd[1] / 2) * p.sy, 2);
    p.hb = [clamp(nb.w / nd[0], 0.02, 1), clamp(nb.h / nd[1], 0.02, 1)];
    p.hbox = null;
  }
}

function bodyTypeMatches(conds, bodyType) {
  const list = ((conds && conds.bodyTypes) || []).filter(Boolean);
  if (!list.length) return true;
  const bt = String(bodyType || '').toLowerCase();
  return list.some(x => String(x).toLowerCase() === bt);
}

function addonPartKeys(p) {
  return [p && p.nameEn, p && p.name, p && p.id].map(norm).filter(Boolean);
}

export function addonsForPart(c, p, addons) {
  const keys = addonPartKeys(p);
  const bp = [];
  const addBP = x => {
    if (!x) return;
    const a = norm(x.label), b = norm(x.def);
    if (a) bp.push(a);
    if (b) bp.push(b);
  };
  const raceParts = (c.race && c.race.bodyParts) || [];
  let nameHit = null;
  for (const x of raceParts) {
    const a = norm(x.label), b = norm(x.def);
    if ((a && keys.indexOf(a) >= 0) || (b && keys.indexOf(b) >= 0)) { nameHit = x; break; }
  }
  if (nameHit) addBP(nameHit);
  else raceParts.filter(x => Number(x.i) === Number(p.bid)).forEach(addBP);
  const out = [];
  (addons || []).forEach(a => {
    const al = norm(a.bodyPartLabel);
    const ad = norm(a.bodyPartDef);
    if (al && (keys.indexOf(al) >= 0 || bp.indexOf(al) >= 0)) { out.push(a); return; }
    if (ad && (keys.indexOf(ad) >= 0 || bp.indexOf(ad) >= 0)) { out.push(a); return; }
    if (al && keys.some(k => k.indexOf(al) >= 0 || al.indexOf(k) >= 0)) out.push(a);
  });
  return out.sort((x, y) => (x.order || 0) - (y.order || 0));
}

/* t115：bodyAddon（耳/尾/翅…）没有对应的“身体部位贴图”。
   以前只能被 findTex 的模糊匹配随机配一张（Yuran 的耳朵就配到过头盔图），
   这里按 addon 的 bodyPart 条件找到对应部位，再用 addon 自己的正面图当底稿。 */
export function addonArtForPart(res, rp) {
  const addons = ((res && res.race && res.race.addons) || [])
    .filter(a => a && a.path)
    .filter(a => !/hair/i.test(String(a.path) + ' ' + String(a.name || '')))
    // 服装层（TR_Apparel_out / Non_SI …）也是 bodyAddon，但它们由衣服决定，不能当身体部位
    .filter(a => !/apparel|cloth|gear|armor/i.test(String(a.path) + ' ' + String(a.name || '')));
  if (!addons.length) return null;
  const kd = norm(rp.defName || ''), kl = norm(rp.label || '');
  // 先按左右标签找（Left ear / Right ear），找不到才退回按 def 找 ——
  // 否则左右耳 def 都叫 Ear，会一起配到第一条 addon（右耳显示左耳图）。
  const labelHits = addons.filter(a => {
    const al = norm(a.bodyPartLabel || '');
    return al && (al === kl || al.indexOf(kl) >= 0 || kl.indexOf(al) >= 0);
  });
  // Nyaron 这种同标签有 Back/Front 两套：正面视图要 Front（Back 的 _south 是全透明）
  labelHits.sort((a, b) => {
    const fa = /front/i.test(String(a.path) + ' ' + String(a.name || '')) ? 0 : 1;
    const fb = /front/i.test(String(b.path) + ' ' + String(b.name || '')) ? 0 : 1;
    return fa - fb || (a.order || 0) - (b.order || 0);
  });
  const hit = labelHits[0] || addons.find(a => {
    const ad = norm(a.bodyPartDef || '');
    return ad && (ad === kd || kd.indexOf(ad) === 0);
  });
  if (!hit) return null;
  const keys = new Set(((res.assets || []).concat(res.hairs || [], res.masks || []))
    .map(x => String((x && x.key) || '').toLowerCase()));
  for (const cand of [hit.path + '_south', hit.path + '_east', hit.path]) {
    const k = String(cand).toLowerCase();
    if (keys.has(k) || keys.has(k + '.png')) return { path: cand, addon: hit };
  }
  return null;
}

function addonLayerOptions(addon, bodyType) {
  const map = new Map();
  ((addon && addon.rules) || []).forEach(r => {
    const genes = ((r.conds && r.conds.genes) || []).filter(Boolean);
    if (!genes.length) return;
    if (!bodyTypeMatches(r.conds, bodyType)) return;
    if (((r.conds && r.conds.hediffs) || []).length) return;   // Hediff 条件交给普通异种
    const key = genes.slice().sort().join('|');
    if (!map.has(key)) map.set(key, { genes, path: r.path || addon.path, order: r.order || 0 });
  });
  return [...map.values()];
}

function comboProduct(axes, limit) {
  let out = [[]];
  for (const axis of axes) {
    const next = [];
    for (const prev of out) {
      for (const opt of axis) {
        next.push(prev.concat([opt]));
        if (next.length >= limit) break;
      }
      if (next.length >= limit) break;
    }
    out = next;
    if (out.length >= limit) break;
  }
  return out.slice(0, Math.max(1, limit));
}

function partFileBase(p) {
  let raw = String((p && (p.nameEn || p.name || p.id)) || 'part');
  if (/[^\x00-\x7F]/.test(raw) && p && p.id) raw = String(p.id);
  let s = raw.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) s = 'part';
  return s.toLowerCase();
}

function geneRank(genes, allGlowGenes) {
  const glow = (genes || []).find(g => /glow/i.test(g));
  if (!glow) return 5;
  const i = (allGlowGenes || []).indexOf(glow);
  return i >= 0 ? Math.max(1, 10 - i) : 5;
}

async function updatePartBaseImage(p, newKey, baked) {
  const oldKey = p.img;
  let oldBox = null, oldDim = [0, 0];
  try {
    if (oldKey) { oldDim = imgDim(oldKey); oldBox = await alphaBoxAsync(oldKey); }
  } catch (e) { }
  p.img = newKey;
  const oldSx = Number(p.sx) || 1, oldSy = Number(p.sy) || 1;
  if (oldBox && oldBox.ok !== false && baked && baked.artW > 0 && baked.artH > 0) {
    // 旧图的可见尺寸（画布单位）→ 新图（裁过）用同样的可见尺寸，避免裁图尺寸变化导致尾巴突然爆炸
    const visW = oldBox.w * Math.abs(oldSx), visH = oldBox.h * Math.abs(oldSy);
    p.sx = round(clamp(visW / baked.artW, 0.05, 12), 3);
    p.sy = round(clamp(visH / baked.artH, 0.05, 12), 3);
  }
  if (oldBox && oldBox.ok !== false && oldDim[0]) {
    // 旧图的可见中心（画布坐标）→ 新图（裁过）直接以它为中心
    const acx = p.x + ((oldBox.x0 + oldBox.w / 2) - oldDim[0] / 2) * oldSx;
    const acy = p.y + ((oldBox.y0 + oldBox.h / 2) - oldDim[1] / 2) * oldSy;
    p.x = round(acx, 2);
    p.y = round(acy, 2);
  }
  if (baked && baked.w > 0 && baked.h > 0 && baked.artW > 0) {
    p.hb = [clamp(baked.artW / baked.w, 0.02, 1), clamp(baked.artH / baked.h, 0.02, 1)];
    p.hbox = null;
  }
}

/* 主入口：读模组文件夹 → 解析被选中种族的 bodyAddons → 给匹配到的部位烘焙组合图并生成基因异种 */
function followRotFromImage(p) {
  const m = String((p && (p.img || p.name || '')) || '').match(/_r(-?\d+(?:\.\d+)?)/);
  if (m) return Number(m[1]);
  return Number.isFinite(Number(p && p.rot)) ? Number(p.rot) : 0;
}

/* P1：自动变换的候选规则从「非标准 colorChannel」改为「不是头发 addon」。
   旧规则把 colorChannel=hair 的 addon（Nyaron 的耳朵/尾巴、大量种族的角/耳/尾）全部排除，
   导致这些部位永远看不到「自动变换」开关；头发本身仍要排除（由发型系统绘制）。
   P2：一个部位同时匹配多条 addon 时，优先「south 方向真有像素」的那条
   （健康面板娃娃是正面视图），其次按名字 Front/Back 兜底 —— Nyaron 一只耳朵同时挂了
   Back/Front 两条 addon，而 Back 的 south 图是全透明，选错就等于耳朵消失。 */
const FOLLOW_HAIR_WORDS = /hair|ahoge|bangs|ponytail|twintail|braid|呆毛/i;

export function isHairLikeAddon(a) {
  return FOLLOW_HAIR_WORDS.test(String((a && (a.path || a.name)) || ''));
}

/* southArt：Map<addon.path, true|false|null>，只有 scanFollowParts 会预先量好；
   其它调用点拿不到像素数据时传 null（退回 Front/Back 名字判断）。 */
export function followRank(a, pn, southArt, img) {
  const an = String((a && (a.name || a.path)) || '').toLowerCase();
  const base = String((a && a.path) || '');
  let n = 0;
  // 部位当前贴图就是这条 addon 的画（例如 Cat_RightFrontEar_south）时优先绑定同一条，
  // 否则左右耳会一起绑到左边那条，右耳就变成左耳的镜像。
  if (img && base) { const bp = base.toLowerCase(); if (String(img).toLowerCase().indexOf(bp) === 0) n += 2000; }
  if (/halo|光环|aureole/.test(an)) n += 10;
  if (/halo|光环|aureole/.test(pn) && /halo|光环|aureole/.test(an)) n += 6;
  if (/highlight|battle/.test(an) && !/highlight|battle/.test(pn)) n -= 8;
  if (String((a && a.bodyPartLabel) || '').trim()) n += 1;
  const sa = (southArt && base) ? southArt.get(base) : undefined;
  if (sa === true) n += 1000;
  else if (sa === false) n -= 1000;
  if (/front/.test(an)) n += 100;
  else if (/back/.test(an)) n -= 100;
  return n;
}

/* t124：左右部位必须配到同侧的 bodyAddon。
   Yuran 的两只耳朵都被配成 Ear/R（自动变换后左耳显示右耳贴图），
   因为 bodyAddon 的 bodyPartLabel 对左右耳都是 "Ear"，排序挑到了同一个候选。 */
function partSideKey(p) {
  const s = String((p && (p.name || p.nameEn || '')) || '') + ' ' + String((p && p.id) || '');
  if (/左|left|u5de6/i.test(s)) return 'L';
  if (/右|right|u53f3/i.test(s)) return 'R';
  return '';
}

function addonSideKey(a) {
  if (!a) return '';
  const path = String(a.path || '');
  const m = path.match(/\/(L|R)\//);
  if (m) return m[1];
  const s = path + ' ' + String(a.bodyPartLabel || '') + ' ' + String(a.name || '');
  if (/左|left/i.test(s)) return 'L';
  if (/右|right/i.test(s)) return 'R';
  return '';
}

function swapSidePath(path, want) {
  const p = String(path || '').replace(/\\/g, '/');
  const segs = p.split('/');
  const wantTok = want === 'L' ? 'L' : 'R';
  const badTok = want === 'L' ? 'R' : 'L';
  let changed = false;
  for (let i = 0; i < segs.length; i += 1) {
    if (segs[i] === badTok) { segs[i] = wantTok; changed = true; }
  }
  const last = segs[segs.length - 1] || '';
  if (last) {
    if (last.slice(-1) === badTok) { segs[segs.length - 1] = last.slice(0, -1) + wantTok; changed = true; }
    else if (last.indexOf(badTok) >= 0) { segs[segs.length - 1] = last.split(badTok).join(wantTok); changed = true; }
  }
  return changed ? segs.join('/') : '';
}

export function markFollowParts(c, race, addonList, southArt) {
  let n = 0;
  (c.parts || []).forEach(p => {
    if (p) {
      p.followDetected = false;
      p.followAddon = '';
      p.followPath = '';
      p.followChannel = '';
      p.followRot = 0;
      p.followScore = 0;
    }
  });
  (c.parts || []).forEach(p => {
    if (!p) return;
    let aa = [];
    try { aa = addonsForPart(c, p, addonList || []); } catch (e) { aa = []; }
    const cand = aa.filter(a => a && !isHairLikeAddon(a));
    if (!cand.length) return;
    const pn = String((p.name || p.nameEn || '') + ' ' + (p.img || '') + ' ' + (p.id || '')).toLowerCase();
    const pimg = String(p.img || '').toLowerCase();
    const ranked = cand.slice().sort((x, y) => followRank(y, pn, southArt, pimg) - followRank(x, pn, southArt, pimg));
    let a = ranked[0];
    // t124：同侧优先；没有同侧候选就把路径左右互换（并用 _south 图确认真存在）
    const want = partSideKey(p);
    if (want) {
      const sameSide = cand.filter(x => addonSideKey(x) === want);
      if (sameSide.length) {
        a = sameSide.slice().sort((x, y) => followRank(y, pn, southArt, pimg) - followRank(x, pn, southArt, pimg))[0];
      } else {
        const alt = swapSidePath(a.path, want);
        if (alt) {
          const known = southArt && southArt.has(alt) ? southArt.get(alt) : null;
          if (known === true || known === null) a = Object.assign({}, a, { path: alt, name: alt });
        }
      }
    }
    p.followDetected = true;
    p.followAddon = String(a.name || a.path || '');
    p.followPath = String(a.path || '');
    p.followChannel = String(a.colorChannel || '');
    p.followRot = followRotFromImage(p);
    p.followScore = followRank(a, pn, southArt, pimg);
    n++;
  });
  return n;
}

/* P2 取数：从这次选中的模组文件夹里直接找 <addon.path>_south.png，量它是否真有像素。
   不能依赖 EXT：贴图可能还没注册，imgURL 会退回占位图，量出来全是"有像素"，
   反而把"只有空白图"的 addon 判成可用。找不到文件就记 null = 未知，不参与排序。 */
export async function addonSouthArtMap(addons, raw) {
  const files = new Map();
  const addFile = (f, p) => {
    const rel = String(p || '').replace(/\\/g, '/');
    if (!rel || !/\.png$/i.test(rel)) return;
    const m = rel.match(/(?:^|\/)Textures\/(.+)$/i);
    if (!m) return;
    const key = m[1].replace(/\.png$/i, '').toLowerCase();
    if (key && !files.has(key)) files.set(key, f);
  };
  (raw || []).forEach(x => {
    if (!x) return;
    let f = null, p = '';
    if (x.file) { f = x.file; p = x.path || x.file.__relPath || x.file.webkitRelativePath || x.file.name; }
    else if (typeof File !== 'undefined' && x instanceof File) { f = x; p = x.__relPath || x.webkitRelativePath || x.name; }
    if (f) addFile(f, p);
  });
  const out = new Map();
  for (const a of (addons || [])) {
    const base = String((a && a.path) || '');
    if (!base || out.has(base)) continue;
    const f = files.get((base + '_south').toLowerCase());
    if (!f) { out.set(base, null); continue; }
    let url = '';
    try {
      url = URL.createObjectURL(f);
      const box = await measureAlpha(url);
      out.set(base, !!(box && box[2] > 0 && box[3] > 0));
    } catch (e) { out.set(base, null); }
    if (url) { try { URL.revokeObjectURL(url); } catch (e) { } }
  }
  return out;
}

export async function scanFollowParts(inputFiles) {
  const c = activeCanvas();
  if (!c) { toast('先在左边选一张画布', true); return; }
  if (!c.race) { toast('这张画布不是从种族模组导入的，没有 bodyAddons 可扫描', true); return; }
  const raw = Array.from(inputFiles || []);
  if (!raw.length) { toast('没有选择文件', true); return; }
  const files = raw.map(x => {
    if (x && x.file) {
      try { Object.defineProperty(x.file, '__relPath', { value: String(x.path || x.file.name || ''), configurable: true }); } catch (e) { }
      return x.file;
    }
    return x;
  });
  let res;
  try { res = await parseRaceMod(files); } catch (e) { toast('解析失败：' + e.message, true); return; }
  const races = res.races || [];
  const want = String((c.race && c.race.defName) || '');
  const race = races.find(r => r.defName === want)
    || races.find(r => r.label === (c.race && c.race.label))
    || (res.race ? races.find(r => r.defName === res.race.defName) : null)
    || races[0];
  if (!race || !race.addons || !race.addons.length) { toast('选中的模组里没有解析到 bodyAddons', true); return; }
  const addonList = (race.addons || []).filter(a => !/hair/i.test(String(a.path || '') + ' ' + String(a.name || '')));
  // P2：先量每条 addon 的 south 贴图（正面视图）是否真有像素，再挑候选
  let southArt = null;
  try { toast('正在检查 bodyAddons 的正面贴图…'); southArt = await addonSouthArtMap(addonList, raw); } catch (e) { southArt = null; }
  const n = markFollowParts(c, race, addonList, southArt);
  persist();
  if (n) {
    const marked = (c.parts || []).filter(p => p && p.followDetected);
    const first = marked.slice().sort((a, b) => (Number(b.followScore) || 0) - (Number(a.followScore) || 0))[0];
    if (first) {
      S.sel = first.uid;
      try {
        const g = groupOf(first);
        if (!S.ui.closed) S.ui.closed = {};
        S.ui.closed[g] = false;
        S.ui.allClosed = false;
      } catch (e) { }
    }
    renderAll();
  } else {
    renderTree(); renderInspector();
  }
  toast(n ? `已标记 ${n} 个可自动变换部位（已选中第一个，开关默认关闭）` : '没有找到自定义 colorChannel 的 bodyAddon 部位');
}

export async function buildGeneLooks(inputFiles, opts) {
  const c = activeCanvas();
  if (!c) { toast('先在左边选一张画布', true); return null; }
  try { pruneGlowLayers(c); } catch (e) { }
  if (!c.race) { toast('这张画布不是从种族模组导入的，没有 bodyAddons 可解析', true); return null; }
  const raw = Array.from(inputFiles || []);
  if (!raw.length) { toast('没有选择文件', true); return null; }
  const files = raw.map(x => {
    if (x && x.file) {
      try { Object.defineProperty(x.file, '__relPath', { value: String(x.path || x.file.name || ''), configurable: true }); } catch (e) { }
      return x.file;
    }
    return x;
  });
  toast('正在解析模组 bodyAddons…');
  let res;
  try { res = await parseRaceMod(files); }
  catch (e) { toast('解析失败：' + e.message, true); return null; }
  const races = res.races || [];
  const want = String((c.race && c.race.defName) || '');
  let race = races.find(r => r.defName === want)
    || races.find(r => r.label === (c.race && c.race.label))
    || races.find(r => r.addons && r.addons.length)
    || (res.race ? races.find(r => r.defName === res.race.defName) : null)
    || races[0];
  if (!race || !race.addons || !race.addons.length) {
    toast('选中的模组里没有解析到 bodyAddons（要选种族模组根目录，含 1.6/Defs 与 Textures）', true);
    return null;
  }
  // 头发走发型系统，不参与基因外观烘焙
  const addonList = race.addons.filter(a => !/hair/i.test(String(a.path || '') + ' ' + String(a.name || '')));
  try { markFollowParts(c, race, addonList); } catch (e) { }
  const labels = new Map(((res.geneLabels || [])).map(x => [x.defName, x.label]));

  // 模组贴图索引：Textures/xxx.png -> File
  const texFiles = new Map();
  raw.forEach(x => {
    const f = x && x.file ? x.file : x;
    const fp = String((x && x.file ? (x.path || x.file.__relPath || x.file.webkitRelativePath || x.file.name)
      : (x.__relPath || x.webkitRelativePath || x.name)) || '').replace(/\\/g, '/');
    if (f && /(^|\/)Textures\/.*\.png$/i.test(fp)) {
      try { texFiles.set(textureKey(fp), f); } catch (e) { }
    }
  });
  if (!texFiles.size) { toast('模组里没有 Textures/*.png', true); return null; }

  // 匹配部位 + 组装层
  const matches = [];
  (c.parts || []).forEach(p => {
    if (p && p.glowLayer) return;   // 发光层不是独立目标，避免生成“天线·发光·发光”
    const aa = addonsForPart(c, p, addonList);
    if (!aa.length) return;
    // bodyAddon 写了 colorChannel=hair（Kiiro/Wolfein/Miho 的耳朵尾巴）→ 自动标记跟随发色
    if (aa.some(a => String((a && a.colorChannel) || '').toLowerCase() === 'hair')) p.hairTint = true;
    const layers = aa.map((a, i) => ({
      addon: a,
      isBase: i === 0,
      glow: addonGlow(a),
      options: addonLayerOptions(a, c.bodytype),
    }));
    matches.push({ part: p, layers });
  });
  if (!matches.length) {
    toast('bodyAddons 里的 bodyPartLabel 没对上画布部位（部位英文名要能和 bodyPartLabel 对上）', true);
    return null;
  }

  // 只保留至少有一层能解析到贴图的匹配
  for (const m of matches) {
    for (const L of m.layers) {
      L.baseKey = resolveAddonTexture(L.addon.path, texFiles);
      if (L.baseKey) await ensureExtTexture(L.baseKey, texFiles.get(L.baseKey));
      const opts2 = [];
      for (const o of L.options) {
        const key = resolveAddonTexture(o.path, texFiles);
        if (!key) continue;
        await ensureExtTexture(key, texFiles.get(key));
        opts2.push(Object.assign({}, o, { key }));
      }
      L.options = opts2;
    }
    m.valid = m.layers.some(L => L.baseKey || L.options.length);
  }
  const validMatches = matches.filter(m => m.valid);
  if (!validMatches.length) { toast('找到了部位，但 addon 贴图路径没解析出来', true); return null; }

  let chosen = null;
  if (opts && Array.isArray(opts.uids)) chosen = opts.uids;
  else if (opts && opts.autoParts) chosen = validMatches.map(m => m.part.uid);
  else {
    chosen = await pickGeneLookParts(validMatches);
    if (!chosen || !chosen.length) return null;
  }
  const targets = validMatches.filter(m => chosen.indexOf(m.part.uid) >= 0);
  if (!targets.length) { toast('没有选中任何部位', true); return null; }

  // 保留已有的基因异种，不覆盖；仅补缺新增
  if (!Array.isArray(c.colorVariants)) c.colorVariants = [];
  c.colorVariants = c.colorVariants.filter(Boolean);
  const geneKeyOf = (genes) => (Array.isArray(genes)
    ? genes.map(g => String(g || '').trim().toLowerCase()).filter(Boolean).slice().sort().join('|')
    : '');
  const existingGenKeys = new Set(
    c.colorVariants.map(v => geneKeyOf(v && v.genes)).filter(Boolean)
  );
  const hadExistingGen = c.colorVariants.some(v => v && v.gen);
  const skippedGenKeys = new Set();

  const raceDir = variantTextureFolder(c);
  // 有些发光层（例如尾巴）没有写 <Gene For="Glow_Blue">，Blue 就是它的默认 path。
  // 把“其它发光层已经出现的、这一层没有的”颜色补成 base path 选项。
  const glowUnion = [...new Set(
    targets.flatMap(m => m.layers.flatMap(L => (L.options || []).flatMap(o => o.genes || [])))
  )].filter(g => /glow/i.test(g));
  for (const m of targets) {
    for (const L of m.layers) {
      if (L.isBase || !L.glow || !L.baseKey || !L.options.length) continue;
      const have = new Set(L.options.flatMap(o => (o.genes || [])).filter(g => /glow/i.test(g)));
      glowUnion.forEach(g => {
        if (!have.has(g)) L.options.push({ genes: [g], path: '', key: L.baseKey, order: 9999 });
      });
    }
  }
  const allGlowGenes = [...new Set(
    targets.flatMap(m => m.layers.flatMap(L => L.options.flatMap(o => o.genes)))
  )].filter(g => /glow/i.test(g));
  const groupMap = new Map();
  for (const m of targets) {
    for (const L of m.layers) {
      const gGenes = [...new Set(L.options.flatMap(o => o.genes))];
      if (!gGenes.length) continue;
      const gkey = gGenes.slice().sort().join('|');
      if (!groupMap.has(gkey)) groupMap.set(gkey, { genes: gGenes, label: geneGroupLabel(gGenes, labels) });
    }
  }
  const stateMap = new Map();   // genesKey -> { genes, parts:[{p,key}] }
  const refByPart = new Map();   // 基准可见尺寸 / 中心，用于把不同尺寸的异种图对齐
  const bakedKeys = [];
  let baked = 0;

  const tailTargets = targets.filter(m => m.layers.some(L => /tail|尾/i.test(
    String((L.addon && L.addon.name) || '') + ' ' + String((L.addon && L.addon.path) || ''))));
  const antennaTargets = targets.filter(m => tailTargets.indexOf(m) < 0);

  // 天线：base 部位保持原始贴图；另建一个同 bid、layer+1 的透明发光层部位。
  // 发光层只放软化后的 glow 图，由异种单独覆盖，底图不再被 additive 冲掉。
  const emptyKey = antennaTargets.length ? await ensureEmptyTexture() : '';
  for (const m of antennaTargets) {
    const parts = m.part;
    const baseLayer = m.layers.find(L => L.isBase) || m.layers[0];
    const glowLayer = m.layers.find(L => L.glow) || m.layers[1];
    if (!baseLayer || !glowLayer || !baseLayer.baseKey) continue;
    const existGp = (c.parts || []).find(x => x && x.glowLayer && x.glowFor === parts.uid);
    if (!existGp) await updatePartTextureRaw(parts, baseLayer.baseKey);
    const chemOpt = (baseLayer.options || []).find(o => (o.genes || []).some(g => /chemskin/i.test(g)));
    const chemKey = chemOpt ? chemOpt.key : '';
    const glowRaw = {};
    for (const o of (glowLayer.options || [])) {
      const gene = (o.genes || []).find(g => /glow/i.test(g));
      if (!gene || !o.key || glowRaw[gene]) continue;
      glowRaw[gene] = o.key;
    }
    let gp = existGp;
    if (!gp) {
      gp = {
        uid: uid(), id: (parts.id || 'part') + '_Glow',
        name: String(parts.name || '部位') + '·发光',
        nameEn: String(parts.nameEn || parts.name || 'part') + ' glow',
        kind: parts.kind, bid: parts.bid, img: emptyKey,
        x: parts.x, y: parts.y, sx: parts.sx, sy: parts.sy,
        flip: false, rot: 0, layer: (Number(parts.layer) || 0) + 1, extra: 0,
        hb: [0.9, 0.9], armor: false, vis: true, locked: false,
        state: 'ok', sev: 0, wound: 'cut', prosth: null,
        overHair: !!parts.overHair, linkTop: !!parts.linkTop, desat: !!parts.desat, desatDefaultOff: !!parts.desatDefaultOff,
        atlas: null, uv: null, custom: false, source: parts.source || 'race',
        glowLayer: true, glowFor: parts.uid,
      };
      c.parts.push(gp);
    }
    m.glowPart = gp;
    m.chemKey = chemKey;
    m.glowRaw = glowRaw;
  }

  for (const m of targets) {
    const parts = m.part;
    const layers = m.layers;
    const isTailLook = layers.some(L => /tail|尾/i.test(
      String((L.addon && L.addon.name) || '') + ' ' + String((L.addon && L.addon.path) || '')));
    // 每层：[null, ...gene options]；base 层 null = 默认图，overlay 层 null = 不画
    const axes = layers.map(L => [null].concat(L.options));
    const combos = comboProduct(axes, 64);
    for (const combo of combos) {
      const genes = [];
      let label = '';
      combo.forEach((sel, i) => {
        if (!sel) return;
        (sel.genes || []).forEach(g => { if (genes.indexOf(g) < 0) genes.push(g); });
      });
      if (genes.length) {
        label = genes.map(g => geneShortName(g, labels)).join(' + ');
        if (genes.some(g => /glow/i.test(g)) && !/glow$/i.test(label)) label += ' glow';
      }
      const geneKey = genes.slice().sort().join('|');
      const normGeneKey = geneKeyOf(genes);
      if (genes.length && existingGenKeys.has(normGeneKey)) {
        skippedGenKeys.add(normGeneKey);
        continue;
      }
      if (!isTailLook) {
        // 天线：base 层只在 Chemskin 状态覆盖；glow 层只在发光状态覆盖。
        const st = stateMap.get(geneKey) || { genes: genes.slice(), label, parts: [] };
        const chem = genes.some(g => /chemskin/i.test(g));
        const glowGene = genes.find(g => /glow/i.test(g));
        if (chem && m.chemKey) st.parts.push({ p: parts, key: m.chemKey });
        if (glowGene && m.glowRaw && m.glowRaw[glowGene]) {
          const folder = variantNameFolder({ label });
          const outKey = 'Custom/' + raceDir + '/' + folder + '/' + partFileBase(parts) + '_Glow';
          const sk = await softGlowTexture(m.glowRaw[glowGene], outKey, 0.8);
          if (sk) {
            baked++; bakedKeys.push(sk);
            st.parts.push({ p: m.glowPart, key: sk });
          }
        }
        if (st.parts.length) stateMap.set(geneKey, st);
        continue;
      }
      const layerDefs = [];
      if (isTailLook) {
        // 尾巴用 east：south 的 glow 贴图是空图；Moyo/Body 的 east 套是完整 512 画布，
        // base / glow 对齐，再把 glow 按 Blue/Purple/Violet 染色。
        const glowGene = genes.find(g => /glow/i.test(g));
        const chem = genes.some(g => /chemskin/i.test(g));
        const basePath = chem ? 'Moyo/Tail/ChemSkinTail' : 'Moyo/Body/MoyoTail';
        const baseKey = resolveAddonTexture(basePath, texFiles, 'east');
        if (baseKey) {
          await ensureExtTexture(baseKey, texFiles.get(baseKey));
          layerDefs.push({ key: baseKey, glow: false });
        }
        if (glowGene) {
          const glowPath = chem ? 'Moyo/Tail/ChemSkinTailGlow'
            : /blue/i.test(glowGene) ? 'Moyo/Body/MoyoTailGlow'
              : /purple/i.test(glowGene) ? 'Moyo/Body/MoyoTailGlowA'
                : 'Moyo/Body/MoyoTailGlowB';
          const gk = resolveAddonTexture(glowPath, texFiles, 'east');
          if (gk) {
            await ensureExtTexture(gk, texFiles.get(gk));
            layerDefs.push({ key: gk, glow: true, tint: glowTint(glowGene) });
          }
        }
      } else {
        layers.forEach((L, i) => {
          const sel = combo[i];
          let key = '';
          const glow = L.glow;
          if (sel) key = sel.key || L.baseKey;
          else if (!L.options.length || L.isBase) key = L.baseKey;
          if (key) layerDefs.push({ key, glow });
        });
      }
      if (!layerDefs.length) continue;
      const b = await bakeAddonLayers(layerDefs);
      if (!b) continue;
      const isBase = !genes.length;
      if (isBase && hadExistingGen && parts.img) {
        const rw = Math.abs(Number(parts.sx) || 1) * b.artW;
        const rh = Math.abs(Number(parts.sy) || 1) * b.artH;
        refByPart.set(parts.uid, { x: parts.x, y: parts.y, w: rw, h: rh });
        continue;
      }
      const folder = isBase ? 'Base' : variantNameFolder({ label });
      const key = 'Custom/' + raceDir + '/' + folder + '/' + partFileBase(parts);
      const ok = await saveBakedTexture(key, b.data, b.w, b.h);
      if (ok) baked++;
      bakedKeys.push(key);
      if (isBase) {
        await updatePartBaseImage(parts, key, b);
        const rw = Math.abs(Number(parts.sx) || 1) * b.artW;
        const rh = Math.abs(Number(parts.sy) || 1) * b.artH;
        refByPart.set(parts.uid, { x: parts.x, y: parts.y, w: rw, h: rh });
      } else {
        const st = stateMap.get(geneKey) || { genes: genes.slice(), label, parts: [] };
        st.parts.push({ p: parts, key, artW: b.artW, artH: b.artH });
        stateMap.set(geneKey, st);
      }
    }
  }

  // 生成异种（仅补缺；已有基因组合直接跳过）
  let added = 0;
  const stamp = Date.now().toString(36);
  stateMap.forEach((st, geneKey) => {
    if (!st.genes.length || !st.parts.length) return;
    const nk = geneKeyOf(st.genes);
    if (existingGenKeys.has(nk)) { skippedGenKeys.add(nk); return; }
    const label = st.label || st.genes.map(g => geneShortName(g, labels)).join(' + ');
    const priority = 1000 + st.genes.length * 100 + geneRank(st.genes, allGlowGenes);
    const v = { id: 'g' + stamp + added, label, genes: st.genes.slice(), priority, gen: true, parts: {} };
    st.parts.forEach(({ p, key, artW, artH }) => {
      const rec = { img: key };
      const ref = refByPart.get(p.uid);
      if (ref && artW > 0 && artH > 0) {
        rec.x = ref.x;
        rec.y = ref.y;
        rec.sx = round(ref.w / artW, 4);
        rec.sy = round(ref.h / artH, 4);
        rec.auto = true;
      }
      v.parts[p.uid] = rec;
    });
    c.colorVariants.push(v);
    existingGenKeys.add(nk);
    added++;
  });

  // 基因分组（UI 下拉，保留已选状态）
  const groups = [...groupMap.values()].map((g, i) => ({
    key: 'g' + i,
    label: g.label,
    genes: g.genes.slice(),
  }));
  const prevGeneState = (c.geneState && typeof c.geneState === 'object') ? c.geneState : {};
  const nextGeneState = {};
  groups.forEach(g => {
    const prevVal = prevGeneState[g.key];
    nextGeneState[g.key] = (prevVal && g.genes.indexOf(prevVal) >= 0) ? prevVal : '';
  });
  c.geneGroups = groups;
  c.geneState = nextGeneState;
  c.geneLook = { race: race.defName, at: Date.now(), parts: targets.map(m => m.part.uid), baked: bakedKeys.length };
  if (!S.ui.variantSel) S.ui.variantSel = {};
  if (S.ui.variantSel[c.id] && !(c.colorVariants || []).some(v => v && v.id === S.ui.variantSel[c.id])) {
    S.ui.variantSel[c.id] = null;
  }
  const skipped = skippedGenKeys.size;
  if (!(opts && opts.quiet)) {
    renderAll();
    persist();
    try { saveAllCanvasFiles(true); } catch (e) { }
    if (added > 0) {
      toast(`已生成 ${added} 个基因异种${skipped ? `（跳过已有 ${skipped} 个）` : ''}（${targets.length} 个部位 · ${bakedKeys.length} 张烘焙图）；到「项目」页导出补丁后游戏生效`);
    } else if (skipped > 0) {
      toast(`已有 ${skipped} 个基因异种均已存在，已全部跳过（未覆盖）`);
    } else {
      toast('没有需要新增的基因异种');
    }
  }
  return { variants: added, skipped, parts: targets.length, baked: bakedKeys.length, groups, keys: bakedKeys };
}

function pickGeneLookParts(matches) {
  return new Promise(resolve => {
    if (!S.ui) S.ui = {};
    S.ui.geneLookResolve = resolve;
    const looksAntenna = m => {
      const txt = String((m.part && (m.part.nameEn || '')) + ' ' + (m.part && (m.part.name || '')) + ' ' +
        m.layers.map(L => (L.addon && L.addon.name) || '').join(' '));
      return /antenna|antennae|tail|尾巴|天线/i.test(txt);
    };
    const ant = matches.filter(looksAntenna);
    const def = new Set((ant.length ? ant : matches).map(m => m.part.uid));
    const rows = matches.map(m => {
      const addonNames = m.layers.map(L => (L.addon && (L.addon.name || L.addon.path)) || '').filter(Boolean).join(' / ');
      return `<label style="display:flex;gap:8px;align-items:flex-start;padding:7px 8px;border:1px solid #2b3236;border-radius:5px;margin:5px 0;cursor:pointer">
        <input type="checkbox" value="${esc(m.part.uid)}"${def.has(m.part.uid) ? ' checked' : ''} style="margin-top:2px">
        <span style="min-width:0"><b style="font-size:11px">${esc(m.part.name || m.part.nameEn || m.part.id)}</b>
          <em style="display:block;font:9px/1.5 var(--font-mono);color:#8b949a;font-style:normal">${esc(m.part.nameEn || '')} · ${esc(addonNames)}</em></span>
      </label>`;
    }).join('');
    openModal(`<div style="width:min(560px,92vw)">
      <div class="modal__head"><span class="idx">GENE LOOK</span><h3>选择要生成基因外观的部位</h3>
        <button class="iconbtn x" data-act="gene-look-cancel">${icon('x')}</button></div>
      <div class="modal__body">
        <p class="mini-note" style="margin:0 0 8px">默认勾选天线；可以勾选头 / 尾巴 / 躯干等带发光层的部位。生成会覆盖这些部位当前的贴图和上一轮生成的基因异种。</p>
        <div style="max-height:46vh;overflow:auto">${rows}</div>
      </div>
      <div class="modal__foot"><button class="btn" data-act="gene-look-cancel">取消</button>
        <button class="btn btn--primary" data-act="gene-look-go">生成</button></div></div>`);
  });
}

export function bindGeneBakeEvents() {
  document.addEventListener('change', e => {
    const el = e.target && e.target.closest ? e.target.closest('[data-act="gene-set"]') : null;
    if (!el) return;
    const c = activeCanvas();
    if (!c) return;
    if (!c.geneState) c.geneState = {};
    c.geneState[el.dataset.g] = el.value || '';
    applyGeneState(c);
    persist();
  });
}
