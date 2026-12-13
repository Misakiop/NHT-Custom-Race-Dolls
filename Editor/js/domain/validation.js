/* ==========================================================================
   domain/validation.js
   ========================================================================== */

import { D, MISSING_IMG, RJW_BY_DOLL, RJW_PARTS } from '../core/data.js';
import { clampHitboxToVis, isWindowOnly, partsExtent, syncHbFromBox } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { isPartPanelAdjustable } from '../core/i18n.js';
import { CUSTOM, EXT, PENDING_CUSTOM, RT, S } from '../core/state.js';
import { NAT_DIM, imgURL, loadTextureEl } from '../core/texture-cache.js';
import { clamp, esc, icon, round } from '../core/utils.js';
import { hairColorModeOn, hairSetsOf, harHairOf } from './hair.js';
import { activeCanvas, rjwSourceDoll } from './model.js';
import { isDecorPart, select } from './part-actions.js';
import { migrateGlowVariantPathsSync, variantExtraDefName, variantExtraPart, variantExtraParts, variantExtraRec, variantNameFolder, variantPartRec, variantState, variantTextureFolder } from './variant.js';
import { artLoadIndex, artSaveIndex } from '../services/art-store.js';
import { canvasGet, canvasPut, saveSingleCanvasAndIndex } from '../services/canvas-store.js';
import { autoMaskOfPath, cleanupUnusedTempMask, cropCatForSource, cropCustomAssetRec, customCatFor, customPartCatFor, expectedMaskKeyFor, grayArtKey } from '../services/custom-textures.js';
import { canvasDirty, canvasSig, slug } from '../services/exporter.js';
import { LOCAL_HTTP, apiSave } from '../services/host-api.js';
import { partDefNamePool } from '../services/xml-export.js';
import { canvasWarnLevel, renderCanvasList } from '../ui/canvas-list.js';
import { saveVarPartObj, saveWinPartObj } from '../ui/detail-windows.js';
import { renderInspector } from '../ui/inspector.js';
import { renderLibrary } from '../ui/library-pane.js';
import { toast } from '../ui/modal-toast.js';
import { MASK_ALPHA, renderStage, stagePartFlip } from '../ui/stage.js';
import { variantSetRec } from '../ui/variant-pane.js';

/* ==========================================================================
   validation
   ========================================================================== */
/* NHT defs have no rotation field, so a tilted part must carry the tilt in its own png:
   bake flip -> aspect scale -> rotate -> tight alpha trim at full aspect fidelity */
