/* ==========================================================================
   core/texture-cache.js
   ========================================================================== */

import { ASSETMAP, IMG, MISSING_IMG } from './data.js';
import { CUSTOM, EXT, PENDING_CUSTOM, RT, S } from './state.js';
import { CROP_CACHE } from '../services/custom-textures.js';
import { LOCAL_HTTP } from '../services/host-api.js';
import { renderStage } from '../ui/stage.js';
import { renderVariantPane } from '../ui/variant-pane.js';

export function bumpTexVer() { RT.TEX_VER = Math.max(Date.now(), RT.TEX_VER + 1); return RT.TEX_VER; }

function withTexVer(u) {
  const s = String(u || '');
  if (!s || /^data:|^blob:/i.test(s)) return s;
  const cleaned = s.replace(/([?&])v=\d+(&?)/g, (m, p1, p2) => (p1 === '?' && p2) ? '?' : (p2 ? p1 : ''));
  return cleaned + (cleaned.includes('?') ? '&' : '?') + 'v=' + RT.TEX_VER;
}

function isCustomDiskLive(path) {
  if (!/^Custom\//.test(String(path || ''))) return false;
  if (typeof RT.HOST === 'undefined' && typeof LOCAL_HTTP === 'undefined') return false;
  if (!RT.HOST && !LOCAL_HTTP) return false;
  if (typeof RT.DISK_TEX_KEYS === 'undefined' || !RT.DISK_TEX_KEYS || !RT.DISK_TEX_KEYS.has(path)) return false;
  if (typeof CROP_CACHE !== 'undefined' && CROP_CACHE.has(path)) return false;
  if (typeof PENDING_CUSTOM !== 'undefined' && PENDING_CUSTOM.has(path)) return false;
  return true;
}

function safeAssetURL(u) {
  const s = String(u || '');
  if (!s || /^data:|^blob:/i.test(s)) return s;
  try {
    const dec = decodeURI(s);
    return encodeURI(dec).replace(/'/g, '%27').replace(/"/g, '%22').replace(/\(/g, '%28').replace(/\)/g, '%29');
  } catch (e) {
    return encodeURI(s).replace(/'/g, '%27').replace(/"/g, '%22').replace(/\(/g, '%28').replace(/\)/g, '%29');
  }
}

export function imgURL(path) {
  if (!path) return MISSING_IMG;
  if (isCustomDiskLive(path)) {
    if (RT.HOST) return withTexVer(safeAssetURL('https://mod.local/Textures/' + path + '.png'));
    return withTexVer('/__tex?key=' + encodeURIComponent(path));
  }
  const e = EXT.get(path);
  if (e && e.url) return withTexVer(safeAssetURL(e.url));
  const c = CUSTOM.get(path);
  if (c && c.data) return c.data;
  if (IMG[path]) return IMG[path];
  // 程序模式：WebView2 虚拟主机直接读 Textures/ 下的文件
  if (/^Custom\//.test(String(path))) {
    if (RT.HOST) return withTexVer(safeAssetURL('https://mod.local/Textures/' + path + '.png'));
    return withTexVer('/__tex?key=' + encodeURIComponent(path));
  }
  if (/^assets\//i.test(String(path))) return withTexVer(safeAssetURL(path));
  // 兜底：组合卡/部位记录存了去除 assets/<Mod>/ 前缀的规范路径（如 Antylike/Hairs/AThair_A_south）
  const wantNorm = String(path).replace(/\\/g, '/').replace(/\.png$/i, '').toLowerCase();
  if (wantNorm) {
    for (const [k, v] of EXT.entries()) {
      if (!v || !v.url || !/^assets\/[^/]+\//i.test(String(k))) continue;
      const stripped = String(k).replace(/\\/g, '/').replace(/^assets\/[^/]+\//i, '').replace(/\.png$/i, '').toLowerCase();
      if (stripped === wantNorm) {
        EXT.set(path, v);
        return withTexVer(safeAssetURL(v.url));
      }
    }
  }
  return MISSING_IMG;
}

export function imgDim(path) {
  const n = NAT_DIM.get(path);
  if (n && n[0] > 1 && n[1] > 1) return n;
  // t61：从磁盘扫出来的发型/素材只有 256×256 的占位尺寸（见 scanSavedHairAssets），
  // 真实尺寸以实测/alpha 测量结果为准 —— 否则 512×512 的头发会被当成 256 裁剪，预览只剩右下角一块。
  const ab = ALPHA_BOX.get(path);
  if (ab && ab.ok && ab.iw > 1 && ab.ih > 1) return [ab.iw, ab.ih];
  const c = CUSTOM.get(path);
  if (c && c.w > 1 && c.h > 1) return [c.w, c.h];
  const a = ASSETMAP.get(path);
  if (a && a.w > 1 && a.h > 1) return [a.w, a.h];
  const e = EXT.get(path);
  if (e && e.w > 1 && e.h > 1) return [e.w, e.h];
  return [64, 64];
}

/* 真实图片尺寸缓存：异种贴图往往不在 CUSTOM/EXT 里，
   之前会掉到 64x64，导致异种页预览的缩放和游戏里不一致。 */
export const NAT_DIM = new Map();

/* visible pixel box of a texture, so hair / props can be fitted by their art, not their canvas */
export const ALPHA_BOX = new Map();

export function syncMeasuredDim(path, nw, nh, srcUrl) {
  if (!path || !(nw > 1 && nh > 1)) return false;
  const isNonBuiltinData = /^data:/i.test(String(srcUrl || '')) && !IMG[path];
  if (isNonBuiltinData) {
    const c = CUSTOM.get(path), a = ASSETMAP.get(path), e = EXT.get(path);
    const hasMeta = (c && c.w > 1 && c.h > 1) || (a && a.w > 1 && a.h > 1) || (e && e.w > 1 && e.h > 1);
    if (hasMeta) return false;
    const prevN = NAT_DIM.get(path);
    if (prevN && prevN[0] === nw && prevN[1] === nh) return false;
    NAT_DIM.set(path, [nw, nh]);
    return true;
  }
  const prev = imgDim(path);
  NAT_DIM.set(path, [nw, nh]);
  if (ALPHA_BOX.has(path)) {
    const ab = ALPHA_BOX.get(path);
    if (ab && (ab.iw !== nw || ab.ih !== nh)) ALPHA_BOX.delete(path);
  }
  const am = ASSETMAP.get(path);
  if (am) {
    am.w = nw; am.h = nh;
    if (Array.isArray(am.ab) && am.ab[0] === 0 && am.ab[1] === 0 && am.ab[2] === prev[0] && am.ab[3] === prev[1]) {
      am.ab = [0, 0, nw, nh];
    }
  }
  const ca = (typeof S !== 'undefined' && S && Array.isArray(S.customAssets))
    ? S.customAssets.find(x => x && x.p === path)
    : null;
  if (ca) { ca.w = nw; ca.h = nh; }
  const ex = EXT.get(path);
  if (ex && !/^data:/i.test(String(ex.url || ''))) {
    ex.w = nw; ex.h = nh;
  }
  return prev[0] !== nw || prev[1] !== nh;
}

let _dimRedrawT = 0;

export function loadTextureEl(path) {
  return new Promise(res => {
    const im = new Image();
    const srcUrl = imgURL(path);
    im.onload = () => {
      try {
        const had = NAT_DIM.get(path);
        const changed = syncMeasuredDim(path, im.naturalWidth, im.naturalHeight, srcUrl);
        if (changed || !had) {
          clearTimeout(_dimRedrawT);
          _dimRedrawT = setTimeout(() => {
            try { renderStage(); } catch (e) { }
            try { if (S && S.tab === 'variant') renderVariantPane(); } catch (e) { }
          }, 30);
        }
      } catch (e) { }
      res(im);
    };
    im.onerror = () => res(null);
    im.src = srcUrl;
  });
}

export async function alphaBoxAsync(path) {
  if (ALPHA_BOX.has(path)) {
    const c0 = ALPHA_BOX.get(path);
    if (!c0 || c0.ok !== false) return c0;      // 只有成功的结果才复用
  }
  const [iw, ih] = imgDim(path);
  const fallback = { x0: 0, y0: 0, x1: iw, y1: ih, w: iw, h: ih, ok: false, iw, ih };
  const im = await loadTextureEl(path);
  if (!im || !im.naturalWidth) { return fallback; }   // 不缓存失败：贴图可能还没加载完，下次再算
  let box = fallback;
  try {
    const c = document.createElement('canvas');
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) {
      const row = y * c.width;
      for (let x = 0; x < c.width; x++) {
        if (d[(row + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 >= x0 && y1 >= y0) box = { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, ok: true, iw: c.width, ih: c.height };
  } catch (e) { /* tainted canvas */ }
  ALPHA_BOX.set(path, box);
  return box;
}

export function prettyAsset(path) {  const a = ASSETMAP.get(path);
  if (a && a.n) return a.n;
  const base = String(path).split('/').pop() || '贴图';
  return base.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}
