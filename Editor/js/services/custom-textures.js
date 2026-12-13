/* ==========================================================================
   services/custom-textures.js
   ========================================================================== */

import { ASSETMAP, ASSETS, MISSING_IMG } from '../core/data.js';
import { persist, pushHistory } from '../core/history.js';
import { CUSTOM, EXT, PENDING_CUSTOM, RT, S } from '../core/state.js';
import { ALPHA_BOX, NAT_DIM, bumpTexVer, imgDim, imgURL, loadTextureEl } from '../core/texture-cache.js';
import { esc, icon } from '../core/utils.js';
import { activeCanvas } from '../domain/model.js';
import { registerCustomAsset, resolveMineCanonicalPath } from '../domain/part-actions.js';
import { skel2NoExport } from '../domain/skeleton2.js';
import { TEX_ON_DISK, loadTexIndex } from '../domain/validation.js';
import { variantExtraParts, variantExtraRec, variantPartRec } from '../domain/variant.js';
import { artLoadIndex, artSaveIndex, fileToDataURL } from './art-store.js';
import { saveAllCanvasFiles, saveCanvasFile } from './canvas-store.js';
import { slug } from './exporter.js';
import { LOCAL_HTTP, apiSave } from './host-api.js';
import { cleanTitle } from './race-import.js';
import { variantExtraDecorExports } from './xml-export.js';
import { WIN_BOX_PENDING, WIN_IDS, activeInspectorPart, commitEditedPart, renderWins, saveWinPartObj, winBg, winParts } from '../ui/detail-windows.js';
import { renderHairPane } from '../ui/hair-pane.js';
import { ALPHA_DATA } from '../ui/hit-test.js';
import { renderInspector } from '../ui/inspector.js';
import { renderLibrary } from '../ui/library-pane.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderPatch } from '../ui/patch-pane.js';
import { renderAll } from '../ui/render-root.js';
import { HAIR_BOX_PENDING, HAIR_BOX_TRIES, MASK_ALPHA, renderStage } from '../ui/stage.js';
import { renderVariantPane, variantCropPart } from '../ui/variant-pane.js';

/* t114：部位蒙版（遮罩）—— 导入后统一保存在 Custom/ 下，游戏端 AddonMaskOf 按同名查找 */
export function expectedMaskKeyFor(img) {
  const k = String(img || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!k) return '';
  if (/^Custom\//i.test(k)) return k + '_m';
  return 'Custom/NHTCD_Mask/' + k + '_m';
}

function isMaskKeyStillReferenced(maskKey, skipPart) {
  if (!maskKey) return false;
  try {
    for (const c of (S.canvases || [])) {
      if (!c) continue;
      for (const p of (c.parts || []).concat(c.detached || [])) {
        if (p && p !== skipPart && p.mask === maskKey) return true;
      }
      for (const v of (c.colorVariants || [])) {
        if (!v) continue;
        for (const r of Object.values(v.parts || {})) {
          if (r && r !== skipPart && r.mask === maskKey) return true;
        }
        for (const r of Object.values(v.extraParts || {})) {
          if (r && r !== skipPart && r.mask === maskKey) return true;
        }
      }
    }
    for (const w of Object.values(S.wins || {})) {
      for (const wp of Object.values((w && w.parts) || {})) {
        if (wp && wp !== skipPart && wp.mask === maskKey) return true;
      }
    }
  } catch (e) { }
  return false;
}

export function cleanupUnusedTempMask(oldMaskKey, skipPart) {
  const k = String(oldMaskKey || '');
  if (!/^Custom\/NHTCD_Mask\//i.test(k)) return false;
  if (isMaskKeyStillReferenced(k, skipPart)) return false;
  try { if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.delete(k); } catch (e) { }
  try { TEX_ON_DISK.delete(k); } catch (e) { }
  try { EXT.delete(k); } catch (e) { }
  try { CUSTOM.delete(k); } catch (e) { }
  try {
    const aidx = artLoadIndex();
    if (aidx && aidx[k]) { delete aidx[k]; artSaveIndex(); }
  } catch (e) { }
  if (LOCAL_HTTP) {
    try { fetch('/__customdelfile?key=' + encodeURIComponent(k), { cache: 'no-store' }); } catch (e) { }
  }
  return true;
}

export function autoMaskOfPath(path) {
  if (!path) return '';
  const k = String(path).replace(/\\/g, '/').replace(/^\/+/, '');
  const cands = [];
  if (!/^Custom\//i.test(k)) cands.push('Custom/NHTCD_Mask/' + k + '_m');
  cands.push(k + '_m', k + 'm', k + '_southm', k + '_northm', k + '_eastm', k + '_westm');
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if ((typeof EXT !== 'undefined' && EXT.has(c))
      || (typeof RT.DISK_TEX_KEYS !== 'undefined' && RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(c))
      || (typeof CUSTOM !== 'undefined' && CUSTOM.has(c))) {
      return c;
    }
  }
  return '';
}

async function cropMaskToMatch(srcMaskKey, rec, targetMaskKey) {
  if (!srcMaskKey || !rec || !targetMaskKey) return false;
  try {
    const im = await loadTextureEl(srcMaskKey);
    const mw = im && (im.naturalWidth || im.width);
    const mh = im && (im.naturalHeight || im.height);
    if (!im || !mw || !mh || !rec.sw || !rec.sh || !rec.w || !rec.h) return false;
    const sx0 = Math.max(0, Math.round((rec.x0 / rec.sw) * mw));
    const sy0 = Math.max(0, Math.round((rec.y0 / rec.sh) * mh));
    const sw = Math.max(1, Math.min(mw - sx0, Math.round((rec.w / rec.sw) * mw)));
    const sh = Math.max(1, Math.min(mh - sy0, Math.round((rec.h / rec.sh) * mh)));
    const cv = document.createElement('canvas');
    cv.width = rec.w; cv.height = rec.h;
    cv.getContext('2d').drawImage(im, sx0, sy0, sw, sh, 0, 0, rec.w, rec.h);
    const maskData = cv.toDataURL('image/png');
    try {
      const aidx = artLoadIndex();
      aidx[targetMaskKey] = { d: maskData, w: rec.w, h: rec.h };
      artSaveIndex();
      EXT.set(targetMaskKey, { url: maskData, w: rec.w, h: rec.h });
      CUSTOM.set(targetMaskKey, { p: targetMaskKey, n: targetMaskKey.split('/').pop(), w: rec.w, h: rec.h, data: maskData });
    } catch (e) { }
    if (LOCAL_HTTP) {
      try {
        const ok = await apiSave('to=texture&key=' + encodeURIComponent(targetMaskKey), maskData);
        if (ok) {
          if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(targetMaskKey);
          TEX_ON_DISK.add(targetMaskKey);
        }
      } catch (e) { }
    }
    return true;
  } catch (e) { return false; }
}

function partMaskKey(p) {
  if (!p) return '';
  if (p.mask) return p.mask;
  return p.img ? expectedMaskKeyFor(p.img) : ('Custom/NHTCD_Mask/' + (p.uid || 'part'));
}

export function pickMaskForPart(p) {
  if (!p) return;
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/png,image/*';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    const url = await new Promise(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => res('');
      fr.readAsDataURL(f);
    });
    if (!url) { toast('读取图片失败'); return; }
    const im = await new Promise(res => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = url;
    });
    if (!im) { toast('图片格式不支持，请用 PNG'); return; }
    const cv = document.createElement('canvas');
    cv.width = im.naturalWidth || im.width;
    cv.height = im.naturalHeight || im.height;
    cv.getContext('2d').drawImage(im, 0, 0);
    const data = cv.toDataURL('image/png');
    const key = partMaskKey({ img: p.img, uid: p.uid });
    let ok = false;
    try { ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data); } catch (e) { ok = false; }
    if (!ok) { toast('保存失败：需要本地服务器（exe）在运行'); return; }
    p.mask = key;
    try {
      const aidx = artLoadIndex();
      aidx[key] = { d: data, w: cv.width, h: cv.height };
      artSaveIndex();
      EXT.set(key, { url: data, w: cv.width, h: cv.height });
      CUSTOM.set(key, { p: key, n: key.split('/').pop(), w: cv.width, h: cv.height, data });
    } catch (e) { }
    try { if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key); TEX_ON_DISK.add(key); } catch (e) { }
    try {
      if (typeof MASK_ALPHA !== 'undefined' && MASK_ALPHA) {
        const imgMatch = String(p.img || '');
        for (const mk of [...MASK_ALPHA.keys()]) {
          if (mk.includes(key) || (imgMatch && mk.includes(imgMatch))) MASK_ALPHA.delete(mk);
        }
      }
    } catch (e) { }
    try { loadTextureEl(key); } catch (e) { }
    commitEditedPart(p);
    renderInspector(); renderStage(); pushHistory();
    toast('蒙版已导入：' + key.split('/').pop() + '（烘焙旋转/裁剪时将自动跟随）');
  };
  inp.click();
}

/* 部位颜色：把贴图转成灰度（保留 alpha 与明暗），返回 dataURL */
export function grayPngDataURL(srcKey) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = im.naturalWidth; cv.height = im.naturalHeight;
        const g = cv.getContext('2d');
        g.drawImage(im, 0, 0);
        const d = g.getImageData(0, 0, cv.width, cv.height);
        const px = d.data;
        for (let i = 0; i < px.length; i += 4) {
          const l = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
          px[i] = l; px[i + 1] = l; px[i + 2] = l;
        }
        g.putImageData(d, 0, 0);
        resolve({ data: cv.toDataURL('image/png'), w: cv.width, h: cv.height });
      } catch (e) { resolve(null); }
    };
    im.onerror = () => resolve(null);
    try { im.src = imgURL(srcKey); } catch (e) { resolve(null); }
  });
}

/* 我的素材分类：优先用当前画布种族 defName，其次未分类 */
export function assetsCatFor(rec) {
  try {
    const name = String((rec && (rec.mod || rec.group || rec.modKey)) || '');
    const key = String((rec && rec.key) || '');
    const probe = (name + ' ' + key).toLowerCase();
    const c = (S.canvases || []).find(cv => {
      const t = String(cv.title || '').toLowerCase();
      const r = String((cv.race && (cv.race.label || cv.race.defName)) || '').toLowerCase();
      return (t && probe.indexOf(t) >= 0) || (r && probe.indexOf(r) >= 0);
    });
    if (c) return customCatFor(c);
    return (name || '本地素材').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  } catch (e) { return '本地素材'; }
}