export async function bakeRotation(p) {
  if (!p || !p.img || Math.abs(Number(p.rot) || 0) < 0.01) return;
  const im = await loadTextureEl(p.img);
  if (!im) { toast('贴图读不出来，没法烘焙', true); return; }

  const w = im.naturalWidth || 1, h = im.naturalHeight || 1;
  const rotDeg = Number(p.rot) || 0;
  const a = (rotDeg * Math.PI) / 180;
  const cosA = Math.cos(a), sinA = Math.sin(a);
  const flipped = !!(typeof stagePartFlip === 'function' ? stagePartFlip(p) : p.flip);
  const sx0 = Math.max(0.01, Math.abs(Number(p.sx) || 1));
  const sy0 = Math.max(0.01, Math.abs(Number(p.sy) || 1));

  // Preserve exact sx:sy aspect ratio in the baked pixels before rotation (stage applies Scale before Rotate)
  let baseS = Math.min(sx0, sy0);
  if (Math.max(sx0, sy0) / baseS > 4) baseS = Math.max(sx0, sy0) / 4;
  const ax = sx0 / baseS, ay = sy0 / baseS;
  const dw = w * ax, dh = h * ay;
  const rawW = Math.max(1, Math.ceil(Math.abs(dw * cosA) + Math.abs(dh * sinA) - 1e-6));
  const rawH = Math.max(1, Math.ceil(Math.abs(dw * sinA) + Math.abs(dh * cosA) - 1e-6));

  const renderTransformed = (srcEl) => {
    const cv = document.createElement('canvas');
    cv.width = rawW; cv.height = rawH;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(rawW / 2, rawH / 2);
    ctx.rotate(a);
    if (flipped) ctx.scale(-1, 1);
    ctx.drawImage(srcEl, -dw / 2, -dh / 2, dw, dh);
    return cv;
  };

  const rawCv = renderTransformed(im);

  // Trim excess transparent padding while tracking exact center shift so every visible pixel stays put
  let bx0 = 0, by0 = 0, bw = rawW, bh = rawH;
  try {
    const px = rawCv.getContext('2d').getImageData(0, 0, rawW, rawH).data;
    let minX = rawW, minY = rawH, maxX = -1, maxY = -1;
    for (let y = 0; y < rawH; y++) {
      const row = y * rawW;
      for (let x = 0; x < rawW; x++) {
        if (px[(row + x) * 4 + 3] > 2) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX && maxY >= minY) {
      bx0 = Math.max(0, minX - 1);
      by0 = Math.max(0, minY - 1);
      const bx1 = Math.min(rawW, maxX + 2);
      const by1 = Math.min(rawH, maxY + 2);
      bw = Math.max(1, bx1 - bx0);
      bh = Math.max(1, by1 - by0);
    }
  } catch (e) { }

  const extractTrimmed = (srcCv) => {
    if (bx0 === 0 && by0 === 0 && bw === rawW && bh === rawH) return srcCv;
    const out = document.createElement('canvas');
    out.width = bw; out.height = bh;
    out.getContext('2d').drawImage(srcCv, bx0, by0, bw, bh, 0, 0, bw, bh);
    return out;
  };

  const outCv = extractTrimmed(rawCv);
  const shiftX = ((bx0 + bw / 2) - rawW / 2) * baseS;
  const shiftY = ((by0 + bh / 2) - rawH / 2) * baseS;

  let url;
  try { url = outCv.toDataURL('image/png'); } catch (e) { toast('烘焙失败：' + e.message, true); return; }

  const rawStem = String(p.img).split('/').pop().replace(/\.png$/i, '');
  const cleanStem = rawStem.replace(/_r-?\d+(?:p\d+)?(?:_f)?(?:_[0-9a-z]+)?$/i, '') || rawStem;
  const rotTag = String(round(rotDeg, 1)).replace('.', 'p');
  const name = cleanStem + '_r' + rotTag + (flipped ? '_f' : '') + '_' + Date.now().toString(36);
  const curCanvas = activeCanvas();
  let targetCat = '';
  if (p && p._varEdit && curCanvas) {
    const vv0 = (curCanvas.colorVariants || []).find(x => x && x.id === p._varEdit.vid);
    if (vv0) targetCat = variantTextureFolder(curCanvas) + '/' + variantNameFolder(vv0);
  }
  if (!targetCat) targetCat = cropCatForSource(curCanvas, p.img, p) || customPartCatFor(curCanvas, p) || '未分类';
  targetCat = String(targetCat).replace(/^\/+|\/+$/g, '') || '未分类';
  const key = 'Custom/' + targetCat + '/' + name;

  const saveBakedAsset = async (tKey, tUrl, tw, th) => {
    CUSTOM.set(tKey, { data: tUrl, w: tw, h: th });
    PENDING_CUSTOM.add(tKey);
    try {
      const aidx = artLoadIndex();
      aidx[tKey] = { d: tUrl, w: tw, h: th };
      artSaveIndex();
    } catch (e) { }
    let diskOk = false;
    try { diskOk = await apiSave('to=texture&key=' + encodeURIComponent(tKey), tUrl); } catch (e) { diskOk = false; }
    EXT.set(tKey, { url: tUrl, w: tw, h: th });
    NAT_DIM.set(tKey, [tw, th]);
    if (diskOk) {
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(tKey);
      TEX_ON_DISK.add(tKey);
    }
    return diskOk;
  };

  const onDisk = await saveBakedAsset(key, url, bw, bh);
  // keep it in the project under the matching canonical category so refresh/library/export stay organized
  cropCustomAssetRec(key, { w: bw, h: bh }, targetCat, { data: url, custom: true, disk: onDisk });

  const oldImgKey = p.img;
  const oldMaskKey = p.mask || autoMaskOfPath(oldImgKey);
  let maskBaked = false, maskFailed = false;
  if (oldMaskKey) {
    try {
      const mim = await loadTextureEl(oldMaskKey);
      const mrw = mim && (mim.naturalWidth || mim.width);
      const mrh = mim && (mim.naturalHeight || mim.height);
      if (mim && mrw && mrh) {
        const mRawCv = renderTransformed(mim);
        const mOutCv = extractTrimmed(mRawCv);
        const mUrl = mOutCv.toDataURL('image/png');
        const mTarget = key + '_m';
        await saveBakedAsset(mTarget, mUrl, bw, bh);
        p.mask = mTarget;
        maskBaked = true;
        if (oldMaskKey !== mTarget) cleanupUnusedTempMask(oldMaskKey, p);
      } else {
        maskFailed = true;
      }
    } catch (e) { maskFailed = true; }
  }
  try {
    if (typeof MASK_ALPHA !== 'undefined' && MASK_ALPHA) {
      for (const mk of [...MASK_ALPHA.keys()]) {
        if (mk.includes(key) || (oldImgKey && mk.includes(oldImgKey))) MASK_ALPHA.delete(mk);
      }
    }
  } catch (e) { }

  const oldHbox = (p.hbox && p.hbox.w > 0) ? Object.assign({}, p.hbox) : null;
  if (p.img !== key) { delete p.texRef; p.grayImg = ''; }
  p.img = key;
  p.x = round((Number(p.x) || 0) + shiftX, 1);
  p.y = round((Number(p.y) || 0) + shiftY, 1);
  p.sx = round(baseS, 4);
  p.sy = round(baseS, 4);
  p.flip = false;
  p.rot = 0;
  if (p._winId) p.w = clamp(round(bw * baseS, 1), 4, 400);
  if (oldHbox) {
    const hdx = Number(oldHbox.dx) || 0;
    const hdy = Number(oldHbox.dy) || 0;
    const nhdx = hdx * cosA - hdy * sinA - shiftX;
    const nhdy = hdx * sinA + hdy * cosA - shiftY;
    const nhw = Math.abs(Number(oldHbox.w) * cosA) + Math.abs(Number(oldHbox.h) * sinA);
    const nhh = Math.abs(Number(oldHbox.w) * sinA) + Math.abs(Number(oldHbox.h) * cosA);
    p.hbox = {
      dx: round(nhdx, 1),
      dy: round(nhdy, 1),
      w: Math.max(4, round(nhw, 1)),
      h: Math.max(4, round(nhh, 1)),
    };
    clampHitboxToVis(p);
    syncHbFromBox(p);
  }

  const maskNote = maskBaked ? '（含同步旋转蒙版）' : (maskFailed ? '（⚠ 蒙版读取失败未同步，请重新导入）' : '');
  const bakedMsg = '已烘焙：新贴图 ' + bw + '×' + bh + maskNote + '，角度归零'
    + (onDisk ? '，已保存到 Textures/Custom/' + targetCat : '（尚未写盘，保存素材时会写入）');

  if (p && p._varEdit) {
    const ve = p._varEdit;
    const vv = curCanvas && (curCanvas.colorVariants || []).find(x => x && x.id === ve.vid);
    if (vv) {
      const prevR = (ve.isExtra ? variantExtraRec(vv, ve.uid) : variantPartRec(vv, ve.uid)) || {};
      const nextR = Object.assign({}, prevR, {
        img: key, x: p.x, y: p.y, sx: p.sx, sy: p.sy, flip: false, rot: 0,
      });
      if (p.mask) nextR.mask = p.mask;
      delete nextR.inheritImg; delete nextR.gray; delete nextR.auto;
      variantSetRec(vv, ve.uid, nextR, ve.isExtra);
    }
    saveVarPartObj(p);
    renderInspector(); renderLibrary(); pushHistory();
    toast(bakedMsg);
    return;
  }
  if (p._winId) {
    saveWinPartObj(p);
    renderInspector(); renderLibrary(); pushHistory();
    toast(bakedMsg);
    return;
  }
  p.custom = true;
  delete p.grayImg;
  select(p.uid);
  persist();
  try { saveSingleCanvasAndIndex(curCanvas, true); } catch (e) { }
  renderStage(); renderInspector(); renderLibrary(); pushHistory();
  toast(bakedMsg);
}

/* every doll uses the same in-game canvas as the stock bodies (512×1024, the outline artwork
   the mod stretches into each doll). No special case for race canvases: a race part that
   lands outside this box would be clipped in game exactly like a stock one. */
export function gameCanvasOf(c) {
  // NHT fits the doll's <BoundingBox> into the tab, so the box itself is the visible area:
  // anything drawn outside it is cropped in game.
  const b = c && c.bounds;
  if (b && b.w > 1 && b.h > 1) {
    return { x: b.x, y: b.y, w: b.w, h: b.h, how: '边界映射', doll: c.doll };
  }
  const bt = D.bodytypes.find(b2 => (b2.outlineW || 0) > 1 && (b2.outlineH || 0) > 1);
  const w = bt ? bt.outlineW : 512, h = bt ? bt.outlineH : 1024;
  return { x: -w / 2, y: -h / 2, w, h, how: '原版画布', doll: (c && c.doll) || 'Male' };
}

export function overflowParts(c, which) {
  const g = (which === 'display')
    ? (c && c.displayBox && c.displayBox.w > 1 && c.displayBox.h > 1 ? c.displayBox : null)
    : gameCanvasOf(c);
  if (!g) return { box: null, list: [] };
  const list = [];
  c.parts.forEach(p => {
    if (p.vis === false || isWindowOnly(p)) return;
    // artwork routinely bleeds past the canvas (the stock dolls do too), so only the
    // part's anchor point matters: that is what the def's <position> stores
    const ex = 0, ey = 0;
    const over = {
      left: (p.x - ex) < g.x,
      right: (p.x + ex) > g.x + g.w,
      top: (p.y - ey) < g.y,
      bottom: (p.y + ey) > g.y + g.h
    };
    if (over.left || over.right || over.top || over.bottom) list.push({ p, over });
  });
  return { box: g, list };
}

/* ---------------- 模组 Textures 已有贴图清单 ---------------- */
export const TEX_ON_DISK = new Set();

export async function loadTexIndex() {
  if (!LOCAL_HTTP) { RT.TEX_INDEX_LOADED = true; return; }
  try {
    const r = await fetch('/__texindex', { cache: 'no-store' });
    const j = await r.json();
    TEX_ON_DISK.clear();
    (j && j.keys ? j.keys : []).forEach(k => TEX_ON_DISK.add(String(k)));
    RT.TEX_INDEX_LOADED = true;
  } catch (e) { RT.TEX_INDEX_LOADED = true; }
}

export function texOnDisk(key) {
  if (!key) return false;
  if (TEX_ON_DISK.has(key)) return true;
  // 有些贴图导出成 _south 异种，两个都算
  return TEX_ON_DISK.has(String(key).replace(/_south$/, ''));
}

export function validateAll() {
  const out = [];
  const rjwBids = new Set(RJW_PARTS.map(p => p.bid));
  S.canvases.forEach(c => {
    const b = c.bounds;
    if (!c.parts.length) out.push({ lv: 'warn', msg: `画布「${c.title}」还没有任何部位。` });
    const ids = new Map();
    c.parts.forEach(p => {
      if (p.bid >= 0) ids.set(p.bid, (ids.get(p.bid) || 0) + 1);
      if (!p.img) out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：还没有选贴图（不会导出）。` });
      else if (String(p.img).indexOf('Custom/') === 0) {
        if (!texOnDisk(p.img)) out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：使用本机素材（还没在模组 Textures 里），注入时会自动推送；手动导出时需要把 PNG 放到 Textures/${p.img}.png` });
      }
      else if (!imgURL(p.img) || imgURL(p.img) === MISSING_IMG) out.push({ lv: 'error', msg: `${c.title} · ${p.name}：贴图缺失（${p.img}）。` });
      if (p.sx <= 0 || p.sy <= 0) out.push({ lv: 'error', msg: `${c.title} · ${p.name}：缩放不能为 0。` });
      if (!isWindowOnly(p) && (p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h))
        out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：中心点 (${Math.round(p.x)}, ${Math.round(p.y)}) 在画布边界之外。` });
      if (p.custom && p.bid < 0 && !isDecorPart(p)) out.push({ lv: 'info', msg: `${c.title} · ${p.name}：自定义部位未绑定部位序号，需在 BodyDef 中新增对应部位。` });
      // the defs have no rotation field: a tilted part loses its angle in game
      if (Math.abs(p.rot || 0) > 0.01)
        out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：旋转 ${round(p.rot, 1)}° 不会写进 Defs（模组没有旋转字段），游戏里会按未旋转显示 —— 用属性面板的「把旋转烘焙进贴图」。` });
    });
    const byBid = new Map();
    c.parts.forEach(p => {
      if (p.bid < 0) return;
      if (!byBid.has(p.bid)) byBid.set(p.bid, []);
      byBid.get(p.bid).push(p);
    });
    ids.forEach((n, id) => {
      if (n <= 1) return;
      const group = byBid.get(id) || [];
      // RJW 故意复用序号；整组都是 RJW 标记时不算问题
      if (rjwBids.has(id) || group.every(p => p.source === 'rjw')) return;
      const names = group.map(p => p.name).slice(0, 4).join('、');
      out.push({ lv: 'warn', msg: `${c.title}：部位序号 #${id} 被 ${n} 个部位共用（${names}）——除尾巴等“盖在躯干槽位”的刻意做法外，应该改回各自槽位。` });
    });
    const e = partsExtent(c);
    const src = D.bodytypes.find(bt => bt.doll === c.doll);
    const untouched = !!src && Math.abs(src.bounds[0] - b.x) < 1 && Math.abs(src.bounds[1] - b.y) < 1
      && Math.abs(src.bounds[2] - b.w) < 1 && Math.abs(src.bounds[3] - b.h) < 1;
    if (e && !untouched && (Math.abs(e.x - b.x) > 8 || Math.abs(e.y - b.y) > 8 || Math.abs(e.w - b.w) > 8 || Math.abs(e.h - b.h) > 8))
      out.push({ lv: 'info', msg: `${c.title}：边界与部位外接框不一致（外接框 ${Math.round(e.w)}×${Math.round(e.h)}），可在画布属性中一键适配。` });
    if (c.kind === 'race' && !(c.race && c.race.defName) && !c.xenotype) out.push({ lv: 'info', msg: `${c.title}：种族画布还没有填写种族 defName。` });
    const rj = c.parts.filter(p => p.source === 'rjw');
    if (c.rjw && !rj.length) out.push({ lv: 'warn', msg: `${c.title}：RJW 开关是打开的，但画布上没有 RJW 部位。` });
    if (rj.length && !RJW_BY_DOLL.has(c.doll)) out.push({ lv: 'info', msg: `${c.title}：RJW 部位会以 DollName「${c.doll}」新增，坐标借自 ${rjwSourceDoll(c)}。` });
    if (rj.length && !rj.some(p => p.vis) && c.rjw) out.push({ lv: 'info', msg: `${c.title}：所有 RJW 部位都被隐藏了。` });

    /* ---- 头发相关 ---- */
    const fitOn = !!(c.hairFitEnabled || c.hairFitUseWhenOff);
    const anyAbove = c.parts.some(p => !p.raceOff && p.overHair && p.img);
    if (anyAbove && !fitOn) {
      out.push({ lv: 'warn', msg: `${c.title}：有部位开了「置顶重画」，但「导出发型坐标」是关的 → 补丁里不会有 aboveParts，游戏里置顶重画不生效。` });
    }
    if (fitOn && !c.hairFit) {
      out.push({ lv: 'warn', msg: `${c.title}：开了「导出发型坐标」但还没填缩放 / 偏移，会按 0.78 / -0.21 的默认值导出（头发会偏大偏下）。` });
    }
    if (c.hairFit && Number(c.hairFit.layer) > 29) {
      out.push({ lv: 'warn', msg: `${c.title}：头发层级 ${c.hairFit.layer} 超出 0–29，导出时会按 29 处理。` });
    }
    if (c.hairPreviewImg && (!imgURL(c.hairPreviewImg) || imgURL(c.hairPreviewImg) === MISSING_IMG)) {
      out.push({ lv: 'error', msg: `${c.title}：头发预览贴图缺失（${c.hairPreviewImg}）。` });
    }
    if (c.hairTintShow === false) {
      out.push({ lv: 'info', msg: `${c.title}：发色预览已隐藏（只影响编辑器，不影响导出）。` });
    }

    /* ---- 部位细节 ---- */
    c.parts.forEach(p => {
      if (!p.img) return;
      if (p.layer < 0 || p.layer > 29) {
        out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：图层 ${p.layer} 超出 0–29，会被夹到边界值。` });
      }
      const hbW = Math.abs(Number(p.hb && p.hb[0]) || 1), hbH = Math.abs(Number(p.hb && p.hb[1]) || 1);
      if (hbW < 0.05 || hbH < 0.05) {
        out.push({ lv: 'warn', msg: `${c.title} · ${p.name}：判定框太小（${hbW.toFixed(2)}×${hbH.toFixed(2)}），游戏里几乎点不到。` });
      }
      if (p.overHair && !p.img) {
        out.push({ lv: 'info', msg: `${c.title} · ${p.name}：开了置顶重画但没有贴图。` });
      }
    });

    /* ---- 种族槽位对齐 ---- */
    if (c.kind === 'race' && c.race && !c.race.nhtIndexed && (c.race.bodyParts || []).length) {
      out.push({ lv: 'info', msg: `${c.title}：部位编号还没按 NHT 槽位对齐过，建议点「全局 → 按对照表修正编号」再导出。` });
    }
    if (!String(c.title || '').trim()) out.push({ lv: 'error', msg: '有画布还没填名字。' });
    if (!String(c.doll || '').trim()) out.push({ lv: 'error', msg: `画布「${c.title || '(未命名)'}」没有 Doll defName，导出会失败。` });
    // clipped in game: the art rectangle leaves the outline canvas
    const ov = overflowParts(c, 'display');
    if (ov.box && ov.list.length) {
      const names = ov.list.slice(0, 4).map(o => o.p.name).join('、');
      const dirs = new Set();
      ov.list.forEach(o => Object.keys(o.over).forEach(k => o.over[k] && dirs.add(k)));
      const dirLabel = { left: '左', right: '右', top: '上', bottom: '下' };
      out.push({
        lv: 'warn',
        msg: `${c.title}：${ov.list.length} 个部位超出实际显示框 ${round(ov.box.w, 0)}×${round(ov.box.h, 0)}（${[...dirs].map(d => dirLabel[d]).join('/')}边缘），NHT 面板里可能显示不全：${names}${ov.list.length > 4 ? ' 等' : ''}。`
      });
    }
  });
  const dolls = new Map();
  S.canvases.forEach(c => dolls.set(c.doll, (dolls.get(c.doll) || 0) + 1));
  dolls.forEach((n, d) => { if (n > 1) out.push({ lv: 'warn', msg: `Doll defName「${d}」被 ${n} 个画布共用，导出补丁时会互相覆盖。` }); });
  const titleCount = new Map();
  S.canvases.forEach(c => titleCount.set(String(c.title || ''), (titleCount.get(String(c.title || '')) || 0) + 1));
  titleCount.forEach((n, t2) => { if (n > 1 && t2) out.push({ lv: 'info', msg: `画布名字「${t2}」用了 ${n} 次，导出文件名可能重复。` }); });
  const order = { error: 0, warn: 1, info: 2 };
  out.sort((a, b2) => order[a.lv] - order[b2.lv]);
  return out.slice(0, 40);
}

/* build the canvas from the parsed result (a race has already been chosen) */

/* ---------------- HAR 头发检测 ---------------- */

/* ---------------- HAR 状态徽章（50x50）+ 气泡 ---------------- */
function hairWarnInfo(c) {
  if (!c) return null;
  const hh = harHairOf(c);
  const redraw = !!c.hairFitEnabled;
  if (!hh && !redraw) return null;
  const useoff = !!(c.hairFitUseWhenOff || c.hairFitEnabled);
  const fit = c.hairFit || {};
  const hasScale = Number.isFinite(fit.scale) && fit.scale > 0;
  const hasOff = Number.isFinite(fit.offsetX) && Number.isFinite(fit.offsetY);
  const missing = [];
  const en = RT.LANG === 'en';
  if (!useoff) missing.push(en ? 'Export hair offsets is off' : '「导出发型坐标」没打开');
  if (!hasScale) missing.push(en ? 'Scale is not set' : '没设置「缩放」');
  if (!hasOff) missing.push(en ? 'Offset X / Y is not set' : '没设置「偏移 X / Y」');
  const hl = Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer
    : (Number.isFinite(c.hairLayer) ? c.hairLayer : 15);
  return { hh, redraw, useoff, hasScale, hasOff, missing, hl, warn: missing.length > 0 };
}

function harBubbleHTML(c, st) {
  const en = RT.LANG === 'en';
  const rows = [];
  if (st.hh) {
    const names = (st.hh.samples && st.hh.samples.length) ? st.hh.samples.join(' / ') : (en ? '(unnamed)' : '（未命名）');
    rows.push(en
      ? `<b>${esc(st.hh.mod || '')}</b> — ${st.hh.count} hair textures${st.hh.back ? ` (incl. ${st.hh.back} back layers)` : ''}<br>e.g. <b>${esc(names)}</b>`
      : `<b>${esc(st.hh.mod || '')}</b> 共 ${st.hh.count} 张发型贴图${st.hh.back ? `（含 ${st.hh.back} 张后层）` : ''}<br>例如：<b>${esc(names)}</b>`);
    rows.push(en
      ? 'This race uses <b>HAR addon hair</b> (bodyAddon, not in HairDef); the mod draws it from the "HAR hair" settings.'
      : '这个种族用的是 <b>HAR 附加件头发</b>（bodyAddon，不写进 HairDef），模组会按「HAR 头发」栏里的参数绘制它。');
  }
  if (st.redraw) {
    rows.push(en
      ? '<b>Hair redraw is on</b>: after NHT draws the hair, the mod draws it again with these settings. It mainly lets <b>non-HAR hair</b> (vanilla HairDef, e.g. RatKin/Wolfein) show hair color; HAR races use it for fine-tuning. Redraw only restores the texture and covers scars/wounds on that part.'
      : '<b>已开启「发型重绘」</b>：模组会在 NHT 画完头发之后，按该栏参数再补画一遍。它主要用于让<b>非 HAR 发型</b>（原版 HairDef，如 RatKin/Wolfein）也能显示发色；HAR 种族用它微调位置。注意重画只还原贴图，会盖掉该部位原有的疤痕/伤口表现。');
  }
  rows.push(en
    ? `Hair layer = <b>${st.hl}</b>: hair is drawn before the first part with layer ≥ ${st.hl}, so <b>parts with layer > ${st.hl} cover the hair</b>; raise a part's layer or use On-top redraw to put it above the hair.`
    : `头发层级 = <b>${st.hl}</b>：头发会在第一个「图层 ≥ ${st.hl}」的部位之前绘制，所以<b>图层大于 ${st.hl} 的部位会盖在头发之上</b>；想让某部位压在头发上，把它的图层调大，或用「置顶重画」。`);
  if (st.missing.length) {
    rows.push(`<span class="harwarn__bad">${en ? 'Missing: ' : '还缺：'}${st.missing.map(x => esc(x)).join(en ? ', ' : '、')}</span>`);
  } else {
    rows.push(`<span class="harwarn__ok">${en ? 'Export settings complete ✓' : '导出设置完整 ✓'}</span>`);
  }
  const head = st.warn
    ? (st.hh ? (en ? '⚠ This canvas uses HAR hair' : '⚠ 这个画布是 HAR 发型') : (en ? '⚠ Hair redraw is on for this canvas' : '⚠ 这个画布开启了发型重绘'))
    : (en ? '✓ Hair settings OK' : '✓ 发型设置正常');
  return `
      <div class="harwarn__h${st.warn ? '' : ' harwarn__h--ok'}">${head}</div>
      <div class="harwarn__b">${rows.join('<br>')}</div>
      <div class="harwarn__f">
        <button class="btn btn--sm" data-act="har-warn-fix">${en ? 'Go to HAR hair settings' : '前往设置HAR发型'}</button>
        <button class="iconbtn" data-act="har-warn-close" title="${en ? 'Collapse' : '收起'}">${icon('x')}</button>
      </div>`;
}

function patchNameFor(c) {
  try {
    if (!c || c.kind !== 'race') return '';
    return 'nht-' + slug(c.doll || c.title) + '.xml';
  } catch (e) { return ''; }
}

async function patchExists(name) {
  if (!name) return false;
  try {
    if (RT.HOST) return !!(await RT.HOST.PatchExists(name));
    const r = await fetch('/__patch-exists?name=' + encodeURIComponent(name), { cache: 'no-store' });
    return (await r.text()).trim() === 'yes';
  } catch (e) { return false; }
}

function checkCanvasPatch(c) {
  const name = patchNameFor(c);
  if (!name) return;
  if (c._patchOn !== undefined) return;
  c._patchOn = null;
  patchExists(name).then(ok => {
    c._patchOn = !!ok;
    try { if (activeCanvas() === c) updateHarBadge(c); } catch (e) { }
  }).catch(() => { c._patchOn = false; });
}

const BASE_CANVAS_FIELDS = [
  // bounds / outline 按画布有意不同，不参与基准告警
  { k: 'hairFitEnabled', sev: 'yellow' },
  { k: 'hairFitUseWhenOff', sev: 'yellow' },
  { k: 'hairFront', sev: 'yellow' },
  { k: 'showArmorCover', sev: 'yellow' },
  { k: 'hairPreviewLayer', sev: 'info' },
];

const BASE_PART_FIELDS = [
  { k: 'scale', sev: 'yellow' },
  { k: 'desat', sev: 'yellow' },
  { k: 'armor', sev: 'yellow' },
  { k: 'hitboxScale', sev: 'yellow' },
  { k: 'showArmorCover', sev: 'yellow' },
];

function baselineGroupOf(c) {
  return (c && (c.harHair || (c.race && c.race.hairAddon))) ? 'HAR' : 'nonHAR';
}

function baselineValueKey(v) {
  if (v === undefined) return '<missing>';
  try { return JSON.stringify(v); } catch (e) { return String(v); }
}

function majorityValue(list) {
  const cnt = new Map();
  list.forEach(v => {
    const k = baselineValueKey(v);
    if (!cnt.has(k)) cnt.set(k, { n: 0, v });
    cnt.get(k).n++;
  });
  let best = null;
  cnt.forEach(e => { if (!best || e.n > best.n) best = e; });
  if (!best) return null;
  return { v: best.v, ratio: best.n / list.length, n: best.n, total: list.length };
}

function computeBaseline() {
  const groups = { HAR: [], nonHAR: [] };
  (S.canvases || []).forEach(c => {
    if (!c || c.kind === 'default') return;   // 基准只统计种族画布，不用默认体型画布
    groups[baselineGroupOf(c)].push(c);
  });
  const out = { v: 3, at: Date.now(), groups: {} };
  Object.keys(groups).forEach(g => {
    const cs = groups[g];
    const canvas = {};
    if (cs.length >= 2) {
      BASE_CANVAS_FIELDS.forEach(f => {
        // t116：非 HAR 组的「发型重绘」逐种族取值（对应模组设置「非 HAR 发型按发色重绘」），不做一致性基准
        if (g === 'nonHAR' && f.k === 'hairFitEnabled') return;
        const m = majorityValue(cs.map(c => c[f.k]));
        if (m && m.ratio >= 0.8 && m.v !== undefined) canvas[f.k] = { v: m.v, ratio: m.ratio, n: m.n, total: m.total };
      });
    }
    const parts = {};
    if (cs.length >= 2) {
      const ids = new Set();
      cs.forEach(c => (c.parts || []).forEach(p => { if (p && p.id && !p.raceOff) ids.add(p.id); }));
      ids.forEach(id => {
        const withPart = cs.filter(c => (c.parts || []).some(p => p && p.id === id && !p.raceOff));
        if (withPart.length / cs.length < 0.8) return;
        const fields = {};
        BASE_PART_FIELDS.forEach(f => {
          const vals = withPart.map(c => {
            const p = (c.parts || []).find(x => x && x.id === id);
            return p ? p[f.k] : undefined;
          });
          const m = majorityValue(vals);
          if (m && m.ratio >= 0.8 && m.v !== undefined) fields[f.k] = { v: m.v, ratio: m.ratio, n: m.n, total: m.total };
        });
        // t115：左右眼睛的护甲图标基准固定为 false（不受多数票影响）
        try {
          const p0 = (withPart[0].parts || []).find(x => x && x.id === id);
          const nm0 = String((p0 && p0.name) || '');
          if (/眼|eye/i.test(nm0)) fields.armor = { v: false, ratio: 1, n: withPart.length, total: withPart.length };
        } catch (e) { }
        if (Object.keys(fields).length) parts[id] = fields;
      });
    }
    out.groups[g] = { canvas, parts, samples: cs.length };
  });
  return out;
}

export async function loadBaseline() {
  if ((S.canvases || []).length < 3) {
    setTimeout(() => { loadBaseline().then(() => { try { updateHarBadge(activeCanvas()); } catch (e) { } }); }, 900);
    return;
  }
  try {
    let txt = '';
    txt = (await canvasGet('_baseline.json')) || '';
    let b = null;
    try { b = txt && txt.trim() && txt.trim() !== '{}' ? JSON.parse(txt) : null; } catch (e) { b = null; }
    if (!b || b.v !== 3 || !b.groups) {
      b = computeBaseline();
      if ((S.canvases || []).length >= 3) await saveBaselineFile(b);
    }
    RT.BASELINE = b;
    try { renderCanvasList(); } catch (e) { }
  } catch (e) { RT.BASELINE = computeBaseline(); }
}

async function saveBaselineFile(b) {
  const txt = JSON.stringify(b);
  try {
    await canvasPut('_baseline.json', txt);
    return true;
  } catch (e) { return false; }
}

export function baselineDiffs(c) {
  if (!RT.BASELINE || !c) return [];
  const g = RT.BASELINE.groups[baselineGroupOf(c)];
  if (!g) return [];
  const out = [];
  const fmt = v => {
    if (v === undefined) return '（无）';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return s.length > 40 ? s.slice(0, 40) + '…' : s;
  };
  const groupName = baselineGroupOf(c);
  BASE_CANVAS_FIELDS.forEach(f => {
    if (groupName === 'nonHAR' && f.k === 'hairFitEnabled') return;   // t116：非 HAR 不比较「发型重绘」
    const b = g.canvas && g.canvas[f.k];
    if (!b) return;
    if (baselineValueKey(c[f.k]) !== baselineValueKey(b.v)) {
      out.push({ scope: '画布', field: f.k, cur: fmt(c[f.k]), base: fmt(b.v), sev: f.sev, ratio: b.ratio });
    }
  });
  (c.parts || []).forEach(p => {
    if (!p || !p.id || p.raceOff) return;
    const bf = g.parts && g.parts[p.id];
    if (!bf) return;
    BASE_PART_FIELDS.forEach(f => {
      const b = bf[f.k];
      if (!b) return;
      if (baselineValueKey(p[f.k]) !== baselineValueKey(b.v)) {
        out.push({ scope: p.name || p.id, field: f.k, cur: fmt(p[f.k]), base: fmt(b.v), sev: f.sev, ratio: b.ratio });
      }
    });
  });
  return out;
}

async function refreshBaselineNow(silent) {
  const b = computeBaseline();
  RT.BASELINE = b;
  const ok = await saveBaselineFile(b);
  if (!silent) toast(ok ? '基准参数已重新统计' : '基准参数保存失败', !ok);
  return ok;
}

export function noteCanvasSaved() {
  try {
    S.baselineSaves = (Number(S.baselineSaves) || 0) + 1;
    if (S.baselineSaves >= 10) {
      S.baselineSaves = 0;
      refreshBaselineNow(true).then(() => { try { updateHarBadge(activeCanvas()); } catch (e) { } });
    }
  } catch (e) { }
}

export function canvasHealth(c) {
  const items = [];
  if (c) { try { migrateGlowVariantPathsSync(c); } catch (e) { } }
  try {
    const st = hairWarnInfo(c);
    if (st) {
      items.push({
        key: 'hair', name: '发型参数', ok: !st.warn, fix: st.warn,
        detail: st.warn ? ('还缺：' + st.missing.join('、')) : '已配好，可导出',
      });
    }
    const grayMiss = [], grayWrong = [];
    (c.parts || []).forEach(p => {
      if (!p || p.raceOff || !p.desat || p.vis === false || !p.img) return;
      if (!RT.DISK_TEX_KEYS) return;   // 磁盘清单未加载时不误报
      if (p.grayImg && p.grayImg.indexOf('Custom/NHTCD_Gray/') !== 0) { grayWrong.push(p.grayImg); return; }
      const expected = grayArtKey(c, p);
      const gk = p.grayImg || expected;
      if (!RT.DISK_TEX_KEYS.has(gk)) grayMiss.push(gk);
    });
    if (grayMiss.length) items.push({ key: 'gray', name: '灰度图', ok: false, fix: true, detail: grayMiss.length + ' 个部位的灰度图不在磁盘' });
    if (grayWrong.length) items.push({ key: 'gray-path', name: '灰度路径', ok: false, fix: true, detail: grayWrong.length + ' 张灰度图不在 NHTCD_Gray' });
    // t115：蒙版（遮罩）自检 —— 文件是否落盘、命名是否符合「贴图名_m」
    const maskMiss = [], maskName = [];
    const scanMask = (p) => {
      if (!p || !p.mask) return;
      if (RT.DISK_TEX_KEYS && !RT.DISK_TEX_KEYS.has(p.mask)) maskMiss.push(p.mask);
      if (p.img && p.mask !== expectedMaskKeyFor(p.img)) maskName.push(p.mask);
    };
    (c.parts || []).concat(c.detached || []).forEach(scanMask);
    (c.colorVariants || []).forEach(v => variantExtraParts(v).forEach(scanMask));
    if (maskMiss.length) items.push({ key: 'mask', name: '蒙版文件', ok: false, fix: false, detail: maskMiss.length + ' 个部位的蒙版不在磁盘（重新导入）' });
    if (maskName.length) items.push({ key: 'mask-name', name: '蒙版命名', ok: false, fix: false, detail: maskName.length + ' 个蒙版不是「贴图名_m」，游戏可能找不到' });
    if (RT.DISK_TEX_KEYS) {
      const miss = new Set();
      const scan = (p) => {
        if (!p || p.raceOff) return;
        if (p.img && /^Custom\//.test(p.img) && !RT.DISK_TEX_KEYS.has(p.img)) miss.add(p.img);
        if (p.grayImg && !RT.DISK_TEX_KEYS.has(p.grayImg)) miss.add(p.grayImg);
      };
      (c.parts || []).concat(c.detached || []).forEach(scan);
      // t52：异种专属部位的贴图也要算进来
      (c.colorVariants || []).forEach(v => variantExtraParts(v).forEach(scan));
      if (miss.size) items.push({ key: 'tex', name: '贴图文件', ok: false, fix: true, detail: miss.size + ' 张引用的贴图不在磁盘' });
    }
    // 异种贴图 / 灰度图：检查是否在磁盘，以及是否在对应的 Custom/<种族>/<异种>/ 目录
    if (RT.DISK_TEX_KEYS && Array.isArray(c.colorVariants) && c.colorVariants.length) {
      const missImg = new Set(), missGray = new Set(), wrongImg = new Set(), wrongGray = new Set();
      const desatOn = (c.parts || []).some(p => p && p.desat && !p.raceOff);
      c.colorVariants.forEach(v => {
        if (!v) return;
        const raceDir = variantTextureFolder(c);
        const varDir = variantNameFolder(v);
        const imgPrefix = 'Custom/' + raceDir + '/' + varDir + '/';
        const grayPrefix = 'Custom/NHTCD_Gray/' + customCatFor(c) + '/' + varDir + '/';
        Object.keys(v.parts || {}).concat(Object.keys(v.extraParts || {})).forEach(uid => {
          const r = variantPartRec(v, uid) || variantExtraRec(v, uid) || {};
          if (r.img && /^Custom\//.test(r.img)) {
            if (!RT.DISK_TEX_KEYS.has(r.img)) missImg.add(r.img);
            else if (r.img.indexOf(imgPrefix) !== 0) wrongImg.add(r.img);
          }
          if (desatOn && r.gray && /^Custom\//.test(r.gray)) {
            if (!RT.DISK_TEX_KEYS.has(r.gray)) missGray.add(r.gray);
            else if (r.gray.indexOf(grayPrefix) !== 0) wrongGray.add(r.gray);
          }
        });
      });
      if (missImg.size) items.push({ key: 'variant-tex', name: '异种贴图', ok: false, fix: true, detail: missImg.size + ' 张不在磁盘' });
      if (missGray.size) items.push({ key: 'variant-gray', name: '异种灰度', ok: false, fix: true, detail: missGray.size + ' 张不在磁盘' });
      if (wrongImg.size) items.push({ key: 'variant-path', name: '异种路径', ok: false, fix: true, detail: wrongImg.size + ' 张图片不在对应异种文件夹' });
      if (wrongGray.size) items.push({ key: 'variant-path-gray', name: '异种灰度路径', ok: false, fix: true, detail: wrongGray.size + ' 张灰度不在 NHTCD_Gray 对应目录' });
    }
    // t55-B1：异种专属部位必须写游戏里真实存在的 BodyPartDef defName，否则导出后游戏侧匹配不到
    {
      const badNames = [];
      const poolOk = partDefNamePool(c);
      (c.colorVariants || []).forEach(v => {
        if (!v) return;
        Object.keys(v.extraParts || {}).forEach(uid => {
          const r = variantExtraPart(v, uid);
          if (!r || !r.img || r.isNewDecor) return;
          // t58：<part> 必须是模组自带部位的 defName；显示名不参与校验
          const nm = variantExtraDefName(r);
          if (!nm || !poolOk.has(nm)) badNames.push(String(v.label || v.id || '异种') + ' · ' + (nm || '(空)'));
        });
      });
      if (badNames.length) {
        items.push({
          key: 'variant-name', name: '异种部位名', ok: false, fix: false,
          detail: badNames.length + ' 个异种专属部位没有选中模组自带的部位（如 ' + badNames[0] + '），这些行不会被导出',
        });
      }
    }
    // 部位颜色 / 置顶联动：在气泡里显示当前开关状态与提示
    {
      const desatOn = (c.parts || []).filter(p => p && p.desat && p.img && !p.raceOff).length;
      const linkOn = (c.parts || []).filter(p => p && p.linkTop && p.img && !p.raceOff).length;
      if (c.race || c.kind === 'race') {
        items.push({ key: 'desat-switch', name: '部位颜色', ok: true,
          detail: desatOn ? ('已开启 ' + desatOn + ' 个部位的灰度切换') : '未开启（不检测灰度图）' });
      }
      items.push({ key: 'linktop-switch', name: '置顶联动', ok: true,
        detail: linkOn ? ('已开启 ' + linkOn + ' 个部位的置顶联动') : '未开启' });
      items.push({ key: 'haircolormode', name: '发型色彩模式', ok: true,
        detail: hairColorModeOn(c) ? '已开启（默认开色彩，发型单独关色）' : '未开启' });
    }
    {
      const sets = hairSetsOf(c);
      const layers = sets.reduce((n, s2) => n + ((s2.layers || []).filter(l => l && l.p).length), 0);
      if (sets.length) {
        const dirty = canvasDirty(c);
        items.push({ key: 'hairsets', name: '发型组合', ok: !dirty, fix: false,
          detail: sets.length + ' 张卡 · ' + layers + ' 层' + (dirty ? ' · 画布有改动未注入' : ' · 已同步') });
      }
    }
    {
      const adj = (c.parts || []).filter(p => p && isPartPanelAdjustable(p));
      if (adj.length) {
        const dirty = canvasDirty(c);
        items.push({ key: 'paneladjust', name: '面板可控', ok: !dirty, fix: false,
          detail: adj.length + ' 个部位已加入面板' + (dirty ? ' · 有改动未注入' : ' · 已同步') });
      }
    }
    /* t154：发型识别自检 —— 防止 bodyAddon 头发再次被当成 HAIR，或预览图不在素材库 */
    if (c.kind === 'race') {
      const hh = harHairOf(c);
      const addonHint = !!(c.race && c.race.hairAddon) || !!(c.harHair && c.harHair.addon);
      if (addonHint && !hh) {
        items.push({ key: 'harhair', name: '发型识别', ok: false, fix: false,
          detail: '标为 bodyAddon 头发，但 harHair 为空（可能是旧缓存），请在发型页重新识别或手动设置。' });
      } else if (hh && !(c.race && c.race.hairAddon)) {
        items.push({ key: 'harhair', name: '发型识别', ok: false, fix: false,
          detail: '检测到 bodyAddon 头发，但画布仍按原版 HAIR 记录，建议重新导入/标记。' });
      }
    }
    const raceOffParts = (c.parts || []).filter(p => p && p.raceOff);
    if (raceOffParts.length) {
      items.push({ key: 'raceparts', name: '种族部位', ok: true, fix: false,
        detail: raceOffParts.length + ' 个部位种族 BodyDef 没有，已自动关闭' });
    }
    const bd = baselineDiffs(c);
    if (bd.length) items.push({ key: 'baseline', name: '基准参数', ok: false, rows: bd, detail: bd.length + ' 个参数与多数画布不同' });
    if (c.kind === 'race' && c.race) {
      const raceKeyOf = x => String((x && x.race && (x.race.defName || x.race.name || x.race.xenotype)) || (x && x.xenotype && x.xenotype !== '*' ? x.xenotype : '') || '').trim();
      const rt = raceKeyOf(c);
      const sibs = rt ? (S.canvases || []).filter(x => x !== c && x.kind === 'race' && x.race && raceKeyOf(x) === rt) : [];
      const dup = (S.canvases || []).find(x => x !== c && x.doll === c.doll);
      const isVanillaBt = /^(male|female|thin|fat|hulk|child|baby|kid)$/i.test(String(c.bodytype || '').trim());
      if (dup) {
        items.push({ key: 'form', name: '形态', ok: false, fix: false, detail: 'Doll 名重复：' + c.doll });
      } else if ((!c.bodytype || c.bodytype === '*') && sibs.some(x => x.bodytype && x.bodytype !== '*')) {
        items.push({ key: 'form', name: '形态', ok: false, fix: false, detail: '同种族已有指定形态，本画布仍是 *' });
      } else if (c.form && (!c.bodytype || c.bodytype === '*')) {
        items.push({ key: 'form', name: '形态', ok: false, fix: false, detail: '形态缺少 BodyType' });
      } else if (!isVanillaBt && Array.isArray(c.race.bodyTypes) && c.race.bodyTypes.length && c.bodytype && c.bodytype !== '*' && !c.race.bodyTypes.some(bt => bt.defName === c.bodytype)) {
        items.push({ key: 'form', name: '形态', ok: false, fix: false, detail: 'BodyType 不在种族列表：' + c.bodytype });
      }
    }
    if (c.kind === 'race') {
      const pn = patchNameFor(c);
      const dirty = !!(c.savedSig && canvasSig(c) !== c.savedSig);
      if (c._patchOn === null || c._patchOn === undefined) {
        items.push({ key: 'inject', name: '注入状态', ok: true, detail: '检测中…' });
      } else if (!c._patchOn) {
        items.push({ key: 'inject', name: '注入状态', ok: false, fix: true, detail: 'Patches 里还没有 ' + pn });
      } else if (dirty) {
        items.push({ key: 'inject', name: '注入状态', ok: false, fix: true, detail: '已注入，但画布有改动未再注入' });
      } else {
        items.push({ key: 'inject', name: '注入状态', ok: true, detail: '已注入 ' + pn });
      }
    }
  } catch (e) { }
  return items;
}

const HEALTH_NAMES = {
  '发型参数': 'Hair params', '灰度图': 'Grayscale', '灰度路径': 'Gray path', '贴图文件': 'Textures',
  '异种贴图': 'Xenotype textures', '异种灰度': 'Xenotype grayscale', '异种路径': 'Xenotype path',
  '异种灰度路径': 'Xenotype grayscale path', '部位颜色': 'Part color', '置顶联动': 'On-top link',
  '种族部位': 'Race parts', '基准参数': 'Baseline', '形态': 'Form', '注入状态': 'Injection'
};

function healthDetailEn(it) {
  const d = String((it && it.detail) || '');
  let m;
  if ((m = d.match(/^还缺：(.*)$/))) return 'Missing: ' + m[1];
  const table = {
    '已配好，可导出': 'Ready to export',
    '未开启（不检测灰度图）': 'Off (grayscale not checked)',
    '未开启': 'Off',
    '检测中…': 'Checking…',
    '已注入，但画布有改动未再注入': 'Injected, but the canvas changed since'
  };
  if (table[d]) return table[d];
  const pats = [
    [/^(\d+) 个部位的灰度图不在磁盘$/, '$1 part grayscale images not on disk'],
    [/^(\d+) 张灰度图不在 NHTCD_Gray$/, '$1 grayscale images not under NHTCD_Gray'],
    [/^(\d+) 张引用的贴图不在磁盘$/, '$1 referenced textures not on disk'],
    [/^(\d+) 张不在磁盘$/, '$1 not on disk'],
    [/^(\d+) 张图片不在对应异种文件夹$/, '$1 images not in the xenotype folder'],
    [/^(\d+) 张灰度不在 NHTCD_Gray 对应目录$/, '$1 grayscale images not in the matching NHTCD_Gray folder'],
    [/^已开启 (\d+) 个部位的灰度切换$/, 'Grayscale on for $1 parts'],
    [/^已开启 (\d+) 个部位的置顶联动$/, 'On-top link on for $1 parts'],
    [/^(\d+) 个部位种族 BodyDef 没有，已自动关闭$/, '$1 parts missing from the race BodyDef; disabled'],
    [/^(\d+) 个参数与多数画布不同$/, '$1 parameters differ from most canvases'],
    [/^Doll 名重复：(.*)$/, 'Duplicate Doll name: $1'],
    [/^同种族已有指定形态，本画布仍是 \*$/, 'The race already has a form; this canvas is still *'],
    [/^形态缺少 BodyType$/, 'Form is missing BodyType'],
    [/^BodyType 不在种族列表：(.*)$/, 'BodyType not in race list: $1'],
    [/^Patches 里还没有 (.*)$/, 'Not in Patches yet: $1'],
    [/^已注入 (.*)$/, 'Injected $1']
  ];
  for (const [re, rep] of pats) if (re.test(d)) return d.replace(re, rep);
  return d;
}

function healthBubbleHTML(c) {
  checkCanvasPatch(c);
  const items = canvasHealth(c);
  const bad = items.filter(x => !x.ok).length;
  const en = RT.LANG === 'en';
  const fixLabel = {
    hair: en ? 'Go to Hair' : '去发型页',
    gray: en ? 'Generate grayscale' : '生成并写入灰图',
    'gray-path': en ? 'Generate grayscale' : '生成并写入灰图',
    'variant-tex': en ? 'Migrate grayscale' : '迁移并写入灰度',
    'variant-gray': en ? 'Migrate grayscale' : '迁移并写入灰度',
    'variant-path': en ? 'Migrate grayscale' : '迁移并写入灰度',
    'variant-path-gray': en ? 'Migrate grayscale' : '迁移并写入灰度',
    tex: en ? 'Sync assets' : '同步素材',
    inject: en ? 'Inject now' : '立即注入'
  };
  const fixBtn = (x) => {
    if (x.ok || !x.fix) return '';
    let act = '';
    if (x.key === 'hair') act = 'health-hair';
    else if (x.key === 'gray' || x.key === 'gray-path') act = 'health-gray';
    else if (x.key === 'variant-tex' || x.key === 'variant-gray' || x.key === 'variant-path' || x.key === 'variant-path-gray') act = 'health-variant-gray';
    else if (x.key === 'tex') act = 'health-sync';
    else if (x.key === 'inject') act = 'health-inject';
    if (!act) return '';
    return `<button class="linkbtn hhealth__fix" data-act="${act}">${fixLabel[x.key] || (en ? 'Fix' : '处理')}</button>`;
  };
  const subRows = (x) => {
    if (!x.rows || !x.rows.length) return '';
    const shown = x.rows.slice(0, 6);
    return shown.map(d => `<div class="hhealth__sub is-${esc(d.sev || 'info')}">
        <span class="hhealth__where">${esc(d.scope)} · ${esc(d.field)}</span>
        <span class="hhealth__cur">${en ? 'Current' : '当前'} ${esc(d.cur)}</span>
        <span class="hhealth__base">${en ? 'Base' : '基准'} ${esc(d.base)}</span>
      </div>`).join('') + (x.rows.length > shown.length ? `<div class="hhealth__more">${en ? `…${x.rows.length - shown.length} more` : `…还有 ${x.rows.length - shown.length} 项`}</div>` : '');
  };
  const rows = items.length
    ? items.map(x => `<div class="hhealth__row${x.ok ? '' : ' is-bad'}"><i>${x.ok ? '✓' : '!'}</i><b>${esc(en ? (HEALTH_NAMES[x.name] || x.name) : x.name)}</b><span>${esc(en ? healthDetailEn(x) : x.detail)}</span>${fixBtn(x)}</div>${subRows(x)}`).join('')
    : `<div class="hhealth__row"><i>✓</i><b>${en ? 'Canvas OK' : '画布正常'}</b><span>${en ? 'No problems detected' : '没有检测到问题'}</span></div>`;
  return `<div class="harwarn__h${bad ? '' : ' harwarn__h--ok'}">${bad ? (en ? ('⚠ Canvas check: ' + bad + ' pending') : ('⚠ 画布检查：' + bad + ' 项待处理')) : (en ? '✓ Canvas check OK' : '✓ 画布正常')}</div>
    <div class="harwarn__b">${rows}</div>`;
}

export function hairStatusHTML(c) {
  try {
    const st = hairWarnInfo(c);
    if (!st) return '';
    const rows = [];
    if (st.hh) {
      const names = (st.hh.samples && st.hh.samples.length) ? st.hh.samples.join(' / ') : '（未命名）';
      rows.push(`<p class="mini-note">HAR 附加件发型：<b>${esc(st.hh.mod || '')}</b> 共 ${st.hh.count} 张${st.hh.back ? `（含 ${st.hh.back} 张后层）` : ''}，例如 ${esc(names)}。</p>`);
    }
    if (st.redraw) rows.push('<p class="mini-note">当前开启了「发型重绘」，会在 NHT 绘制后再补画一遍。</p>');
    rows.push(`<p class="mini-note">头发层级 = <b>${st.hl}</b>；图层更大的部位会盖在头发上。</p>`);
    if (st.missing.length) rows.push(`<p class="mini-note" style="color:#e3b558">还缺：${esc(st.missing.join('、'))}</p>`);
    else rows.push('<p class="mini-note" style="color:#86c98a">发型参数完整 ✓</p>');
    return `<div class="sec"><div class="sec__h"><b>发型状态 HAIR STATUS</b></div>${rows.join('')}</div>`;
  } catch (e) { return ''; }
}

/* 画布异种预览：圆形彩色图标，颜色取该异种第一张部位贴图的平均色 */
const VSWATCH = new Map();

const VSWATCH_LOADING = new Set();

function variantFallbackSwatch(seed) {
  const s = String(seed || 'x');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(h) % 360} 58% 56%)`;
}

function variantSwatchColor(v) {
  if (!v) return '#6b7378';
  const id = v.id || v.label || 'x';
  if (VSWATCH.has(id)) return VSWATCH.get(id);
  const rec = Object.assign({}, v.parts || {}, v.extraParts || {});
  const recFirst = Object.keys(rec).map(k => rec[k]).find(r => r && r.img);
  const fb = variantFallbackSwatch(id);
  if (recFirst && !VSWATCH_LOADING.has(id)) {
    VSWATCH_LOADING.add(id);
    try {
      const im = new Image();
      im.onload = () => {
        try {
          const s = 24, cv = document.createElement('canvas');
          cv.width = s; cv.height = s;
          const g = cv.getContext('2d');
          g.drawImage(im, 0, 0, s, s);
          const d = g.getImageData(0, 0, s, s).data;
          let r = 0, gg = 0, b = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 32) continue;
            r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
          }
          if (n) {
            VSWATCH.set(id, `rgb(${Math.round(r / n)},${Math.round(gg / n)},${Math.round(b / n)})`);
            updateVariantDock(activeCanvas());
          }
        } catch (e) { }
      };
      im.src = imgURL(rec.img);
    } catch (e) { }
  }
  return fb;
}

export function updateVariantDock(c) {
  const stage = document.getElementById('stage');
  if (!stage) return;
  let el = document.getElementById('variantDock');
  if (!el) {
    el = document.createElement('div');
    el.id = 'variantDock';
    el.className = 'vdock';
    stage.appendChild(el);
  }
  const vs = (c && Array.isArray(c.colorVariants)) ? c.colorVariants.filter(Boolean) : [];
  if (!c || !vs.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const cur = variantState(c);
  const closed = !!S.ui.variantDockClosed;
  el.classList.toggle('is-closed', closed);
  const base = `<button class="vdock__dot vdock__dot--base${!cur ? ' is-on' : ''}" data-act="variant-base" title="基础贴图" data-lb="基础"></button>`;
  const dots = vs.map(v => {
    const on = !!(cur && cur.id === v.id);
    const col = variantSwatchColor(v);
    return `<button class="vdock__dot${on ? ' is-on' : ''}" data-act="variant-select" data-id="${esc(v.id)}" style="--dot:${col}" data-lb="${esc(v.label || v.id)}" title="${esc(v.label || v.id)}"></button>`;
  }).join('');
  const fold = `<button class="vdock__fold" data-act="variant-dock-toggle" title="${closed ? '展开' : '折叠'}">${closed ? '▾' : '▴'}</button>`;
  el.innerHTML = fold + base + dots;
}

export function updateHarBadge(c) {
  const badge = document.getElementById('harBadge');
  const bubble = document.getElementById('harBubble');
  if (!badge || !bubble) return;
  const stageEl = document.getElementById('stage');
  if (stageEl) {
    if (badge.parentElement !== stageEl) stageEl.appendChild(badge);
    if (bubble.parentElement !== stageEl) stageEl.appendChild(bubble);
  }
  if (!c) { badge.hidden = true; bubble.hidden = true; return; }
  const items = canvasHealth(c);
  const bad = items.filter(x => !x.ok).length;
  badge.hidden = false;
  badge.classList.toggle('is-warn', bad > 0);
  badge.classList.toggle('is-ok', bad === 0);
  badge.title = bad ? (RT.LANG === 'en' ? ('Canvas check: ' + bad + ' pending') : ('画布检查：' + bad + ' 项待处理')) : (RT.LANG === 'en' ? 'Canvas check: OK' : '画布检查：正常');
  bubble.classList.toggle('is-warn', bad > 0);
  bubble.innerHTML = healthBubbleHTML(c);
  bubble.hidden = !c.harBubbleOpen;
  badge.classList.toggle('is-open', !!c.harBubbleOpen);
  // 徽章状态变化时，同步刷新左侧画布小卡片右上角的小提示
  try { updateCanvasCardWarn(c); } catch (e) { }
}

/* 把画布内徽章的检查结果实时同步到画布列表小卡片的右上角提示 */
function updateCanvasCardWarn(c) {
  if (!c) return;
  let card = null;
  const cards = document.querySelectorAll('#canvasList .cv[data-act="canvas"]');
  for (const el of cards) {
    if (el.dataset && el.dataset.id === c.id) { card = el; break; }
  }
  if (!card) return;
  let wl = '';
  try { wl = canvasWarnLevel(c); } catch (e) { }
  let hint = card.querySelector('.cv__warn');
  if (!wl) { if (hint) hint.remove(); return; }
  if (!hint) {
    hint = document.createElement('span');
    card.insertBefore(hint, card.firstChild);
  }
  hint.className = 'cv__warn cv__warn--' + wl;
  hint.title = '有需要检查的项目';
}

export function toggleHarBubble() {
  const c = activeCanvas();
  if (!c) return;
  c.harBubbleOpen = !c.harBubbleOpen;
  updateHarBadge(c);
}
