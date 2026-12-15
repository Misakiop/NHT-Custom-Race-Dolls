/* ==========================================================================
   services/art-store.js
   ========================================================================== */

import { ASSETS, DETAILS } from '../core/data.js';
import { CUSTOM, EXT, RT, S } from '../core/state.js';
import { $, esc, icon } from '../core/utils.js';
import { HAIR_FIT_KEY, hairFits, hairIsBackName, hairIsSideDirName, hairPathIsBackDir, hairSubCatOf } from '../domain/hair.js';
import { variantExtraParts } from '../domain/variant.js';
import { assetsCatFor } from './custom-textures.js';
import { ensureSavePath } from './exporter.js';
import { LOCAL_HTTP, apiSave } from './host-api.js';
import { limbParts } from '../ui/detail-windows.js';
import { renderHairPane, renderHairPickBody } from '../ui/hair-pane.js';
import { displayGroupName, modShortName, renderLibrary } from '../ui/library-pane.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderStage } from '../ui/stage.js';

/* ==========================================================================
   art store (localStorage data URLs) — keeps mod textures / hair across refreshes
   IndexedDB is unavailable on file:// origins, so everything lives in localStorage
   with a size budget; when it fills up we stop storing and stay memory-only.
   ========================================================================== */
const ART_KEY = 'nht.art.v2';

const ART_BUDGET = 4.2 * 1024 * 1024;

// base64 chars we are willing to keep
let artIndex = null;

let artWarned = false;

let artMissed = 0;

export function artLoadIndex() {
  if (artIndex) return artIndex;
  artIndex = {};
  try {
    const raw = localStorage.getItem(ART_KEY);
    if (raw) artIndex = JSON.parse(raw) || {};
  } catch (e) { artIndex = {}; }
  return artIndex;
}

export function artSaveIndex() {
  try { localStorage.setItem(ART_KEY, JSON.stringify(artIndex)); }
  catch (e) { /* quota: keep the in-memory copy only */ }
}

/* 导入素材只写进了 localStorage 的 art index；这里把画布引用到的导入图真正写到
   Textures/Custom/<...>.png，避免“导入后能用但磁盘上没有”。 */
export async function flushImportedArt(c) {
  if (!c || !LOCAL_HTTP) return 0;
  const idx = artLoadIndex();
  const keys = new Set();
  const add = v => { if (v && /^Custom\//.test(String(v))) keys.add(String(v)); };
  (c.parts || []).concat(c.detached || []).forEach(p => { add(p.img); add(p.grayImg); add(p.mask); });
  (c.colorVariants || []).forEach(v => {
    Object.values(v.parts || {}).forEach(r => {
      if (r && typeof r === 'object') { add(r.img); add(r.gray); }
    });
    // t52：异种专属部位的贴图也要进索引，否则会被判“不在磁盘”
    variantExtraParts(v).forEach(r => { add(r.img); add(r.grayImg); });
  });
  let n = 0;
  for (const key of keys) {
    if (RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(key)) continue;
    // 导入素材存在 S.customAssets（data），不一定进了 artLoadIndex；两边都查。
    const ca = (S.customAssets || []).find(x => x && x.p === key);
    let ext = null;
    try { ext = (typeof EXT !== 'undefined' && EXT.get) ? EXT.get(key) : null; } catch (e) { }
    const data = (ca && (ca.data || ca.d))
      || (idx[key] && (idx[key].d || idx[key].data))
      || (ext && (ext.url || ext.data));
    if (!data) continue;
    try {
      const ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data);
      if (ok) { if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key); n++; }
    } catch (e) { }
  }
  return n;
}

function artTotal() {
  return Object.keys(artIndex || {}).reduce((n, k) => n + (artIndex[k].d ? artIndex[k].d.length : 0), 0);
}

export function fileToDataURL(file) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || ''));
    fr.onerror = () => res('');
    fr.readAsDataURL(file);
  });
}

/* shrink a picture before caching it: the original pixel size is kept in the metadata,
   only the stored bytes get smaller (the editor stretches it back to the same box) */
function blobToImage(blob) {
  return new Promise(res => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => res({ im, url });
    im.onerror = () => { URL.revokeObjectURL(url); res(null); };
    im.src = url;
  });
}

async function compressToDataURL(blob, maxSide) {
  const o = await blobToImage(blob);
  if (!o) return '';
  const im = o.im;
  const scale = Math.min(1, maxSide / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((im.naturalWidth || 1) * scale));
  c.height = Math.max(1, Math.round((im.naturalHeight || 1) * scale));
  try {
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, c.width, c.height);
  } catch (e) { URL.revokeObjectURL(o.url); return ''; }
  URL.revokeObjectURL(o.url);
  let d = '';
  try { d = c.toDataURL('image/webp', 0.85); } catch (e) { d = ''; }
  if (!/^data:image\/webp/.test(d)) { try { d = c.toDataURL('image/png'); } catch (e) { d = ''; } }
  return d;
}

