/* ==========================================================================
   ui/stage.js
   ========================================================================== */

import { ASSETMAP, D, MISSING_IMG, RJW_PARTS } from '../core/data.js';
import { EYE_HB_ENABLED, applyEyeHitbox, canvasBounds, hitQuad, isEyePart, isInnerViewActive, isOuterPart, isWindowOnly, partsExtent, scheduleAlphaBox, sortParts, visQuad } from '../core/geometry.js';
import { persist, pushHistory, scheduleHarBadgeRefresh } from '../core/history.js';
import { partDisplayName } from '../core/i18n.js';
import { CUSTOM, EXT, RT, S } from '../core/state.js';
import { ALPHA_BOX, NAT_DIM, alphaBoxAsync, imgDim, imgURL, loadTextureEl, syncMeasuredDim } from '../core/texture-cache.js';
import { $, $$, clamp, esc, icon, round } from '../core/utils.js';
import { outlineTransformOf } from '../domain/canvas-scope.js';
import { activeHairSet, ahogeKeyOf, backHairOf, findBackHair, hairFitTarget, hairIsSideDirName, hairMaskOf, hairSetEffFit, nudgeHair, saveRefForCanvas, sideHairOf, syncHairFitLive, syncHairSetFitLive, syncRefForCanvas } from '../domain/hair.js';
import { activeCanvas, isDetached, selPart } from '../domain/model.js';
import { overflowParts, updateHarBadge, updateVariantDock } from '../domain/validation.js';
import { variantExtraParts, variantPartRec, variantPreviewImage, variantRecAny, variantState } from '../domain/variant.js';
import { autoMaskOfPath, defaultArmorFor } from '../services/custom-textures.js';
import { renderWins, saveVarPartObj, saveWinPartObj, variantPreviewOn } from './detail-windows.js';
import { ALPHA_DATA, alphaDataFor } from './hit-test.js';
import { renderInspector } from './inspector.js';
import { renderLibrary } from './library-pane.js';
import { toast } from './modal-toast.js';

/* ==========================================================================
   RENDER: stage
   ========================================================================== */
export const WOUNDS = {
  cut:  { label: '割伤', icon: 'HediffTab/Common/BloodWound1', tint: 'rgba(197,56,44,.55)' },
  tear: { label: '撕裂', icon: 'HediffTab/Common/BloodWound2', tint: 'rgba(184,48,42,.60)' },
  burn: { label: '烧伤', icon: 'HediffTab/Common/HeatDamage',  tint: 'rgba(201,106,45,.55)' },
  scar: { label: '疤痕', icon: 'HediffTab/Common/Scars',       tint: 'rgba(141,131,120,.45)' }
};

/* NHT 的包扎纹理共 4 张：好/差 × 全包/半包 */
const BANDAGES = {
  full:    'HediffTab/Common/Bandages',
  half:    'HediffTab/Common/BandagesHalf',
  badFull: 'HediffTab/Common/BandagesBad',
  badHalf: 'HediffTab/Common/BandagesBadHalf'
};

export const BANDAGE_LABELS = [
  ['', '不包扎'], ['full', '包扎·全'], ['half', '包扎·半'],
  ['badFull', '差包扎·全'], ['badHalf', '差包扎·半']
];

/* NHT 用三档血色（轻 / 重 / 深）叠加受伤部位，这里按严重度取档 */
function woundTier(sev) {
  const v = Math.max(0, Math.min(100, Number(sev) || 0));
  if (v < 34) return { i: 1, color: 'rgba(232,206,74,.78)', k: 0.35 };   // 轻：黄
  if (v < 67) return { i: 2, color: 'rgba(228,150,52,.80)', k: 0.45 };   // 中：橙
  return { i: 3, color: 'rgba(198,54,44,.82)', k: 0.55 };                // 深：红
}

/* NHT: 伤口贴图按严重度换 1/2/3 号 */
function woundIcon(kind, sev) {
  const t = woundTier(sev);
  if (kind === 'cut') return `HediffTab/Common/BloodWound${t.i}`;
  return (WOUNDS[kind] || WOUNDS.cut).icon;
}

/* 标尺跟着工具栏高度下移，避免遮住按钮 */
function layoutRulers() {
  const bar = document.querySelector('.stage__bar');
  const h = bar ? Math.ceil(bar.getBoundingClientRect().height) : 36;
  const rx = document.getElementById('rulerX'), ry = document.getElementById('rulerY');
  const corner = document.querySelector('.ruler__corner');
  if (rx) rx.style.top = h + 'px';
  if (ry) ry.style.top = h + 'px';
  if (corner) corner.style.top = h + 'px';
}

/* 锁定按钮的状态显示 */

/* 横栏 RJW 开关：只表示"是否显示"，已启用但没有部位时给灰态 */
export function syncRjwChip() {
  const chip = document.getElementById('rjwChip');
  if (!chip) return;
  const c = activeCanvas();
  // 全局属性里的 RJW 开关没开：横栏按钮直接不显示
  if (!c || !c.rjw) { chip.style.display = 'none'; return; }
  chip.style.display = '';
  const list = c.parts.filter(p => p.source === 'rjw');
  const shown = list.some(p => p.vis !== false);
  chip.classList.toggle('is-on', shown);
  const txt = document.getElementById('rjwChipTxt');
  if (txt) txt.textContent = 'RJW';      // 只显示 RJW，状态交给开关
  chip.title = list.length
    ? (shown ? '当前：显示 RJW 部位（点击隐藏）' : '当前：隐藏 RJW 部位（点击显示）')
    : '这张画布还没有 RJW 部位：在「全局属性 → RJW 器官」里启用';
}

/* 工具栏的导出偏移胶囊：显示当前画布的偏移，点击跳到全局属性 */
export function syncOffChip() {
  const chip = document.getElementById('offChip');
  if (!chip) return;
  const c = activeCanvas();
  const x = c ? ((c.exportOffset && c.exportOffset.x) || 0) : 0;
  const y = c ? ((c.exportOffset && c.exportOffset.y) || 0) : 0;
  const txt = document.getElementById('offChipTxt');
  if (txt) txt.textContent = `偏移 ${round(x, 1)} / ${round(y, 1)}`;
  chip.classList.toggle('is-on', x !== 0 || y !== 0);
  chip.dataset.id = c ? c.id : '';
}

export function syncViewSwitches() {
  const set = (id, on) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('is-on', on);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  };
  set('guidesSwitch', S.flags.guides !== false);
  set('notesSwitch', S.flags.notes !== false);
}

export function syncLockChip() {
  const c = activeCanvas();
  const chip = document.getElementById('lockChip');
  const txt = document.getElementById('lockChipTxt');
  if (!chip) return;
  const on = !!(c && c.locked);
  chip.classList.toggle('is-on', on);
  if (txt) txt.textContent = on ? '已锁定' : '锁定';
}

/* 头发预览：把选框裁到贴图的可见像素（透明边不算），位置/缩放仍按模组的 1024×scale 规则 */
export const HAIR_BOX_PENDING = new Set();

export const HAIR_BOX_TRIES = new Map();

/* 参考发型：按可见像素裁剪，同时保持 transform 定位（元素中心 = 图片中心 + 可见区偏移） */
const REF_BOX_CACHE = new Map();

function refBoxOf(path, k) {
  const key = String(path) + '|' + String(k);
  if (REF_BOX_CACHE.has(key)) return REF_BOX_CACHE.get(key);
  const [iw, ih] = imgDim(path);
  const e = EXT.get(path);
  const abArr = e && e.ab;
  const cached = ALPHA_BOX.get(path);
  let box = null;
  if (abArr && abArr[2] > 1 && abArr[3] > 1) box = { x0: abArr[0], y0: abArr[1], w: abArr[2], h: abArr[3] };
  else if (cached && cached.ok && cached.w > 1 && cached.h > 1) box = { x0: cached.x0, y0: cached.y0, w: cached.w, h: cached.h };
  if (!box) {
    box = { x0: 0, y0: 0, w: iw, h: ih };
    scheduleAlphaBox(path);
  } else {
    REF_BOX_CACHE.set(key, { iw, ih, box });
  }
  const dx = ((box.x0 + box.w / 2) - iw / 2) * k;
  const dy = ((box.y0 + box.h / 2) - ih / 2) * k;
  return { iw, ih, box, dx, dy };
}

function applyRefHairBox(el, imEl, path, k, cx, cy, moveOnly) {
  if (moveOnly && el._refDx != null && el._refDy != null && el._refK === k) {
    el.style.transform = `translate(-50%,-50%) translate(${cx + el._refDx}px,${cy + el._refDy}px)`;
    return;
  }
  const g = refBoxOf(path, k);
  el._refDx = g.dx; el._refDy = g.dy; el._refK = k;
  if (!moveOnly) {
    el.style.width = (g.box.w * k) + 'px';
    el.style.height = (g.box.h * k) + 'px';
    el.style.overflow = 'hidden';
    if (imEl) {
      imEl.style.position = 'absolute';
      imEl.style.maxWidth = 'none';
      imEl.style.width = (g.iw * k) + 'px';
      imEl.style.height = (g.ih * k) + 'px';
      imEl.style.left = (-g.box.x0 * k) + 'px';
      imEl.style.top = (-g.box.y0 * k) + 'px';
    }
  }
  el.style.transform = `translate(-50%,-50%) translate(${cx + g.dx}px,${cy + g.dy}px)`;
}

