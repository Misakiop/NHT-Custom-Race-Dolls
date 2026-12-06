/* ==========================================================================
   events/pointer.js
   ========================================================================== */

import { clampHitboxToVis, hitBox, scaleHboxFromBase, syncHbFromBox, toPartLocal } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { imgDim } from '../core/texture-cache.js';
import { $, clamp, round } from '../core/utils.js';
import { outlineTransformOf } from '../domain/canvas-scope.js';
import { activeHairSet, hairSetBy, saveRefForCanvas, syncHairFitLive, syncHairSetFitLive } from '../domain/hair.js';
import { activeCanvas, selPart } from '../domain/model.js';
import { select } from '../domain/part-actions.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { onWinPointerDown, onWinPointerMove, onWinPointerUp, saveVarPartObj } from '../ui/detail-windows.js';
import { partAtPoint, pickAt } from '../ui/hit-test.js';
import { renderInspector } from '../ui/inspector.js';
import { toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderStatus } from '../ui/render-root.js';
import { applyView, boardPoint, dollPoint, paintHairPreview, paintPart, renderGuides, renderNotes, renderOverlay, renderSelInfo, renderStage, stageScaleOf, zoomAt } from '../ui/stage.js';

function onPointerDown(e) {
  if (e.button === 2) return;
  if (S.preview) { toast('只读预览：要编辑请先点「应用」或「还原」', true); return; }
  // 从标尺拖出参考线（PS 风格）
  const ruler = e.target.closest('.ruler');
  if (ruler) {
    RT.guideDrag = { o: ruler.id === 'rulerX' ? 'h' : 'v', preview: null };
    try { $('#stage').setPointerCapture(e.pointerId); } catch (err) { }
    e.preventDefault(); return;
  }
  // the stage also hosts real controls (toolbar chips, zoom buttons): never start a pan
  // on top of them, otherwise the pointer capture steals their click
  if (e.target.closest('[data-act], .stage__bar, .zoomer, .stage__sel, .dollwin')) return;
  const stage = $('#stage');
  const handle = e.target.closest('[data-handle]');
  const rot = e.target.closest('[data-rot]');
  const hitH = e.target.closest('[data-hh]');
  const noteEl = e.target.closest('[data-note]');
  if (noteEl && !e.target.closest('[data-note-del]')) {
    const c = activeCanvas();
    const n = c && c.stickers && c.stickers[+noteEl.dataset.note];
    if (n) {
      RT.drag = { mode: 'notemove', start: boardPoint(e.clientX, e.clientY), x0: n.x, y0: n.y, n };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault(); return;
    }
  }
  const hairPrev = e.target.closest('.hairprev, #hairPreview, #hairBackPreview');
  const hairGrip = e.target.closest('[data-hpgrip]');
  const dispRect = e.target.closest('#dispRect');
  const dispGrip = e.target.closest('[data-dispgrip]');
  const iconNode = e.target.closest('[data-ico]');
  const partNode = e.target.closest('.part');
  const picked = (partNode || hairPrev) ? pickAt(e.clientX, e.clientY) : null;

  if (hitH) {
    const p = selPart(); if (!p) return;
    const b = hitBox(p);
    const i = +hitH.dataset.hh;
    const opp = [
      { x: b.dx + b.w / 2, y: b.dy + b.h / 2 },   // opposite of TL
      { x: b.dx - b.w / 2, y: b.dy + b.h / 2 },
      { x: b.dx - b.w / 2, y: b.dy - b.h / 2 },
      { x: b.dx + b.w / 2, y: b.dy - b.h / 2 },
    ][i];
    RT.drag = { mode: 'hitsize', p, oppStart: opp };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (RT.HAIR_MODE) {
    const c = activeCanvas();
    // 参考头发
    if (RT.HAIR_MODE_TARGET === 'ref' && RT.HAIR_REF && RT.HAIR_REF.img && RT.HAIR_REF.vis !== false && !RT.HAIR_REF.locked) {
      RT.drag = { mode: 'hairref', start: dollPoint(e.clientX, e.clientY), x0: RT.HAIR_REF.x, y0: RT.HAIR_REF.y };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault(); return;
    }
    const hasHairPrev = !!(c && (c.hairPreviewImg || (activeHairSet(c) && (activeHairSet(c).layers || []).length)));
    if (RT.HAIR_MODE_TARGET === 'preview' && hasHairPrev && !c.hairLocked) {
      const hf = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
      if (!c.hairFit) c.hairFit = hf;
      const lset = activeHairSet(c);
      const useSet = !!(lset && (lset.layers || []).some(l => l && l.p) && lset.customFit);
      RT.drag = useSet
        ? { mode: 'hairmove', start: dollPoint(e.clientX, e.clientY), setId: lset.id, x0: Number(lset.offsetX) || 0, y0: Number(lset.offsetY) || 0, c }
        : { mode: 'hairmove', start: dollPoint(e.clientX, e.clientY), x0: hf.offsetX || 0, y0: hf.offsetY || 0, c };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault(); return;
    }
  }
  if (hairGrip || (picked && picked.type === 'hair')) {
    const c = activeCanvas();
    if (c && c.hairLocked) return;                 // 锁定后不再拖得动
    const hf = (c && c.hairFit) || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
    if (c && !c.hairFit) c.hairFit = hf;          // 老画布没有参数时补一份默认值
    const lset = c ? activeHairSet(c) : null;
    const useSet = !!(lset && (lset.layers || []).some(l => l && l.p) && lset.customFit);
    RT.drag = hairGrip
      ? (useSet
        ? { mode: 'hairscale', start: dollPoint(e.clientX, e.clientY), setId: lset.id, s0: Number.isFinite(+lset.scale) && +lset.scale > 0 ? +lset.scale : 1, c }
        : { mode: 'hairscale', start: dollPoint(e.clientX, e.clientY), s0: hf.scale || 0.78, c })
      : (useSet
        ? { mode: 'hairmove', start: dollPoint(e.clientX, e.clientY), setId: lset.id, x0: Number(lset.offsetX) || 0, y0: Number(lset.offsetY) || 0, c }
        : { mode: 'hairmove', start: dollPoint(e.clientX, e.clientY), x0: hf.offsetX || 0, y0: hf.offsetY || 0, c });
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (dispRect) {
    const c = activeCanvas();
    const d = c && c.displayBox;
    if (!d || d.locked) return;
    RT.drag = dispGrip
      ? { mode: 'dispsize', start: boardPoint(e.clientX, e.clientY), w0: d.w, h0: d.h, x0: d.x, y0: d.y, c }
      : { mode: 'dispmove', start: boardPoint(e.clientX, e.clientY), x0: d.x, y0: d.y, c };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (iconNode) {
    const uid = iconNode.dataset.ico;
    const c = activeCanvas();
    const p = c && c.parts.find(x => String(x.uid) === uid);
    if (p) {
      select(p.uid);
      RT.drag = { mode: 'iconmove', p, start: dollPoint(e.clientX, e.clientY), nx0: p.nx || 0, ny0: p.ny || 0 };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault(); return;
    }
  }
  if (handle) {
    const p = selPart(); if (!p) return;
    RT.drag = { mode: 'scale', p, idx: +handle.dataset.handle, start: dollPoint(e.clientX, e.clientY), sx0: p.sx, sy0: p.sy, x0: p.x, y0: p.y,
      // t32-B2：把拖动起点的命中框快照下来。原来每次 pointermove 都用「当前 hbox × 增量比例」，
      // 同一个拖动里越乘越大（50 → 80 → 128 …），松手时已经顶到上限。
      hb0: p.hbox ? { dx: Number(p.hbox.dx) || 0, dy: Number(p.hbox.dy) || 0, w: Number(p.hbox.w) || 0, h: Number(p.hbox.h) || 0 } : null };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (rot) {
    const p = selPart(); if (!p) return;
    RT.drag = { mode: 'rotate', p, rot0: p.rot || 0 };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (partNode || (picked && picked.type === 'part')) {
    // 穿透透明像素（含穿透头发透明区/锁定头发）：找到指针下真正命中的部位
    const p = (picked && picked.type === 'part') ? picked.p : partAtPoint(e.clientX, e.clientY);
    if (picked && picked.type === 'hair') return;   // 最上层是头发，交给上面的头发分支处理
    if (!p) {
      RT.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, px: S.view.px, py: S.view.py, maybeDeselect: true, moved: false };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { }
      return;
    }
    const partNode2 = document.querySelector(`#partsLayer .part[data-uid="${p.uid}"]`) || partNode;
    if (S.sel !== p.uid) select(p.uid);
    if (p.locked) return;
    RT.drag = { mode: 'move', p, start: dollPoint(e.clientX, e.clientY), x0: p.x, y0: p.y, moved: false };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  if (e.button === 1 || RT.spaceDown) {
    RT.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, px: S.view.px, py: S.view.py };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
    e.preventDefault(); return;
  }
  // empty space: pan + click-to-deselect
  RT.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, px: S.view.px, py: S.view.py, maybeDeselect: true, moved: false };
  try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
}

function onPointerMove(e) {
  S.lastBoard = dollPoint(e.clientX, e.clientY);
  // 悬停在部位或头发上：按真实穿透命中显示抓取光标
  if (!RT.drag && !RT.winDrag) {
    const hoverEl = e.target && e.target.closest ? e.target.closest('#partsLayer .part, .hairprev') : null;
    if (hoverEl) {
      const hit = pickAt(e.clientX, e.clientY);
      hoverEl.style.cursor = hit ? 'move' : 'default';
    }
  }
  if (RT.guideDrag) {
    const c = activeCanvas(); if (!c) return;
    const pt = boardPoint(e.clientX, e.clientY);
    if (!c.guides) c.guides = [];
    if (RT.guideDrag.preview == null) { RT.guideDrag.preview = c.guides.length; c.guides.push({ o: RT.guideDrag.o, p: 0 }); }
    const g = c.guides[RT.guideDrag.preview];
    g.p = Math.round(RT.guideDrag.o === 'h' ? pt.y : pt.x);
    renderGuides(c);
    return;
  }
  if (!RT.drag) return;
  const d = RT.drag;
  if (d.mode === 'pan') {    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) { d.moved = true; S.userZoomed = true; }
    S.view.px = d.px + dx;
    S.view.py = d.py + dy;
    applyView();
    return;
  }
  const pt = (d.mode === 'dispmove' || d.mode === 'dispsize' || d.mode === 'notemove')
    ? boardPoint(e.clientX, e.clientY)                 // 显示框 / 便签不参与整体缩放
    : dollPoint(e.clientX, e.clientY);                 // 部位 / 头发 / 判定框在 #dollScale 里
  if (d.mode === 'notemove') {
    d.n.x = Math.round(d.x0 + (pt.x - d.start.x));
    d.n.y = Math.round(d.y0 + (pt.y - d.start.y));
    renderNotes(d.c || activeCanvas());
    return;
  }
  if (d.mode === 'hairref') {
    RT.HAIR_REF.x = d.x0 + (pt.x - d.start.x);
    RT.HAIR_REF.y = d.y0 + (pt.y - d.start.y);
    const refEl = document.querySelector('#partsLayer .hair-ref');
    if (refEl) refEl.style.transform = `translate(-50%,-50%) translate(${RT.HAIR_REF.x}px,${RT.HAIR_REF.y}px)`;
    return;
  }
  if (d.mode === 'hairmove') {
    if (d.c.hairLocked) return;          // 锁定后即使指针事件漏进来也不移动
    const hf = d.c.hairFit || (d.c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 });
    let nx = d.x0 + (pt.x - d.start.x) / 1024;
    let ny = d.y0 + (pt.y - d.start.y) / 1024;
    const hset = d.setId ? hairSetBy(d.c, d.setId) : null;
    if (e.shiftKey) {
      // 按住 Shift：把头发中心吸到头部中心 / 头顶，和素材里的参考发型一样
      const head = (d.c.parts || []).find(p => Number(p.bid) === 13)
        || (d.c.parts || []).find(p => /head|头/i.test((p.id || '') + (p.name || '')));
      if (head) {
        const baseX = hset ? (Number(hf.offsetX) || 0) : 0;
        const baseY = hset ? (Number(hf.offsetY) || 0) : 0;
        const effX = nx + baseX, effY = ny + baseY;
        const tol = 14 / 1024;
        const cands = [
          [head.x / 1024, head.y / 1024],
          [head.x / 1024, (head.y - (head.hbox ? head.hbox.h : imgDim(head.img)[1] * head.sy) * 0.2) / 1024],
        ];
        let best = null, bestD = tol;
        cands.forEach(([tx, ty]) => {
          const dxy = Math.hypot(effX - tx, effY - ty);
          if (dxy < bestD) { bestD = dxy; best = [tx, ty]; }
        });
        if (best) { nx = best[0] - baseX; ny = best[1] - baseY; }
      }
    }
    if (hset) {
      hset.offsetX = clamp(round(nx, 4), -2, 2);
      hset.offsetY = clamp(round(ny, 4), -2, 2);
      paintHairPreview(d.c); syncHairSetFitLive(d.c, hset);
    } else {
      hf.offsetX = round(nx, 4);
      hf.offsetY = round(ny, 4);
      paintHairPreview(d.c); syncHairFitLive(d.c); syncHairSetFitLive(d.c);
    }
    return;
  }
  if (d.mode === 'hairscale') {
    const dx = pt.x - d.start.x, dy = pt.y - d.start.y;
    const hset = d.setId ? hairSetBy(d.c, d.setId) : null;
    if (hset) {
      hset.scale = clamp(round(d.s0 + (dx + dy) / 2048, 4), 0.05, 5);
      paintHairPreview(d.c); syncHairSetFitLive(d.c, hset);
    } else {
      const hf = d.c.hairFit;
      hf.scale = clamp(round(d.s0 + (dx + dy) / 2048, 4), 0.1, 3);
      paintHairPreview(d.c); syncHairFitLive(d.c); syncHairSetFitLive(d.c);
    }
    return;
  }
  if (d.mode === 'dispmove' || d.mode === 'dispsize') {
    const box = d.c && d.c.displayBox;
    if (!box) return;
    box.pos = 'free';
    if (d.mode === 'dispmove') {
      box.x = round(d.x0 + (pt.x - d.start.x), 1);
      box.y = round(d.y0 + (pt.y - d.start.y), 1);
    } else {
      box.w = Math.max(16, round(d.w0 + (pt.x - d.start.x), 1));
      box.h = Math.max(16, round(d.h0 + (pt.y - d.start.y), 1));
    }
    renderStage();
    if (S.tab === 'inspect') renderInspector();
    return;
  }
  if (d.mode === 'iconmove') {
    d.p.nx = round(d.nx0 + (pt.x - d.start.x), 1);
    d.p.ny = round(d.ny0 + (pt.y - d.start.y), 1);
    renderOverlay();
    return;
  }
  if (d.mode === 'move') {
    let nx = d.x0 + (pt.x - d.start.x);
    let ny = d.y0 + (pt.y - d.start.y);
    S.guides = [];
    if (!e.altKey) {
      const t = 3 / S.view.z;
      if (Math.abs(nx) < t) { nx = 0; S.guides.push('x'); }
      if (Math.abs(ny) < t) { ny = 0; S.guides.push('y'); }
      if (!S.guides.length) { nx = round(nx, 1); ny = round(ny, 1); }
    }
    d.p.x = round(nx, 1); d.p.y = round(ny, 1);
    d.moved = true;
    paintPart(d.p); renderOverlay(); syncNums(d.p);
    return;
  }
  if (d.mode === 'scale') {
    const cx = d.p.x, cy = d.p.y;
    const dist0 = Math.max(6, Math.hypot(d.start.x - cx, d.start.y - cy));
    const dist1 = Math.max(2, Math.hypot(pt.x - cx, pt.y - cy));
    let k = dist1 / dist0;
    k = clamp(k, 0.05, 8);
    const kUse = e.shiftKey ? Math.abs(k) : k;
    if (e.shiftKey) {
      d.p.sx = clamp(round(d.sx0 * Math.abs(k), 3), 0.02, 10);
    } else {
      d.p.sx = clamp(round(d.sx0 * k, 3), 0.02, 10);
      d.p.sy = clamp(round(d.sy0 * k, 3), 0.02, 10);
    }
    // 判定框也随缩放一起变，否则贴图放大后框还是原来的大小
    if (d.hb0 && d.hb0.w > 0) {
      // t32-B2：始终以拖动起点的框为基准 × 一次比例（f 就是 dist1/dist0），
      // 不在当前框上累乘；这样一次拖动只得到一次缩放，拖回来还能还原。
      const f = clamp(kUse, 0.05, 8);
      const nhb = scaleHboxFromBase(d.hb0, f);
      if (nhb) d.p.hbox = nhb;
      // t30：上限仍要夹（单次 f 已限幅，但起点本身可能就偏大）
      clampHitboxToVis(d.p);
      syncHbFromBox(d.p);
    }
    paintPart(d.p); renderOverlay(); syncNums(d.p);
    return;
  }
  if (d.mode === 'hitsize') {
    const l = toPartLocal(d.p, pt.x, pt.y);
    const x0 = Math.min(d.oppStart.x, l.x), x1 = Math.max(d.oppStart.x, l.x);
    const y0 = Math.min(d.oppStart.y, l.y), y1 = Math.max(d.oppStart.y, l.y);
    d.p.hbox = {
      dx: 0, dy: 0,                                  // 固定居中
      w: Math.max(4, round(x1 - x0, 1)), h: Math.max(4, round(y1 - y0, 1)),
    };
    // t30：拖角也要夹上限（否则能把框拖得比可见区大几十倍）
    clampHitboxToVis(d.p);
    syncHbFromBox(d.p);
    renderOverlay(); syncNums(d.p);
    return;
  }
  if (d.mode === 'rotate') {
    const ang = Math.atan2(pt.y - d.p.y, pt.x - d.p.x) * 180 / Math.PI + 90;
    d.p.rot = e.shiftKey ? Math.round(ang / 15) * 15 : round(ang, 1);
    paintPart(d.p); renderOverlay(); syncNums(d.p);
    return;
  }
}

function onPointerUp(e) {
  if (RT.guideDrag) {
    const c = activeCanvas();
    RT.guideDrag = null;
    if (c) { renderStage(); pushHistory(); toast('已添加参考线（右键可删除）'); }
    return;
  }
  if (!RT.drag) return;
  const d = RT.drag; RT.drag = null;
  S.guides = null;
  if (d.mode === 'pan') {
    if (d.maybeDeselect && !d.moved) select(null);
    return;
  }
  if (d.mode === 'move' && !d.moved) return;
  if (d.mode === 'hairref') {
    try { saveRefForCanvas(); } catch (e) { }
    persist();
  }
  if (d.mode === 'hairmove' || d.mode === 'hairscale') {
    paintHairPreview(d.c);
    if (d.setId) syncHairSetFitLive(d.c, hairSetBy(d.c, d.setId));
    else { syncHairFitLive(d.c); syncHairSetFitLive(d.c); }
    persist();
  }
  if (d.p && d.p._varEdit) {
    saveVarPartObj(d.p, true);
  }
  renderOverlay();
  renderInspector();
  pushHistory();
  renderStatus();
  if (d.mode === 'move') renderTree();
}

export function syncNums(p) {
  const pane = $('#paneInspect');
  if (!pane || !p) return;
  const map = { x: p.x, y: p.y, sx: p.sx, sy: p.sy, rot: p.rot || 0 };
  Object.entries(map).forEach(([k, v]) => {
    const inp = pane.querySelector(`[data-f="${k}"]`);
    if (inp && document.activeElement !== inp) inp.value = round(v, 2);
  });
  // 命中框也是可拖的：这些输入框同样要跟着动
  const hbx = hitBox(p);
  const hmap = { hx: hbx.dx, hy: hbx.dy, hw: hbx.w, hh: hbx.h };
  Object.entries(hmap).forEach(([k, v]) => {
    const inp = pane.querySelector(`[data-f="${k}"]`);
    if (inp && document.activeElement !== inp) inp.value = round(v, 1);
  });
  renderSelInfo();
}

/* 拖动/滚轮改完发型后，让「发型页」与「属性页」的缩放 / 偏移输入框实时跟上 */
export function syncHairNums(c) {
  if (!c) return;
  const hf = c.hairFit || {};
  const panes = [document.getElementById('paneHair'), document.getElementById('paneInspect')].filter(Boolean);
  if (!panes.length) return;
  const set = (sel, v) => {
    panes.forEach(pane => {
      pane.querySelectorAll(sel).forEach(inp => {
        if (inp && document.activeElement !== inp) inp.value = v;
      });
    });
  };
  set('[data-f="c.hfs"]', (Number(hf.scale) || 0.78).toFixed(3));
  set('[data-f="c.hfx"]', (Number(hf.offsetX) || 0).toFixed(3));
  set('[data-f="c.hfy"]', (Number(hf.offsetY) || -0.21).toFixed(3));
}

export function bindPointerEvents() {
  /* stage pointer + wheel */
  const stageEl = $('#stage');

  stageEl.addEventListener('pointerdown', onPointerDown);

  /* 轮廓贴图画布内直接拖动与右下角缩放（开启「画布拖动/缩放」后生效） */
  (() => {
    const olWrap = document.getElementById('outlineLayer');
    const olHdl = document.getElementById('outlineHandle');
    if (!olWrap) return;
    let olDrag = null;
    olWrap.addEventListener('pointerdown', ev => {
      if (!S.ui.outlineEdit || ev.button !== 0) return;
      const c = activeCanvas();
      if (!c || !c.outline) return;
      ev.preventDefault();
      ev.stopPropagation();
      const isResize = !!(olHdl && (ev.target === olHdl || olHdl.contains(ev.target)));
      const ot = outlineTransformOf(c);
      const [ow, oh] = imgDim(c.outline);
      olDrag = {
        mode: isResize ? 'resize' : 'move',
        sx0: ev.clientX, sy0: ev.clientY,
        ox: ot.x, oy: ot.y,
        osX: ot.sx, osY: ot.sy,
        w: (ow > 1 ? ow : 512), h: (oh > 1 ? oh : 1024),
        moved: false,
      };
      try { olWrap.setPointerCapture(ev.pointerId); } catch (e) { }
    });
    olWrap.addEventListener('pointermove', ev => {
      if (!olDrag) return;
      const c = activeCanvas(); if (!c) return;
      const z = (S.view && S.view.z) || 1;
      const gs = stageScaleOf(c) || 1;
      const dx = (ev.clientX - olDrag.sx0) / (z * gs);
      const dy = (ev.clientY - olDrag.sy0) / (z * gs);
      const ot = outlineTransformOf(c);
      if (olDrag.mode === 'move') {
        ot.x = round(olDrag.ox + dx, 1);
        ot.y = round(olDrag.oy + dy, 1);
      } else {
        // 中心锚点：右下角位移 1px 等价于宽/高变化 2px
        const nsx = clamp(round(olDrag.osX + (2 * dx) / olDrag.w, 3), 0.05, 5);
        const nsy = clamp(round(olDrag.osY + (2 * dy) / olDrag.h, 3), 0.05, 5);
        if (ev.shiftKey) {
          ot.sx = nsx; ot.sy = nsy;
        } else {
          const ratio = Math.abs(dx) >= Math.abs(dy) ? (nsx / (olDrag.osX || 1)) : (nsy / (olDrag.osY || 1));
          ot.sx = clamp(round(olDrag.osX * ratio, 3), 0.05, 5);
          ot.sy = clamp(round(olDrag.osY * ratio, 3), 0.05, 5);
        }
      }
      olDrag.moved = true;
      c.outlineTransform = ot;
      renderStage();
      const setInp = (sel, val) => { const el = document.querySelector('#paneInspect ' + sel); if (el && document.activeElement !== el) el.value = val; };
      setInp('[data-f="c.olx"]', round(ot.x, 1));
      setInp('[data-f="c.oly"]', round(ot.y, 1));
      setInp('[data-f="c.olsx"]', round(ot.sx, 3));
      setInp('[data-f="c.olsy"]', round(ot.sy, 3));
      const uni = (ot.sx + ot.sy) / 2;
      setInp('[data-f="c.ols"]', clamp(uni, 0.2, 2.5));
      const uEl = document.getElementById('olScaleUnit');
      if (uEl) uEl.textContent = round(uni, 2) + '×';
    });
    const endOlDrag = ev => {
      if (!olDrag) return;
      const moved = olDrag.moved;
      olDrag = null;
      try { olWrap.releasePointerCapture(ev.pointerId); } catch (e) { }
      if (moved) {
        pushHistory(); persist();
        try { saveAllCanvasFiles(true); } catch (e) { }
      }
    };
    olWrap.addEventListener('pointerup', endOlDrag);
    olWrap.addEventListener('pointercancel', endOlDrag);
  })();

  /* 标尺 -> 参考线：直接用鼠标事件，避免和 pointer capture 抢事件 */
  ['rulerX', 'rulerY'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('mousedown', ev => {
      if (ev.button !== 0) return;
      ev.preventDefault(); ev.stopPropagation();
      const c = activeCanvas(); if (!c) return;
      const o = id === 'rulerX' ? 'h' : 'v';
      c.guides = c.guides || [];
      const g = { o, p: 0 };
      c.guides.push(g);
      const mv = e2 => {
        const pt = boardPoint(e2.clientX, e2.clientY);
        g.p = Math.round(o === 'h' ? pt.y : pt.x);
        renderGuides(c);
      };
      const up = () => {
        document.removeEventListener('mousemove', mv);
        document.removeEventListener('mouseup', up);
        renderStage(); pushHistory();
        toast('已添加参考线（右键可删除）');
      };
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up);
    });
  });

  stageEl.addEventListener('pointermove', onPointerMove);

  stageEl.addEventListener('pointerup', onPointerUp);

  stageEl.addEventListener('pointercancel', onPointerUp);

  stageEl.addEventListener('wheel', e => {
    e.preventDefault();
    zoomAt(S.view.z * Math.exp(-e.deltaY * 0.0014), e.clientX, e.clientY);
  }, { passive: false });

  stageEl.addEventListener('contextmenu', e => e.preventDefault());

  /* detail windows: move / resize / inner part drag */
  const dollWinsEl = $('#dollWins');

  dollWinsEl.addEventListener('pointerdown', onWinPointerDown);

  window.addEventListener('pointermove', onWinPointerMove);

  window.addEventListener('pointerup', onWinPointerUp);

  window.addEventListener('pointercancel', onWinPointerUp);
}