export async function artPut(rec) {
  if (!rec || !rec.key || !rec.blob) return false;
  const idx = artLoadIndex();
  if (idx[rec.key]) return true;                                  // already stored
  let data = await fileToDataURL(rec.blob);
  if (!data || !/^data:image\//.test(data)) return false;
  // big textures get re-encoded so a whole race mod fits the budget
  if (rec.blob.size > 48 * 1024) {
    const packed = await compressToDataURL(rec.blob, 640);
    if (packed && packed.length < data.length) data = packed;
  }
  if (artTotal() + data.length > ART_BUDGET) {
    const packed = await compressToDataURL(rec.blob, 320);
    if (packed && artTotal() + packed.length <= ART_BUDGET) data = packed;
  }
  if (artTotal() + data.length > ART_BUDGET) {
    artMissed++;
    if (!artWarned) {
      artWarned = true;
      toast('浏览器缓存放不下了，超出部分只在这次会话里有效 —— 想全留住就点「保存到 assets/ 文件夹」（存磁盘，没有上限）', true);
    }
    return false;
  }
  idx[rec.key] = { d: data, w: rec.w | 0, h: rec.h | 0, n: rec.name || '', g: rec.group || '', cat: rec.cat || 'texture', m: rec.modKey || '', mask: rec.mask || '', ab: rec.ab || null };
  artSaveIndex();
  return true;
}

/* rebuild EXT / ASSETS / HAIRS from disk first (assets/nht-art.js next to the html), then localStorage */
export async function hydrateArt() {
  let n = await loadLocalArt();
  n += hydrateFromLocalStorage();
  return n;
}

/* the html folder can hold assets/nht-art.js + the png files: nothing to re-import after a refresh */
const LOCAL_ART_URL = 'assets/nht-art.js';

/* t104：素材加载诊断（显示在素材页底部） */
export const ART_DIAG = { manifest: 0, index: 0, added: 0, bad: 0, err: '' };

const LOCAL_ART_BAK = 'assets/nht-art.bak.js';

/* mods put UI buttons in their hair folder (Change / Style / Null …) — never treat them as hair */
const HAIR_JUNK = /^(change|style|null|add|remove|delete|button|btn|icon|bg|background|none|edit|random|reset)$/i;

let savedHairScanStarted = false;

let savedHairScanBusy = false;

export async function scanSavedHairAssets(force) {
  if (!LOCAL_HTTP) return 0;
  if (savedHairScanBusy) return 0;
  if (savedHairScanStarted && !force) return 0;
  savedHairScanStarted = true;
  savedHairScanBusy = true;
  let files = [];
  try {
    const r = await fetch('/__assetindex?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    files = Array.isArray(j && j.files) ? j.files : [];
    ART_DIAG.index = files.length;
  } catch (e) { savedHairScanBusy = false; ART_DIAG.err = 'asset index failed: ' + (e && e.message || e); return 0; }
  let n = 0, extAdded = 0;
  const savedMasks = [];
  const hairSigNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
  const hairPathSig = p => {
    const clean = String(p || '').replace(/\\/g, '/').replace(/^assets\/[^/]+\//i, '').replace(/\.png$/i, '');
    const segs = clean.split('/').filter(Boolean);
    const file = segs.length ? segs[segs.length - 1] : '';
    return hairSigNorm(file) + '|' + segs.slice(-4, -1).map(s => s.toLowerCase()).join('/');
  };
  const seen = new Set((RT.HAIRS || []).map(h => hairPathSig(h && h.p)));
  const existingHairSrcs = new Set((RT.HAIRS || []).map(h => {
    const ex = EXT.get(h && h.p);
    return String((ex && ex.url) || (h && h.p) || '').toLowerCase();
  }));
  const existingKeys = new Set((ASSETS || []).map(a => String((a && a.p) || '')));
  files.forEach(rel => {
    if (!/\.png$/i.test(rel)) return;
    if (/^nht-art(\.bak)?\.js\.png$/i.test(rel)) return;
    const parts = String(rel).split('/');
    const mod = parts[0] || '本地';
    const base = parts[parts.length - 1].replace(/\.png$/i, '');
    const key = 'assets/' + rel;
    const isHair = (/(^|\/)([a-z0-9_-]*hairs?|mincho_hair|ahoge|uppermore|lower)(\/|_|$)/i.test(rel))
      && !/(^|\/)(hairband|headdress|hairpin|hairclip)/i.test(rel);

    if (isHair) {
      const canon = parts.slice(1).join('/').replace(/\.png$/i, '');
      if (canon && !EXT.has(canon)) { EXT.set(canon, { url: key, w: 256, h: 256 }); extAdded++; }
      if (existingHairSrcs.has(key.toLowerCase())) return;
      const m = String(rel).match(/_(north|south|east|west)m\.png$/i);
      if (m) {
        const bkey = 'assets/' + rel.replace(/_(north|south|east|west)m\.png$/i, '');
        if (!EXT.has(key)) EXT.set(key, { url: key, w: 256, h: 256 });
        savedMasks.push({ key, base: bkey });
        return;
      }
      // t155：不再只收 _south；前后层组合需要 _north/_east/_west（Viska Hair2_back_north 等）。
      const hname = base.replace(/^Hair_?/i, '') || base;
      if (/^(change|style|null|add|remove|delete|button|btn|icon|bg|background|none|edit|random|reset)$/i.test(hname)) return;
      const sig = hairPathSig(key);
      if (seen.has(sig)) return;
      seen.add(sig);
      existingHairSrcs.add(key.toLowerCase());
      if (!EXT.has(key)) EXT.set(key, { url: key, w: 256, h: 256 });
      RT.HAIRS.push({
        p: key, n: hname, modKey: mod, sub: hairSubCatOf(key),
        a: /uppermore|ahoge/i.test(rel),
        b: !hairIsSideDirName(rel) && (hairPathIsBackDir(rel) || hairIsBackName(base) || /(^|\/)(lower)(\/|_|$)/i.test(rel) || /(^|[\/_-])back([\/_.-]|$)/i.test(rel) || /backhair/i.test(rel)),
      });
      n++;
      return;
    }

    // t103：清单可能落后于磁盘（新导入的种族素材、手工拷进 assets/ 的图），
    // 这里直接用服务器目录索引补齐 —— 覆盖所有素材目录，不再只认 Mincho。
    // key 与 nht-art.js 清单同一套（去掉首个目录段和 .png），避免同一张图出现两份。
    if (/^nht-art(\.bak)?\.js\.png$/i.test(rel)) return;
    const canon = parts.slice(1).join('/').replace(/\.png$/i, '');
    if (!canon || existingKeys.has(canon)) return;
    const assetURL = 'assets/' + rel;
    if (!EXT.has(canon)) EXT.set(canon, { url: assetURL, w: 256, h: 256 });
    ASSETS.push({
      p: canon, n: base, g: '模组 · ' + modShortName(mod), cat: 'race',
      w: 256, h: 256, ext: true, modKey: mod,
    });
    existingKeys.add(canon);
    n++;
  });
  if (savedMasks.length) {
    savedMasks.forEach(m => {
      const h = RT.HAIRS.find(x => x.p === m.base);
      if (h) h.m = m.key;
    });
  }
  ART_DIAG.added = (ART_DIAG.added || 0) + n;
  savedHairScanBusy = false;
  if (n || extAdded) {
    try { renderLibrary(); } catch (e) { }
    try { renderStage(); } catch (e) { }
    try { if (S.tab === 'hair') renderHairPane(); } catch (e) { }
    try { if (document.getElementById('hairPickFloat')) renderHairPickBody(); } catch (e) { }
  }
  return n;
}

function loadLocalArt() {
  return new Promise(resolve => {
    const tryLoad = (url, fallback) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => {
        const rows = Array.isArray(window.__NHT_LOCAL_ART) ? window.__NHT_LOCAL_ART : [];
        ART_DIAG.manifest = rows.length; ART_DIAG.err = '';
        // remember what the disk already has: a later save merges with it instead of
        // overwriting the manifest with whatever happens to be loaded right now
        RT.DISK_ART = rows.filter(r => r && r.key);
        let n = 0;
        // t106：逐行 try/catch —— 单行数据异常不能中断整份清单的加载
        for (let __i = 0; __i < rows.length; __i++) {
          const r = rows[__i];
          try {
          if (!r || !r.key) return;
          const src = r.src || ('assets/' + r.key + '.png');
          if (!EXT.has(r.key)) EXT.set(r.key, { url: src, w: r.w | 0 || 64, h: r.h | 0 || 64, ab: r.ab || null });
          if (/^assets\/[^/]+\//i.test(String(r.key))) {
            const ckey = String(r.key).replace(/^assets\/[^/]+\//i, '').replace(/\.png$/i, '');
            if (ckey && !EXT.has(ckey)) EXT.set(ckey, { url: src, w: r.w | 0 || 64, h: r.h | 0 || 64, ab: r.ab || null });
          }
          if (r.cat === 'asset' && !ASSETS.some(a => a.p === r.key)) {
            ASSETS.push({ p: r.key, n: r.name || r.key.split('/').pop(), g: r.group || '模组素材', cat: 'race', w: r.w | 0, h: r.h | 0, ext: true, modKey: r.modKey || r.mod || '' });
            n++;
          }
          if (r.cat === 'mask') { if (!EXT.has(r.key)) EXT.set(r.key, { url: src, w: r.w | 0 || 64, h: r.h | 0 || 64 }); return; }
          if (r.cat === 'hair' && !HAIR_JUNK.test(String(r.name || r.key.split('/').pop()).replace(/^Hair_?/i, '')) && !RT.HAIRS.some(h => h.p === r.key)) {
            const rFn = r.key.split('/').pop();
            RT.HAIRS.push({ p: r.key, n: r.name || rFn, modKey: r.modKey || r.mod || '', sub: r.sub || hairSubCatOf(r.key || src), b: !hairIsSideDirName(r.key) && (hairPathIsBackDir(r.key) || hairIsBackName(rFn)), m: r.mask || '' });
            // an alignment saved with the assets folder is picked up on a fresh browser too
            if (r.fit && !hairFits()[r.key]) {
              const all = hairFits();
              all[r.key] = r.fit;
              try { localStorage.setItem(HAIR_FIT_KEY, JSON.stringify(all)); } catch (e) { }
            }
            n++;
          }
          } catch (__e) { ART_DIAG.bad++; ART_DIAG.err = 'row ' + __i + ': ' + ((__e && __e.message) || __e); }
        }
        if (!ART_DIAG.bad) ART_DIAG.err = '';
        resolve(n);
      };
      s.onerror = () => { ART_DIAG.err = 'disk manifest missing'; if (fallback) tryLoad(fallback, null); else resolve(0); };
      document.head.appendChild(s);
    };
    tryLoad(LOCAL_ART_URL, LOCAL_ART_BAK);
  });
}

function hydrateFromLocalStorage() {
  const idx = artLoadIndex();
  const keys = Object.keys(idx);
  if (!keys.length) return 0;
  let n = 0;
  keys.forEach(k => {
    const r = idx[k];
    if (!r || !r.d) return;
    if (!EXT.has(k)) EXT.set(k, { url: r.d, w: r.w | 0 || 64, h: r.h | 0 || 64 });
    if (r.cat === 'asset' && !ASSETS.some(a => a.p === k)) {
      ASSETS.push({ p: k, n: r.n || k.split('/').pop(), g: r.g || '模组素材', cat: 'race', w: r.w | 0, h: r.h | 0, ext: true, modKey: r.m });
      n++;
    }
    if (r.cat === 'mask') { if (!EXT.has(k)) EXT.set(k, { url: r.d, w: r.w | 0 || 64, h: r.h | 0 || 64 }); return; }
    if (r.cat === 'hair' && !HAIR_JUNK.test(String(r.n || k.split('/').pop()).replace(/^Hair_?/i, '')) && !RT.HAIRS.some(h => h.p === k)) {
      const kFn = k.split('/').pop();
      RT.HAIRS.push({ p: k, n: r.n || kFn, modKey: r.m, sub: r.g || hairSubCatOf(k), b: !hairIsSideDirName(k) && (hairPathIsBackDir(k) || hairIsBackName(kFn)), m: r.mask || '' });
      n++;
    }
  });
  return n;
}

export function hasStoredArt(modKey, kind) {
  if (!modKey) return false;
  const want = kind === 'hair' ? 'hair' : (kind === 'asset' ? 'asset' : null);
  const idx = artLoadIndex();
  return Object.keys(idx).some(k => {
    const r = idx[k];
    if (!r || r.m !== modKey) return false;
    if (!want) return r.cat === 'asset' || r.cat === 'hair';
    return r.cat === want;
  });
}

export function artClearAll() {
  artIndex = {};
  artCleared = true;
  RT.DISK_ART = [];
  try { localStorage.removeItem(ART_KEY); } catch (e) { }
}

/* --- write the art into <html folder>/assets so a refresh loads it from disk --- */
function dataURLtoBlob(d) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/.exec(String(d || ''));
  if (!m) return null;
  const mime = m[1] || 'image/png';
  let bytes;
  if (m[2]) {
    const bin = atob(m[3]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    const txt = decodeURIComponent(m[3]);
    bytes = new Uint8Array(txt.length);
    for (let i = 0; i < txt.length; i++) bytes[i] = txt.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

let artCleared = false;

/* where each picture goes: assets/<模组名>/<原贴图路径>.png
   the plan covers everything the library currently shows (素材 + 发型), so hair that was
   imported before the cache existed still gets written */
export function artSavePlan() {
  const idx = artLoadIndex();
  const plan = [];
  const seen = new Set();
  const push = (key, mod, cat, name, group, w, h, mask, sub) => {
    if (!key || !EXT.has(key)) return;
    const m = safeSeg(mod || '本地素材');
    const cleanRel = String(key).replace(/\\/g, '/').replace(/^assets\/[^/]+\//i, '').replace(/\.png$/i, '');
    const fileRel = m + '/' + cleanRel.split('/').filter(Boolean).map(safeSeg).join('/') + '.png';
    const subVal = (cat === 'hair' || cat === 'mask') ? String(sub || hairSubCatOf(key) || '').trim() : '';
    const prev = plan.find(p => p.key === key);
    if (prev) {
      // the same picture can show up as both an asset and a hairstyle — hair wins so the
      // shelf is rebuilt after a refresh
      if (cat === 'hair' || cat === 'mask') {
        prev.cat = cat;
        prev.group = '';
        prev.mod = safeSeg(mod || prev.mod);
        prev.modKey = mod || prev.modKey;
        prev.sub = subVal || prev.sub || '';
        prev.file = fileRel;
        if (mask) prev.mask = mask;
      }
      return;
    }
    seen.add(key);
    const ex = EXT.get(key) || {};
    const fx = hairFits()[key];
    plan.push({
      key, mod: m, name, group: (cat === 'hair' || cat === 'mask') ? '' : group, cat, w, h, modKey: mod || m,
      sub: subVal,
      ab: ex.ab || (idx[key] && idx[key].ab) || null,
      fit: (cat === 'hair' && fx) ? fx : null,
      mask: mask || '',
      file: fileRel,
    });
  };
  // keep whatever the disk already has (other mods imported in earlier sessions), then
  // overlay the current library / canvases
  if (!artCleared) {
    RT.DISK_ART.forEach(r => {
      if (!r || !r.key) return;
      const src = r.src || ('assets/' + r.key + '.png');
      if (!EXT.has(r.key)) EXT.set(r.key, { url: src, w: r.w | 0 || 64, h: r.h | 0 || 64 });
      push(r.key, (r.modKey || r.mod || ''), r.cat || 'asset', r.name, r.group, r.w, r.h, r.mask || '', r.sub || '');
    });
  }
  Object.keys(idx).forEach(k => {
    const r = idx[k];
    if (!EXT.has(k) && r && r.d) EXT.set(k, { url: r.d, w: r.w | 0 || 64, h: r.h | 0 || 64 });
    const isMineKey = /^Custom\//.test(k) && !/^Custom\/(NHTCD_Gray|Rot|Icons)\//.test(k);
    const cat = (r.cat === 'hair' || r.cat === 'mask')
      ? r.cat
      : ((r.cat === 'mine' || (isMineKey && r.cat !== 'race')) ? 'mine' : r.cat);
    push(k, cat === 'mine' ? '我的素材' : r.m, cat, r.n, cat === 'mine' ? '我的素材' : r.g, r.w, r.h, r.mask || '', (cat === 'hair' || cat === 'mask') ? (r.g || '') : '');
  });
  ASSETS.filter(a => a.cat === 'race').forEach(a => push(a.p, a.modKey, 'asset', a.n, a.g, a.w, a.h));
  // 我的素材（浏览器本地 / Custom 目录）也要能通过「保存选择的素材」落盘
  ASSETS.filter(a => a.cat === 'mine').forEach(a => {
    if (!a || !a.p) return;
    if (!EXT.has(a.p)) { const rec = artLoadIndex()[a.p]; if (rec && rec.d) EXT.set(a.p, { url: rec.d, w: rec.w | 0 || 64, h: rec.h | 0 || 64 }); }
    if (EXT.has(a.p)) push(a.p, '我的素材', 'mine', a.n || a.p.split('/').pop(), '我的素材', a.w, a.h);
  });
  (S.customAssets || []).forEach(a => {
    if (!a || !a.p) return;
    if (!EXT.has(a.p)) {
      const c = CUSTOM.get(a.p);
      if (c && c.data) EXT.set(a.p, { url: c.data, w: c.w | 0 || 64, h: c.h | 0 || 64 });
    }
    if (EXT.has(a.p)) push(a.p, '我的素材', 'mine', a.n || a.p.split('/').pop(), '我的素材', a.w, a.h);
  });
  RT.HAIRS.forEach(hh => {
    const d = EXT.get(hh.p) || {};
    const sc = hairSubCatOf(hh);
    push(hh.p, hh.modKey, 'hair', hh.n, '', d.w | 0, d.h | 0, hh.m || '', sc);
    if (hh.m && EXT.has(hh.m)) {
      const dm = EXT.get(hh.m) || {};
      push(hh.m, hh.modKey, 'mask', hh.n + '_mask', '', dm.w | 0, dm.h | 0, '', sc);
    }
  });
  // anything a canvas or a detail window actually paints: a part may use art that was
  // never added to the library (an applied hairstyle, a hand-drawn body part …)
  const used = new Map();
  const note = img => {
    if (!img || used.has(img)) return;
    if (/^HediffTab\//.test(img)) return;          // built into the html
    if (/^Custom\//.test(img)) return;             // data url lives in the project file
    used.set(img, true);
  };
  (S.canvases || []).forEach(c => {
    (c.parts || []).forEach(p => note(p.img));
    (c.detached || []).forEach(p => note(p.img));
  });
  ['hand', 'feet'].forEach(id => {
    try {
      if (!DETAILS[id]) return;
      limbParts(id).forEach(p => note(p.img));
    } catch (e) { }
  });
  used.forEach((_, key) => {
    const d = EXT.get(key) || {};
    const seg = String(key).split('/')[0] || '项目贴图';
    push(key, seg, 'asset', key.split('/').pop(), '模组 · ' + seg, d.w | 0, d.h | 0);
  });
  return plan;
}

export function safeSeg(s) {
  return String(s || 'x').replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim() || 'x';
}

export function modalArtSave() {
  const plan = artSavePlan();
  if (!plan.length) { toast('本地还没有素材，先导入一次', true); return; }
  RT.ART_SAVE_PLAN = plan;
  const mods = {};
  plan.forEach(p => { mods[p.mod] = (mods[p.mod] || 0) + 1; });
  const rows = Object.keys(mods).map(m => `<div class="kv"><span>${esc(m)}</span><b>${mods[m]} 个文件</b></div>`).join('');
  const groups = {};
  plan.forEach((p, i) => { (groups[p.mod] = groups[p.mod] || []).push({ p, i }); });
  const list = Object.keys(groups).map(m => `
    <div class="artsave__grp">
      <div class="artsave__gh">
        <input type="checkbox" data-artgrp="${esc(m)}" checked title="全选 / 全不选这一组">
        <b>${esc(m)}</b><span>${groups[m].length} 个</span></div>
      ${groups[m].map(({ p, i }) => `
        <label class="artsave__row" title="${esc(p.key)}">
          <input type="checkbox" data-key="${esc(p.key)}" checked>
          <span>${esc(p.name || p.key.split('/').pop())}</span>
          <em>${esc(p.cat === 'hair' ? '发型' : '素材')}</em>
        </label>`).join('')}
    </div>`).join('');
  openModal(`
    <div style="width:min(470px,88vw)">
      <div class="modal__head"><span class="idx">SAVE</span><h3>保存到 assets/</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="modal__body">
        <p class="mini-note" style="margin:0 0 8px">浏览器出于安全不允许网页直接写自己的目录，所以这里必须由你**选一次文件夹**——选 <b>anatomy-editor.html 所在的那个文件夹</b>，文件会写进它下面的 <code>assets/</code>。</p>
        <div class="sec__h"><b>写入内容（取消勾选 = 不保存）</b></div>
        <div class="artsave__bar">
          <button class="btn btn--xs" data-act="art-sel-all">全选</button>
          <button class="btn btn--xs" data-act="art-sel-none">全不选</button>
          <span class="mini-note" id="artSaveCount" style="margin-left:auto"></span>
        </div>
        <div class="artsave__list" id="artSaveList">${list}</div>
        ${rows}
        <p class="mini-note" style="margin:8px 0 0">素材和发型都会写入（发型也在里面）。目录会按模组分开：<code>assets/&lt;模组名&gt;/&lt;原贴图路径&gt;.png</code>，另加一份 <code>assets/nht-art.js</code> 清单，下次打开自动读回。<b>选过一次之后，本次会话里再保存会直接写同一个目录，不再弹窗。</b></p>
      </div>
      <div class="modal__foot">
        <button class="btn" data-act="close-modal">取消</button>
        <button class="btn btn--primary" data-act="art-save-go">按勾选写入</button>
      </div>
    </div>`);
  artSaveCount();
  const box = $('#artSaveList');
  if (box) {
    box.addEventListener('change', ev => {
      const t2 = ev.target;
      if (t2.dataset && t2.dataset.artgrp !== undefined) {
        const mod = t2.dataset.artgrp;
        box.querySelectorAll('.artsave__grp').forEach(g => {
          const gh = g.querySelector('[data-artgrp]');
          if (!gh || gh.dataset.artgrp !== mod) return;
          g.querySelectorAll('input[data-key]').forEach(cb => { cb.checked = t2.checked; });
        });
      }
      // 子项变化 → 更新组勾选状态（全选 / 半选 / 未选）
      box.querySelectorAll('.artsave__grp').forEach(g => {
        const gh = g.querySelector('[data-artgrp]');
        const rows = [...g.querySelectorAll('input[data-key]')];
        if (!gh || !rows.length) return;
        const on = rows.filter(r => r.checked).length;
        gh.checked = on === rows.length;
        gh.indeterminate = on > 0 && on < rows.length;
      });
      artSaveCount();
    });
  }
}

/* 勾选清单的实时计数 */
export function artSaveCount() {
  const box = $('#artSaveList');
  const el = $('#artSaveCount');
  if (!el) return;
  const all = box ? box.querySelectorAll('input[type=checkbox]').length : 0;
  const on = box ? box.querySelectorAll('input[type=checkbox]:checked').length : 0;
  el.textContent = `已选 ${on} / ${all}`;
  el.style.color = on ? '' : '#e2564a';
}

/* progress overlay while files are being written */
export function modalArtProgress(total) {
  openModal(`
    <div style="width:min(430px,86vw)">
      <div class="modal__head"><span class="idx">SAVE</span><h3>正在保存到 assets/</h3></div>
      <div class="modal__body">
        <div class="prog"><i id="artProgFill"></i></div>
        <p class="mini-note" id="artProgTxt" style="margin:7px 0 0">准备中…</p>
      </div>
    </div>`);
  artProgress(0, total, '准备中…');
}

export function artProgress(done, total, label) {
  const fill = $('#artProgFill');
  if (fill) fill.style.width = Math.max(0, Math.min(100, Math.round((done / Math.max(1, total)) * 100))) + '%';
  const txt = $('#artProgTxt');
  if (txt) txt.textContent = `${done}/${total} · ${label}`;
}

/* the folder picked last time: a page is never told where its own file lives, so we
   remember the handle and reuse it — later saves in the same session skip the dialog */
let lastArtDir = null;

export async function pickArtDir() {
  if (lastArtDir) {
    try {
      let perm = await lastArtDir.queryPermission({ mode: 'readwrite' });
      if (perm === 'prompt') perm = await lastArtDir.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') return lastArtDir;
    } catch (e) { /* fall back to the picker */ }
  }
  const opts = { id: 'nht-art', mode: 'readwrite' };
  if (lastArtDir) opts.startIn = lastArtDir;
  let dir = null;
  try { dir = await window.showDirectoryPicker(opts); }
  catch (e) {
    if (e && e.name === 'AbortError') return null;
    try { dir = await window.showDirectoryPicker({ id: 'nht-art', mode: 'readwrite' }); }
    catch (e2) { return null; }
  }
  if (dir) lastArtDir = dir;
  return dir;
}

/* ---------- 素材：按栏保存到本地（磁盘上还没有素材时才出现） ---------- */
function artDiskIndexEmpty() {
  try { return Object.keys(artLoadIndex() || {}).length === 0; } catch (e) { return true; }
}

/* 本次会话里已经写进磁盘的 key（不持久化：刷新后以磁盘清单为准） */
let artSavedKeys = new Set();

export function artNeedsLocalSave() {
  if (typeof window.showDirectoryPicker !== 'function') return false;
  if ((ASSETS.length + (typeof RT.HAIRS !== 'undefined' ? RT.HAIRS.length : 0)) <= 0) return false;
  let idx = {};
  try { idx = artLoadIndex() || {}; } catch (e) { idx = {}; }
  let plan = [];
  try { plan = artSavePlan() || []; } catch (e) { plan = []; }
  if (!plan.length) return artDiskIndexEmpty();
  for (const e of plan) {
    if (!idx[e.key] && !artSavedKeys.has(e.key)) return true;   // 还有没落盘的素材
  }
  return false;
}

export function artSelList() {
  if (!Array.isArray(S.ui.artSel)) S.ui.artSel = [];
  return S.ui.artSel;
}

function artSelHas(k) { return artSelList().indexOf(k) >= 0; }

/* 从当前可写入计划推导完整的复选框父子层级（支持发型三级：g:__hair → s:__hair:<mod> → s:__hair:<mod>|<sub>，以及普通/我的素材二级） */
function artSelHierarchy() {
  const childrenOf = new Map();
  const parentOf = new Map();
  const link = (p, c) => {
    if (!p || !c || p === c) return;
    if (!childrenOf.has(p)) childrenOf.set(p, new Set());
    childrenOf.get(p).add(c);
    parentOf.set(c, p);
  };
  let plan = [];
  try { plan = artSavePlan() || []; } catch (e) { plan = []; }
  const hairSubsByMod = new Map();
  plan.forEach(e => {
    if (!e || !e.key) return;
    const isHairLike = e.cat === 'hair' || e.cat === 'mask';
    if (isHairLike) {
      if (e.cat !== 'hair') return;
      const mod = displayGroupName(e.modKey || e.mod || '本地导入');
      const sub = String(e.sub || hairSubCatOf(e.key) || '').trim();
      if (!hairSubsByMod.has(mod)) hairSubsByMod.set(mod, new Set());
      hairSubsByMod.get(mod).add(sub || '默认');
      return;
    }
    const isMine = e.cat === 'mine' || String(e.group || '').indexOf('我的素材') >= 0;
    if (isMine) {
      const mc = String(e.key || '').split('/')[1] || '未分类';
      link('g:我的素材', 's:mine:' + mc);
      return;
    }
    let eg = e.group || '';
    if (e.cat === 'rjw') eg = '模组 · RJW 器官';
    else if (eg) eg = displayGroupName(/^模组/.test(eg) ? eg : ('模组 · ' + eg));
    if (eg) link('g:' + eg, 's:' + eg + '|' + artSubOf(e.key));
  });
  hairSubsByMod.forEach((subs, mod) => {
    const modKey = 's:__hair:' + mod;
    link('g:__hair', modKey);
    const hasNamedSub = [...subs].some(s => s && s !== '默认');
    if (hasNamedSub) {
      subs.forEach(s => link(modKey, modKey + '|' + (s || '默认')));
    }
  });
  return { childrenOf, parentOf };
}

export function artSelToggle(k) {
  const list = artSelList();
  const set = new Set(list);
  const { childrenOf, parentOf } = artSelHierarchy();
  const turningOn = !set.has(k);
  const collectDesc = (node, out) => {
    const kids = childrenOf.get(node);
    if (!kids) return;
    kids.forEach(c => { out.push(c); collectDesc(c, out); });
  };
  const desc = [];
  collectDesc(k, desc);
  if (turningOn) {
    set.add(k);
    desc.forEach(d => set.add(d));
    // 向上回溯：若某父节点的所有子节点均已勾选，自动勾上父节点
    let p = parentOf.get(k);
    while (p) {
      const kids = childrenOf.get(p);
      if (kids && kids.size && [...kids].every(c => set.has(c))) set.add(p);
      p = parentOf.get(p);
    }
  } else {
    set.delete(k);
    desc.forEach(d => set.delete(d));
    // 向上取消父节点的「全选」勾选，但保留其他未取消的兄弟节点
    let p = parentOf.get(k);
    while (p) {
      set.delete(p);
      p = parentOf.get(p);
    }
  }
  list.length = 0;
  set.forEach(v => list.push(v));
}

export function artSubOf(key) {
  const parts = String(key || '').split('/');
  return parts.length > 1 ? parts[parts.length - 2] : '其它';
}

export function artSelMatch(entry, sel) {
  const isHairLike = entry.cat === 'hair' || entry.cat === 'mask';
  let eg = isHairLike ? '__hair' : (entry.group || '');
  if (entry.cat === 'rjw') eg = '模组 · RJW 器官';
  else if (eg && eg !== '__hair') eg = displayGroupName(/^模组/.test(eg) ? eg : ('模组 · ' + eg));
  const isMine = entry.cat === 'mine' || (!isHairLike && String(entry.group || '').indexOf('我的素材') >= 0);
  const mineCat = String(entry.key || '').split('/')[1] || '未分类';
  const entryHairMod = displayGroupName(entry.modKey || entry.mod || '');
  const entryHairSub = String(entry.sub || hairSubCatOf(entry.key) || '默认');
  for (const s of sel) {
    if (isMine) {
      if (s === 'g:我的素材' || s === 'g:★ 我的素材' || s === 'g:mine') return true;
      if (s.indexOf('s:mine:') === 0 && s.slice(7) === mineCat) return true;
      continue;
    }
    if (s.indexOf('g:') === 0 && eg === s.slice(2)) return true;
    if (s.indexOf('s:') === 0) {
      const rest = s.slice(2);
      const bar = rest.search(/[:|]/);
      const g = bar < 0 ? rest : rest.slice(0, bar);
      const sub = bar < 0 ? '' : rest.slice(bar + 1);
      if (g === '__hair') {
        if (!isHairLike) continue;
        const pipe = sub.indexOf('|');
        if (pipe >= 0) {
          const wantMod = sub.slice(0, pipe);
          const wantSub = sub.slice(pipe + 1);
          if (entryHairMod === wantMod && entryHairSub === wantSub) return true;
        } else {
          if (entryHairMod === sub) return true;
        }
        continue;
      }
      if (eg === g && artSubOf(entry.key) === sub) return true;
    }
  }
  return false;
}

/* 在素材库里给每个大栏 / 子栏补一个复选框，并在顶部补一个保存按钮 */
export function injectArtChecks() {
  const lib = document.querySelector('#paneAssets') || document.querySelector('#library');
  if (!lib) return;
  const on = artNeedsLocalSave();
  lib.querySelectorAll('.artchk, .artchk-bar').forEach(el => el.remove());
  if (!on) return;

  let planNow = [];
  try { planNow = artSavePlan() || []; } catch (e) { planNow = []; }
  const writable = k => {
    if (k === 'g:__hair') return planNow.some(e => e.cat === 'hair');
    if (k.indexOf('s:') === 0) {
      const rest = k.slice(2);
      const bar = rest.search(/[:|]/);
      const g = bar < 0 ? rest : rest.slice(0, bar);
      const sub = bar < 0 ? '' : rest.slice(bar + 1);
      if (g === '__hair') {
        const pipe = sub.indexOf('|');
        if (pipe >= 0) {
          const wantMod = sub.slice(0, pipe), wantSub = sub.slice(pipe + 1);
          return planNow.some(e => e.cat === 'hair' && displayGroupName(e.modKey || e.mod || '') === wantMod && (e.sub || hairSubCatOf(e.key) || '默认') === wantSub);
        }
        return planNow.some(e => e.cat === 'hair' && displayGroupName(e.modKey || e.mod || '') === sub);
      }
      return planNow.some(e => artSelMatch(e, ['g:' + g]) && artSubOf(e.key) === sub);
    }
    return planNow.some(e => artSelMatch(e, [k]));
  };

  lib.querySelectorAll('.libgrp').forEach(el => {
    const g = el.dataset.g || '';
    if (!g) return;
    const isSub = el.classList.contains('sub');
    const key = isSub ? ('s:' + g) : ('g:' + g);
    if (!writable(key)) return;          // 没有可落盘的素材：不显示复选框
    const chk = document.createElement('button');
    chk.className = 'artchk' + (artSelHas(key) ? ' is-on' : '');
    chk.dataset.act = 'art-chk';
    chk.dataset.key = key;
    chk.title = isSub ? '勾选这个子栏，点上面的「保存选择的素材」落盘' : '勾选这个栏，点上面的「保存选择的素材」落盘';
    chk.textContent = artSelHas(key) ? '✓' : '';
    el.appendChild(chk);
  });

  const bar = document.createElement('div');
  bar.className = 'artchk-bar';
  const n = artSelList().length;
  bar.innerHTML = `<button type="button" class="btn btn--sm" data-act="art-save-pick">${icon('save')}${n ? `保存选择的素材（${n} 栏）` : '保存当前分类'}</button>`;
  // 独占一行，并且紧贴第一个分组（中间不再夹其它内容）
  const firstGrp = lib.querySelector('.libgrp');
  if (firstGrp && firstGrp.parentNode) {
    firstGrp.parentNode.insertBefore(bar, firstGrp);
  } else {
    const searchBar = lib.querySelector('.libsearch') || lib.querySelector('.lib__bar');
    if (searchBar && searchBar.parentNode) searchBar.parentNode.insertBefore(bar, searchBar.nextSibling);
    else lib.insertBefore(bar, lib.firstChild);
  }
}

/* 扫描 assets/ 目录，重建 nht-art.js（用于找回「文件在、清单丢」的素材） */
export async function rebuildArtManifest() {
  // t103：有本地服务器时，直接重扫 assets/ 目录索引（不用再选文件夹、也不会漏素材）
  if (LOCAL_HTTP) {
    savedHairScanStarted = false;
    let n = 0;
    try { n = await scanSavedHairAssets(); } catch (e) { }
    try { renderLibrary(); } catch (e) { }
    try { if (S.tab === 'hair') renderHairPane(); } catch (e) { }
    toast(n ? ('已从 assets/ 补齐 ' + n + ' 项素材') : 'assets/ 里没有新素材');
    return;
  }
  if (typeof window.showDirectoryPicker !== 'function') {
    toast('这个浏览器不支持直接读文件夹，请用 Chrome / Edge', true);
    return;
  }
  const root = await pickArtDir();
  if (!root) return;
  let assetsDir = null;
  try {
    assetsDir = root.name.toLowerCase() === 'assets' ? root : await root.getDirectoryHandle('assets');
  } catch (e) {
    toast('这个文件夹里没有 assets/ 子目录', true);
    return;
  }
  const rows = [];
  const walk = async (dir, rel) => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'directory') { await walk(handle, rel.concat(name)); continue; }
      if (!/\.png$/i.test(name)) continue;
      const file = await handle.getFile();
      const url = URL.createObjectURL(file);
      let w = 0, h = 0;
      try {
        const dim = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
          im.onerror = () => rej(new Error('img'));
          im.src = url;
        });
        w = dim.w; h = dim.h;
      } catch (e) { /* 读不到尺寸就先留 0 */ }
      URL.revokeObjectURL(url);
      const relParts = rel.concat(name.replace(/\.png$/i, ''));
      const modName = relParts[0] || '本地素材';
      const key = relParts.slice(1).join('/') || relParts[0];
      const baseName = name.replace(/\.png$/i, '');
      // 路径里带 Hair / Ahoge 的按发型收，和导入时的判断一致
      const isHair = /(^|\/)(hair|ahoge)/i.test(key)
        || /MiliraHair|HairMain|HairBackGround/i.test(key)
        || /^hair/i.test(baseName);
      rows.push({
        key, name: baseName,
        group: /^模组/.test(modName) ? modName : ('模组 · ' + modName),
        cat: isHair ? 'hair' : 'asset', w, h, modKey: modName,
        ab: null, fit: null,
        src: 'assets/' + relParts.join('/') + '.png'
      });
    }
  };
  await walk(assetsDir, []);
  if (!rows.length) { toast('assets/ 里没有找到 png', true); return; }
  const body = 'window.__NHT_LOCAL_ART=' + JSON.stringify(rows) + ';\n';
  for (const name of ['nht-art.js', 'nht-art.bak.js']) {
    const fh = await assetsDir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(body);
    await w.close();
  }
  const nHair = rows.filter(r => r.cat === 'hair').length;
  const nAsset = rows.length - nHair;
  const byMod = {};
  rows.forEach(r => { byMod[r.modKey] = byMod[r.modKey] || { a: 0, h: 0 }; if (r.cat === 'hair') byMod[r.modKey].h++; else byMod[r.modKey].a++; });
  const detail = Object.keys(byMod).slice(0, 6)
    .map(m => `${m}: ${byMod[m].a} 素材 / ${byMod[m].h} 发型`).join('；');
  toast(`已重建清单：${rows.length} 项（素材 ${nAsset} · 发型 ${nHair}）—— ${detail}。刷新后生效`);
}

export async function saveArtToAssets(planIn) {
  if (!(await ensureSavePath('assets'))) return;
  const plan = planIn || artSavePlan();
  if (!plan.length) { toast('本地还没有素材，先导入一次', true); return; }
  // 本地服务：直接把每张贴图写进 assets/<key>.png
  if (LOCAL_HTTP) {
    closeModal();
    modalArtProgress(plan.length);
    let ok = 0, fail = 0, next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= plan.length) return;
        const rec = plan[i];
        let data = '';
        try {
          const ext = EXT.get(rec.key);
          const src = ext && ext.url;
          if (src && /^data:image\//.test(src)) data = src;
          else if (src) {
            const blob = await (await fetch(src)).blob();
            data = await fileToDataURL(blob);
          }
        } catch (e) { data = ''; }
        if (!data) {
          fail++;
          artProgress(i + 1, plan.length, '跳过 ' + rec.key);
          continue;
        }
        // 按 模组/原路径 写入 → assets/<模组>/...（发型严格保留用户/模组指定的 <模组名>/hair/[分类]/... 路径）
        const catName = (rec.cat === 'hair' || rec.cat === 'mask')
          ? safeSeg(rec.mod || rec.modKey || '本地素材')
          : assetsCatFor(rec);
        const raw = String(rec.file || ((rec.mod || '本地素材') + '/' + rec.key)).replace(/\.png$/i, '');
        const rel = raw.indexOf('/') >= 0 ? (catName + '/' + raw.split('/').slice(1).join('/')) : (catName + '/' + raw);
        const r = await apiSave('to=asset&key=' + encodeURIComponent(rel), data);
        if (r) {
          ok++;
          rec._writtenFile = rel + '.png';
          artSavedKeys.add(rec.key);
          const exCur = EXT.get(rec.key);
          if (exCur) exCur.url = 'assets/' + rel + '.png';
          artProgress(i + 1, plan.length, rec.key);
        }
        else { fail++; artProgress(i + 1, plan.length, '失败 ' + rec.key); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);

    // 本地服务模式也要写 nht-art.js 清单：否则刷新后「发型 HAIR」和素材分组无法从磁盘恢复
    try {
      const written = plan.map(rec => ({
        key: rec.key,
        name: rec.name || String(rec.key).split('/').pop(),
        group: rec.group || '',
        cat: rec.cat === 'hair' ? 'hair' : (rec.cat === 'mask' ? 'mask' : 'asset'),
        w: rec.w | 0,
        h: rec.h | 0,
        modKey: rec.modKey || rec.mod || '',
        sub: rec.sub || '',
        ab: rec.ab || null,
        fit: rec.fit || null,
        mask: rec.mask || '',
        src: 'assets/' + (rec._writtenFile || rec.file || ((rec.mod || '本地素材') + '/' + rec.key + '.png')),
      }));
      const keys = new Set(written.map(r => r.key));
      const base = (RT.DISK_ART && RT.DISK_ART.length) ? RT.DISK_ART : (Array.isArray(window.__NHT_LOCAL_ART) ? window.__NHT_LOCAL_ART : []);
      const merged = base.filter(r => r && r.key && !keys.has(r.key)).concat(written);
      const body = 'window.__NHT_LOCAL_ART=' + JSON.stringify(merged) + ';\n';
      const b64 = btoa(unescape(encodeURIComponent(body)));
      for (const name of ['nht-art.js', 'nht-art.bak.js']) {
        await apiSave('to=asset&key=' + encodeURIComponent(name), 'data:text/javascript;base64,' + b64);
      }
      RT.DISK_ART = merged;
      window.__NHT_LOCAL_ART = merged;
    } catch (e) { }

    closeModal();
    S.ui.artSel = [];
    try { renderLibrary(); } catch (e) { }
    try { renderHairPickBody(); } catch (e) { }
    toast(`素材已写入 assets/：${ok} 张${fail ? `，失败 ${fail} 张` : ''}`);
    return;
  }
  if (typeof window.showDirectoryPicker !== 'function') {
    toast('这个浏览器不支持直接写文件夹，请用 Chrome / Edge 打开', true);
    return;
  }
  const dir = await pickArtDir();
  if (!dir) return;
  closeModal();
  const total = plan.length + 1;          // + the nht-art.js manifest
  let done = 0;
  modalArtProgress(total);
  // let the progress window paint once before the writes start (rAF may never fire in
  // a background / headless tab, so keep a timer fallback)
  await new Promise(r => {
    let done = false;
    const fin = () => { if (!done) { done = true; r(); } };
    requestAnimationFrame(() => setTimeout(fin, 30));
    setTimeout(fin, 150);
  });
  try {
    const assets = dir.name.toLowerCase() === 'assets'
      ? dir
      : await dir.getDirectoryHandle('assets', { create: true });
    const idx = artLoadIndex();
    const dirCache = new Map([['', assets]]);
    const dirFor = async parts => {
      let key = '', cur = assets;
      for (const seg of parts) {
        key += '/' + seg;
        const hit = dirCache.get(key);
        if (hit) { cur = hit; continue; }
        cur = await cur.getDirectoryHandle(seg, { create: true });
        dirCache.set(key, cur);
      }
      return cur;
    };
    const manifest = new Array(plan.length);
    let next = 0, done = 0;
    // a handful of writers in parallel: sequential writes are what made this crawl
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= plan.length) return;
        const p = plan[i];
        const parts = p.file.split('/');
        const fname = parts.pop();
        let ok = false, src = '';
        try {
          const rec = idx[p.key];
          const blob = rec && rec.d ? dataURLtoBlob(rec.d) : await (await fetch(EXT.get(p.key).url)).blob();
          const d = await dirFor(parts);
          const fh = await d.getFileHandle(fname, { create: true });
          const w = await fh.createWritable();
          await w.write(blob);
          await w.close();
          ok = true;
          src = 'assets/' + p.file;
        } catch (e) { ok = false; }
        manifest[i] = {
          key: p.key, name: p.name, group: p.group, cat: p.cat, w: p.w, h: p.h, modKey: p.modKey, ab: p.ab || null,
          fit: p.fit || null,
          src: ok ? src : ((idx[p.key] || {}).d || '')
        };
        done++;
        artProgress(done, total, p.file);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    // write the manifest twice: the .bak copy survives an accidental delete of the main one
    const written = manifest.filter(Boolean);
    const writtenKeys = new Set(written.map(e => e.key));
    const base = (typeof RT.DISK_ART !== 'undefined' && RT.DISK_ART && RT.DISK_ART.length)
      ? RT.DISK_ART
      : (Array.isArray(window.__NHT_LOCAL_ART) ? window.__NHT_LOCAL_ART : []);
    const kept = base.filter(r => r && r.key && !writtenKeys.has(r.key));
    const mergedRows = kept.concat(written);
    const body = 'window.__NHT_LOCAL_ART=' + JSON.stringify(mergedRows) + ';\n';
    for (const name of ['nht-art.js', 'nht-art.bak.js']) {
      const fh = await assets.getFileHandle(name, { create: true });
      const w2 = await fh.createWritable();
      await w2.write(body);
      await w2.close();
    }
    RT.DISK_ART = mergedRows;
    window.__NHT_LOCAL_ART = mergedRows;
    done++;
    artProgress(done, total, 'nht-art.js 已写入');
    await new Promise(r => setTimeout(r, 450));
    const nFiles = manifest.filter(Boolean).length;
    closeModal();
    plan.forEach(e => artSavedKeys.add(e.key));
    try { renderLibrary(); } catch (e) { }
    S.ui.artSel = [];
    try { renderLibrary(); } catch (e) { }
    toast(`已写入 assets/：${nFiles} 个文件（按模组分目录，含 nht-art.js）`);
  } catch (e) {
    const txt = $('#artProgTxt');
    if (txt) { txt.textContent = '写入失败：' + e.message; txt.style.color = 'var(--danger)'; }
    toast('写入失败：' + e.message, true);
  }
}