/* 发色遮罩：只有「发型贴图自己的 alpha」与「遮罩允许染色的区域（红通道）」同时成立才会染色。
   注意：HAR 的 _m 遮罩多是不透明的红/黑整图（红＝可染色、黑＝保留原色，例如发饰），
   只取红通道会把整张透明画布也当成可染色区域 —— 发色就会把透明背景一起涂满。
   所以先用发型贴图的 alpha 打底，再乘遮罩红通道；尺寸不一致时按发型尺寸铺开。 */
export const MASK_ALPHA = new Map();

function cssSafeURL(u) {
  const s = String(u || '');
  if (!s || /^(data:|blob:|https?:|\/)/i.test(s)) return s;
  try { return new URL(s, document.baseURI).href; } catch (e) { return s; }
}

function maskLoadImage(p) {
  return new Promise(resolve => {
    if (!p) { resolve(null); return; }
    const u = imgURL(p);
    if (!u || u === MISSING_IMG) { resolve(null); return; }
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = u;
  });
}

function maskAlphaURL(hairPath, maskPath) {
  const key = (hairPath || '') + '|' + (maskPath || '');
  if (MASK_ALPHA.has(key)) return Promise.resolve(MASK_ALPHA.get(key));
  if (!hairPath) return Promise.resolve('');
  return new Promise(resolve => {
    Promise.all([maskLoadImage(hairPath), maskLoadImage(maskPath)]).then(([hair, mask]) => {
      if (!hair) { resolve(''); return; }
      try {
        const w = hair.naturalWidth || 0, h = hair.naturalHeight || 0;
        if (w <= 1 && h <= 1) { resolve(''); return; }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const g = cv.getContext('2d');
        g.drawImage(hair, 0, 0);
        const d = g.getImageData(0, 0, w, h).data;
        let md = null;
        if (mask) {
          const mc = document.createElement('canvas');
          mc.width = w; mc.height = h;
          const mg = mc.getContext('2d');
          mg.drawImage(mask, 0, 0, w, h);
          md = mg.getImageData(0, 0, w, h).data;
        }
        // 少数种族把遮罩反过来画（黑＝头发）：可染色比例过低时忽略遮罩，只按发型 alpha
        let hairN = 0, keep = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 8) { hairN++; if (!md || md[i] > 16) keep++; }
        }
        if (hairN === 0) { resolve(''); return; }
        const useMask = !!md && hairN > 0 && (keep / hairN) >= 0.02;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3];
          d[i] = 255; d[i + 1] = 255; d[i + 2] = 255;
          d[i + 3] = (a <= 0) ? 0 : (useMask ? Math.round(a * md[i] / 255) : a);
        }
        g.putImageData(new ImageData(d, w, h), 0, 0);
        const url = cv.toDataURL('image/png');
        if (!maskPath || mask) MASK_ALPHA.set(key, url);
        resolve(url);
      } catch (e) { resolve(''); }
    });
  });
}

function syncHairTintMask(el, tint, show, hairPath, maskPath) {
  if (!el) return;
  if (show === false) { el.style.setProperty('--tint', 'transparent'); return; }
  el.style.setProperty('--tint', tint || '#c8b48a');
  el.style.setProperty('--maskSize', el.style.backgroundSize || '100% 100%');
  el.style.setProperty('--maskPos', el.style.backgroundPosition || '0 0');
  const rawUrl = hairPath ? imgURL(hairPath) : '';
  if (!hairPath || !rawUrl || rawUrl === MISSING_IMG) {
    el.style.setProperty('--hairimg', 'none');
    return;
  }
  // 先退回「发型图自己的 alpha」（浏览器遮罩默认取 alpha），合成遮罩就绪后再换上去。
  // 注意：--hairimg 在 css/04-stage.css 中被 var() 引用，相对路径会按 css/ 目录解析导致 404，必须先转为绝对 URL。
  el.style.setProperty('--hairimg', `url("${cssSafeURL(rawUrl)}")`);
  el.dataset.hairPath = hairPath;
  const cached = MASK_ALPHA.get(hairPath + '|' + (maskPath || ''));
  if (cached) { el.style.setProperty('--hairimg', `url("${cached}")`); return; }
  maskAlphaURL(hairPath, maskPath).then(url => {
    if (!url || !el.isConnected) return;
    if (el.dataset.hairPath !== hairPath) return;   // 已经换成别的发型，丢掉这次结果
    el.style.setProperty('--hairimg', `url("${url}")`);
  });
}

function applyHairBox(el, path, size, cx, cy) {
  const [iw, ih] = imgDim(path);
  const sx = size / (iw || 1), sy = size / (ih || 1);
  const e = EXT.get(path);
  const abArr = e && e.ab;
  const cached = ALPHA_BOX.get(path);
  let box = null;
  if (abArr && abArr[2] > 1 && abArr[3] > 1) {
    box = { x0: abArr[0], y0: abArr[1], w: abArr[2], h: abArr[3], ok: true };
  } else if (cached && cached.ok && cached.w > 1 && cached.h > 1) {
    box = cached;
  }
  if (!box) {
    el.style.left = (cx - size / 2) + 'px';
    el.style.top = (cy - size / 2) + 'px';
    el.style.width = size + 'px';
    el.style.height = size + 'px';
    el.style.backgroundSize = '100% 100%';
    el.style.backgroundPosition = '0 0';
    const tries = HAIR_BOX_TRIES.get(path) || 0;
    if (!HAIR_BOX_PENDING.has(path) && tries < 20) {
      HAIR_BOX_PENDING.add(path);
      alphaBoxAsync(path).then(box2 => {
        HAIR_BOX_PENDING.delete(path);
        HAIR_BOX_TRIES.set(path, tries + 1);
        if (box2 && box2.ok) { try { renderStage(); } catch (err) { } }
      }).catch(() => { HAIR_BOX_PENDING.delete(path); HAIR_BOX_TRIES.set(path, tries + 1); });
    }
    return;
  }
  el.style.left = (cx - size / 2 + box.x0 * sx) + 'px';
  el.style.top = (cy - size / 2 + box.y0 * sy) + 'px';
  el.style.width = (box.w * sx) + 'px';
  el.style.height = (box.h * sy) + 'px';
  el.style.backgroundSize = `${size}px ${size}px`;
  el.style.backgroundPosition = `${-box.x0 * sx}px ${-box.y0 * sy}px`;
}

// t146：整体缩放开启但关闭「发型跟随」时，发型预览不能跟着 #dollScale 一起缩小。
// 以头发自身中心为原点反向缩放 1/s，并把未缩放的 offset 差额补回来（(1-s)/s*offset，
// 外层容器还会再乘一次 s，正好变成 (1-s)*offset）。这样预览与导出的 hairFit 一致。
function syncHairPreviewScale(el, c, hf, cx, cy) {
  if (!el) return;
  const s = stageScaleOf(c);
  if (!(s > 0) || Math.abs(s - 1) < 1e-6 || c.scaleHair !== false) {
    el.style.transform = '';
    el.style.transformOrigin = '';
    return;
  }
  const left = parseFloat(el.style.left) || 0;
  const top = parseFloat(el.style.top) || 0;
  // 头发锚点是娃娃中心 + offset：整体缩放把中心移到 (1-s)*focus，
  // 因此这里补的平移量是 (1-s)*offset（offset 本身不乘 s）。
  el.style.transformOrigin = `${cx - left}px ${cy - top}px`;
  el.style.transform = `translate(${(1 - s) / s * cx}px, ${(1 - s) / s * cy}px) scale(${1 / s})`;
}

/* 拖动 / 滚轮缩放头发时的轻量刷新：只更新现有发型层的位置、尺寸与遮罩坐标，
   不重建 DOM、不触发 renderStage() / renderLibrary()，消除拖动卡顿。 */
export function paintHairPreview(c) {
  if (!c) return;
  const hf = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
  const size = 1024 * (hf.scale || 0.78);
  const cx = (hf.offsetX || 0) * 1024;
  const cy = (hf.offsetY || 0) * 1024;
  const updateEl = (el, path) => {
    if (!el || !path || el.style.display === 'none') return;
    applyHairBox(el, path, size, cx, cy, 0);
    el.style.setProperty('--maskSize', el.style.backgroundSize || '100% 100%');
    el.style.setProperty('--maskPos', el.style.backgroundPosition || '0 0');
    syncHairPreviewScale(el, c, hf, cx, cy);
  };
  const hImg = c.hairPreviewImg || null;
  if (hImg && c.hairPreviewShow !== false) {
    updateEl($('#hairPreview'), hImg);
    updateEl($('#hairBackPreview'), backHairOf(c));
    updateEl($('#hairSidePreview'), sideHairOf(c));
    updateEl($('#hairAhogePreview'), ahogeKeyOf(hImg));
  }
  const layBox = $('#hairLayers');
  if (layBox && layBox.children.length) {
    const lset = activeHairSet(c);
    const lhf = hairSetEffFit(c, lset);
    const lsize = 1024 * lhf.scale;
    const lcx = lhf.offsetX * 1024;
    const lcy = lhf.offsetY * 1024;
    for (const d of layBox.children) {
      const path = (d.dataset && (d.dataset.hpath || d.dataset.hairPath)) || '';
      if (!path || d.style.display === 'none') continue;
      applyHairBox(d, path, lsize, lcx, lcy, 0);
      d.style.setProperty('--maskSize', d.style.backgroundSize || '100% 100%');
      d.style.setProperty('--maskPos', d.style.backgroundPosition || '0 0');
      syncHairPreviewScale(d, c, lhf, lcx, lcy);
    }
  }
}

