/* ==========================================================================
   ui/hit-test.js
   ========================================================================== */

import { isInnerViewActive, isPartPickableInView, visBox } from '../core/geometry.js';
import { RT } from '../core/state.js';
import { imgDim, loadTextureEl } from '../core/texture-cache.js';
import { esc, icon } from '../core/utils.js';
import { backHairOf, sideHairOf } from '../domain/hair.js';
import { activeCanvas, byUid } from '../domain/model.js';
import { openModal, toast } from './modal-toast.js';
import { dollPoint, renderStage, stagePartFlip, stagePartGeom, stagePartImage, stagePartRot } from './stage.js';

/* ---------------- 按 alpha 做命中测试（透明处不抓取）---------------- */
export const ALPHA_DATA = new Map();

export function alphaDataFor(path) {
  if (!path) return null;
  if (ALPHA_DATA.has(path)) return ALPHA_DATA.get(path);
  ALPHA_DATA.set(path, null);          // 占位，防止并发重复计算
  Promise.resolve().then(async () => {
    let out = null;
    try {
      const im = await loadTextureEl(path);
      // 贴图还没载入时 imgURL 会给出 1×1 占位图：不要缓存这种结果，等下次重新算
      if (im && im.naturalWidth > 1 && im.naturalHeight > 1) {
        const cv = document.createElement('canvas');
        cv.width = im.naturalWidth; cv.height = im.naturalHeight;
        const g = cv.getContext('2d');
        g.drawImage(im, 0, 0);
        const d = g.getImageData(0, 0, cv.width, cv.height).data;
        const a = new Uint8Array(cv.width * cv.height);
        for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
        out = { w: cv.width, h: cv.height, a };
      }
    } catch (e) { out = null; }
    if (out) ALPHA_DATA.set(path, out);
    else ALPHA_DATA.delete(path);          // 没读到就删掉占位，下次再试
  });
  return null;
}

/* 指针是否落在部位的几何框内（visBox / hbox / 贴图外框），作为透明区或贴图未加载时的兜底命中 */
function partBoxContains(p, clientX, clientY) {
  if (!p) return false;
  const g = stagePartGeom(p);
  const rot = stagePartRot(p);
  const bp = dollPoint(clientX, clientY);
  const rad = -(rot || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = bp.x - g.x, dy = bp.y - g.y;
  const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos;
  if (!p.img) return Math.abs(lx) <= 28 && Math.abs(ly) <= 28;
  try {
    const vb = visBox(p);
    if (vb && vb.w > 2 && vb.h > 2) {
      if (Math.abs(lx - (vb.dx || 0)) <= vb.w / 2 + 4 && Math.abs(ly - (vb.dy || 0)) <= vb.h / 2 + 4) return true;
    }
  } catch (e) { }
  if (p.hbox && p.hbox.w > 2 && p.hbox.h > 2) {
    if (Math.abs(lx - (p.hbox.dx || 0)) <= p.hbox.w / 2 + 4 && Math.abs(ly - (p.hbox.dy || 0)) <= p.hbox.h / 2 + 4) return true;
  }
  return false;
}

/* 指针是否落在该部位"真正不透明的像素"上（按真实 alpha 判定，兼顾细线条 ±2px 容差，避免透明边遮挡下层部位，也不会因判定框偏小而点不到可见部位） */
export function partPixelSolid(p, clientX, clientY) {
  if (!p) return false;
  const pimg = stagePartImage(p) || p.img;
  if (!pimg) return partBoxContains(p, clientX, clientY);
  const g = stagePartGeom(p);
  const rot = stagePartRot(p);
  const flip = stagePartFlip(p);
  const [iw, ih] = imgDim(pimg);
  const rw = iw * Math.abs(g.sx || 1);
  const rh = ih * Math.abs(g.sy || 1);
  if (!(rw > 0.5) || !(rh > 0.5)) return partBoxContains(p, clientX, clientY);

  const bp = dollPoint(clientX, clientY);
  const rad = -(rot || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = bp.x - g.x, dy = bp.y - g.y;
  const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos;
  let u = lx / rw + 0.5;
  let v = ly / rh + 0.5;
  if (flip) u = 1 - u;
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;

  const ad = ALPHA_DATA.get(pimg) || alphaDataFor(pimg);
  if (!ad || ad.w <= 1 || ad.h <= 1) {
    // alpha 尚未解码完时退回可见框/判定框，避免刚打开就点不到
    return partBoxContains(p, clientX, clientY);
  }

  let tu = u, tv = v;
  if (p.kind === 'bone' && p.atlas && p.uv && p.uv.m_Width > 0 && p.uv.m_Height > 0) {
    tu = (p.uv.m_XMin || 0) + u * p.uv.m_Width;
    // Unity UV 原点在左下角，Canvas 原点在左上角
    tv = 1 - ((p.uv.m_YMin || 0) + (1 - v) * p.uv.m_Height);
  }
  const cx = Math.min(ad.w - 1, Math.max(0, Math.floor(tu * ad.w)));
  const cy = Math.min(ad.h - 1, Math.max(0, Math.floor(tv * ad.h)));
  if (ad.a[cy * ad.w + cx] > 12) return true;
  // 细线条（骨骼、睫毛、尾巴尖）允许 ±2px 容差，方便直接点中
  const tol = 2;
  for (let oy = -tol; oy <= tol; oy++) {
    const yy = cy + oy;
    if (yy < 0 || yy >= ad.h) continue;
    const row = yy * ad.w;
    for (let ox = -tol; ox <= tol; ox++) {
      const xx = cx + ox;
      if (xx < 0 || xx >= ad.w) continue;
      if (ad.a[row + xx] > 16) return true;
    }
  }
  return false;
}

/* 指针落在部位上：使用 elementsFromPoint 一次性由上到下穿透所有透明层（彻底解决多层重叠时 elementFromPoint 来回死循环的问题） */
export function partAtPoint(clientX, clientY) {
  const stack = (typeof document.elementsFromPoint === 'function')
    ? document.elementsFromPoint(clientX, clientY)
    : [];
  const seen = new Set();
  const candidates = [];
  for (let i = 0; i < stack.length; i++) {
    const pn = stack[i] && stack[i].closest ? stack[i].closest('#partsLayer .part') : null;
    if (!pn || seen.has(pn.dataset.uid)) continue;
    seen.add(pn.dataset.uid);
    const p = byUid(pn.dataset.uid);
    if (p && isPartPickableInView(p)) candidates.push(p);
  }
  let lockedFallback = null;
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    if (partPixelSolid(p, clientX, clientY)) {
      if (!p.locked) return p;
      if (!lockedFallback) lockedFallback = p;
    }
  }
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    if (!p.locked && partBoxContains(p, clientX, clientY)) return p;
  }
  return lockedFallback;
}

