/* ==========================================================================
   core/geometry.js
   ========================================================================== */

import { partDisplayName } from './i18n.js';
import { EXT, S } from './state.js';
import { ALPHA_BOX, alphaBoxAsync, imgDim } from './texture-cache.js';
import { clamp, round } from './utils.js';
import { toast } from '../ui/modal-toast.js';
import { renderOverlay, renderStage } from '../ui/stage.js';

/* ---------- geometry ---------- */
function quadOf(p, withHb) {
  const [w0, h0] = imgDim(p.img);
  const fx = withHb ? p.hb[0] : 1, fy = withHb ? p.hb[1] : 1;
  const w = w0 * p.sx * fx, h = h0 * p.sy * fy;
  const r = (p.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return pts.map(([x, y]) => [p.x + x * c - y * s, p.y + x * s + y * c]);
}

/* ---- 命中框：hb 是导出用的比例，hbox 是可以自由拖的框（画布单位） ---- */
export function hitBox(p) {
  if (!p) return { dx: 0, dy: 0, w: 10, h: 10 };
  if (p.hbox && p.hbox.w > 0 && p.hbox.h > 0) {
    // 编辑器按可见框的真实中心显示；游戏 Defs 只能写居中的 hitboxScale
  return { dx: Number(p.hbox.dx) || 0, dy: Number(p.hbox.dy) || 0, w: p.hbox.w, h: p.hbox.h };
  }
  const [w0, h0] = imgDim(p.img);
  return {
    dx: 0, dy: 0,
    w: Math.max(1, w0 * p.sx * (p.hb ? p.hb[0] : 1)),
    h: Math.max(1, h0 * p.sy * (p.hb ? p.hb[1] : 1)),
  };
}

export function hitQuad(p) {
  const b = hitBox(p);
  const r = (p.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const x0 = b.dx - b.w / 2, x1 = b.dx + b.w / 2, y0 = b.dy - b.h / 2, y1 = b.dy + b.h / 2;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [p.x + x * c - y * s, p.y + x * s + y * c]);
}

/* 只看「肉眼看得到的像素」的框：画选框/手柄用它，导出的判定框不受影响 */

/* ---------------- 可见像素框（裁剪透明边）---------------- */
const VISBOX_PENDING = new Set();

const VISBOX_TRIES = new Map();

export function scheduleAlphaBox(path, force) {
  if (!path) return Promise.resolve(null);
  if (VISBOX_PENDING.has(path)) return Promise.resolve(ALPHA_BOX.get(path) || null);
  const tries = VISBOX_TRIES.get(path) || 0;
  if (!force && tries >= 6) return;
  VISBOX_PENDING.add(path);
  const prevBox = ALPHA_BOX.get(path);
  if (force) ALPHA_BOX.delete(path);
  return Promise.resolve(alphaBoxAsync(path)).then(b => {
    VISBOX_PENDING.delete(path);
    if (!(b && b.ok && b.w > 1 && b.h > 1)) {
      // 这次没算出来（图还没准备好）：保留原来那份，别把好数据覆盖成整图
      if (prevBox && prevBox.ok) ALPHA_BOX.set(path, prevBox);
    }
    if (b && b.ok && b.w > 1 && b.h > 1) {
      VISBOX_TRIES.delete(path);
      try { renderStage(); renderOverlay(); } catch (e) { }
    } else if (tries + 1 < 6) {
      VISBOX_TRIES.set(path, tries + 1);
      setTimeout(() => { try { renderStage(); renderOverlay(); } catch (e) { } }, 700);
    }
    return b || null;
  }).catch(() => { VISBOX_PENDING.delete(path); VISBOX_TRIES.set(path, tries + 1); return null; });
}

/* 手动重算：部位属性里的按钮 */
export async function recalcVisBox(p) {
  if (!p || !p.img) { toast('这个部位没有贴图', true); return; }
  const path = p.img;
  const [iw, ih] = imgDim(path);
  let box = null;
  for (let i = 0; i < 4; i++) {
    box = await scheduleAlphaBox(path, i === 0);
    if (box && box.ok && box.w > 1 && box.h > 1) break;
    await new Promise(r => setTimeout(r, 350));   // 贴图可能还没解码完
  }
  if (box && box.ok && box.w > 1 && box.h > 1) {
    const tiny = box.w >= iw - 1 && box.h >= ih - 1;
    renderStage(); renderOverlay();
    toast(tiny
      ? `这张贴图几乎没有透明边（${iw}×${ih}）`
      : `可见区 ${Math.round(box.w)}×${Math.round(box.h)} / ${iw}×${ih}，选框已贴合`);
  } else {
    toast(`读不到透明信息（${imgDim(path).join('×')}）：浏览器在 file:// 下禁止读取图片像素。 办法：跑一次 tools/precompute_ab.py（把可见区写进素材清单），或用本地 http 打开页面`, true);
  }
}

export function visBox(p) {
  if (!p) return { dx: 0, dy: 0, w: 10, h: 10 };
  const [iw, ih] = imgDim(p.img);
  const e = EXT.get(p.img);
  const ab = e && e.ab;
  let box = null;
  if (ab && ab[2] > 1 && ab[3] > 1) box = { x0: ab[0], y0: ab[1], w: ab[2], h: ab[3] };
  else {
    const c = ALPHA_BOX.get(p.img);
    if (c && c.ok && c.w > 1 && c.h > 1) box = { x0: c.x0, y0: c.y0, w: c.w, h: c.h };
  }
  if (!box) {
    scheduleAlphaBox(p.img);            // 后台算，算完自动重画一次
    // 没有 alpha 数据时用图像框（会随 sx/sy 缩放），不能拿固定的 hbox 当视觉框
    return { dx: 0, dy: 0, w: Math.max(1, iw * p.sx), h: Math.max(1, ih * p.sy) };
  }
  const sx = p.sx, sy = p.sy;
  // 可见区域中心相对图片中心的偏移（图片是围绕 p.x/p.y 居中的）
  let cxo = (box.x0 + box.w / 2 - iw / 2) * sx;
  const cyo = (box.y0 + box.h / 2 - ih / 2) * sy;
  if (p.flip) cxo = -cxo;          // 图片被 scaleX(-1) 镜像，可见区也跟着翻
  return { dx: cxo, dy: cyo, w: Math.max(1, box.w * sx), h: Math.max(1, box.h * sy) };
}

export function visQuad(p) {
  const b = visBox(p);
  const r = (p.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const x0 = b.dx - b.w / 2, x1 = b.dx + b.w / 2, y0 = b.dy - b.h / 2, y1 = b.dy + b.h / 2;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [p.x + x * c - y * s, p.y + x * s + y * c]);
}

/* pointer (canvas coords) -> the part's local, unrotated frame */
export function toPartLocal(p, x, y) {
  const r = -(p.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = x - p.x, dy = y - p.y;
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/* ---------------- t119：眼睛的命中框 ----------------
   左眼/右眼的贴图是「整只眼睛」的图，但游戏里眼睛很小；用「可见框」当点击区会顺手把
   眼周一大片也变成判定区（点脸就会弹部位设置）。这里按固定像素给眼睛一个标准框，
   世界坐标同 p.x/p.y（dx=dy=0），尺寸 = 22px × |sx| / |sy|。 */
const EYE_HB_PX = 22;

// t121：用户 2026-11-12 决定「不需要改眼睛点击区」，这里留开关但默认关闭。
// 想启用时把这里改成 true，重新构建部署即可恢复整套逻辑（导入/导出/首次渲染都会收窄）。
export const EYE_HB_ENABLED = false;

export function isEyePart(p) {
  if (!p) return false;
  return /眼|eye/i.test(String(p.name || '') + ' ' + String(p.id || ''));
}

function eyeHboxOf(p) {
  const [w0, h0] = imgDim(p && p.img);
  const aw = Math.max(1, Number(w0) * Math.abs(Number(p.sx) || 1));
  const ah = Math.max(1, Number(h0) * Math.abs(Number(p.sy) || 1));
  return {
    dx: 0, dy: 0,
    w: round(Math.min(EYE_HB_PX, aw), 1),
    h: round(Math.min(EYE_HB_PX, ah), 1),
  };
}

export function applyEyeHitbox(p, force) {
  if (!EYE_HB_ENABLED) return false;
  if (!isEyePart(p) || !p.img || p.hbBig) return false;
  const [dw, dh] = imgDim(p.img);
  // t119：贴图还没解码/尺寸未知时不要拿 1px 去覆盖（否则眼睛框会被写成 1×1）
  if (!(Number(dw) > 2) || !(Number(dh) > 2)) return false;
  const want = eyeHboxOf(p);
  const cur = p.hbox;
  const same = cur && !force
    && Math.abs(Number(cur.w) - want.w) < 0.05 && Math.abs(Number(cur.h) - want.h) < 0.05
    && Math.abs(Number(cur.dx) || 0) < 0.05 && Math.abs(Number(cur.dy) || 0) < 0.05;
  if (same) return false;
  p.hbox = want;
  delete p.hbBad;
  syncHbFromBox(p);
  return true;
}

/* keep the exported hitboxScale in sync with the free rect */
export function syncHbFromBox(p) {
  if (!p || !p.hbox) return;
  const [w0, h0] = imgDim(p.img);
  // t30：空贴图（w0/h0≤0）不能再用 0.01 兜底——那会让 hb 每重算一次就 ×100（Empty_4 被炸到 4.65e26）。
  const aw = Number(w0) * Number(p.sx || 0), ah = Number(h0) * Number(p.sy || 0);
  if (!(aw > 0) || !(ah > 0)) return;
  const bw = Number(p.hbox.w), bh = Number(p.hbox.h);
  // t30：上限与导出守卫同口径（1.5；显式 hbBig 的部位放宽到 6）。超限只打 hbBad 标记，
  // 不在这里静默改历史值——批量修复在 repairBadHitboxes，单个修复用「可见框→命中框」。
  const cap = p.hbBig ? 6 : 1.5;
  p.hb = [
    clamp(round((Number.isFinite(bw) ? bw : aw) / aw, 3), 0.02, cap),
    clamp(round((Number.isFinite(bh) ? bh : ah) / ah, 3), 0.02, cap),
  ];
  if (!p.hbBig && (bw > aw * 1.5 + 2 || bh > ah * 1.5 + 2)) p.hbBad = 'oversize';
}

/* 命中框兜底：太小的自动放大到“最小可用尺寸”，并保证不跑到贴图外面 */
const HB_MIN_PX = 28;

export function ensureHitbox(p) {
  if (!p || !p.img) return false;
  const [w0, h0] = imgDim(p.img);
  const artW = Math.max(1, w0 * Math.abs(p.sx || 1));
  const artH = Math.max(1, h0 * Math.abs(p.sy || 1));
  let changed = false;
  // t119：眼睛不参与「最小 28px / 可见框」那套兜底，统一按 EYE_HB_PX 的标准框
  if (EYE_HB_ENABLED && isEyePart(p)) {
    const eyeChanged = applyEyeHitbox(p);
    if (!eyeChanged && p.hbox && !p.hbBig) {
      // 历史数据里过大的眼睛框（例如整张脸的可见框）也一并收紧
      const want = eyeHboxOf(p);
      if (Number(p.hbox.w) > want.w + 1 || Number(p.hbox.h) > want.h + 1) {
        if (applyEyeHitbox(p, true)) changed = true;
      }
    } else if (eyeChanged) changed = true;
    return changed;
  }
  if (p.hbox) {
    const minW = Math.min(HB_MIN_PX, artW), minH = Math.min(HB_MIN_PX, artH);
    if (p.hbox.w < minW || p.hbox.h < minH) {
      p.hbox.w = Math.max(p.hbox.w, minW);
      p.hbox.h = Math.max(p.hbox.h, minH);
      changed = true;
    }
    // 中心别偏出贴图范围（允许少量溢出）
    const limX = artW / 2, limY = artH / 2;
    const nx = clamp(p.hbox.dx, -limX, limX), ny = clamp(p.hbox.dy, -limY, limY);
    if (nx !== p.hbox.dx || ny !== p.hbox.dy) { p.hbox.dx = nx; p.hbox.dy = ny; changed = true; }
  } else {
    // 没有自定义框：hb 归一化后太小也放大
    const hbW = (p.hb && p.hb[0]) || 1, hbH = (p.hb && p.hb[1]) || 1;
    const minW = Math.min(1, HB_MIN_PX / artW), minH = Math.min(1, HB_MIN_PX / artH);
    if (hbW < minW || hbH < minH) {
      p.hb = [Math.max(hbW, minW), Math.max(hbH, minH)];
      changed = true;
    }
  }
  if (changed) syncHbFromBox(p);
  // t30：补上限校验（原来只有下限）。这里只打标记、不改值，交给加载时的修复或「设为可见框」处理。
  if (p.hbox) {
    const why = p.hbBad ? null : hitboxBadReason(p);
    if (why) p.hbBad = why;
  }
  return changed;
}

/* ---------------- t30：命中框上下限守卫 ---------------- */
// 画布是 512×1024，正常部位框最多比可见区大一点；4096（8 倍画布宽）一定是坏值。
export const HB_MAX_ABS = 4096;

/* 这个框为什么算坏（null = 正常）。只判定，不改值。 */
export function hitboxBadReason(p) {
  if (!p || !p.hbox) return null;
  const w = Number(p.hbox.w), h = Number(p.hbox.h);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return '非有限值';
  if (w <= 0 || h <= 0) return '尺寸≤0';
  if (w > HB_MAX_ABS || h > HB_MAX_ABS) return '超过 ' + HB_MAX_ABS;
  if (!(Number(p.sx) > 0) || !(Number(p.sy) > 0)) return '缩放≤0';
  // t163：不再和 visBox 比大小。加载时贴图还没解码，imgDim 会退回 64×64 的兜底，
  // 翅膀/尾巴这类框比 64×缩放大的部位会被误判成“坏框”，一开编辑器就被 repairBadHitboxes
  // 缩成兜底大小（并在下次保存/导出后带进游戏）。旧的 1e26 爆炸值由上面的 4096 上限兜住。
  return null;
}

/* 乘法路径用：把框夹回「可见区 ×1.5 + 2」以内；夹过就打 hbBad，别让它再次滚雪球。 */
export function clampHitboxToVis(p) {
  // t32-D2：hbPx 是「按像素导出」的部位，它的 hbox 单位不是画布比例，不能按可见区夹。
  if (!p || !p.hbox || p.hbBig || p.hbPx) return false;
  const vb = visBox(p);
  const maxW = Math.max(4, Math.min(HB_MAX_ABS, vb.w * 1.5 + 2));
  const maxH = Math.max(4, Math.min(HB_MAX_ABS, vb.h * 1.5 + 2));
  const w = Number(p.hbox.w), h = Number(p.hbox.h), dx = Number(p.hbox.dx) || 0, dy = Number(p.hbox.dy) || 0;
  let changed = false;
  if (!Number.isFinite(w) || w > maxW) { p.hbox.w = round(Number.isFinite(w) ? Math.min(w, maxW) : maxW, 1); changed = true; }
  if (!Number.isFinite(h) || h > maxH) { p.hbox.h = round(Number.isFinite(h) ? Math.min(h, maxH) : maxH, 1); changed = true; }
  if (Math.abs(dx) > maxW) { p.hbox.dx = round(clamp(dx, -maxW, maxW), 1); changed = true; }
  if (Math.abs(dy) > maxH) { p.hbox.dy = round(clamp(dy, -maxH, maxH), 1); changed = true; }
  if (changed) { p.hbBad = 'clamped'; syncHbFromBox(p); }
  return changed;
}

/* t32-B2：拖动缩放时以「起点框快照 × 一次比例」算新框（纯函数，便于自检）。
   旧实现用当前框反复乘增量比例，一次拖动会几何累乘。 */
export function scaleHboxFromBase(hb0, f) {
  if (!hb0 || !(Number(hb0.w) > 0)) return null;
  const k = Number(f);
  if (!Number.isFinite(k)) return null;
  return {
    dx: round((Number(hb0.dx) || 0) * k, 1), dy: round((Number(hb0.dy) || 0) * k, 1),
    w: Math.max(4, round(Number(hb0.w) * k, 1)), h: Math.max(4, round(Number(hb0.h) * k, 1)),
  };
}

/* t30：一次性修复历史坏数据（返回修好的清单，供 toast/日志用）。p.hbBig 是用户显式声明的大点击区，不动。 */
export function repairBadHitboxes(c) {
  const fixed = [];
  if (!c) return fixed;
  // t32-B1：已拆卸部位（c.detached）与 c.parts 结构相同、也同样会进导出与渲染，
  // 但 t30 只扫了 c.parts，Mincho「Head1_south」/ Ratkin「left ear」的 1e26 级坏框因此漏修。
  [].concat(c.parts || [], c.detached || []).forEach(p => {
    if (!p || !p.hbox || p.hbBig) return;
    if (!hitboxBadReason(p)) return;
    const vb = visBox(p);
    if (!(vb && vb.w > 0 && vb.h > 0)) return;
    const before = Math.round(Number(p.hbox.w) || 0) + '×' + Math.round(Number(p.hbox.h) || 0);
    if (isEyePart(p)) {   // t119：眼睛一律收回到标准框，不跟随可见区
      applyEyeHitbox(p, true);
      fixed.push({ name: partDisplayName(p), before: before, after: Math.round(p.hbox.w) + '×' + Math.round(p.hbox.h) });
      return;
    }
    // t32-B3：修复不再把中心写死成 (0,0)——沿用可见区中心，偏心部位修完不会错位
    //（与「设为可见框」按钮 visbox-to-hit 同口径）。
    p.hbox = {
      dx: round(Number(vb.dx) || 0, 1), dy: round(Number(vb.dy) || 0, 1),
      w: Math.max(1, round(vb.w, 1)), h: Math.max(1, round(vb.h, 1)),
    };
    delete p.hbBad;
    syncHbFromBox(p);
    fixed.push({ name: partDisplayName(p), before: before, after: Math.round(p.hbox.w) + '×' + Math.round(p.hbox.h) });
  });
  return fixed;
}

/* the anus is not drawn on the doll: the patch keeps it in a fixed little window */
export function isWindowOnly(p) {
  return !!p && p.source === 'rjw' && p.rjw && (p.rjw.base === 'Anus' || p.rjw.base === 'OuterAnus');
}

/* outer skin layer (silhouette in x-ray view) vs. internal parts that stay lit */
export function isOuterPart(p) {
  return p && p.kind !== 'organ' && p.kind !== 'bone';
}

export function isInnerViewActive() {
  return !!(S && S.kinds && (S.kinds.organ === true || S.kinds.bone === true));
}

export function isPartPickableInView(p) {
  if (!p) return false;
  if (!isInnerViewActive()) return true;
  if (isOuterPart(p)) return false;
  if (p.kind === 'organ' && S.kinds.organ !== true) return false;
  if (p.kind === 'bone' && S.kinds.bone !== true) return false;
  return true;
}

export function partsExtent(c) {
  if (!c) return null;
  // 大件装饰（长尾巴/翅膀那种 sx 很大的贴图）会把包围盒撑爆，导出时整只娃娃被缩小，
  // 所以先按画布参考框剔掉离群的超大件，只用主体算包围盒。
  const ref = c.bounds && c.bounds.w > 1 ? c.bounds : null;
  const quads = [];
  (c.parts || []).forEach(p => {
    if (p.raceOff || p.vis === false) return;
    if (!c.rjw && p.source === 'rjw') return;
    if (isWindowOnly(p)) return;          // lives in the fixed window, not on the doll
    const q = quadOf(p);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    q.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    quads.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 });
  });
  if (!quads.length) return null;
  let use = quads;
  if (ref) {
    const big = quads.filter(q => q.w > ref.w * 1.35 || q.h > ref.h * 1.35);
    const rest = quads.filter(q => !big.includes(q));
    if (rest.length) use = rest;          // 只剩大件时才退而求其次
  }
  let ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity;
  use.forEach(q => { ax0 = Math.min(ax0, q.x0); ay0 = Math.min(ay0, q.y0); ax1 = Math.max(ax1, q.x1); ay1 = Math.max(ay1, q.y1); });
  return { x: ax0, y: ay0, w: Math.max(1, ax1 - ax0), h: Math.max(1, ay1 - ay0) };
}

export function canvasBounds(c) {
  if (!c) return { x: -200, y: -500, w: 400, h: 1000 };
  const e = partsExtent(c);
  if (!e) return { x: c.bounds.x, y: c.bounds.y, w: c.bounds.w, h: c.bounds.h };
  const x0 = Math.min(c.bounds.x, e.x), y0 = Math.min(c.bounds.y, e.y);
  const x1 = Math.max(c.bounds.x + c.bounds.w, e.x + e.w), y1 = Math.max(c.bounds.y + c.bounds.h, e.y + e.h);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

export function sortParts(list) {
  return list.slice().sort((a, b) => (a.extra || 0) - (b.extra || 0) ||
    (a.overHair || b.overHair
      ? ((a.overHair ? overLevelOf(a) : 9999) - (b.overHair ? overLevelOf(b) : 9999))
      : 0) ||
    (a.layer || 0) - (b.layer || 0));
}

/* 置顶重画的部位：按 overRank 排好，缺的补上序号（0,1,2…） */

/* 置顶重画里这是第几个（1 开始），以及总数 */

/* 置顶重画的“等级”：越大越靠上（老的 overRank 顺序值也兼容） */


export function overLevelOf(p) {
  if (!p) return 1;
  if (Number.isFinite(p.overLevel)) return p.overLevel;
  if (Number.isFinite(p.overRank)) return p.overRank;
  return 1;
}

function overRankLabel(c, p) {
  if (!c || !p || !p.overHair) return '';
  return `等级 ${overLevelOf(p)} · 越大越靠上`;
}

function normalizeOverRanks(c) {
  if (!c) return;
  (c.parts || []).forEach(p => {
    if (!p.overHair) return;
    if (!Number.isFinite(p.overLevel)) {
      p.overLevel = Number.isFinite(p.overRank) ? p.overRank : 1;
    }
    delete p.overRank;
  });
}

/* 置顶等级 ±1：dir = -1 降级, +1 升级 */
function moveOverRank(c, p, dir) {
  if (!c || !p || !p.overHair) return false;
  const v = overLevelOf(p);
  const next = clamp(Math.round(v + dir), 0, 99);
  if (next === v) return false;
  p.overLevel = next;
  return true;
}