export function renderStage() {
  // t119：每张画布第一次渲染时把眼睛的命中框收成标准 22px 框（历史数据里是整张脸的可见框，
  // 点脸就会弹部位设置）。只做一次，之后的编辑不受影响；hbBig 部位自己声明过要大的，跳过。
  try {
    if (EYE_HB_ENABLED) (S.canvases || []).forEach(c => {
      if (c.__eyeHbPass) return;
      const ps = [].concat(c.parts || [], c.detached || []);
      if (!ps.some(isEyePart)) { c.__eyeHbPass = true; return; }
      let ok = true, ch = false;
      ps.forEach(p => {
        if (!isEyePart(p)) return;
        const [dw, dh] = imgDim(p.img);
        if (!(Number(dw) > 2) || !(Number(dh) > 2)) { ok = false; return; }   // 贴图还没就绪，下次再试
        if (applyEyeHitbox(p, true)) ch = true;
      });
      if (ok) c.__eyeHbPass = true;
      if (ch) { try { persist(); } catch (e) { } }
    });
  } catch (e) { }
  const c = activeCanvas();
  const pl = $('#partsLayer');
  // t145：把部位层与选择覆盖层放进同一个缩放容器（显示框 / 边界 / 参考线不缩放）
  let dollWrap = $('#dollScale');
  if (!dollWrap) {
    dollWrap = document.createElement('div');
    dollWrap.id = 'dollScale';
    dollWrap.className = 'dollscale';
    dollWrap.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0;';
    const ov0 = $('#overlay');
    pl.parentNode.insertBefore(dollWrap, pl);
    dollWrap.appendChild(pl);
    if (ov0) dollWrap.appendChild(ov0);
  }
  if (c) {
    const gs = stageScaleOf(c), gf = stageFocusOf(c);
    dollWrap.style.transform = gs === 1 ? ''
      : `translate(${gf.x}px,${gf.y}px) scale(${gs}) translate(${-gf.x}px,${-gf.y}px)`;
  } else dollWrap.style.transform = '';
  pl.innerHTML = '';
  if (!c) { updateVariantDock(null); return; }

  const dr = $('#dispRect');
  if (dr) {
    const d = c.displayBox;
    if (d && d.w > 1 && d.h > 1 && d.show !== false) {
      dr.hidden = false;
      dr.style.left = d.x + 'px'; dr.style.top = d.y + 'px';
      dr.style.width = d.w + 'px'; dr.style.height = d.h + 'px';
      dr.classList.toggle('is-locked', !!d.locked);
      const ovD = overflowParts(c, 'display');
      const outD = ovD.list.length;
      dr.classList.toggle('is-bad', outD > 0);  // 有部位超出就持续标红
      const sidesD = new Set();
      ovD.list.forEach(o => Object.keys(o.over).forEach(k => o.over[k] && sidesD.add(k)));
      const dirL = (RT.LANG === 'en')
        ? { left: 'left', right: 'right', top: 'top', bottom: 'bottom' }
        : { left: '左', right: '右', top: '上', bottom: '下' };
      const sidesTxt = [...sidesD].map(x => dirL[x]).join('/');
      dr.querySelector('.dbounds__lab').textContent = (RT.LANG === 'en')
        ? `Display ${round(d.w, 0)} × ${round(d.h, 0)}` + (d.locked ? ' · Pinned' : '') +
          (outD ? ` · ⚠ ${outD} parts outside ${sidesTxt} edge` : '')
        : `实际显示 ${round(d.w, 0)} × ${round(d.h, 0)}` + (d.locked ? ' · 已固定' : '') +
          (outD ? `  ·  ⚠ ${outD} 个部位超出${sidesTxt}边` : '');
    } else {
      dr.hidden = true;
    }
  }

  updateHarBadge(c);
  updateVariantDock(c);

  renderGuides(c);
  syncRefForCanvas(c);

  // hair preview: same maths the mod uses (size = 1024 * scale, centre shifted by the offsets)
  let hp = $('#hairPreview');
  if (!hp) {
    hp = document.createElement('div'); hp.id = 'hairPreview'; hp.className = 'hairprev' + (c.hairFrameHide ? ' no-frame' : '');
    const g = document.createElement('span'); g.className = 'hairprev__grip'; g.dataset.hpgrip = '1';
    hp.appendChild(g); pl.appendChild(hp);
  }
  const hImg = c.hairPreviewImg || null;      // 只要有预览图就显示（不再依赖 hairFitEnabled）
  // t16：预览只用 hairFit（游戏唯一生效的那组）；不再乘 vanillaFit，否则非 HAR 会变成 0.332²
  const hf = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
  const onHairWheel = e => {
    if (c.hairLocked) return;
    e.preventDefault(); e.stopPropagation();
    const lsetW = activeHairSet(c);
    const useSetW = !!(lsetW && (lsetW.layers || []).some(l => l && l.p) && lsetW.customFit);
    if (useSetW) {
      const cur = Number.isFinite(+lsetW.scale) && +lsetW.scale > 0 ? +lsetW.scale : 1;
      lsetW.scale = clamp(round(cur + (e.deltaY > 0 ? 0.02 : -0.02), 3), 0.05, 5);
      paintHairPreview(c); syncHairSetFitLive(c, lsetW); persist();
      return;
    }
    const hf2 = c.hairFit || (c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 });
    hf2.scale = clamp(round((hf2.scale || 0.78) + (e.deltaY > 0 ? 0.02 : -0.02), 3), 0.1, 3);
    paintHairPreview(c); syncHairFitLive(c); syncHairSetFitLive(c); persist();
  };
  if (hImg && c.hairPreviewShow !== false) {
    hp.onwheel = onHairWheel;
    hp.style.pointerEvents = c.hairLocked ? 'none' : 'auto';
    const size = 1024 * (hf.scale || 0.78);
    const cx = (hf.offsetX || 0) * 1024;
    const cy = (hf.offsetY || 0) * 1024;
    hp.style.display = 'block';
    hp.style.backgroundImage = `url("${imgURL(hImg)}")`;
    applyHairBox(hp, hImg, size, cx, cy, 0);
    syncHairTintMask(hp, c.hairTint, c.hairTintShow !== false, hImg, hairMaskOf(hImg));
    const hlNow = Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer
      : (Number.isFinite(c.hairLayer) ? c.hairLayer
        : (c.hairFit && Number.isFinite(c.hairFit.layer) ? c.hairFit.layer : 29));
    // 和部位同一套换算：头发层级*10 + 5 —— 层级比头发高的部位（腮、角、耳机）才会画在头发上面
    hp.style.zIndex = String(hlNow * 10 + 5);
  } else {
    hp.style.display = 'none';
  }

  // 后背层（只用于编辑器预览）：HAR 多层发型里那层画在脑袋后面的贴图
  let hb2 = $('#hairBackPreview');
  if (!hb2) {
    hb2 = document.createElement('div');
    hb2.id = 'hairBackPreview';
    hb2.className = 'hairprev hairprev--back' + (c.hairFrameHide ? ' no-frame' : '');
    pl.appendChild(hb2);
  }
  const bImg = hImg ? backHairOf(c) : null;
  if (hImg && bImg && c.hairPreviewShow !== false && c.hairBackShow !== false) {
    const size = 1024 * (hf.scale || 0.78);
    const cx = (hf.offsetX || 0) * 1024;
    const cy = (hf.offsetY || 0) * 1024;
    hb2.style.display = 'block';
    hb2.style.backgroundImage = `url("${imgURL(bImg)}")`;
    applyHairBox(hb2, bImg, size, cx, cy, 0);
    syncHairTintMask(hb2, c.hairTint, c.hairTintShow !== false, bImg, hairMaskOf(bImg));
    const mainLay = Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer : (Number.isFinite(c.hairLayer) ? c.hairLayer : 29);
    const backLay = Number.isFinite(c.hairBackLayer) ? c.hairBackLayer : 0;
    // 后背层必须在所有部位和底图之下：没设层级时用 -1（原来算出来是 10，会盖住底图）
    hb2.style.zIndex = String(backLay > 0 ? (backLay + 1) * 10 - 5 : -1);
    hb2.title = '后背层预览：' + bImg.split('/').pop();
  } else {
    hb2.style.display = 'none';
  }

  // 侧层（Yuran SideHair / hairB）：叠在后脑层之上、主发之下（与模组绘制顺序一致）
  let hs2 = $('#hairSidePreview');
  if (!hs2) {
    hs2 = document.createElement('div');
    hs2.id = 'hairSidePreview';
    hs2.className = 'hairprev hairprev--side' + (c.hairFrameHide ? ' no-frame' : '');
    pl.appendChild(hs2);
  }
  const sImg = hImg ? sideHairOf(c) : null;
  if (hImg && sImg && sImg !== bImg && c.hairPreviewShow !== false && c.hairSideShow !== false) {
    const size = 1024 * (hf.scale || 0.78);
    const cx = (hf.offsetX || 0) * 1024;
    const cy = (hf.offsetY || 0) * 1024;
    hs2.style.display = 'block';
    hs2.style.backgroundImage = `url("${imgURL(sImg)}")`;
    applyHairBox(hs2, sImg, size, cx, cy, 0);
    syncHairTintMask(hs2, c.hairTint, c.hairTintShow !== false, sImg, hairMaskOf(sImg));
    const backLay1 = Number.isFinite(c.hairBackLayer) ? c.hairBackLayer : 0;
    hs2.style.zIndex = String(backLay1 > 0 ? (backLay1 + 1) * 10 - 5 : -1);
    hs2.title = '侧层预览：' + sImg.split('/').pop();
  } else {
    hs2.style.display = 'none';
  }

  // 呆毛层（画在头发之上）
  let ha = $('#hairAhogePreview');
  if (!ha) {
    ha = document.createElement('div');
    ha.id = 'hairAhogePreview';
    ha.className = 'hairprev hairprev--ahoge' + (c.hairFrameHide ? ' no-frame' : '');
    pl.appendChild(ha);
  }
  const aImg = hImg ? ahogeKeyOf(hImg) : null;
  if (hImg && aImg && c.hairPreviewShow !== false && c.hairAhogeShow !== false) {
    const size2 = 1024 * (hf.scale || 0.78);
    const cx2 = (hf.offsetX || 0) * 1024;
    const cy2 = (hf.offsetY || 0) * 1024;
    ha.style.display = 'block';
    ha.style.backgroundImage = `url("${imgURL(aImg)}")`;
    applyHairBox(ha, aImg, size2, cx2, cy2, 0);
    syncHairTintMask(ha, c.hairTint, c.hairTintShow !== false, aImg, hairMaskOf(aImg));
    ha.style.zIndex = String(((Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer : (Number.isFinite(c.hairLayer) ? c.hairLayer : 29)) + 1) * 10 + 5);
    ha.title = '呆毛层：' + aImg.split('/').pop();
  } else {
    ha.style.display = 'none';
  }

  // t148：自由组合层（前/后、可多层）。有组合层时隐藏单张预览，避免重复。
  const lset = activeHairSet(c);
  const layerArr = lset ? (lset.layers || []).filter(l => l && l.p) : [];
  let layBox = $('#hairLayers');
  if (!layBox) {
    layBox = document.createElement('div');
    layBox.id = 'hairLayers';
    layBox.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;';
    pl.appendChild(layBox);
  }
  layBox.innerHTML = '';
  if (layerArr.length) {
    hp.style.display = 'none'; hb2.style.display = 'none'; hs2.style.display = 'none'; ha.style.display = 'none';
    const lhf = hairSetEffFit(c, lset);
    const lsize = 1024 * lhf.scale;
    const lcx = lhf.offsetX * 1024;
    const lcy = lhf.offsetY * 1024;
    const hl0 = Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer
      : (Number.isFinite(c.hairLayer) ? c.hairLayer : 29);
    layerArr.forEach((l, i) => {
      const d = document.createElement('div');
      d.className = 'hairprev no-frame';
      d.style.pointerEvents = c.hairLocked ? 'none' : 'auto';
      d.style.zIndex = String(l.role === 'back' ? 1 : (hl0 * 10 + 6 + i));
      d.dataset.layer = String(i);
      d.dataset.hpath = l.p;
      d.onwheel = onHairWheel;
      d.title = (l.role === 'back' ? '后层 ' : '前层 ') + String(l.p).split('/').pop();
      d.style.backgroundImage = `url("${imgURL(l.p)}")`;
      applyHairBox(d, l.p, lsize, lcx, lcy, 0);
      syncHairTintMask(d, c.hairTint, c.hairTintShow !== false, l.p, hairMaskOf(l.p));
      syncHairPreviewScale(d, c, lhf, lcx, lcy);
      layBox.appendChild(d);
    });
  }

  // t146：发型四个预览层统一反向补偿（关闭「发型跟随」时保持原尺寸/偏移）
  syncHairPreviewScale(hp, c, hf, (hf.offsetX || 0) * 1024, (hf.offsetY || 0) * 1024);
  syncHairPreviewScale(hb2, c, hf, (hf.offsetX || 0) * 1024, (hf.offsetY || 0) * 1024);
  syncHairPreviewScale(hs2, c, hf, (hf.offsetX || 0) * 1024, (hf.offsetY || 0) * 1024);
  syncHairPreviewScale(ha, c, hf, (hf.offsetX || 0) * 1024, (hf.offsetY || 0) * 1024);

  const b = c.bounds;
  const br = $('#boundsRect');
  br.style.left = b.x + 'px'; br.style.top = b.y + 'px';
  br.style.width = b.w + 'px'; br.style.height = b.h + 'px';
  br.style.display = 'block';
  br.querySelector('.bounds__lab').textContent = `${round(b.w, 0)} × ${round(b.h, 0)}  ·  边界`;

  // the size the game actually renders for this doll: it is the outline art's own size
  // (512 × 1024 for every doll), the <BoundingBox> is only the art bounds
  const gb = $('#gameBounds');
  if (gb) {
    const ov = overflowParts(c);
    const box = ov.box;
    if (box) {
      gb.hidden = false;
      gb.style.left = box.x + 'px'; gb.style.top = box.y + 'px';
      gb.style.width = box.w + 'px'; gb.style.height = box.h + 'px';
      gb.classList.remove('is-bad');
      // the game draws the doll into the outline texture's own area, so a box that matches the
      // outline width is 1:1; a smaller box is magnified
      const outlineW = (D.bodytypes.find(b3 => (b3.outlineW || 0) > 1) || {}).outlineW || 512;
      const zoom = outlineW / Math.max(1, (c.bounds ? c.bounds.w : outlineW));
      const en = RT.LANG === 'en';
      const zoomTxt = en
        ? (zoom > 1.02 ? ` · In-game zoom ×${zoom.toFixed(2)}`
          : (zoom < 0.98 ? ` · In-game shrink ×${(1 / zoom).toFixed(2)}` : ' · 1:1 with game canvas'))
        : (zoom > 1.02 ? `  ·  游戏内放大 ×${zoom.toFixed(2)}`
          : (zoom < 0.98 ? `  ·  游戏内缩小 ×${(1 / zoom).toFixed(2)}` : '  ·  与游戏画布 1:1'));
      gb.querySelector('.gbounds__lab').textContent = en
        ? `Common display range = Bounds ${round(box.w, 0)} × ${round(box.h, 0)}` + zoomTxt
        : `通用显示范围 = 边界 ${round(box.w, 0)} × ${round(box.h, 0)}` + zoomTxt;
    } else {
      gb.hidden = true;
    }
  }


  const rjwOff = c.rjw !== true;
  const varOn = variantPreviewOn(c);
  const curVar = varOn ? variantState(c) : null;
  const list = sortParts(c.parts.filter(p => !p.raceOff && p.vis !== false && !isWindowOnly(p)
    && !(rjwOff && p.source === 'rjw')
    && (p.kind === 'body' || p.kind === 'eye' || p.kind === 'custom' || S.kinds[p.kind] !== false)
    && !(curVar && (variantPartRec(curVar, p.uid) || {}).hide && !(S.varSel && S.varSel.uid === p.uid))));
  list.forEach((p, i) => {
    const el = partEl(p, i);
    if (curVar && (variantPartRec(curVar, p.uid) || {}).hide) el.style.opacity = '0.3';
    pl.appendChild(el);
  });

  // t52：异种专属部位（只存在于当前异种）也要画在预览里；它们不在 c.parts，单独追加
  try {
    if (varOn && curVar) {
      variantExtraParts(curVar)
        .filter(p => p.vis !== false && (p.kind === 'body' || p.kind === 'eye' || p.kind === 'custom' || S.kinds[p.kind] !== false))
        .forEach((p, i) => pl.appendChild(partEl(p, list.length + i)));
    }
  } catch (e) { }
  // 预热 alpha（命中测试/红框要用）；限制总量，避免一次吃太多内存
  try {
    if (ALPHA_DATA.size < 160) {
      list.forEach(p => {
        if (p.img && !ALPHA_DATA.has(p.img) && ALPHA_DATA.size < 160) alphaDataFor(p.img);
      });
    }
  } catch (e) { }
  // mark the parts that would be clipped by the in-game canvas
  try {
    /* 超出边界不再提示（已按通用显示范围处理） */
  } catch (err) { /* imgDim may not know a brand new texture yet */ }
  if (RT.HAIR_REF && RT.HAIR_REF.img && RT.HAIR_REF.vis !== false) {
    const [w, h] = imgDim(RT.HAIR_REF.img);
    const el = document.createElement('div');
    el.className = 'part hair-ref';

    el.style.width = (w * RT.HAIR_REF.sx) + 'px';
    el.style.height = (h * RT.HAIR_REF.sy) + 'px';
    // same stacking rule as the parts: order by layer (and extra), so "layer 20" sits
    // under "layer 44" exactly like a normal part would. Parts use (index+1)*10 so the
    // reference takes a slot in between — never tied with a part.
    const refLayer = RT.HAIR_REF.layer != null ? RT.HAIR_REF.layer : 20;
    const before = list.filter(p => (p.extra || 0) < 0 || ((p.extra || 0) === 0 && (p.layer || 0) <= refLayer)).length;
    el.style.zIndex = String(Math.min(before, list.length) * 10 + 5);
    el.style.transform = `translate(-50%,-50%) translate(${RT.HAIR_REF.x}px,${RT.HAIR_REF.y}px)`;
    const im = document.createElement('img');
    im.src = imgURL(RT.HAIR_REF.img);
    im.draggable = false;
    el.appendChild(im);
    applyRefHairBox(el, im, RT.HAIR_REF.img, RT.HAIR_REF.sx, RT.HAIR_REF.x, RT.HAIR_REF.y);
    el.title = RT.HAIR_REF.locked ? '发型参考（已锁定，点「解锁」可调整）' : '发型参考：拖动微调位置，滚轮缩放（不会导出）';
    if (RT.HAIR_REF.locked) {
      el.classList.add('is-locked');
      el.style.pointerEvents = 'none';
    }
    // drag to nudge / wheel to scale; the fit is remembered per hairstyle
    el.addEventListener('pointerdown', e => {
      if (RT.HAIR_REF.locked) return;
      e.stopPropagation(); e.preventDefault();
      const c0 = activeCanvas();
      const ft0 = hairFitTarget(c0);
      RT.hairDrag = { sx: e.clientX, sy: e.clientY, x0: RT.HAIR_REF.x, y0: RT.HAIR_REF.y,
        rect: document.getElementById('stage').getBoundingClientRect(),
        backImg: (RT.HAIR_REF.backImg && !hairIsSideDirName(RT.HAIR_REF.backImg)) ? RT.HAIR_REF.backImg : findBackHair(RT.HAIR_REF.img),
        fitTarget: ft0.obj, fitVanilla: false,   // t16：始终是画布单位（HF）
        fit0: { scale: Number(ft0.obj.scale) || 0.78, offsetX: Number(ft0.obj.offsetX) || 0, offsetY: Number(ft0.obj.offsetY) || 0 } };
      try { el.setPointerCapture(e.pointerId); } catch (err) { }
    });
    el.addEventListener('pointermove', e => {
      if (!RT.hairDrag || RT.HAIR_REF.locked) return;
      e.stopPropagation();
      RT.hairDrag.pending = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
      if (RT.hairDrag.raf) return;
      RT.hairDrag.raf = requestAnimationFrame(() => {
        if (!RT.hairDrag) return;
        RT.hairDrag.raf = 0;
        const ev = RT.hairDrag.pending;
        if (!ev) return;
        const rct = RT.hairDrag.rect || document.getElementById('stage').getBoundingClientRect();
        const a = { x: (ev.clientX - rct.left - rct.width / 2 - S.view.px) / S.view.z, y: (ev.clientY - rct.top - rct.height / 2 - S.view.py) / S.view.z };
        const b = { x: (RT.hairDrag.sx - rct.left - rct.width / 2 - S.view.px) / S.view.z, y: (RT.hairDrag.sy - rct.top - rct.height / 2 - S.view.py) / S.view.z };
        let nx = RT.hairDrag.x0 + (a.x - b.x);
        let ny = RT.hairDrag.y0 + (a.y - b.y);
        if (ev.shiftKey) {
          // hold shift: magnetically align to the head centre / edges
          const r = RT.HAIR_REF;
          const tol = Math.max(4, (r.headW || 60) * 0.12);
          const xs = [r.headCX, r.headCX - (r.headW || 0) / 2, r.headCX + (r.headW || 0) / 2];
          const ys = [r.headCY, r.headCY - (r.headH || 0) / 2, r.headCY + (r.headH || 0) / 2, r.headCY - (r.headH || 0) * 0.66];
          let bestX = nx, bx = tol;
          xs.forEach(t => { const d = Math.abs(nx - t); if (d < bx) { bx = d; bestX = t; } });
          let bestY = ny, by = tol;
          ys.forEach(t => { const d = Math.abs(ny - t); if (d < by) { by = d; bestY = t; } });
          nx = bestX; ny = bestY;
          el.classList.add('is-snap');
        } else {
          el.classList.remove('is-snap');
        }
        RT.HAIR_REF.x = nx;
        RT.HAIR_REF.y = ny;
        if (RT.hairDrag.fitTarget) {
          const dx = nx - RT.hairDrag.x0, dy = ny - RT.hairDrag.y0;
          const fx = RT.hairDrag.fitTarget;
          // t16：HF 是画布单位（1024 画布），拖动像素要除以 1024
          // t18：clamp 到 HairTuning.ValidHarValues 的 ±2，避免拖出游戏会丢弃的非法值
          fx.offsetX = clamp(RT.hairDrag.fit0.offsetX + dx / 1024, -2, 2);
          fx.offsetY = clamp(RT.hairDrag.fit0.offsetY + dy / 1024, -2, 2);
          syncHairFitLive(activeCanvas());
        }
        applyRefHairBox(el, im, RT.HAIR_REF.img, RT.HAIR_REF.sx, RT.HAIR_REF.x, RT.HAIR_REF.y, true);
        // 后背层是同一次渲染里另建的元素，拖动时要跟着一起动
        const backEl = pl.querySelector('.hair-ref--back');
        if (backEl) {
          const bImg = RT.hairDrag.backImg;
          if (bImg) applyRefHairBox(backEl, backEl.querySelector('img'), bImg, RT.HAIR_REF.sx, RT.HAIR_REF.x, RT.HAIR_REF.y, true);
        }
      });
    });
    const endDrag = () => {
      if (!RT.hairDrag) return;
      if (RT.hairDrag.raf) { try { cancelAnimationFrame(RT.hairDrag.raf); } catch (e) { } }
      RT.hairDrag = null;
      saveRefForCanvas();          // 位置只写进当前画布
      syncHairFitLive(activeCanvas());
      renderLibrary();             // 素材面板的偏移/缩放数值立刻更新
      renderStage();
      persist();               // 主层 + 后背层一起重画，省得手动隐藏再显示
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('wheel', e => {
      e.preventDefault(); e.stopPropagation();
      nudgeHair(0, 0, e.deltaY < 0 ? 0.05 : -0.05);
    }, { passive: false });
    pl.appendChild(el);
    // 素材参考发型也有后背层：同位置、同缩放，层级低一档（仅参考，不导出）
    {
      const backImg2 = c.hairBackShow === false ? null : findBackHair(RT.HAIR_REF.img);
      if (backImg2) {
        const el2 = document.createElement('div');
        el2.className = 'part hair-ref hair-ref--back';
        el2.style.width = el.style.width;
        el2.style.height = el.style.height;
        // 参考发型的后背层永远压在最底下（原来用 backLayer 计算，设成 2 就会跑到身体前面）
        el2.style.zIndex = '-1';
        el2.style.transform = el.style.transform;
        el2.style.pointerEvents = 'none';
        const im2 = document.createElement('img');
        im2.src = imgURL(backImg2);
        im2.draggable = false;
        el2.appendChild(im2);
        applyRefHairBox(el2, im2, backImg2, RT.HAIR_REF.sx, RT.HAIR_REF.x, RT.HAIR_REF.y);
        el2.title = '发型参考的后背层：' + backImg2.split('/').pop();
        pl.appendChild(el2);
      }
      const aImg2 = c.hairAhogeShow === false ? null : ahogeKeyOf(RT.HAIR_REF.img);
      if (aImg2) {
        const el3 = document.createElement('div');
        el3.className = 'part hair-ref hair-ref--ahoge';
        el3.style.width = el.style.width;
        el3.style.height = el.style.height;
        el3.style.zIndex = String((Number(el.style.zIndex) || 100) + 5);
        el3.style.transform = el.style.transform;
        el3.style.pointerEvents = 'none';
        const im3 = document.createElement('img');
        im3.src = imgURL(aImg2);
        im3.draggable = false;
        el3.appendChild(im3);
        applyRefHairBox(el3, im3, aImg2, RT.HAIR_REF.sx, RT.HAIR_REF.x, RT.HAIR_REF.y);
        el3.title = '发型参考的呆毛层：' + aImg2.split('/').pop();
        pl.appendChild(el3);
      }
    }
  }
  const empty = $('#stageEmpty');
  if (empty) empty.hidden = c.parts.length > 0;
  const olWrap = $('#outlineLayer');
  const olImg = $('#outlineImg');
  if (olWrap && olImg) {
    if (S.flags.outline && c.outline) {
      const gsOl = stageScaleOf(c);
      const ot = outlineTransformOf(c);
      const urlOl = imgURL(c.outline);
      let [ow, oh] = imgDim(c.outline);
      if (!(ow > 1 && oh > 1)) { ow = 512; oh = 1024; }
      olWrap.style.width = (ow * ot.sx * gsOl) + 'px';
      olWrap.style.height = (oh * ot.sy * gsOl) + 'px';
      olWrap.style.left = (ot.x * gsOl) + 'px';
      olWrap.style.top = (ot.y * gsOl) + 'px';
      olWrap.classList.toggle('is-edit', !!S.ui.outlineEdit);
      if (olImg.dataset.key !== c.outline || olImg.getAttribute('src') !== urlOl) {
        olImg.dataset.key = c.outline;
        olImg.onload = () => {
          if (olImg.dataset.key !== c.outline) return;
          if (olImg.naturalWidth > 1 && olImg.naturalHeight > 1) {
            const cur = activeCanvas();
            const g2 = stageScaleOf(cur);
            const ot2 = outlineTransformOf(cur);
            olWrap.style.width = (olImg.naturalWidth * ot2.sx * g2) + 'px';
            olWrap.style.height = (olImg.naturalHeight * ot2.sy * g2) + 'px';
          }
        };
        olImg.src = urlOl;
      }
      olWrap.hidden = false;
    } else {
      olWrap.classList.remove('is-edit');
      olWrap.hidden = true;
    }
  }
  $('#gridLayer').classList.toggle('is-off', !S.flags.grid);
  const stageBgLight = !!S.flags.stageLight;
  const stageNode = $('#stage');
  if (stageNode) stageNode.classList.toggle('is-light-bg', stageBgLight);
  const stageBgBtn = $('#stageBgBtn');
  if (stageBgBtn) {
    stageBgBtn.classList.toggle('is-light', stageBgLight);
    stageBgBtn.title = stageBgLight ? '切换画布背景：当前白色（点击切回黑色）' : '切换画布背景：当前黑色（点击切为白色）';
  }
  // x-ray: skin becomes a dark silhouette so the white organs / bones read clearly
  $('#board').classList.toggle('is-icons', !!S.flags.icons);
  // 护甲视图复用 X 光：身体变黑+半透明，图标直接画在上面；骨骼/器官视图单独标 .is-inner-view 屏蔽外形部位点击穿透
  const innerViewOn = isInnerViewActive();
  $('#board').classList.toggle('is-inner-view', innerViewOn);
  $('#board').classList.toggle('is-xray', innerViewOn || !!S.flags.icons);
  applyView();
  syncLockChip();
  syncViewSwitches();
  syncRjwChip();
  syncOffChip();
  renderOverlay();
  renderSelInfo();
  renderKindChips();
  renderWins(c);
  try { renderNotes(c); } catch (e) { /* 备注异常不拖累部位绘制 */ }
}