/* 头发（主层 / 后层 / 组合层）元素在该点是否不透明（修正画布缩放比例，并在锁定头发时完全穿透） */
export function hairSolidAt(hp, clientX, clientY) {
  const c = activeCanvas();
  if (!c || c.hairLocked || !hp || hp.style.display === 'none') return false;
  const path = (hp.dataset && (hp.dataset.hpath || hp.dataset.hairPath))
    || (hp.id === 'hairBackPreview' ? backHairOf(c)
      : (hp.id === 'hairSidePreview' ? sideHairOf(c) : c.hairPreviewImg));
  if (!path) return false;
  const r = hp.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;

  const ad = ALPHA_DATA.get(path) || alphaDataFor(path);
  if (!ad || ad.w <= 1 || ad.h <= 1) return true;         // 还没读到 alpha 就先当实体

  const [iw, ih] = imgDim(path);
  if (!(iw > 0) || !(ih > 0)) return true;

  // 头发元素可能被裁到"可见像素框"，且受画布缩放 S.view.z / globalScale 影响：用屏幕宽与样式宽之比换算
  const bgRaw = String(hp.style.backgroundSize || '');
  const styleW = parseFloat(hp.style.width) || 0;
  const styleH = parseFloat(hp.style.height) || 0;
  const zoomX = styleW > 0 ? (r.width / styleW) : 1;
  const zoomY = styleH > 0 ? (r.height / styleH) : zoomX;
  let sx, sy, boxX0, boxY0;
  if (bgRaw.includes('%') || !parseFloat(bgRaw)) {
    // 没裁过（整张图铺满元素）
    sx = r.width / iw; sy = r.height / ih;
    boxX0 = 0; boxY0 = 0;
  } else {
    const bgSize = parseFloat(bgRaw);
    const baseSx = bgSize / iw, baseSy = bgSize / ih;
    sx = baseSx * zoomX; sy = baseSy * zoomY;
    const bp = String(hp.style.backgroundPosition || '0px 0px').split(/\s+/);
    const posX = parseFloat(bp[0]) || 0;
    const posY = parseFloat(bp[1]) || 0;
    boxX0 = -posX / baseSx; boxY0 = -posY / baseSy;
  }

  const imgX = boxX0 + (clientX - r.left) / sx;
  const imgY = boxY0 + (clientY - r.top) / sy;
  const ax = Math.round(imgX * ad.w / iw);
  const ay = Math.round(imgY * ad.h / ih);
  if (ax < 0 || ay < 0 || ax >= ad.w || ay >= ad.h) return false;
  return ad.a[ay * ad.w + ax] > 8;
}

// 'preview' = HAR 头发预览, 'ref' = 素材参考头发
function hairModeChip() { return document.querySelector('[data-act="hair-mode"]'); }