export function defaultArmorFor(p) {
  if (!p) return true;
  if (p.kind === 'organ' || p.kind === 'bone') return false;
  const n = String(p.name || p.label || '');
  // t115：左右眼睛默认不显示护甲图标（眼睛不是护甲覆盖部位）
  if (/眼|eye/i.test(n)) return false;
  if (/鼻子|下颚|脑|心|肺|肾|肝|胃|脊柱|肋骨|骨盆|nose|jaw|brain|heart|lung|kidney|liver|stomach|spine|ribcage|pelvis/i.test(n)) return false;
  return true;
}

export function customCatFor(c) {
  try {
    if (c && c.title) return String(cleanTitle(c.title)).replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
    const r = c && c.race && (c.race.defName || c.doll);
    if (r) return String(r).replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  } catch (e) { }
  return '未分类';
}

/* 骨骼 / 内脏贴图自动归入画布目录下的 Bones / Organs 子文件夹 */
export function customPartSubDir(p) {
  if (!p) return '';
  if (p.kind === 'bone') return 'Bones';
  if (p.kind === 'organ') return 'Organs';
  return '';
}

export function customPartCatFor(c, p) {
  const base = customCatFor(c);
  const sub = customPartSubDir(p);
  return sub ? (base + '/' + sub) : base;
}

export function customCat() {
  try {
    const c = (S.canvases || []).find(x => x.id === S.active);
    if (c && c.title) return String(cleanTitle(c.title)).replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
    const r = c && c.race && (c.race.defName || c.doll);
    if (r) return String(r).replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  } catch (e) { }
  return '未分类';
}

export function grayCatFor(c) {
  return customCatFor(c);
}

export function grayKeyFor(doll, p, cat) {
  if (p && p.texRef && p.texRef.img && String(p.img || '') === String(p.texRef.img) && p.texRef.gray) {
    return String(p.texRef.gray);
  }
  const bt = String((p && (p.bodyType || p.bodytype)) || '').trim();
  const kindSub = customPartSubDir(p);
  const sub = (bt ? slug(bt) + '/' : '') + (kindSub ? kindSub + '/' : '');
  return 'Custom/NHTCD_Gray/' + (cat || customCat()) + '/' + sub + slug(String(doll || 'doll')) + '_' + slug(String((p && (p.id || p.name)) || 'part'));
}

export function grayArtKey(c, p) {
  return grayKeyFor((c && (c.doll || c.title)) || 'doll', p, grayCatFor(c));
}

/* 重新生成灰度图前清掉这个种族在浏览器里的灰度缓存 */
export function clearGrayCache(race) {
  const prefix = 'Custom/NHTCD_Gray/' + race + '/';
  try { for (const k of [...EXT.keys()]) if (String(k).startsWith(prefix)) EXT.delete(k); } catch (e) { }
  try {
    const idx = artLoadIndex();
    let changed = false;
    for (const k of Object.keys(idx)) if (String(k).startsWith(prefix)) { delete idx[k]; changed = true; }
    if (changed) artSaveIndex();
  } catch (e) { }
  try { for (const k of [...RT.DISK_TEX_KEYS]) if (String(k).startsWith(prefix)) RT.DISK_TEX_KEYS.delete(k); } catch (e) { }
  try { for (const k of [...TEX_ON_DISK]) if (String(k).startsWith(prefix)) TEX_ON_DISK.delete(k); } catch (e) { }
}

/* 导出前确保所有标记过的部位都有灰度贴图（没有就现生成） */
export async function ensureGrayArt(list) {
  const canvases = list || S.canvases || [];
  for (const c of canvases) {
    for (const p of (c.parts || [])) {
      if (!p.desat || !p.img) continue;
      const key = grayArtKey(c, p);
      const reused = !!(p.texRef && p.texRef.img && String(p.img) === String(p.texRef.img) && p.texRef.gray);
      if (reused && ((RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(key)) || TEX_ON_DISK.has(key))) {
        p.grayImg = key;
        continue;
      }
      let has = false;
      try { const idx = artLoadIndex(); has = !!(idx[key] && idx[key].d); } catch (e) { }
      if (has) { p.grayImg = key; continue; }
      const g = await grayPngDataURL(p.img);
      if (!g) continue;
      try {
        const idx = artLoadIndex();
        idx[key] = { d: g.data, w: g.w, h: g.h };
        artSaveIndex();
        EXT.set(key, { url: g.data, w: g.w, h: g.h });
      } catch (e) { }
      p.grayImg = key;
    }
  }
}

export async function flushAllGrayArt() {
  for (const c of (S.canvases || [])) {
    try { await flushGrayForCanvas(c); } catch (e) { }
  }
}

export async function flushGrayForCanvas(c) {
  if (!c || (!LOCAL_HTTP && !RT.HOST)) return 0;
  let n = 0;
  const targets = (c.parts || []).slice();
  try {
    variantExtraDecorExports(c).forEach(item => {
      if (item && item.part && item.part.desat && item.part.img) targets.push(item.part);
    });
  } catch (e) { }
  for (const p of targets) {
    if (!p || !p.desat || !p.img || p.raceOff) continue;
    const key = grayArtKey(c, p);
    if (await textureLooksValid(key)) {
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
      TEX_ON_DISK.add(key);
      p.grayImg = key;
      continue;
    }
    let data = '', w = 0, h = 0;
    try { const idx = artLoadIndex(); if (idx[key] && idx[key].d) { data = idx[key].d; w = idx[key].w | 0; h = idx[key].h | 0; } } catch (e) { }
    if (!data) { try { const g = await grayPngDataURL(p.img); if (g && g.data) { data = g.data; w = g.w | 0; h = g.h | 0; } } catch (e) { } }
    if (!data) continue;
    try {
      const ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data);
      if (!ok) continue;
      try {
        const idx = artLoadIndex(); idx[key] = { d: data, w, h }; artSaveIndex();
        EXT.set(key, { url: data, w, h });
      } catch (e) { }
      p.grayImg = key;
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
      TEX_ON_DISK.add(key);
      n++;
    } catch (e) { }
  }
  return n;
}

function mineCatOrder() {
  const o = (S.settings && S.settings.mineOrder) || [];
  return Array.isArray(o) ? o.slice() : [];
}