export function stagePartGeom(p) {
  const base = { x: p.x, y: p.y, sx: p.sx, sy: p.sy };
  try {
    const c = activeCanvas();
    if (!c || !variantPreviewOn(c)) return base;
    const r = variantRecAny(variantState(c), p.uid);
    if (!r) return base;
    return {
      x: Number.isFinite(r.x) ? r.x : p.x,
      y: Number.isFinite(r.y) ? r.y : p.y,
      sx: Number.isFinite(r.sx) ? r.sx : p.sx,
      sy: Number.isFinite(r.sy) ? r.sy : p.sy,
    };
  } catch (e) { return base; }
}

export function stagePartImage(p) {
  const over = variantPreviewImage(p);
  if (over) return over;
  if (p.state === 'prosthetic' && p.prosth) return p.prosth.img;
  return p.img;
}

function stagePartRec(p) {
  try {
    const c = activeCanvas();
    if (!c || !variantPreviewOn(c)) return null;
    return variantRecAny(variantState(c), p.uid);
  } catch (e) { return null; }
}

export function stagePartRot(p) {
  const r = stagePartRec(p);
  return (r && Number.isFinite(r.rot)) ? r.rot : (p.rot || 0);
}

export function stagePartFlip(p) {
  const r = stagePartRec(p);
  return !!(r && r.flip != null ? r.flip : p.flip);
}