function hairModeAvailable(target, c) {
  c = c || activeCanvas();
  if (!c) return false;
  if (target === 'ref') return !!(RT.HAIR_REF && RT.HAIR_REF.img && RT.HAIR_REF.vis !== false);
  return !!c.hairPreviewImg;
}

export function setHairMode(on, target) {
  const c = activeCanvas();
  if (target) RT.HAIR_MODE_TARGET = target;
  if (on && !hairModeAvailable(RT.HAIR_MODE_TARGET, c)) {
    toast(RT.HAIR_MODE_TARGET === 'ref' ? '这张画布没有参考头发（先在素材里点一个发型）' : '这张画布还没有选预览头发', true);
    return;
  }
  RT.HAIR_MODE = !!on;
  const chip = hairModeChip();
  if (chip) chip.classList.toggle('is-on', RT.HAIR_MODE);
  document.body.classList.toggle('is-hairmode', RT.HAIR_MODE);
  if (RT.HAIR_MODE) {
    if (RT.HAIR_MODE_TARGET === 'preview' && c) { c.hairPreviewShow = true; }
    renderStage();
  }
  toast(RT.HAIR_MODE
    ? (RT.HAIR_MODE_TARGET === 'ref'
      ? '参考头发拖动模式：画面上任意位置拖动都移动参考头发（再点一次「头发」关闭）'
      : 'HAR 头发拖动模式：画面上任意位置拖动都移动预览头发（再点一次「头发」关闭）')
    : '已退出头发拖动模式');
}

export function openHairModeMenu() {
  const c = activeCanvas();
  if (RT.HAIR_MODE) { setHairMode(false); return; }
  const okRef = hairModeAvailable('ref', c);
  const okPrev = hairModeAvailable('preview', c);
  openModal(`
    <div class="modal__head"><span class="idx">HAIR</span><h3>移动哪一层头发</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note">开启后在画面上任意位置拖动即可，不受其他部位遮挡影响；再点一次「头发」关闭。</p>
      <div class="rowline" style="margin:6px 0 10px">
        <button class="btn btn--sm${okPrev ? '' : ' is-disabled'}" data-act="hair-mode-preview" ${okPrev ? '' : 'disabled'}>
          ${icon('eye')}移动 HAR 头发预览</button>
        <button class="btn btn--sm${okRef ? '' : ' is-disabled'}" data-act="hair-mode-ref" ${okRef ? '' : 'disabled'}>
          ${icon('layers')}移动 参考头发</button>
      </div>
      <p class="mini-note">发型预览：${okPrev ? '已选 ' + esc(c.hairPreviewImg) : '这张画布还没选（点「选择预览头发」）'}</p>
      <p class="mini-note">参考头发：${okRef ? '已放 ' + esc(RT.HAIR_REF.img) : '这张画布没有（在素材里点一个发型）'}</p>
    </div>`);
}

export function pickAt(clientX, clientY) {
  const c = activeCanvas();
  const stack = (typeof document.elementsFromPoint === 'function')
    ? document.elementsFromPoint(clientX, clientY)
    : [];
  const seenParts = new Set();
  const seenHair = new Set();
  const partCandidates = [];
  let lockedPartFallback = null;

  const innerOnly = isInnerViewActive();

  // 第一轮：严格按绘制层级从上到下找真正不透明的像素（透明像素自动穿透，锁定头发/锁定部位不遮挡下层未锁定部位）
  for (let i = 0; i < stack.length; i++) {
    const node = stack[i];
    if (!node || !node.closest) continue;
    const hairEl = node.closest('#hairPreview, #hairBackPreview, #hairSidePreview, #hairLayers .hairprev, .hairprev');
    if (hairEl && !seenHair.has(hairEl)) {
      seenHair.add(hairEl);
      if (!innerOnly && c && !c.hairLocked && !hairEl.classList.contains('hairprev--ahoge') && hairSolidAt(hairEl, clientX, clientY)) {
        return { type: 'hair' };
      }
      continue;
    }
    const pn = node.closest('#partsLayer .part');
    if (pn && !seenParts.has(pn.dataset.uid)) {
      seenParts.add(pn.dataset.uid);
      const p = byUid(pn.dataset.uid);
      if (!p || !isPartPickableInView(p)) continue;
      partCandidates.push(p);
      if (partPixelSolid(p, clientX, clientY)) {
        if (!p.locked) return { type: 'part', p };
        if (!lockedPartFallback) lockedPartFallback = p;
      }
    }
  }
  // 第二轮：如果鼠标落在中空区域（如胸腔/眼睛内部空白或无图占位），退回到最上层未锁定部位的可见框/判定框
  for (let i = 0; i < partCandidates.length; i++) {
    const p = partCandidates[i];
    if (!p.locked && partBoxContains(p, clientX, clientY)) return { type: 'part', p };
  }
  if (lockedPartFallback) return { type: 'part', p: lockedPartFallback };
  return null;
}