/* 清除已在磁盘上的 Custom/ 旧 base64 与冻结 URL 缓存，强制走磁盘实时文件 */
function purgeDiskCustomCaches(diskSet) {
  if (!diskSet || !diskSet.size) return 0;
  let purged = 0, artChanged = false, idx = null;
  try { idx = artLoadIndex(); } catch (e) { idx = null; }
  const isLockedInMem = k =>
    (typeof CROP_CACHE !== 'undefined' && CROP_CACHE.has(k))
    || (typeof PENDING_CUSTOM !== 'undefined' && PENDING_CUSTOM.has(k));
  diskSet.forEach(k => {
    if (!/^Custom\//.test(String(k || '')) || isLockedInMem(k)) return;
    if (CUSTOM.has(k)) { CUSTOM.delete(k); purged++; }
    if (EXT.has(k)) { EXT.delete(k); purged++; }
    if (idx && idx[k]) { delete idx[k]; artChanged = true; purged++; }
  });
  (S.customAssets || []).forEach(a => {
    if (a && a.data && diskSet.has(a.p) && !isLockedInMem(a.p)) {
      delete a.data;
      purged++;
    }
  });
  if (artChanged) { try { artSaveIndex(); } catch (e) { } }
  return purged;
}

/* 磁盘上贴图已被移动/重新分类时，把浏览器里旧的 Custom/ 路径同步到真实位置 */
export async function syncCustomPathsFromDisk(silent) {
  if (!LOCAL_HTTP) return 0;
  try {
    const r = await fetch('/__texindex?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.ok || !Array.isArray(j.keys)) return 0;
    const all = new Set(j.keys);
    RT.DISK_TEX_KEYS = all;
    const purged = purgeDiskCustomCaches(all);
    // 手动放进 Textures/Custom/<分类>/ 的贴图：补进素材库
    let diskAdded = 0;
    if (S.customAssets) {
      const have = new Set((S.customAssets || []).map(a => a.p));
      j.keys.forEach(k => {
        if (!/^Custom\//.test(k)) return;
        if (/^Custom\/(NHTCD_Gray|Icons|Rot)\//.test(k)) return;
        if (have.has(k)) return;
        const parts = k.split('/');
        if (parts.length < 3) return;
        const rec = { p: k, n: parts[parts.length - 1], w: 0, h: 0, cat: 'mine', g: '我的素材', catName: parts[1], disk: true };
        S.customAssets.push(rec);
        try { registerCustomAsset(rec); } catch (e) { }
        have.add(k);
        diskAdded++;
        // 读一次真实尺寸（走 imgURL 带版本号，不写死进 EXT）
        try {
          const im = new Image();
          im.onload = () => {
            rec.w = im.naturalWidth; rec.h = im.naturalHeight;
            try { NAT_DIM.set(k, [rec.w, rec.h]); } catch (e) { }
            try {
              const a = ASSETMAP.get(k) || ASSETS.find(x => x.p === rec.p);
              if (a) { a.w = rec.w; a.h = rec.h; }
            } catch (e) { }
            if (typeof renderLibrary === 'function') renderLibrary();
          };
          im.src = imgURL(k);
        } catch (e) { }
      });
    }
    // 我的素材以磁盘为准：删除已经不存在的条目（未保存的裁剪缓存保留）
    (S.customAssets || []).forEach(a => {
      if (a && /^Custom\//.test(String(a.p || '')) && a.cat !== 'mine' && !a.disk) {
        const parts = String(a.p).split('/');
        a.catName = a.catName || (parts.length > 2 ? parts[1] : '未分类');
        a.cat = 'mine';
        a.g = '我的素材';
      }
    });
    S.customAssets = (S.customAssets || []).filter(a => {
      if (!a || !/^Custom\//.test(String(a.p || ''))) return true;
      if (all.has(a.p)) return true;
      if (CROP_CACHE.has(a.p)) return true;
      return false;
    });
    const norm = new Map(), gray = new Map();
    j.keys.forEach(k => {
      if (!/^Custom\//.test(k)) return;
      const isG = k.indexOf('Custom/NHTCD_Gray/') === 0;
      const name = k.split('/').pop();
      (isG ? gray : norm).set(name, k);
    });
    const rep = v => {
      if (!v || !/^Custom\//.test(v) || all.has(v)) return v;
      const isG = v.indexOf('Custom/NHTCD_Gray/') === 0;
      const name = v.split('/').pop();
      return (isG ? gray : norm).get(name) || v;
    };
    try {
    const byP = new Map();
    (S.customAssets || []).forEach(a => {
      if (!a || !a.p) return;
      const prev = byP.get(a.p);
      const better = !prev || (a.disk && !prev.disk) || ((a.w || 0) > (prev.w || 0) && (a.disk === prev.disk));
      if (better) byP.set(a.p, a);
    });
    S.customAssets = [...byP.values()];
  } catch (e) { }
  // 已有磁盘条目如果尺寸还是 0，补读一次真实尺寸
  try {
    (S.customAssets || []).filter(a => a && a.disk && (!a.w || !a.h)).slice(0, 60).forEach(a => {
      const im = new Image();
      im.onload = () => {
        a.w = im.naturalWidth; a.h = im.naturalHeight;
        try { NAT_DIM.set(a.p, [a.w, a.h]); } catch (er) { }
        try { const e = ASSETS.find(x => x.p === a.p); if (e) { e.w = a.w; e.h = a.h; } } catch (er) { }
        try { if (typeof renderLibrary === 'function') renderLibrary(); } catch (er) { }
      };
      im.src = imgURL(a.p);
    });
  } catch (e) { }
  let n = diskAdded;
    (S.customAssets || []).forEach(a => {
      const nk = rep(a.p); if (nk !== a.p) { a.p = nk; n++; }
      // 磁盘上已有文件的素材：不再在 index.json 里内嵌 base64
      if (a && a.data && RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(a.p)) delete a.data;
    });
    (ASSETS || []).forEach(a => { const nk = rep(a.p); if (nk !== a.p) { a.p = nk; n++; } });
    (S.canvases || []).forEach(c => {
      (c.parts || []).concat(c.detached || []).forEach(p => {
        if (p.img) { const nk = rep(p.img); if (nk !== p.img) { p.img = nk; n++; } }
        if (p.grayImg) { const nk = rep(p.grayImg); if (nk !== p.grayImg) { p.grayImg = nk; n++; } }
        if (p.texRef) {
          if (p.texRef.img) p.texRef.img = rep(p.texRef.img);
          if (p.texRef.gray) p.texRef.gray = rep(p.texRef.gray);
        }
      });
    });
    (S.hairRefs || []).forEach(h => { if (h && h.key) { const nk = rep(h.key); if (nk !== h.key) h.key = nk; } });
    if (n) {
      persist();
      if (typeof renderAll === 'function') renderAll();
      if (typeof renderLibrary === 'function') renderLibrary();
      if (!silent) toast('已同步 ' + n + ' 个素材路径到磁盘分类');
    } else if (purged > 0) {
      try { if (typeof renderStage === 'function') renderStage(); } catch (e) { }
      try { if (typeof renderWins === 'function') renderWins(activeCanvas()); } catch (e) { }
      try { if (S.tab === 'assets' && typeof renderLibrary === 'function') renderLibrary(); } catch (e) { }
      try { if (S.tab === 'variant' && typeof renderVariantPane === 'function') renderVariantPane(); } catch (e) { }
    }
    return n;
  } catch (e) { return 0; }
}

let _texRefreshBusy = false, _texRefreshQueued = false, _texRefreshRedrawT = 0;

function _collectCanvasCustomKeys(c) {
  const keys = new Set();
  const add = k => { if (k && /^Custom\//.test(String(k))) keys.add(String(k)); };
  if (!c) return keys;
  (c.parts || []).concat(c.detached || []).forEach(p => {
    if (!p) return;
    add(p.img); add(p.grayImg); add(p.mask);
    if (p.prosth && p.prosth.img) add(p.prosth.img);
  });
  add(c.outline);
  add(c.hairPreviewImg);
  (c.hairLayers || []).forEach(l => l && add(l.p));
  (c.hairSets || []).forEach(s => s && (s.layers || []).forEach(l => l && add(l.p)));
  (c.colorVariants || []).forEach(v => {
    if (!v) return;
    Object.values(v.parts || {}).forEach(r => { if (r && typeof r === 'object') { add(r.img); add(r.gray); } });
    try { variantExtraParts(v).forEach(r => { add(r.img); add(r.grayImg); }); } catch (e) { }
  });
  try {
    (WIN_IDS || []).forEach(wid => {
      add(winBg(wid, c));
      winParts(wid, c).forEach(p => { if (p) { add(p.img); add(p.mask); if (p.prosth && p.prosth.img) add(p.prosth.img); } });
    });
  } catch (e) { }
  return keys;
}

export async function refreshDiskTextures(opts = {}) {
  if (opts.silent && (RT.drag || RT.winDrag || RT.hairDrag || RT.guideDrag)) {
    setTimeout(() => refreshDiskTextures(opts), 250);
    return;
  }
  if (_texRefreshBusy) { _texRefreshQueued = true; return; }
  _texRefreshBusy = true;
  try {
    bumpTexVer();
    NAT_DIM.clear();
    ALPHA_BOX.clear();
    ALPHA_DATA.clear();
    MASK_ALPHA.clear();
    HAIR_BOX_TRIES.clear();
    HAIR_BOX_PENDING.clear();
    if (typeof WIN_BOX_PENDING !== 'undefined') WIN_BOX_PENDING.clear();
    await Promise.all([
      syncCustomPathsFromDisk(true).catch(() => 0),
      loadTexIndex().catch(() => { }),
    ]);
    try { loadMineDirs(true); } catch (e) { }
    const c = activeCanvas();
    const keys = _collectCanvasCustomKeys(c);
    keys.forEach(k => {
      try {
        const am = ASSETMAP.get(k);
        const ca = (S.customAssets || []).find(x => x && x.p === k);
        const prevW = (am && am.w) || (ca && ca.w) || 0;
        const prevH = (am && am.h) || (ca && ca.h) || 0;
        const im = new Image();
        im.onload = () => {
          const nw = im.naturalWidth || 0, nh = im.naturalHeight || 0;
          if (nw > 1 && nh > 1) {
            NAT_DIM.set(k, [nw, nh]);
            if (am) {
              am.w = nw; am.h = nh;
              if (Array.isArray(am.ab) && am.ab[0] === 0 && am.ab[1] === 0 && am.ab[2] === prevW && am.ab[3] === prevH) {
                am.ab = [0, 0, nw, nh];
              }
            }
            if (ca) { ca.w = nw; ca.h = nh; }
            if (nw !== prevW || nh !== prevH) {
              clearTimeout(_texRefreshRedrawT);
              _texRefreshRedrawT = setTimeout(() => {
                try { renderStage(); } catch (e) { }
                try { if (typeof renderWins === 'function') renderWins(activeCanvas()); } catch (e) { }
                try { renderInspector(); } catch (e) { }
              }, 40);
            }
          }
        };
        im.src = imgURL(k);
      } catch (e) { }
    });
    try { renderStage(); } catch (e) { }
    try { if (typeof renderWins === 'function') renderWins(c); } catch (e) { }
    try { renderInspector(); } catch (e) { }
    try { renderLibrary(); } catch (e) { }
    try { if (S.tab === 'variant') renderVariantPane(); } catch (e) { }
    try { if (S.tab === 'hair') renderHairPane(); } catch (e) { }
    try { if (S.tab === 'patch') renderPatch(); } catch (e) { }
    if (!opts.silent) toast('已刷新磁盘贴图');
  } finally {
    _texRefreshBusy = false;
    if (_texRefreshQueued) {
      _texRefreshQueued = false;
      setTimeout(() => refreshDiskTextures({ silent: true }), 80);
    }
  }
}

export async function loadMineDirs(refresh) {
  if (!LOCAL_HTTP) return;
  try {
    const r = await fetch('/__customdirs?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (j && j.ok) {
      RT.MINE_DIRS = (j.dirs || []).slice();
      if (refresh) renderLibrary();
    }
  } catch (e) { }
}

export function modCategoryFor(key) {
  try {
    const a = (ASSETS || []).find(x => x.p === key);
    let g = String((a && a.g) || '').replace(/^模组\s*·\s*/, '').trim();
    if (!g) g = String(key).split('/')[0];
    const k = g.toLowerCase();
    const c = (S.canvases || []).find(cv => {
      const t = String(cv.title || '').toLowerCase();
      const r = String((cv.race && (cv.race.label || cv.race.defName)) || '').toLowerCase();
      return k && (t === k || r === k || t.indexOf(k) >= 0 || k.indexOf(t) >= 0 || (r && (r.indexOf(k) >= 0 || k.indexOf(r) >= 0)));
    });
    if (c) return customCatFor(c);
    if (g) return g.replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  } catch (e) { }
  return '未分类';
}

/* 换成裁剪后的图时，保持裁剪前在画布上的位置和显示大小 */
function applyCroppedPart(p, key, rec, newKey) {
  // 不继承缩放：sx/sy 保持原值；位置沿用之前的中心轴点（x/y 不变）
  if (p.img !== newKey) { delete p.texRef; p.grayImg = ''; }
  p.img = newKey;
}

export async function textureDataURL(key) {
  if (!key) return '';
  try {
    const u = imgURL(key);
    if (!u || u === MISSING_IMG) return '';
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) return '';
    const blob = await r.blob();
    if (!blob || blob.size < 50) return '';
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/') && !/^data:image\//i.test(String(u))) return '';
    return await fileToDataURL(blob);
  } catch (e) { return ''; }
}

export async function textureLooksValid(key) {
  return !!(await textureDataURL(key));
}

export async function cropDataOfKey(key) {
  try {
    const idx = artLoadIndex();
    if (idx[key] && idx[key].d) return idx[key].d;
  } catch (e) { }
  const cu = CUSTOM.get(key);
  if (cu && cu.data) return cu.data;
  try {
    const a = (S.customAssets || []).find(x => x && x.p === key);
    if (a && a.data) return a.data;
  } catch (e) { }
  const e = EXT.get(key);
  if (e && e.url) {
    if (/^data:/.test(e.url)) return e.url;
    try { return await fileToDataURL(await (await fetch(e.url)).blob()); } catch (err) { }
  }
  try { return await textureDataURL(key); } catch (err) { }
  return '';
}

function cropBaseName(key) {
  return String(key || '').split('/').pop().replace(/\.[^.]+$/, '');
}

export function cropCatForSource(c, sourceKey, part) {
  const s = String(sourceKey || '').replace(/\\/g, '/').trim();
  const skipTop = /^(NHTCD_Gray|Icons|Rot|NHTCD)$/i;
  if (/^Custom\//i.test(s)) {
    const segs = s.split('/').filter(Boolean);
    if (segs.length >= 3 && !skipTop.test(segs[1])) {
      const dirSegs = segs.slice(1, -1);
      const res = resolveMineCanonicalPath(dirSegs[0], dirSegs[1] || '', dirSegs[2] || '');
      const out = [res.cat || dirSegs[0]];
      if (dirSegs.length >= 2) out.push(res.sub || dirSegs[1]);
      if (dirSegs.length >= 3) out.push(res.sub2 || dirSegs[2]);
      if (dirSegs.length > 3) out.push(...dirSegs.slice(3));
      return out.filter(Boolean).join('/');
    }
  }
  const raw = customPartCatFor(c, part);
  const parts = String(raw || '').split('/').filter(Boolean);
  if (!parts.length) return '未分类';
  const res = resolveMineCanonicalPath(parts[0], parts[1] || '', parts[2] || '');
  const out = [res.cat || parts[0]];
  if (parts.length >= 2) out.push(res.sub || parts[1]);
  if (parts.length >= 3) out.push(res.sub2 || parts[2]);
  if (parts.length > 3) out.push(...parts.slice(3));
  return out.filter(Boolean).join('/');
}

export function cropCustomAssetRec(key, rec, cat, extra) {
  const segs = String(cat || '').split('/').filter(Boolean);
  const caRec = Object.assign({
    p: key,
    n: String(key || '').split('/').pop(),
    w: (rec && rec.w | 0) || 64,
    h: (rec && rec.h | 0) || 64,
    cat,
    catName: segs[0] || '',
    sub: segs[1] || '',
    sub2: segs[2] || '',
  }, extra || {});
  if (!S.customAssets) S.customAssets = [];
  if (!S.customAssets.some(a => a && a.p === key)) {
    S.customAssets.push(caRec);
  }
  try { registerCustomAsset(caRec); } catch (e) { }
  return caRec;
}

async function findExistingCrop(base, hash, targetCat) {
  const names = new Set();
  if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.forEach(k => names.add(k));
  (S.customAssets || []).forEach(a => { if (a && a.p) names.add(a.p); });
  EXT.forEach((v, k) => names.add(k));
  CUSTOM.forEach((v, k) => names.add(k));
  try { const idx = artLoadIndex(); Object.keys(idx).forEach(k => names.add(k)); } catch (e) { }
  const wantDir = targetCat
    ? ('Custom/' + String(targetCat).replace(/^\/+|\/+$/g, '')).toLowerCase()
    : '';
  const safe = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^Crop_' + safe + '(?:\\.[^.]+)?_', 'i');
  for (const key of names) {
    const kNorm = String(key || '').replace(/\\/g, '/');
    if (wantDir) {
      const slash = kNorm.lastIndexOf('/');
      const kDir = slash > 0 ? kNorm.slice(0, slash).toLowerCase() : '';
      if (kDir !== wantDir) continue;
    }
    const fn = kNorm.split('/').pop();
    if (!re.test(fn)) continue;
    const data = await cropDataOfKey(key);
    if (!data) continue;
    if (await dataHash8(data) === hash) return key;
  }
  return null;
}

async function chooseCropKey(c, sourceKey, rec, part) {
  const base = cropBaseName(sourceKey);
  const cat = cropCatForSource(c, sourceKey, part);
  const hash = await dataHash8(rec.data);
  const canonical = 'Custom/' + cat + '/Crop_' + base + '_' + hash;
  const existing = await findExistingCrop(base, hash, cat);
  if (existing) return { key: existing, hash, reuse: true, cat };
  return { key: canonical, hash, reuse: false, cat };
}

async function ensureCropEntry(key, rec, cat, data) {
  if (!key) return;
  const d = data || rec.data || '';
  try {
    if (!EXT.has(key)) EXT.set(key, { url: d || imgURL(key), w: rec.w | 0 || 64, h: rec.h | 0 || 64 });
  } catch (e) { }
  try {
    const idx = artLoadIndex();
    if (!idx[key] && d) { idx[key] = { d, w: rec.w | 0, h: rec.h | 0 }; artSaveIndex(); }
  } catch (e) { }
  const onDisk = !!(RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(key));
  cropCustomAssetRec(key, rec, cat, { srcKey: '', cropHash: '', disk: onDisk });
}

export async function autoCropApplied(part, key) {
  try {
    const c = activeCanvas();
    if (!c || !part) return;
    const rec = await cropAssetKey(key);
    if (!rec) { toast('自动裁剪失败：读不到这张图', true); return; }
    const picked = await chooseCropKey(c, key, rec, part);
    const cat = picked.cat;
    const newKey = picked.key;
    if (picked.reuse) {
      const data = await cropDataOfKey(newKey);
      await ensureCropEntry(newKey, rec, cat, data);
      part.img = newKey;
      persist(); renderAll(); renderLibrary();
      toast('复用已有裁剪素材：' + newKey.split('/').pop());
      return;
    }
    let onDisk = false;
    try { onDisk = (await (await fetch('/__tex-exists?key=' + encodeURIComponent(newKey), { cache: 'no-store' })).text()).trim() === 'yes'; } catch (e) { }
    if (!onDisk) {
      const old = CUSTOM.get(newKey) || {};
      const data = old.data || rec.data;
      if (!CUSTOM.has(newKey)) {
        CUSTOM.set(newKey, { p: newKey, n: newKey.split('/').pop(), w: rec.w, h: rec.h, data });
        try {
          EXT.set(newKey, { url: data, w: rec.w, h: rec.h });
          const idx = artLoadIndex();
          idx[newKey] = { d: data, w: rec.w, h: rec.h };
          artSaveIndex();
        } catch (e) { }
      }
      cropCustomAssetRec(newKey, rec, cat, { data });
      // 缓存到待写入列表：本地保存时才落盘
      if (!CROP_CACHE.has(newKey)) CROP_CACHE.set(newKey, Object.assign({}, rec, { data, pending: true }));
    }
    part.img = newKey;
    persist();
    renderAll();
    renderLibrary();
    toast('已裁剪并应用（保存时写入磁盘）：我的素材 - ' + cat);
  } catch (e) { toast('自动裁剪失败：' + (e && e.message), true); }
}

export async function cropSelectedPart() {
  try {
    const c = activeCanvas();
    const p = activeInspectorPart();
    if (!p || !p.img) { toast('先选中一个有贴图的部位', true); return; }
    if (p._varEdit) {
      const ve = p._varEdit;
      const v = c && (c.colorVariants || []).find(x => x && x.id === ve.vid);
      const r = v && (ve.isExtra ? variantExtraRec(v, p.uid) : variantPartRec(v, p.uid));
      if (v && r) {
        await variantCropPart({ c, v, p, r, isExtra: ve.isExtra });
        renderInspector();
        renderLibrary();
        return;
      }
    }
    const key = p.img;
    const srcMaskKey = p.mask || autoMaskOfPath(key);
    const rec = await cropAssetKey(key);
    if (!rec) { toast('裁剪失败：读不到这张图', true); return; }
    // 保留原图在 Custom/ 下的子目录；非 Custom/ 贴图按画布名（骨骼/内脏入 Bones/Organs）归类
    const picked = await chooseCropKey(c, key, rec, p);
    const cat = picked.cat;
    if (picked.reuse) {
      const data = await cropDataOfKey(picked.key);
      await ensureCropEntry(picked.key, rec, cat, data);
      if (srcMaskKey) {
        const reusedMask = picked.key + '_m';
        if (await cropMaskToMatch(srcMaskKey, rec, reusedMask)) {
          p.mask = reusedMask;
          if (srcMaskKey !== reusedMask) cleanupUnusedTempMask(srcMaskKey, p);
        }
      }
      if (p._winId) { p.img = picked.key; saveWinPartObj(p); renderInspector(); renderLibrary(); }
      else { applyCroppedPart(p, key, rec, picked.key); persist(); renderAll(); renderLibrary(); }
      toast('复用已有裁剪素材：' + picked.key.split('/').pop());
      return;
    }
    const newKey = picked.key;
    if (srcMaskKey) {
      const newMaskKey = newKey + '_m';
      if (await cropMaskToMatch(srcMaskKey, rec, newMaskKey)) {
        p.mask = newMaskKey;
        if (srcMaskKey !== newMaskKey) cleanupUnusedTempMask(srcMaskKey, p);
      }
    }
    // 先只进缓存，不立刻写盘；点「本地保存」时只写真正用在部位上的裁剪图
    const old = CUSTOM.get(newKey) || {};
    const data = old.data || rec.data;
    try {
      if (!CUSTOM.has(newKey)) CUSTOM.set(newKey, { p: newKey, n: newKey.split('/').pop(), w: rec.w, h: rec.h, data });
      const idx = artLoadIndex();
      idx[newKey] = { d: data, w: rec.w, h: rec.h };
      artSaveIndex();
      EXT.set(newKey, { url: data, w: rec.w, h: rec.h });
    } catch (e) { }
    cropCustomAssetRec(newKey, rec, cat, { data });
    if (!CROP_CACHE.has(newKey)) CROP_CACHE.set(newKey, Object.assign({}, rec, { data, pending: true }));
    // 用回未裁剪的旧图时，别让缓存把新图当成“已裁剪”
    CROP_CACHE.delete(key);
    if (p._winId) { p.img = newKey; saveWinPartObj(p); renderInspector(); renderLibrary(); }
    else { applyCroppedPart(p, key, rec, newKey); persist(); renderAll(); renderLibrary(); }
    toast('已裁剪并应用（本地保存时写入磁盘）：我的素材 - ' + cat);
  } catch (e) { toast('裁剪失败：' + (e && e.message), true); }
}

export async function mineMoveAsset(key, cat, createCat) {
  try {
    const safeCat = String(cat || '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || '未分类';
    const idx = artLoadIndex();
    const rec = idx[key] || {};
    let data = rec.d || '';
    if (!data) {
      try {
        const u = imgURL(key);
        if (u) { const b = await (await fetch(u)).blob(); data = await fileToDataURL(b); }
      } catch (e) { }
    }
    let newKey = key;
    if (data) {
      // 只存在浏览器里的素材：先写到 Textures/Custom/<分类>/ 再删旧文件
      newKey = 'Custom/' + safeCat + '/' + String(key).split('/').pop();
      const good = await apiSave('to=texture&key=' + encodeURIComponent(newKey), data);
      if (!good) { toast('移动失败：写入贴图失败', true); return; }
      try {
        idx[newKey] = Object.assign({}, rec, { d: data });
        artSaveIndex();
        EXT.set(newKey, { url: data, w: rec.w | 0, h: rec.h | 0 });
      } catch (e) { }
      try { fetch('/__customdelfile?key=' + encodeURIComponent(key), { cache: 'no-store' }); } catch (e) { }
      const a = (S.customAssets || []).find(x => x.p === key);
      if (a) { a.p = newKey; a.cat = safeCat; }
    } else {
      const r = await fetch('/__custommove?key=' + encodeURIComponent(key) + '&cat=' + encodeURIComponent(safeCat), { cache: 'no-store' });
      const j = await r.json();
      if (!j || !j.ok) { toast('移动失败：' + ((j && j.error) || '找不到素材文件'), true); return; }
      newKey = j.key;
      const a = (S.customAssets || []).find(x => x.p === key);
      if (a) { a.p = newKey; a.cat = safeCat; }
    }
    S.canvases.forEach(c => (c.parts || []).concat(c.detached || []).forEach(p => {
      if (p.img === key) p.img = newKey;
      if (p.grayImg === key) p.grayImg = newKey;
      if (p.texRef) {
        if (p.texRef.img === key) p.texRef.img = newKey;
        if (p.texRef.gray === key) p.texRef.gray = newKey;
      }
    }));
    (ASSETS || []).forEach(a => { if (a.p === key) a.p = newKey; });
    persist();
    if (typeof loadMineDirs === 'function') await loadMineDirs(false);
    if (typeof renderAll === 'function') renderAll();
    renderLibrary();
    toast('已放入分类：' + safeCat);
  } catch (e) { toast('移动失败：' + (e && e.message), true); }
}

async function mineRenameCat(oldName, newName) {
  if (!LOCAL_HTTP) { toast('需要本地服务', true); return; }
  try {
    const r = await fetch('/__customrename?old=' + encodeURIComponent(oldName) + '&new=' + encodeURIComponent(newName), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.ok) { toast('改名失败：' + ((j && j.error) || '未知错误'), true); return; }
    const rep = (v) => String(v)
      .replace('Custom/' + oldName + '/', 'Custom/' + newName + '/')
      .replace('Custom/NHTCD_Gray/' + oldName + '/', 'Custom/NHTCD_Gray/' + newName + '/');
    (S.customAssets || []).forEach(a => { if (a.p) a.p = rep(a.p); });
    (S.canvases || []).forEach(c => {
      (c.parts || []).concat(c.detached || []).forEach(p => {
        if (p.img) p.img = rep(p.img);
        if (p.grayImg) p.grayImg = rep(p.grayImg);
        if (p.texRef) {
          if (p.texRef.img) p.texRef.img = rep(p.texRef.img);
          if (p.texRef.gray) p.texRef.gray = rep(p.texRef.gray);
        }
      });
    });
    if (Array.isArray(S.settings.mineOrder)) S.settings.mineOrder = S.settings.mineOrder.map(x => x === oldName ? newName : x);
    persist();
    if (typeof loadMineDirs === 'function') await loadMineDirs(true);
    toast('已改名：' + oldName + ' → ' + newName);
  } catch (e) { toast('改名失败：' + (e && e.message), true); }
}

async function mineDeleteCat(name) {
  if (!LOCAL_HTTP) { toast('需要本地服务', true); return; }
  try {
    const r = await fetch('/__customdelete?name=' + encodeURIComponent(name), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.ok) { toast('删除失败：' + ((j && j.error) || '未知错误'), true); return; }
    S.customAssets = (S.customAssets || []).filter(a => !String(a.p || '').startsWith('Custom/' + name + '/'));
    if (typeof loadMineDirs === 'function') await loadMineDirs(true);
    toast('已删除分类：' + name);
  } catch (e) { toast('删除失败：' + (e && e.message), true); }
}

function mineReorder(src, target, after) {
  const cats = (RT.MINE_DIRS && RT.MINE_DIRS.length ? RT.MINE_DIRS.slice() : []);
  const names = cats.filter(n => n !== src);
  let idx = names.indexOf(target);
  if (idx < 0) names.push(src);
  else { if (after) idx++; names.splice(idx, 0, src); }
  S.settings.mineOrder = names;
  RT.MINE_DIRS = names.slice();
  persist();
  renderLibrary();
}

export function mineCats(items) {
  const norm = s => String(s || '').replace(/\\/g, '/');
  const custom = (items || []).filter(a => /^Custom\//i.test(norm(a && a.p)) && !/^Custom\/(NHTCD_Gray|Icons|Rot)\//i.test(norm(a && a.p)));
  // 分类 = 磁盘上已有的文件夹 + 当前素材里出现的分类（大小写不敏感合并，磁盘命名优先）
  const canonMap = new Map();
  const addName = raw => {
    const v = String(raw || '').trim();
    if (!v) return;
    const lo = v.toLowerCase();
    if (!canonMap.has(lo)) canonMap.set(lo, v);
  };
  (RT.MINE_DIRS && RT.MINE_DIRS.length ? RT.MINE_DIRS : []).forEach(addName);
  custom.forEach(a => {
    const parts = norm(a.p).split('/');
    if (parts.length > 2) addName(parts[1]);
  });
  const names = [...canonMap.values()];
  const order = mineCatOrder();
  const orderIndexCI = n => {
    const lo = String(n || '').toLowerCase();
    return order.findIndex(x => String(x || '').toLowerCase() === lo);
  };
  names.sort((a, b) => {
    const ia = orderIndexCI(a), ib = orderIndexCI(b);
    if (a === '未分类') return 1;
    if (b === '未分类') return -1;
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    return a.localeCompare(b, 'zh');
  });
  const out = names.map(name => {
    const wantPrefix = ('Custom/' + name + '/').toLowerCase();
    return {
      name,
      list: custom.filter(a => norm(a.p).toLowerCase().startsWith(wantPrefix))
    };
  });
  const loose = custom.filter(a => {
    const parts = norm(a.p).split('/');
    if (parts.length !== 2) return false;   // Custom/xxx.png → 未分类
    // 磁盘上已不存在、浏览器里也没有数据的旧引用，不再显示成“未分类素材”
    if (!RT.DISK_TEX_KEYS) return true;
    if (RT.DISK_TEX_KEYS.has(a.p)) return true;
    try { return !!(EXT && EXT.has && EXT.has(a.p)); } catch (e) { return false; }
  });
  const un = out.find(x => x.name === '未分类');
  if (un) un.list = un.list.concat(loose);
  else if (loose.length) out.push({ name: '未分类', list: loose });
  return out.filter(x => x.list.length || x.name === '未分类' || (RT.MINE_DIRS && RT.MINE_DIRS.some(d => String(d || '').toLowerCase() === x.name.toLowerCase())));
}

/* 把画布上用到的本机素材写进 Mod/Textures/，否则游戏会报 Could not load Texture2D */
/* ---------------- 自动裁剪 ---------------- */
export const CROP_CACHE = new Map();

// key -> {data,w,h}
export function isCroppedAsset(key) {
  const k = String(key || '');
  return /\/Crop_[^/]+$/.test(k) || CROP_CACHE.has(k);
}

function cropMaxCount() {
  const n = Number(S.settings && S.settings.cropMax);
  return Math.max(1, Math.min(12, Number.isFinite(n) && n > 0 ? n : 4));
}

function cropCachePut(key, rec) {
  CROP_CACHE.delete(key);
  CROP_CACHE.set(key, rec);
  while (CROP_CACHE.size > cropMaxCount()) {
    const first = CROP_CACHE.keys().next().value;
    CROP_CACHE.delete(first);
  }
}

function cropPng(key) {
  return new Promise(resolve => {
    try {
      const url = imgURL(key);
      if (!url) { resolve(null); return; }
      const im = new Image();
      im.onload = () => {
        try {
          const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
          if (!w || !h) { resolve(null); return; }
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          const g = cv.getContext('2d');
          g.drawImage(im, 0, 0);
          const d = g.getImageData(0, 0, w, h).data;
          let x0 = w, y0 = h, x1 = -1, y1 = -1;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (d[(y * w + x) * 4 + 3] > 4) {
                if (x < x0) x0 = x; if (x > x1) x1 = x;
                if (y < y0) y0 = y; if (y > y1) y1 = y;
              }
            }
          }
          if (x1 < x0 || y1 < y0) { resolve(null); return; }
          const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
          const cv2 = document.createElement('canvas');
          cv2.width = cw; cv2.height = ch;
          cv2.getContext('2d').drawImage(cv, x0, y0, cw, ch, 0, 0, cw, ch);
          resolve({ data: cv2.toDataURL('image/png'), w: cw, h: ch, x0: x0, y0: y0, sw: w, sh: h, from: key });
        } catch (e) { resolve(null); }
      };
      im.onerror = () => resolve(null);
      im.src = url;
    } catch (e) { resolve(null); }
  });
}

async function dataHash8(dataUrl) {
  try {
    const b64 = String(dataUrl).split(',')[1] || '';
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const buf = await crypto.subtle.digest('SHA-256', arr);
    return [...new Uint8Array(buf)].slice(0, 4).map(x => x.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    let h = 0x811c9dc5;
    const str = String(dataUrl);
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
}

export async function cropAssetKey(key) {
  if (CROP_CACHE.has(key)) return CROP_CACHE.get(key);
  if (/\/Crop_[^/]+$/.test(String(key))) return null;   // 已经是裁剪产物，不再二次裁剪
  const rec = await cropPng(key);
  if (rec) cropCachePut(key, rec);
  return rec;
}

function cropTargetName(key) {
  const base = String(key).split('/').pop().replace(/\.png$/i, '');
  return 'Crop_' + base + '_' + Date.now().toString(36);
}

export async function saveCroppedAsset(key, mode, targetCat) {
  const rec = await cropAssetKey(key);
  if (!rec) { toast('裁剪失败：读不到这张图', true); return null; }
  const cat = targetCat || customCat();
  const inplace = mode === 'inplace';
  const newKey = inplace ? String(key) : ('Custom/' + cat + '/' + cropTargetName(key));
  try {
    const good = await apiSave('to=texture&key=' + encodeURIComponent(newKey), rec.data);
    if (!good) { toast('保存裁剪素材失败', true); return null; }
    try {
      const idx = artLoadIndex();
      idx[newKey] = { d: rec.data, w: rec.w, h: rec.h, aw: rec.w, ah: rec.h };
      artSaveIndex();
      EXT.set(newKey, { url: rec.data, w: rec.w, h: rec.h });
    } catch (e) { }
    if (!inplace) {
      if (!S.customAssets) S.customAssets = [];
      S.customAssets.push({ p: newKey, n: newKey.split('/').pop(), w: rec.w, h: rec.h, cat });
      TEX_ON_DISK.add(newKey);
    }
    persist();
    if (typeof renderAll === 'function') renderAll();
    if (typeof renderLibrary === 'function') renderLibrary();
    toast(inplace ? ('已裁剪并覆盖保存：我的素材 - ' + cat) : ('已裁剪并保存到「我的素材 - ' + cat + '」'));
    return newKey;
  } catch (e) { toast('保存裁剪素材失败：' + (e && e.message), true); return null; }
}

/* 本地保存时：把已裁剪且当前画布在用的素材写成正式文件 */
function collectLiveCustomRefs() {
  const refs = new Set();
  const seen = new Set();
  const addVal = (raw) => {
    if (typeof raw !== 'string') return;
    const k = raw.trim().replace(/\\\//g, '/').replace(/\\/g, '/').replace(/\.png$/i, '');
    if (/^Custom\//i.test(k)) refs.add(k.toLowerCase());
  };
  const walk = (v) => {
    if (!v) return;
    if (typeof v === 'string') { addVal(v); return; }
    if (typeof v !== 'object') return;
    if (seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) walk(v[i]);
      return;
    }
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) walk(v[keys[i]]);
  };
  (S && Array.isArray(S.canvases) ? S.canvases : []).forEach(c => walk(c));
  return refs;
}

function isLiveCustomRef(liveSet, key) {
  const k = String(key || '').trim().replace(/\\/g, '/').replace(/\.png$/i, '').toLowerCase();
  if (!k) return false;
  if (/^custom\/(icons|nhtcd)\//i.test(k)) return true;
  if (liveSet && liveSet.has(k)) return true;
  if (!liveSet) return false;
  const sufs = ['_southm', '_northm', '_m', '_back_south', '_back', '_south', '_north', '_east', '_west'];
  for (let i = 0; i < sufs.length; i++) {
    const s = sufs[i];
    if (k.length > s.length && k.endsWith(s) && liveSet.has(k.slice(0, -s.length))) return true;
  }
  return false;
}

async function cleanupScan(incGray, keepUncat) {
  if (LOCAL_HTTP) {
    try {
      const r = await fetch('/__cleanup-scan?includeGray=' + (incGray ? 1 : 0) + '&keepUncat=' + (keepUncat ? 1 : 0), { cache: 'no-store' });
      return await r.json();
    } catch (e) { }
  }
  if (RT.HOST) { try { return JSON.parse(await RT.HOST.CleanupScan(!!incGray, !!keepUncat)); } catch (e) { return { ok: false }; } }
  return { ok: false };
}

async function cleanupApply(incGray, keepUncat) {
  if (LOCAL_HTTP) {
    try {
      const r = await fetch('/__cleanup-apply?includeGray=' + (incGray ? 1 : 0) + '&keepUncat=' + (keepUncat ? 1 : 0), { cache: 'no-store' });
      return await r.json();
    } catch (e) { }
  }
  if (RT.HOST) { try { return JSON.parse(await RT.HOST.CleanupApply(!!incGray, !!keepUncat)); } catch (e) { return { ok: false }; } }
  return { ok: false };
}

async function cleanupList() {
  if (LOCAL_HTTP) {
    try { return await (await fetch('/__cleanup-list', { cache: 'no-store' })).json(); } catch (e) { }
  }
  if (RT.HOST) { try { return JSON.parse(await RT.HOST.CleanupList()); } catch (e) { return { ok: false, backups: [] }; } }
  return { ok: false, backups: [] };
}

async function cleanupDiff(name) {
  if (LOCAL_HTTP) {
    try { return await (await fetch('/__cleanup-diff?name=' + encodeURIComponent(name), { cache: 'no-store' })).json(); } catch (e) { }
  }
  if (RT.HOST) { try { return JSON.parse(await RT.HOST.CleanupDiff(name)); } catch (e) { return { ok: false, changes: [] }; } }
  return { ok: false, changes: [] };
}

async function cleanupRestoreSelected(name, paths) {
  if (LOCAL_HTTP) {
    try { return await (await fetch('/__cleanup-restore-selected?name=' + encodeURIComponent(name) + '&paths=' + encodeURIComponent(paths.join('|')), { cache: 'no-store' })).json(); } catch (e) { }
  }
  if (RT.HOST) { try { return { ok: true, restored: await RT.HOST.CleanupRestoreSelected(name, paths.join('|')) }; } catch (e) { return { ok: false, restored: 0 }; } }
  return { ok: false, restored: 0 };
}

function cleanupBackupURL(name, key) {
  if (RT.HOST && !LOCAL_HTTP) return 'https://history.local/' + encodeURIComponent(name) + '/files/' + key + '.png';
  return '/__cleanup-backup-tex?name=' + encodeURIComponent(name) + '&key=' + encodeURIComponent(key);
}

export async function openCleanupScanModal() {
  try {
    try { await saveAllCanvasFiles(false); } catch (e) { }
    const old = document.getElementById('cleanScanModal');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'cleanScanModal';
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
    box.innerHTML = '<div style="width:min(820px,94vw);max-height:86vh;display:flex;flex-direction:column;background:#141a1d;border:1px solid #2b3438;border-radius:4px;padding:14px 16px;color:#d7dde0">'
      + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">'
      + '<b style="font-size:14px">清理无用贴图（预览）</b>'
      + '<button class="btn btn--sm" id="csClose" style="margin-left:auto">关闭</button></div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;font-size:12px;margin-bottom:8px">'
      + '<label style="display:flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="csIncGray" checked>清理未引用的灰度图（NHTCD_Gray）</label>'
      + '<label style="display:flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="csKeepUncat" checked>保留「未分类」目录（建议勾选）</label>'
      + '<button class="btn btn--sm" id="csRescan" style="margin-left:auto">重新扫描</button></div>'
      + '<div id="csSummary" style="font-size:12px;opacity:.85;margin-bottom:6px">正在扫描…</div>'
      + '<div id="csWarn" style="display:none;font-size:12px;background:#3a1919;border:1px solid #8c2f2f;color:#ffb4b4;padding:8px 10px;border-radius:3px;margin-bottom:8px"></div>'
      + '<div id="csList" style="flex:1;min-height:140px;max-height:50vh;overflow:auto;font-size:12px;border:1px solid #232b2f;border-radius:3px;padding:6px 8px;background:#0d1011"></div>'
      + '<div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end">'
      + '<button class="btn btn--sm" id="csCancel">取消</button>'
      + '<button class="btn btn--sm btn--primary" id="csApply" disabled>确认备份并清理</button></div></div>';
    document.body.appendChild(box);
    const closeBox = () => box.remove();
    box.querySelector('#csClose').onclick = closeBox;
    box.querySelector('#csCancel').onclick = closeBox;

    const incGrayEl = box.querySelector('#csIncGray');
    const keepUncatEl = box.querySelector('#csKeepUncat');
    const summaryEl = box.querySelector('#csSummary');
    const warnEl = box.querySelector('#csWarn');
    const listEl = box.querySelector('#csList');
    const applyBtn = box.querySelector('#csApply');

    const runScan = async () => {
      applyBtn.disabled = true;
      warnEl.style.display = 'none';
      warnEl.innerHTML = '';
      summaryEl.textContent = '正在扫描…';
      listEl.innerHTML = '<p class="mini-note">扫描中…</p>';
      const incGray = !!incGrayEl.checked;
      const keepUncat = !!keepUncatEl.checked;
      const scan = await cleanupScan(incGray, keepUncat);
      if (!scan || !scan.ok) {
        summaryEl.textContent = '扫描失败';
        listEl.innerHTML = '<p class="mini-note">扫描失败，请确认本地编辑器服务正在运行。</p>';
        return;
      }
      const files = Array.isArray(scan.files) ? scan.files : [];
      const mb = (Number(scan.bytes || 0) / 1048576).toFixed(2);
      summaryEl.textContent = `共检出 ${scan.count | 0} 个候选文件（约 ${mb} MB），删除前会完整备份到 Editor/history。`;
      if (!scan.count) {
        listEl.innerHTML = '<p class="mini-note">没有需要清理的贴图。</p>';
        return;
      }
      const liveRefs = collectLiveCustomRefs();
      const conflicts = files.filter(f => isLiveCustomRef(liveRefs, f && f.key));
      listEl.innerHTML = files.map(f => {
        const k = String((f && f.key) || '');
        const hit = isLiveCustomRef(liveRefs, k);
        const kb = (Number((f && f.size) || 0) / 1024).toFixed(1);
        return '<div style="display:flex;align-items:center;gap:8px;padding:4px 2px;border-bottom:1px solid #1b2226;' + (hit ? 'color:#ff9e9e;' : '') + '">'
          + '<code style="flex:1;word-break:break-all">' + esc(k) + '</code>'
          + (hit ? '<span style="font-size:11px;color:#ff8080">内存中仍在引用</span>' : '')
          + '<span style="opacity:.65;white-space:nowrap">' + kb + ' KB</span></div>';
      }).join('') + (scan.count > files.length ? `<p class="mini-note" style="margin:6px 2px 0">…仅预览前 ${files.length} 项（共 ${scan.count} 项）</p>` : '');
      if (conflicts.length) {
        warnEl.style.display = 'block';
        warnEl.innerHTML = '检测到 <b>' + conflicts.length + '</b> 个候选贴图仍在当前画布内存中被引用（例如：<code>' + esc(conflicts[0].key) + '</code>）。如果你刚更新过编辑器脚本，请先重启编辑器再执行清理；当前已禁用清理以防误删。';
        applyBtn.disabled = true;
        return;
      }
      applyBtn.disabled = false;
    };

    box.querySelector('#csRescan').onclick = runScan;
    incGrayEl.onchange = runScan;
    keepUncatEl.onchange = runScan;
    applyBtn.onclick = async () => {
      applyBtn.disabled = true;
      const r = await cleanupApply(!!incGrayEl.checked, !!keepUncatEl.checked);
      if (!r || !r.ok) { toast('清理失败', true); applyBtn.disabled = false; return; }
      closeBox();
      toast('已清理 ' + r.deleted + ' 个文件，备份：' + r.backup);
      if (typeof syncCustomPathsFromDisk === 'function') await syncCustomPathsFromDisk(true);
      if (typeof loadMineDirs === 'function') loadMineDirs(true);
    };
    await runScan();
  } catch (e) { toast('扫描失败：' + (e && e.message), true); }
}

function collectLivePatchNames() {
  const names = new Set();
  (S && Array.isArray(S.canvases) ? S.canvases : []).forEach(c => {
    if (!c || (typeof skel2NoExport === 'function' && skel2NoExport(c))) return;
    const key = String(c.doll || c.title || '').trim();
    if (!key) return;
    names.add(('nht-' + slug(key) + '.xml').toLowerCase());
  });
  return names;
}

export async function openCleanUnusedPatchesModal() {
  if (!LOCAL_HTTP) {
    toast('需要通过本地编辑器服务运行才能清理 Patches/', true);
    return;
  }
  try {
    const old = document.getElementById('cleanPatchesModal');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'cleanPatchesModal';
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
    box.innerHTML = '<div style="width:min(760px,94vw);max-height:86vh;display:flex;flex-direction:column;background:#141a1d;border:1px solid #2b3438;border-radius:4px;padding:14px 16px;color:#d7dde0">'
      + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">'
      + '<b style="font-size:14px">清理无用的已注入补丁</b>'
      + '<button class="btn btn--sm" id="cpRescan" style="margin-left:auto">重新扫描</button>'
      + '<button class="btn btn--sm" id="cpClose">关闭</button></div>'
      + '<div id="cpSummary" style="font-size:12px;opacity:.85;margin-bottom:8px">正在扫描 Patches/…</div>'
      + '<div id="cpList" style="flex:1;min-height:120px;max-height:50vh;overflow:auto;font-size:12px;border:1px solid #232b2f;border-radius:3px;padding:6px 8px;background:#0d1011"></div>'
      + '<div style="margin-top:10px;display:flex;gap:8px;align-items:center">'
      + '<button class="btn btn--sm" id="cpAll">全选</button>'
      + '<button class="btn btn--sm" id="cpNone">全不选</button>'
      + '<button class="btn btn--sm" id="cpCancel" style="margin-left:auto">取消</button>'
      + '<button class="btn btn--sm btn--primary" id="cpApply" disabled>确认备份并清理（0）</button></div></div>';
    document.body.appendChild(box);
    const closeBox = () => box.remove();
    box.querySelector('#cpClose').onclick = closeBox;
    box.querySelector('#cpCancel').onclick = closeBox;

    const summaryEl = box.querySelector('#cpSummary');
    const listEl = box.querySelector('#cpList');
    const applyBtn = box.querySelector('#cpApply');
    const allBtn = box.querySelector('#cpAll');
    const noneBtn = box.querySelector('#cpNone');

    const updateSelectedCount = () => {
      const checked = listEl.querySelectorAll('input[type="checkbox"]:checked').length;
      applyBtn.disabled = checked === 0;
      applyBtn.textContent = `确认备份并清理（${checked}）`;
    };

    const runScan = async () => {
      applyBtn.disabled = true;
      applyBtn.textContent = '确认备份并清理（0）';
      summaryEl.textContent = '正在扫描 Patches/…';
      listEl.innerHTML = '<p class="mini-note">扫描中…</p>';
      let data = null;
      try {
        const r = await fetch('/__patch-list', { cache: 'no-store' });
        data = await r.json();
      } catch (e) { data = null; }
      if (!data || !data.ok) {
        summaryEl.textContent = '扫描失败';
        listEl.innerHTML = '<p class="mini-note">扫描 Patches/ 失败，请确认本地编辑器服务正在运行。</p>';
        return;
      }
      const files = Array.isArray(data.files) ? data.files : (data.files ? [data.files] : []);
      const liveSet = collectLivePatchNames();
      const unused = files.filter(f => {
        const nm = String((f && f.name) || '');
        return /^nht-.*\.xml$/i.test(nm) && !liveSet.has(nm.toLowerCase());
      });
      const protectedFiles = files.filter(f => !/^nht-.*\.xml$/i.test(String((f && f.name) || '')));
      const totalKb = (unused.reduce((acc, f) => acc + Number((f && f.size) || 0), 0) / 1024).toFixed(1);
      summaryEl.textContent = `Patches/ 共 ${files.length} 个补丁，检出 ${unused.length} 个无用已注入补丁（约 ${totalKb} KB），删除前会自动备份到 Editor/history/Patches/`
        + (protectedFiles.length ? `（已自动跳过 ${protectedFiles.length} 个非 nht- 手写补丁）` : '') + '。';
      if (!unused.length) {
        listEl.innerHTML = '<p class="mini-note">所有已注入补丁均与当前画布对应，没有需要清理的补丁。</p>';
        allBtn.disabled = true;
        noneBtn.disabled = true;
        return;
      }
      allBtn.disabled = false;
      noneBtn.disabled = false;
      listEl.innerHTML = unused.map(f => {
        const nm = String((f && f.name) || '');
        const kb = (Number((f && f.size) || 0) / 1024).toFixed(1);
        const mt = String((f && f.mtime) || '');
        return '<label style="display:flex;align-items:center;gap:8px;padding:5px 4px;border-bottom:1px solid #1b2226;cursor:pointer">'
          + `<input type="checkbox" value="${esc(nm)}" checked>`
          + `<code style="flex:1;word-break:break-all">${esc(nm)}</code>`
          + (mt ? `<span style="opacity:.6;font-size:11px;white-space:nowrap">${esc(mt)}</span>` : '')
          + `<span style="opacity:.7;white-space:nowrap">${kb} KB</span></label>`;
      }).join('');
      listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.onchange = updateSelectedCount; });
      updateSelectedCount();
    };

    allBtn.onclick = () => { listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; }); updateSelectedCount(); };
    noneBtn.onclick = () => { listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; }); updateSelectedCount(); };
    box.querySelector('#cpRescan').onclick = runScan;
    applyBtn.onclick = async () => {
      const selected = [...listEl.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value).filter(Boolean);
      if (!selected.length) return;
      applyBtn.disabled = true;
      let res = null;
      try {
        const r = await fetch('/__patch-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ names: selected }),
        });
        res = await r.json();
      } catch (e) { res = null; }
      if (!res || !res.ok) {
        toast('清理补丁失败', true);
        updateSelectedCount();
        return;
      }
      closeBox();
      toast(`已清理 ${res.deleted | 0} 个无用补丁（已备份至 Editor/history/Patches）`);
      if (typeof renderPatch === 'function') renderPatch();
    };
    await runScan();
  } catch (e) { toast('扫描失败：' + (e && e.message), true); }
}

export async function openCleanupRestore() {
  try {
    const j = await cleanupList();
    const list = (j && j.backups) || [];
    if (!list.length) { toast('没有清理备份', true); return; }
    const old = document.getElementById('cleanRestoreModal');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'cleanRestoreModal';
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center';
    box.innerHTML = '<div style="width:min(940px,94vw);max-height:86vh;overflow:auto;background:#141a1d;border:1px solid #2b3438;border-radius:4px;padding:14px 16px;color:#d7dde0">'
      + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">'
      + '<b style="font-size:14px">还原清理备份</b>'
      + '<select id="crSel" style="background:#0d1011;color:#d7dde0;border:1px solid #2b3438;border-radius:3px;padding:3px 6px">'
      + list.map(b => '<option value="' + esc(b.name) + '">' + esc(b.name) + ' · ' + b.count + ' 个文件 · ' + (b.bytes / 1048576).toFixed(2) + ' MB</option>').join('')
      + '</select><span id="crInfo" style="opacity:.7;font-size:12px"></span>'
      + '<button class="btn btn--sm" id="crClose" style="margin-left:auto">关闭</button></div>'
      + '<div id="crList" style="font-size:12px"></div>'
      + '<div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end">'
      + '<button class="btn btn--sm" id="crAll">全选</button>'
      + '<button class="btn btn--sm" id="crNone">全不选</button>'
      + '<button class="btn btn--sm" id="crApply">还原选中</button></div></div>';
    document.body.appendChild(box);
    const sel = box.querySelector('#crSel');
    const listBox = box.querySelector('#crList');
    const info = box.querySelector('#crInfo');

    const render = async () => {
      const name = sel.value;
      const d = await cleanupDiff(name);
      const changes = (d && d.changes) || [];
      info.textContent = '差异 ' + changes.length + ' 项';
      if (!changes.length) {
        listBox.innerHTML = '<p class="mini-note">当前贴图与这份备份一致，没有需要还原的内容。</p>';
        return;
      }
      listBox.innerHTML = changes.map(c => {
        const bk = cleanupBackupURL(name, c.path);
        const cur = c.status === 'missing' ? '' : ('/__tex?key=' + encodeURIComponent(c.path) + '&t=' + Date.now());
        return '<div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #232b2f">'
          + '<input type="checkbox" class="crChk" data-key="' + esc(c.path) + '" checked>'
          + '<div style="min-width:0;flex:1"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(c.path) + '</div>'
          + '<div style="opacity:.65">' + (c.status === 'missing' ? '当前缺失' : '内容不同') + ' · 备份 ' + Math.round(c.size / 1024) + ' KB · 当前 ' + Math.round(c.curSize / 1024) + ' KB</div></div>'
          + '<div style="display:flex;gap:8px">'
          + '<figure style="margin:0;text-align:center"><img src="' + bk + '" style="width:64px;height:64px;object-fit:contain;background:#0b0e0f;border:1px solid #2b3438"><figcaption style="font-size:10px;opacity:.6">备份</figcaption></figure>'
          + '<figure style="margin:0;text-align:center">' + (cur ? '<img src="' + cur + '" style="width:64px;height:64px;object-fit:contain;background:#0b0e0f;border:1px solid #2b3438">' : '<div style="width:64px;height:64px;background:#0b0e0f;border:1px solid #2b3438;display:grid;place-items:center;color:#666">缺失</div>') + '<figcaption style="font-size:10px;opacity:.6">当前</figcaption></figure>'
          + '</div></div>';
      }).join('');
    };

    sel.addEventListener('change', render);
    box.querySelector('#crClose').onclick = () => box.remove();
    box.querySelector('#crAll').onclick = () => box.querySelectorAll('.crChk').forEach(x => x.checked = true);
    box.querySelector('#crNone').onclick = () => box.querySelectorAll('.crChk').forEach(x => x.checked = false);
    box.querySelector('#crApply').onclick = async () => {
      const paths = [...box.querySelectorAll('.crChk')].filter(x => x.checked).map(x => x.dataset.key);
      if (!paths.length) { toast('没有选中要还原的贴图', true); return; }
      const r = await cleanupRestoreSelected(sel.value, paths);
      if (!r || !r.ok) { toast('还原失败', true); return; }
      toast('已还原 ' + r.restored + ' 个文件');
      if (typeof loadMineDirs === 'function') loadMineDirs(true);
      await render();
    };
    await render();
  } catch (e) { toast('打开还原窗口失败：' + (e && e.message), true); }
}

export async function flushCroppedForCanvas(c) {
  if (!c || !LOCAL_HTTP) return;
  const used = new Set();
  // t44 注：这里只统计 c.parts / c.detached 的贴图。异种（colorVariants）部位不在其中，
  // 它们的裁剪贴图与路径规范化由 saveVariantTexture（写入时）和 migrateVariantPaths（保存兜底）负责，
  // 所以不要把变体部位加进来——否则这里会按画布级 Crop_ 规则重复落盘。行为保持原样。
  (c.parts || []).concat(c.detached || []).forEach(p => {
    if (p && p.img) used.add(p.img);
    if (p && p.grayImg) used.add(p.grayImg);
  });
  const idx = artLoadIndex();
  const keys = new Set();
  CROP_CACHE.forEach((v, k) => { if (/\/Crop_/.test(k) && used.has(k)) keys.add(k); });
  used.forEach(k => { if (/\/Crop_/.test(String(k))) keys.add(k); });
  for (const key of keys) {
    if (RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(key)) { CROP_CACHE.delete(key); continue; }
    const rec = CROP_CACHE.get(key) || (idx[key] && idx[key].d ? { data: idx[key].d, w: idx[key].w | 0, h: idx[key].h | 0 } : null);
    if (!rec || !rec.data) continue;
    try {
      const good = await apiSave('to=texture&key=' + encodeURIComponent(key), rec.data);
      if (!good) continue;
      try {
        idx[key] = { d: rec.data, w: rec.w | 0, h: rec.h | 0 };
        artSaveIndex();
        EXT.set(key, { url: rec.data, w: rec.w | 0, h: rec.h | 0 });
      } catch (e) { }
      if (!S.customAssets) S.customAssets = [];
      const rec0 = (S.customAssets || []).find(a => a.p === key);
      if (rec0) delete rec0.data;
      if (!S.customAssets.some(a => a.p === key)) {
        S.customAssets.push({ p: key, n: key.split('/').pop(), w: rec.w | 0, h: rec.h | 0, cat: customCatFor(c) });
      }
      CROP_CACHE.delete(key);
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
      TEX_ON_DISK.add(key);
    } catch (e) { }
  }
}

export async function flushAllCroppedAssets() {
  for (const c of (S.canvases || [])) {
    try { await flushCroppedForCanvas(c); } catch (e) { }
  }
}

/* 画布保存/推送贴图前，把散落在 Custom/<画布>/ 根目录下的骨骼与内脏贴图自动归入 Bones / Organs 子目录 */
export async function organizeCanvasCustomPartTextures(c) {
  if (!c || !LOCAL_HTTP) return 0;
  const cat = customCatFor(c);
  if (!cat) return 0;
  const flatPrefix = 'Custom/' + cat + '/';
  let moved = 0;
  const idx = artLoadIndex();
  const list = (c.parts || []).concat(c.detached || []);
  for (const p of list) {
    if (!p || !p.img) continue;
    // 复制 / 注入画布且未手动改贴图：沿用源路径，不搬运重复落盘
    if (p.texRef && p.texRef.img && String(p.img) === String(p.texRef.img)) continue;
    const sub = customPartSubDir(p);
    if (!sub) continue;
    const oldKey = String(p.img);
    if (oldKey.indexOf(flatPrefix) !== 0) continue;
    const rest = oldKey.slice(flatPrefix.length);
    if (!rest || rest.indexOf('/') >= 0) continue;   // 已在子目录里（Bones/Organs/Hair/变体等）则跳过
    const targetKey = flatPrefix + sub + '/' + rest;
    let data = '';
    try { data = await cropDataOfKey(oldKey); } catch (e) { data = ''; }
    if (!data) continue;
    try {
      const ok = await apiSave('to=texture&key=' + encodeURIComponent(targetKey), data);
      if (!ok) continue;
      const [w, h] = imgDim(oldKey);
      idx[targetKey] = { d: data, w: w | 0, h: h | 0 };
      EXT.set(targetKey, { url: data, w: w | 0, h: h | 0 });
      CUSTOM.set(targetKey, { p: targetKey, n: rest, w: w | 0, h: h | 0, cat: cat + '/' + sub, data });
      if (!S.customAssets) S.customAssets = [];
      if (!S.customAssets.some(a => a && a.p === targetKey)) {
        S.customAssets.push({ p: targetKey, n: rest, w: w | 0, h: h | 0, cat: cat + '/' + sub });
      }
      TEX_ON_DISK.add(targetKey);
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(targetKey);
      p.img = targetKey;
      moved++;
    } catch (e) { }
  }
  if (moved) {
    try { artSaveIndex(); } catch (e) { }
    try { persist(); } catch (e) { }
    try { saveCanvasFile(c); } catch (e) { }
  }
  return moved;
}

export async function pushCustomTextures(c) {
  // 结束后会刷新一次 Textures 清单

  if (!c || !LOCAL_HTTP) return { tried: 0, ok: 0, missing: [] };
  try { await flushCroppedForCanvas(c); } catch (e) { }
  try { await organizeCanvasCustomPartTextures(c); } catch (e) { }
  const idx = artLoadIndex();
  const keys = new Set();
  const reusedKeys = new Set();
  (c.parts || []).forEach(p => {
    const isReused = !!(p && p.texRef && p.texRef.img && String(p.img || '') === String(p.texRef.img));
    if (p.img && String(p.img).indexOf('Custom/') === 0) {
      keys.add(p.img);
      if (isReused) reusedKeys.add(p.img);
    }
    if (p.grayImg && String(p.grayImg).indexOf('Custom/') === 0) {
      keys.add(p.grayImg);
      if (isReused && p.texRef.gray === p.grayImg) reusedKeys.add(p.grayImg);
    }
    if (p.mask && String(p.mask).indexOf('Custom/') === 0) {
      keys.add(p.mask);
      if (isReused) reusedKeys.add(p.mask);
    }
  });
  if (c.outline && String(c.outline).indexOf('Custom/') === 0) keys.add(c.outline);
  (c.hairSets || []).forEach(h => {
    (h && h.layers || []).forEach(l => {
      if (l && l.p && String(l.p).indexOf('Custom/') === 0) keys.add(l.p);
    });
  });
  Object.values(S.wins || {}).forEach(w => {
    Object.values((w && w.parts) || {}).forEach(wp => {
      if (wp && wp.img && String(wp.img).indexOf('Custom/') === 0) keys.add(wp.img);
    });
  });
  const missing = [];
  let ok = 0;
  for (const key of keys) {
    // 沿用源画布路径且未改贴图：只要磁盘 Textures/ 已有原文件，直接跳过不再重复写入
    if (reusedKeys.has(key)) {
      let exists = !!((RT.DISK_TEX_KEYS && RT.DISK_TEX_KEYS.has(key)) || TEX_ON_DISK.has(key));
      if (!exists) {
        try {
          const r = await fetch('/__tex-exists?key=' + encodeURIComponent(key), { cache: 'no-store' });
          exists = (await r.text()).trim() === 'yes';
        } catch (e) { }
      }
      if (exists) {
        if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
        TEX_ON_DISK.add(key);
        ok++;
        continue;
      }
    }
    const rec = idx[key];
    const fallbackData = (rec && rec.d)
      || (CUSTOM.get(key) && CUSTOM.get(key).data)
      || ((S.customAssets || []).find(a => a && a.p === key) || {}).data
      || (EXT.get(key) && /^data:/.test(EXT.get(key).url || '') ? EXT.get(key).url : '');
    if (!fallbackData) {
      // 浏览器里没有这张图：先看磁盘 Textures/ 是不是已经有了
      let onDisk = false;
      try {
        const r = await fetch('/__tex-exists?key=' + encodeURIComponent(key), { cache: 'no-store' });
        onDisk = (await r.text()).trim() === 'yes';
      } catch (e) { }
      if (onDisk) { ok++; continue; }
      missing.push(key);
      continue;
    }
    try {
      const good = await apiSave('to=texture&key=' + encodeURIComponent(key), fallbackData);
      if (good) { ok++; TEX_ON_DISK.add(key); } else missing.push(key);
    } catch (e) { missing.push(key); }
  }
  return { tried: keys.size, ok, missing };
}

/* 缺少贴图：让用户从本机选 PNG 补齐到 Textures/ */
export function openTexFix(missing) {
  const list = missing.map(k => `<li><code>${esc(k)}.png</code></li>`).join('');
  openModal(`
    <div class="modal__head"><span class="idx">TEXTURES</span><h3>缺少 ${missing.length} 张贴图</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note">下面这些贴图在 <code>${esc(RT.SELF.name)}/Textures/</code> 里找不到，游戏会报
        <code>Could not load Texture2D</code>：</p>
      <ul class="mini-note" style="margin:6px 0 10px">${list}</ul>
      <p class="mini-note">点下面的按钮选本机 PNG（文件名对应即可，比如 <b>MihoTail2.png</b> → <code>Custom/&lt;当前种族&gt;/MihoTail2</code>（没有种族画布时进 <code>Custom/未分类</code>）），
        选完会直接写进 Textures/。</p>
      <div class="rowline" style="margin-top:8px">
        <button class="btn btn--sm" data-act="tex-fill">选择 PNG 补齐…</button>
      </div>
    </div>`);
  RT.TEX_MISSING = missing.slice();
}

async function fillMissingTextures(files) {
  if (!RT.TEX_MISSING.length) { toast('现在没有缺失的贴图', true); return; }
  const byBase = new Map();
  RT.TEX_MISSING.forEach(k => {
    const base = String(k).split('/').pop().toLowerCase();
    byBase.set(base, k);
  });
  let ok = 0, skipped = [];
  for (const f of files) {
    const base = String(f.name || '').replace(/\.[^.]+$/, '').toLowerCase();
    const key = byBase.get(base);
    if (!key) { skipped.push(f.name); continue; }
    try {
      const data = await fileToDataURL(f);
      const good = await apiSave('to=texture&key=' + encodeURIComponent(key), data);
      if (good) { ok++; byBase.delete(base); } else skipped.push(f.name);
    } catch (e) { skipped.push(f.name); }
  }
  try { closeModal(); } catch (e) { }
  if (ok) toast(`已写入 ${ok} 张贴图到 Textures/，重新进游戏就不会报错了`);
  if (skipped.length) toast('这些没对上名字，跳过了：' + skipped.slice(0, 4).join('、'), true);
  RT.TEX_MISSING = [];
  renderStage();
}