function partEl(p, z) {
  const empty = !p.img;
  const pimg = stagePartImage(p);
  const g = stagePartGeom(p);
  const [w, h] = empty ? [46, 46] : imgDim(pimg || p.img);
  // 异种贴图不在 CUSTOM/EXT 里时先量真实尺寸，量完 loadTextureEl 会重绘
  if (!empty && pimg && !CUSTOM.has(pimg) && !ASSETMAP.has(pimg) && !EXT.has(pimg) && !NAT_DIM.has(pimg)) {
    try { loadTextureEl(pimg); } catch (e) { }
  }
  const el = document.createElement('div');
  el.className = 'part' + (p.uid === S.sel ? ' is-selected' : '') + (p.locked ? ' is-locked' : '');
  el.classList.add(isOuterPart(p) ? 'is-outer' : 'is-inner');
  if (empty) el.classList.add('part--empty');
  el.dataset.uid = p.uid;
  el.dataset.kind = p.kind;
  el.style.width = (w * (empty ? 1 : g.sx)) + 'px';
  el.style.height = (h * (empty ? 1 : g.sy)) + 'px';
  const cv0 = activeCanvas();
  // 层级用 layer 换算（和头发预览同一套坐标），同一层里再按排序序号微调，保证前后顺序稳定
  const layerZ = (Number(p.layer) || 0) * 10 + ((z || 0) % 10);
  el.style.zIndex = String((p.overHair && cv0) ? (10000 + (z || 0)) : layerZ);
  el.style.transform = `translate(-50%,-50%) translate(${g.x}px,${g.y}px) rotate(${stagePartRot(p)}deg)`;
  if (p.state === 'missing') el.classList.add('is-missing');
  if (p.state === 'hurt') el.classList.add('part--hurt');

  if (empty) {
    el.innerHTML = `<span class="part__ph">${icon('plus')}<i>${esc(p.name || '新部位')}</i></span>`;
  } else {
    const im = document.createElement('img');
    const srcKey = pimg || p.img;
    const srcUrl = imgURL(srcKey);
    im.onload = () => {
      try {
        const nw = im.naturalWidth || 0, nh = im.naturalHeight || 0;
        if (nw > 1 && nh > 1) {
          const changed = syncMeasuredDim(srcKey, nw, nh, srcUrl);
          if (changed || nw !== w || nh !== h) {
            const [cw, ch] = imgDim(srcKey);
            el.style.width = (cw * g.sx) + 'px';
            el.style.height = (ch * g.sy) + 'px';
            try { scheduleOverflowRefresh(); } catch (e) { }
            if (p.uid === S.sel) { try { renderOverlay(); renderSelInfo(); } catch (e) { } }
          }
        }
      } catch (e) { }
    };
    im.src = srcUrl;
    im.alt = p.name;
    im.draggable = false;
    im.style.transform = stagePartFlip(p) ? 'scaleX(-1)' : '';
    el.appendChild(im);
  }

  const flipTf = stagePartFlip(p) ? 'scaleX(-1)' : '';
  const tintColorNow = (p.hairTint && cv0 && cv0.hairTintPartsSync !== false && cv0.hairTintShow !== false)
    ? (cv0.hairTint || '#c8b48a')
    : ((p.skinTint && cv0 && cv0.skinTintShow !== false) ? (cv0.skinTint || '#404253') : '');
  if (tintColorNow) {
    const ht = document.createElement('div');
    ht.className = 'tint';
    ht.style.background = tintColorNow;
    ht.style.mixBlendMode = 'multiply';
    ht.style.transform = flipTf;
    const srcPath = (pimg || p.img);
    const murl = `url("${imgURL(srcPath)}")`;
    ht.style.webkitMaskImage = murl;
    ht.style.maskImage = murl;
    const mk = p.mask || autoMaskOfPath(srcPath);
    if (mk) {
      ht.dataset.maskKey = mk;
      el.dataset.maskKey = mk;
      maskAlphaURL(srcPath, mk).then(u => {
        if (!u || !ht.isConnected || el.dataset.maskKey !== mk) return;
        ht.style.webkitMaskImage = `url("${u}")`;
        ht.style.maskImage = `url("${u}")`;
      });
    }
    el.appendChild(ht);
  }

  if (p.state === 'hurt') {
    const tier = woundTier(p.sev);
    const wow = WOUNDS[p.wound] || WOUNDS.cut;
    // 整块部位染色（按严重度加深），NHT 就是这样做受伤部位的血色
    const tint = document.createElement('div');
    tint.className = 'tint';
    tint.style.background = tier.color;
    tint.style.transform = flipTf;
    const maskURL = `url("${imgURL(p.img)}")`;
    tint.style.webkitMaskImage = maskURL;
    tint.style.maskImage = maskURL;
    el.appendChild(tint);

    // 伤口贴图：以部位的较小边为基准铺开（原来的 34% 固定值会显得没显示全）
    const wd = document.createElement('div');
    wd.className = 'wound';
    const [pw, ph] = imgDim(p.img);
    const base = Math.min(pw * p.sx, ph * p.sy);
    const size = Math.max(12, base * (0.55 + tier.k));   // 55%~110% 的较小边
    const i = document.createElement('i');
    i.style.width = size + 'px';
    i.style.height = size + 'px';
    i.style.left = '50%';
    i.style.top = '50%';
    i.style.transform = 'translate(-50%,-50%)';
    i.style.color = p.wound === 'scar' ? 'rgba(150,146,140,.95)' : tier.color;
    i.style.opacity = p.wound === 'scar' ? '0.95' : String(0.45 + 0.5 * (p.sev / 100));
    i.style.webkitMaskImage = `url("${imgURL(woundIcon(p.wound, p.sev))}")`;
    i.style.maskImage = `url("${imgURL(woundIcon(p.wound, p.sev))}")`;
    wd.appendChild(i);
    el.appendChild(wd);
  }
  if (p.bandage && BANDAGES[p.bandage]) {
    const bd = document.createElement('div');
    bd.className = 'band';
    const src = `url("${imgURL(BANDAGES[p.bandage])}")`;
    bd.style.background = 'currentColor';
    bd.style.color = 'rgba(246,226,150,.95)';
    bd.style.webkitMaskImage = src; bd.style.maskImage = src;
    bd.style.opacity = p.bandage.indexOf('bad') === 0 ? '.82' : '.95';
    el.appendChild(bd);
  }
  if (p.state === 'missing') {
    const cr = document.createElement('div');
    cr.className = 'cross';
    cr.style.setProperty('--mask', `url("${imgURL('HediffTab/Common/MissingCross')}")`);
    el.appendChild(cr);
  }
  return el;
}

/* 拖动/改数值时也让"超出"提醒立刻更新（不用切画布） */
let ovTimer = 0;

function refreshOverflowBadges() {
  const c = activeCanvas();
  if (!c) return;
  const dr = $('#dispRect');
  if (dr && !dr.hidden) {
    const d = c.displayBox;
    const ovD = overflowParts(c, 'display');
    const outD = ovD.list.length;
    dr.classList.toggle('is-bad', outD > 0);
    const sides = new Set();
    ovD.list.forEach(o => Object.keys(o.over).forEach(k => o.over[k] && sides.add(k)));
    const dirL = { left: '左', right: '右', top: '上', bottom: '下' };
    const lab = dr.querySelector('.dbounds__lab');
    if (lab) lab.textContent = `实际显示 ${round(d.w, 0)} × ${round(d.h, 0)}` + (d.locked ? ' · 已固定' : '') +
      (outD ? `  ·  ⚠ ${outD} 个部位超出${[...sides].map(x => dirL[x]).join('/')}边` : '');
  }
}

function scheduleOverflowRefresh() {
  if (ovTimer) return;
  ovTimer = requestAnimationFrame(() => { ovTimer = 0; try { refreshOverflowBadges(); } catch (e) { } });
}

export function paintPart(p) {
  if (p && p._varEdit) {
    saveVarPartObj(p, true);
  }
  if (p && p._winId) {
    saveWinPartObj(p);
    return;
  }
  scheduleOverflowRefresh();
  const el = document.querySelector(`.part[data-uid="${CSS.escape(p.uid)}"]`);
  if (!el) return;
  if (!p.img) {
    el.style.transform = `translate(-50%,-50%) translate(${p.x}px,${p.y}px) rotate(${p.rot || 0}deg)`;
    return;
  }
  const pimg = stagePartImage(p);
  const g = stagePartGeom(p);
  const [w, h] = imgDim(pimg || p.img);
  el.style.width = (w * g.sx) + 'px';
  el.style.height = (h * g.sy) + 'px';
  el.style.transform = `translate(-50%,-50%) translate(${g.x}px,${g.y}px) rotate(${stagePartRot(p)}deg)`;
  const im = el.querySelector('img');
  const flipTf = stagePartFlip(p) ? 'scaleX(-1)' : '';
  if (im) {
    im.src = imgURL(pimg || p.img);
    im.style.transform = flipTf;
  }
  el.querySelectorAll('.tint').forEach(t => { t.style.transform = flipTf; });
}

function partZ(p) {
  const c = activeCanvas(); if (!c) return 0;
  const list = sortParts(c.parts.filter(x => x.vis !== false));
  return list.indexOf(p);
}

function reorderStage() {
  const c = activeCanvas(); if (!c) return;
  const list = sortParts(c.parts.filter(p => p.vis !== false));
  list.forEach((p, i) => {
    const el = document.querySelector(`.part[data-uid="${CSS.escape(p.uid)}"]`);
    if (el) el.style.zIndex = String((i + 1) * 10);
  });
}

/* ---------- view ---------- */
export function applyView() {
  const b = $('#board');
  b.style.transform = `translate(${S.view.px}px,${S.view.py}px) scale(${S.view.z})`;
  const zl = $('#zoomLabel');
  if (zl) zl.textContent = Math.round(S.view.z * 100) + '%';
  renderOverlay();
}

export function fitView() {
  S.view.userZoom = false;
  const c = activeCanvas(); if (!c) return;
  const stage = $('#stage');
  const W = stage.clientWidth, H = stage.clientHeight;
  const b0 = canvasBounds(c);
  let b = b0;
  const s = stageScaleOf(c);                 // t145：按缩放后的可视范围取景
  if (s !== 1) {
    const f = stageFocusOf(c);
    b = { x: f.x + (b0.x - f.x) * s, y: f.y + (b0.y - f.y) * s, w: b0.w * s, h: b0.h * s };
  }
  const pad = 76;
  const z = clamp(Math.min((W - pad * 2) / b.w, (H - pad * 2) / b.h), 0.08, 2.4);
  S.view.z = z;
  S.view.px = -(b.x + b.w / 2) * z;
  S.view.py = -(b.y + b.h / 2) * z;
  applyView();
}

export function zoomAt(nz, clientX, clientY) {
  S.view.userZoom = true;
  const stage = $('#stage');
  const r = stage.getBoundingClientRect();
  nz = clamp(nz, 0.06, 4);
  S.userZoomed = true;
  const b = boardPoint(clientX, clientY);
  const v = dollToStage(b.x, b.y);        // t145：缩放容器把画布点映射到屏幕
  S.view.z = nz;
  S.view.px = clientX - r.left - r.width / 2 - v.x * nz;
  S.view.py = clientY - r.top - r.height / 2 - v.y * nz;
  applyView();
}

export function boardPoint(clientX, clientY) {
  const r = $('#stage').getBoundingClientRect();
  return {
    x: (clientX - r.left - r.width / 2 - S.view.px) / S.view.z,
    y: (clientY - r.top - r.height / 2 - S.view.py) / S.view.z
  };
}

/* t145：整体缩放（只作用于娃娃部位，不缩放显示框 / 边界 / 参考线）。
   预览用一个包住 #partsLayer + #overlay 的 #dollScale 做 CSS 变换；
   所有娃娃上的点（拖动 / 选择 / 命中）都要先经 dollPoint 反算回画布坐标。 */
export function stageScaleOf(c) {
  const s = Number(c && c.globalScale);
  return Number.isFinite(s) && s > 0 ? clamp(s, 0.1, 3) : 1;
}

function stageFocusOf(c) {
  const e = partsExtent(c);
  return e ? { x: e.x + e.w / 2, y: e.y + e.h / 2 } : { x: 0, y: 0 };
}

function dollToStage(x, y) {
  const c = activeCanvas();
  const s = stageScaleOf(c);
  if (s === 1) return { x, y };
  const f = stageFocusOf(c);
  return { x: f.x + (x - f.x) * s, y: f.y + (y - f.y) * s };
}

export function dollPoint(clientX, clientY) {
  const b = boardPoint(clientX, clientY);
  const c = activeCanvas();
  const s = stageScaleOf(c);
  if (s === 1) return b;
  const f = stageFocusOf(c);
  return { x: f.x + (b.x - f.x) / s, y: f.y + (b.y - f.y) / s };
}

/* ---------- selection overlay ---------- */
function isPartShownInHitboxView(p, c) {
  if (!p || !c) return false;
  if (p.vis === false || p.raceOff || isDetached(p) || isWindowOnly(p)) return false;
  if (c.rjw !== true && p.source === 'rjw') return false;
  const organOn = S.kinds.organ === true;
  const boneOn = S.kinds.bone === true;
  if (organOn || boneOn) {
    return (p.kind === 'organ' && organOn) || (p.kind === 'bone' && boneOn);
  }
  return p.kind !== 'organ' && p.kind !== 'bone';
}

export function renderOverlay() {
  scheduleHarBadgeRefresh();
  const ov = $('#overlay');
  const c = activeCanvas();
  const z = S.view.z * stageScaleOf(c);   // t145：覆盖层也在 #dollScale 里
  let out = '';

  if (S.flags.hitbox) {
    if (c) c.parts.forEach(p => {
      if (!isPartShownInHitboxView(p, c)) return;
      if (p.uid === S.sel) return;              // the selected one gets handles below
      const q = hitQuad(p);          // 命中框模式：画真正的判定框（自定义值），不是可见框
      out += `<polygon class="hit" data-uid="${esc(p.uid)}" data-name="${esc(p.name)}" points="${q.map(pt => pt.map(v => round(v, 1)).join(',')).join(' ')}"/>`;
    });
  }

  // armor / notify icons live where the def's <notifyPosition> says: draw them so they can
  // be placed per part (a new wing or ear needs its own badge spot)
  if (S.flags.icons) {
    const organOn = S.kinds.organ === true, boneOn = S.kinds.bone === true;
    if (c) c.parts.forEach(p => {
      if (!p.vis || p.raceOff || isWindowOnly(p)) return;
      // RJW 关闭时这些部位并没有画出来，图标也不能留
      if (c.rjw === false && p.source === 'rjw') return;
      // 护甲图标联动器官/骨骼：打开哪个就只显示哪个；都没开只显示外形
      if (organOn || boneOn) {
        if (!((p.kind === 'organ' && organOn) || (p.kind === 'bone' && boneOn))) return;
      } else if (p.kind === 'organ' || p.kind === 'bone') return;
      const armorOn = !(p.armor === false || (p.armor == null && !defaultArmorFor(p)));
      const ix = p.x + (p.nx || 0), iy = p.y + (p.ny || 0);
      const s = 6 / z;
      out += `<g class="ico${p.uid === S.sel ? ' is-on' : ''}${armorOn ? '' : ' is-off'}" data-ico="${p.uid}">`
        + `<line class="ico__l" x1="${round(p.x, 1)}" y1="${round(p.y, 1)}" x2="${round(ix, 1)}" y2="${round(iy, 1)}"/>`
        + `<image href="${imgURL('HediffTab/Common/ArmorIcon')}" x="${round(ix - s, 2)}" y="${round(iy - s, 2)}" width="${round(s * 2, 2)}" height="${round(s * 2, 2)}"/>`
        + `<title>${esc(p.name)} · 图层 ${p.layer} · 护甲图标：${armorOn ? "开" : "关"}（右键切换）</title>`
        + `<circle class="ico__hit" cx="${round(ix, 1)}" cy="${round(iy, 1)}" r="${round(s * 2.6, 2)}"/>`
        + `<circle class="ico__h" cx="${round(ix, 1)}" cy="${round(iy, 1)}" r="${round(s * 1.5, 2)}"/></g>`;
    });
  }

  const p = selPart();
  if (p && S.flags.hitbox && isPartShownInHitboxView(p, c)) {
    const q = hitQuad(p);
    out += `<polygon class="hit is-on" points="${q.map(pt => pt.map(v => round(v, 1)).join(',')).join(' ')}"/>`;
    const s = 4.5 / z;
    q.forEach(([x, y], i) => {
      out += `<rect class="hit-h" data-hh="${i}" x="${round(x - s, 2)}" y="${round(y - s, 2)}" width="${round(s * 2, 2)}" height="${round(s * 2, 2)}" rx="${round(1 / z, 2)}"/>`;
    });
    // 判定框固定居中：不再提供“整块拖动”的圆点（游戏里没有偏移字段）
  }

  // a locked part never shows a frame (and icon mode is about the badges, not the outline)
  if (p && !isDetached(p) && !p.locked && !S.flags.icons && !S.flags.hitbox) {
    const q = visQuad(p);           // 选框贴住可见像素，透明边不算
    const pts = q.map(pt => round(pt[0], 1) + ',' + round(pt[1], 1)).join(' ');
    out += `<polygon class="sel-box" points="${pts}"/>`;
    if (!S.flags.hitbox) {
      const s = 4 / z;
      q.forEach(([x, y], i) => {
        out += `<rect class="sel-h" data-handle="${i}" x="${round(x - s, 2)}" y="${round(y - s, 2)}" width="${round(s * 2, 2)}" height="${round(s * 2, 2)}" rx="${round(1.2 / z, 2)}"/>`;
      });
      const topX = (q[0][0] + q[1][0]) / 2, topY = (q[0][1] + q[1][1]) / 2;
      const dy = 26 / z;
      out += `<line class="sel-line" x1="${topX}" y1="${topY}" x2="${topX}" y2="${topY - dy}"/>`;
      out += `<circle class="rot" data-rot="1" cx="${topX}" cy="${topY - dy}" r="${round(4.5 / z, 2)}"/>`;
    }
  }
  if (S.guides) {
    S.guides.forEach(g => {
      out += g === 'x'
        ? `<line class="guide" x1="0" y1="-2000" x2="0" y2="2000"/>`
        : `<line class="guide" x1="-2000" y1="0" x2="2000" y2="0"/>`;
    });
  }
  ov.innerHTML = out;
}

export function renderSelInfo() {
  const el = $('#selInfo');
  const p = selPart();
  if (!p) { el.style.display = 'none'; return; }
  el.style.display = 'flex';
  const [w, h] = imgDim(p.img);
  el.innerHTML = `<b>${esc(partDisplayName(p))}</b>
    <span>#${p.bid >= 0 ? p.bid : '—'}</span>
    <span>L${p.layer}</span>
    <span>${round(p.x, 1)}, ${round(p.y, 1)}</span>
    <span>${round(p.sx * 100, 0)}%</span>
    <span style="color:#5d6569">${w}×${h}</span>`;
}

export function renderKindChips() {
  $$('.stage__bar .chip').forEach(ch => {
    const f = ch.dataset.flag, k = ch.dataset.kind;
    if (f) ch.classList.toggle('is-on', !!S.flags[f]);
    if (k) ch.classList.toggle('is-on', S.kinds[k] !== false);
  });
  const sw = $('#rjwChip');
  if (sw) {
    const c = activeCanvas();
    sw.classList.toggle('is-on', !!(c && c.rjw));
    sw.disabled = !RJW_PARTS.length;
    sw.style.opacity = RJW_PARTS.length ? '' : '.45';
  }
}

/* ---------- 标尺参考线 ---------- */

/* ---------- 备注贴纸 ---------- */
export const NOTE_COLORS = ['', 'note--cyan', 'note--pink'];

export function renderNotes(c) {
  const nl = $('#notesLayer');
  if (!nl) return;
  if (S.flags.notes === false) { nl.innerHTML = ''; return; }
  try {
  const list = (c && c.stickers) || [];
  nl.innerHTML = list.map((n, i) => `
    <div class="note ${n.color || ''}" data-note="${i}" style="left:${n.x}px;top:${n.y}px">
      <button class="note__x" data-note-del="${i}" title="删除备注">×</button>${esc(n.text || '')}
    </div>`).join('');
  nl.querySelectorAll('[data-note]').forEach(el => {
    el.addEventListener('dblclick', ev => {
      ev.stopPropagation();
      const cv = activeCanvas(); if (!cv) return;
      const n = cv.stickers[+el.dataset.note];
      const txt = window.prompt('修改备注（留空则删除）', n.text || '');
      if (txt == null) return;
      if (!txt.trim()) { cv.stickers.splice(+el.dataset.note, 1); }
      else n.text = txt;
      renderStage(); renderInspector(); persist();
    });
  });
  nl.querySelectorAll('[data-note-del]').forEach(btn => {
    btn.addEventListener('pointerdown', ev => ev.stopPropagation());
    btn.addEventListener('click', ev => {
      ev.stopPropagation();
      const cv = activeCanvas(); if (!cv) return;
      cv.stickers.splice(+btn.dataset.noteDel, 1);
      renderStage(); persist();
    });
  });
  } catch (e) { /* ignore */ }
}

export function addNote() {
  const c = activeCanvas(); if (!c) return;
  const txt = window.prompt('备注内容', '');
  if (txt == null || !txt.trim()) return;
  c.stickers = c.stickers || [];
  const pt = S.lastBoard || { x: 0, y: 0 };
  c.stickers.push({ x: Math.round(pt.x), y: Math.round(pt.y), text: txt, color: '' });
  renderStage(); renderInspector(); pushHistory();
  toast('已添加备注贴纸（可拖动 / 双击改字 / × 删除）');
}

export function renderGuides(c) {
  const gl = $('#guidesLayer');
  if (!gl) return;
  gl.classList.toggle('is-off', S.flags.guides === false);
  const list = (c && c.guides) || [];
  const OFF = 2400;   // .guides 层是 left/top:-2400px 的 4800 大画布
  gl.innerHTML = list.map((g, i) => g.o === 'h'
    ? `<div class="guide-line guide-line--h" data-guide="${i}" style="top:${g.p + OFF}px"></div>`
    : `<div class="guide-line guide-line--v" data-guide="${i}" style="left:${g.p + OFF}px"></div>`).join('');
  gl.querySelectorAll('[data-guide]').forEach(el => {
    el.addEventListener('contextmenu', ev => {
      ev.preventDefault(); ev.stopPropagation();
      const cv = activeCanvas(); if (!cv) return;
      cv.guides.splice(+el.dataset.guide, 1);
      renderStage(); pushHistory();
      toast('已删除参考线');
    });
  });
}
