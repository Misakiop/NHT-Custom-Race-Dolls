/* ==========================================================================
   events/input-handlers.js
   ========================================================================== */

import { HB_MAX_ABS, clampHitboxToVis, hitBox, overLevelOf, syncHbFromBox, visBox } from '../core/geometry.js';
import { doPersist, persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { imgDim } from '../core/texture-cache.js';
import { $, $$, clamp, num, round } from '../core/utils.js';
import { applyAutoPartId, partDefName } from '../domain/body-map.js';
import { DISPLAY_BASE_H, displayApplyHeight, displayApplyOffset, outlineTransformOf, placeDisplayBox, syncDisplayBox, syncDisplayConversionRows } from '../domain/canvas-scope.js';
import { hairSetBy, setHairBackZFromInput, setHairZFromInput, syncHairFitLive, syncHairSetFitLive } from '../domain/hair.js';
import { activeCanvas, rjwDefOfPart, selPart } from '../domain/model.js';
import { ensureCanvasTplMeta } from '../domain/template-source.js';
import { variantState } from '../domain/variant.js';
import { persistAboutNow, saveProjectIndexNow, scheduleIndexSave, scheduleVariantCanvasSave } from '../services/canvas-store.js';
import { saveSettings } from '../services/exporter.js';
import { ensureGitSettings, gitBranchBad, gitRefresh, persistGitNow } from '../services/git-sync.js';
import { renderCanvasList, upperFirst } from '../ui/canvas-list.js';
import { activeInspectorPart, renderWin, saveVarPartObj, saveWinPartObj, selWinPart, winState } from '../ui/detail-windows.js';
import { renderHairPickBody } from '../ui/hair-pane.js';
import { renderInspector } from '../ui/inspector.js';
import { renderLibrary } from '../ui/library-pane.js';
import { toast } from '../ui/modal-toast.js';
import { filterBidList, renderTree } from '../ui/part-tree.js';
import { renderStatus, renderTabs } from '../ui/render-root.js';
import { modalSettings } from '../ui/settings-modal.js';
import { paintHairPreview, paintPart, renderOverlay, renderSelInfo, renderStage } from '../ui/stage.js';
import { renderAddVariantPartList, renderVariantPickBody } from '../ui/variant-pane.js';

/* ==========================================================================
   global events
   ========================================================================== */

/* 只读预览时，右栏输入框改动一律回滚并提示（不再靠 CSS 封死交互） */
function blockPreviewEdit(el) {
  if (!S.preview) return false;
  if (!el || !el.closest || !el.closest('.col--r')) return false;
  toast('只读预览：要编辑请先点「应用」或「还原」', true);
  try { renderInspector(); } catch (e) { }
  return true;
}

export function bindInputEvents() {
  ['input', 'change'].forEach(evt => {
    document.addEventListener(evt, e => {
      if (!S.preview) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (blockPreviewEdit(t)) { try { e.stopPropagation(); } catch (err) { } }
    }, true);
  });

  document.addEventListener('click', e => {
    if (!S.preview) return;
    const t = e.target;
    if (t && t.closest && t.closest('.col--l .cv')) { /* 切画布会自己退出预览 */ }
  }, true);

  $$('.tab').forEach(t => t.addEventListener('click', () => {
      if (t.dataset.tab === 'global') {
        if (S.sel) S.lastSel = S.sel;          // 记住，切回部位属性时恢复
        S.sel = null; S.winSel = null; S.varSel = null;
      } else if (t.dataset.tab === 'inspect') {
        if (!S.sel && S.lastSel) {
          const cv = activeCanvas();
          if (cv && (cv.parts || []).some(p => p.uid === S.lastSel)) S.sel = S.lastSel;
        }
      }
      S.tab = t.dataset.tab;
      renderTabs(); renderInspector(); renderTree(); renderStage();
    }));

  document.addEventListener('change', e => {
    if (!e.target) return;
    if (e.target.id === 'hpHideAhoge') {
      RT.hairPickHideAhoge = !!e.target.checked; renderHairPickBody(); return;
    }
    if (e.target.id === 'hpHideBack') {
      RT.hairPickHideBack = !!e.target.checked; renderHairPickBody(); return;
    }
    if (e.target.id === 'hpSort') {
      RT.hairPickSort = e.target.value || 'default'; renderHairPickBody(); return;
    }
    if (e.target.id === 'libCat') {
      S.ui.cat = e.target.value || 'all';
      renderLibrary();
      return;
    }
    if (e.target.id === 'vpCat') {
      RT.variantPickCat = e.target.value || 'all';
      renderVariantPickBody();
    } else if (e.target.id === 'vpCrop') {
      RT.variantPickCrop = !!e.target.checked;
      try { if (!S.settings) S.settings = {}; S.settings.autoCrop = RT.variantPickCrop; persist(); } catch (err) { }
    }
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'hairZInput') { setHairZFromInput(e.target.value); return; }
    if (e.target.id === 'hairBackZInput') { setHairBackZFromInput(e.target.value); return; }
    if (e.target.id === 'bidSearch') { filterBidList(e.target.value); return; }
    const f = e.target.dataset.f;
    if (!f) return;
    const p = selPart();
    const c = activeCanvas();

    if (f.startsWith('p.')) {
      const key = f.slice(2);
      S.project[key] = e.target.value;
      if (key === 'name') $('#projName').value = e.target.value;
      persist();
      scheduleIndexSave();
      return;
    }
    if (f && f.indexOf('g.') === 0) {
      ensureGitSettings();
      const gkey = f.slice(2);
      S.settings.git[gkey] = e.target.value;
      if (gkey === 'dir') { RT.gitState.remote = null; RT.gitState.status = null; }
      persistGitNow(false);
      if (f === 'g.branch') {
        const bad = gitBranchBad(e.target.value);
        e.target.classList.toggle('is-bad', bad);
        clearTimeout(window.__gitBranchT);
        window.__gitBranchT = setTimeout(() => { try { gitRefresh(); } catch (err) { } }, 700);
      }
      return;
    }
    if (f && f.indexOf('path:') === 0) {
      saveSettings();
      S.settings.paths[f.slice(5)] = e.target.value;
      persist();
      scheduleIndexSave();
      return;
    }
    if (f === 'cropMax') { S.settings.cropMax = Math.max(1, Math.min(12, Math.round(Number(e.target.value) || 4))); persist(); scheduleIndexSave(); return; }
    if (f === 'lib.q') { S.ui.q = e.target.value; RT.SEARCH_FOCUS = { caret: e.target.selectionStart }; renderLibrary(); return; }
    if (f === 'ui.addName') { S.ui.addName = e.target.value; return; }
    if (f.startsWith('m.')) { if (RT.modalState) RT.modalState[f.slice(2)] = e.target.value; return; }
    if (f.startsWith('wp.')) {
      if (!S.winSel) return;
      const win = S.winSel.win, key = S.winSel.key;
      const st = winState(win);
      const cur = st.parts[key] || (st.parts[key] = {});
      const prop = f.slice(3);
      const val = num(e.target.value, 0);
      if (prop === 'x' || prop === 'y') cur[prop] = round(val, 1);
      else if (prop === 'w') {
        cur.w = clamp(val, 4, 400);
        const wp = selWinPart();
        const [iw] = imgDim(wp && wp.img);
        if (iw > 0) {
          const sc = round(cur.w / iw, 3);
          cur.sx = sc; cur.sy = sc;
          ['sx', 'sy'].forEach(sk => {
            const inp = document.querySelector(`#paneInspect [data-f="${sk}"]`);
            if (inp && document.activeElement !== inp) inp.value = round(sc, 2);
          });
        }
      }
      else if (prop === 'rot') cur.rot = val;
      else if (prop === 'name') cur.name = e.target.value;
      renderWin(win, activeCanvas());
      persist();
      return;
    }
    if (f && f.startsWith('vf.')) {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
      const key = f.slice(3);
      if (key === 'label') v.label = e.target.value;
      else if (key === 'headType') v.headType = e.target.value.trim();
      else if (key === 'races') v.races = String(e.target.value || '').split(/[,，\s]+/).filter(Boolean);
      else if (key === 'hediff') v.hediff = e.target.value;
      else if (key === 'xenotype') v.xenotype = e.target.value.trim();
      else if (key === 'genes') v.genes = String(e.target.value || '').split(/[,，\s]+/).filter(Boolean);
      else if (key === 'priority') v.priority = num(e.target.value, 0);
      persist();
      return;
    }
    if (f && f.startsWith('hs.')) {
      if (!c) return;
      const h = hairSetBy(c, e.target.dataset.s); if (!h) return;
      const key = f.slice(3);
      const raw = String(e.target.value == null ? '' : e.target.value).trim();
      if (raw === '' || !Number.isFinite(Number(raw))) {
        syncHairSetFitLive(c, h);
        return;
      }
      h.customFit = true;
      const v = Number(raw);
      if (key === 's') h.scale = clamp(v, 0.05, 5);
      else if (key === 'x') h.offsetX = clamp(v, -2, 2);
      else if (key === 'y') h.offsetY = clamp(v, -2, 2);
      paintHairPreview(c); syncHairSetFitLive(c, h); persist();
      return;
    }
    if (f.startsWith('c.')) {
      if (!c) return;
      const key = f.slice(2);
      if (key === 'bx') c.bounds.x = num(e.target.value, c.bounds.x);
      else if (key === 'by') c.bounds.y = num(e.target.value, c.bounds.y);
      else if (key === 'bw') c.bounds.w = Math.max(1, num(e.target.value, c.bounds.w));
      else if (key === 'bh') c.bounds.h = Math.max(1, num(e.target.value, c.bounds.h));

      else if (key === 'offx' || key === 'offy') {
        const raw = String(e.target.value == null ? '' : e.target.value).trim();
        if (raw === '' || !Number.isFinite(Number(raw))) {
          syncDisplayConversionRows(c);
          return;
        }
        c.exportOffset = c.exportOffset || { x: 0, y: 0 };
        const v = Number(raw);
        if (key === 'offx') c.exportOffset.x = v;
        else {
          c.exportOffset.y = v;
          // 最后一次编辑的是偏移：只让它单向驱动高度
          if (RT.DISPLAY_LINK.toHeight) {
            displayApplyHeight(c);
            renderStage();
          }
        }
        syncDisplayConversionRows(c);
      }
      else if (key === 'gscale') {
        const raw = String(e.target.value == null ? '' : e.target.value).trim();
        if (raw === '' || !Number.isFinite(Number(raw))) { renderInspector(); return; }
        c.globalScale = clamp(Number(raw), 0.1, 3);
        renderStage(); renderOverlay(); persist(); pushHistory();
        toast(`整体缩放：${round(c.globalScale, 3)}×`);
      }
      else if (key === 'hfs' || key === 'hfx' || key === 'hfy') {
        // t16：输入写回统一走 hairFit（游戏唯一生效的三元组），量程与 HairTuning.ValidHarValues 同口径
        const raw = String(e.target.value == null ? '' : e.target.value).trim();
        if (raw === '' || !Number.isFinite(Number(raw))) {
          syncHairFitLive(c);
          return;
        }
        c.hairFit = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
        const v = Number(raw);
        if (key === 'hfs') c.hairFit.scale = clamp(v, 0.05, 3);        // t18：与 HairTuning.ValidHarValues 同口径
        else if (key === 'hfx') c.hairFit.offsetX = clamp(v, -2, 2);
        else c.hairFit.offsetY = clamp(v, -2, 2);
        renderStage();                      // 输入框一改，画布上的头发立刻动
        syncHairSetFitLive(c);
        persist();
      }
      else if (key === 'hlayer') {
        c.hairLayer = clamp(Math.round(num(e.target.value, 29)), 0, 29);
        c.hairFront = true;   // 游戏里始终在最上层
        renderStage(); renderLibrary(); persist();
      }
      else if (key === 'htint') {
        c.hairTint = String(e.target.value || '#c8b48a');
        c.hairTintShow = true;
        renderStage(); persist();
      }
      else if (key === 'stint') {
        c.skinTint = String(e.target.value || '#404253');
        c.skinTintShow = true;
        renderStage(); persist();
      }
      else if (key === 'hlp') {
        const v = clamp(Math.round(num(e.target.value, 29)), 0, 29);
        c.hairPreviewLayer = v;
        c.hairLayer = v;                   // 显示与导出同一个值
        c.hairFront = true;
        renderStage(); renderLibrary(); persist();
      }
      else if (key === 'hbl') {
        c.hairBackLayer = clamp(Math.round(num(e.target.value, 28)), 0, 29);
        renderStage(); persist();
      }
      else if (key === 'dpos') {
        if (!c.displayBox) c.displayBox = { x: 0, y: 0, w: 512, h: 896, show: true, pos: 'bottom', locked: true };
        placeDisplayBox(c, e.target.value);
      }
      else if (key === 'dw' || key === 'dh') {
        const raw = String(e.target.value == null ? '' : e.target.value).trim();
        if (raw === '' || !Number.isFinite(Number(raw))) {
          syncDisplayConversionRows(c);
          return;
        }
        if (!c.displayBox) c.displayBox = { x: 0, y: 0, w: 512, h: DISPLAY_BASE_H, show: true, pos: 'bottom', locked: true };
        const v = Math.max(16, Math.round(num(e.target.value, key === 'dw' ? c.displayBox.w : c.displayBox.h)));
        if (key === 'dw') c.displayBox.w = v; else c.displayBox.h = v;
        syncDisplayBox(c);
        if (key === 'dh' && RT.DISPLAY_LINK.toOffset) displayApplyOffset(c);
        syncDisplayConversionRows(c);
      }
      else if (key === 'olx' || key === 'oly' || key === 'olsx' || key === 'olsy' || key === 'ols') {
        const ot = outlineTransformOf(c);
        const raw = String(e.target.value == null ? '' : e.target.value).trim();
        if (raw !== '' && Number.isFinite(Number(raw))) {
          const v = Number(raw);
          if (key === 'olx') ot.x = round(v, 1);
          else if (key === 'oly') ot.y = round(v, 1);
          else if (key === 'olsx') ot.sx = clamp(round(v, 3), 0.05, 5);
          else if (key === 'olsy') ot.sy = clamp(round(v, 3), 0.05, 5);
          else if (key === 'ols') {
            const s = clamp(round(v, 3), 0.05, 5);
            ot.sx = s; ot.sy = s;
            const sxInp = document.querySelector('#paneInspect [data-f="c.olsx"]');
            const syInp = document.querySelector('#paneInspect [data-f="c.olsy"]');
            if (sxInp && document.activeElement !== sxInp) sxInp.value = s;
            if (syInp && document.activeElement !== syInp) syInp.value = s;
          }
          c.outlineTransform = ot;
          const unit = document.getElementById('olScaleUnit');
          if (unit) unit.textContent = round((ot.sx + ot.sy) / 2, 2) + '×';
          const sl = document.querySelector('#paneInspect [data-f="c.ols"]');
          if (sl && key !== 'ols') sl.value = clamp((ot.sx + ot.sy) / 2, 0.2, 2.5);
          S.flags.outline = true;
          renderStage();
          persist();
        }
      }
      else if (key.startsWith('tplName.')) {
        const cat = key.slice(8);
        if (['body', 'organ', 'bone'].includes(cat)) {
          ensureCanvasTplMeta(c);
          c.tplSrc[cat].name = String(e.target.value || '');
          persist();
        }
      }
      else if (key === 'raceDef') {
        if (c.race) {
          const oldDef = String(c.race.defName || '').trim();
          const newDef = String(e.target.value || '').trim();
          c.race.defName = e.target.value;
          if (oldDef && oldDef !== newDef && Array.isArray(c.hairRaceKeys)) {
            const titleStr = String(c.title || '').trim();
            c.hairRaceKeys = c.hairRaceKeys.filter(k => {
              const ks = String(k || '').trim();
              if (!ks || ks === oldDef) return false;
              if (titleStr && ks === titleStr && oldDef.toLowerCase().includes(titleStr.toLowerCase())) return false;
              return true;
            });
          }
        }
      }
      else if (key === 'title') {
        c.title = upperFirst(e.target.value);
        c.customTitle = true;
        e.target.value = c.title;
        persist();
        scheduleVariantCanvasSave();
      }
      else c[key] = e.target.value;
      if (['bx', 'by', 'bw', 'bh', 'dw', 'dh', 'dpos', 'gender', 'doll', 'bodytype'].includes(key)) { renderStage(); }
      if (key === 'title') { renderCanvasList(); renderTree(); }
      if (key === 'outline') renderStage();
      return;
    }
    const pEdit = activeInspectorPart();
    if (!pEdit) return;
    const isWinPart = !!pEdit._winId;
    const isVarPart = !!pEdit._varEdit;
    switch (f) {
      case 'name': {
        pEdit.name = e.target.value;
        if (isWinPart) {
          saveWinPartObj(pEdit);
        } else if (isVarPart) {
          saveVarPartObj(pEdit, true);
        } else {
          applyAutoPartId(activeCanvas(), pEdit);
          const dn = document.getElementById('partDefName');
          if (dn) dn.textContent = partDefName(activeCanvas(), pEdit);
          renderTree();
        }
        break;
      }
      case 'nameEn': {
        pEdit.nameEn = e.target.value;
        if (isWinPart) saveWinPartObj(pEdit);
        else if (isVarPart) saveVarPartObj(pEdit, true);
        break;
      }
      case 'decorLabel': {
        pEdit.decorLabel = e.target.value;
        if (isWinPart) saveWinPartObj(pEdit);
        else if (isVarPart) saveVarPartObj(pEdit, true);
        break;
      }
      case 'id': pEdit.id = e.target.value; if (isWinPart) saveWinPartObj(pEdit); else if (isVarPart) saveVarPartObj(pEdit, true); break;
      case 'bid': pEdit.bid = Math.round(num(e.target.value, pEdit.bid)); if (isWinPart) saveWinPartObj(pEdit); else if (isVarPart) saveVarPartObj(pEdit, true); else renderTree(); break;
      case 'layer': {
        const raw = Math.round(num(e.target.value, pEdit.layer || 0));
        const v = clamp(raw, 0, 29);
        pEdit.layer = v;
        if (String(raw) !== String(v)) e.target.value = String(v);   // 超范围立刻回写，别等失焦
        if (isWinPart) saveWinPartObj(pEdit);
        else if (isVarPart) { saveVarPartObj(pEdit); renderOverlay(); }
        else { renderStage(); renderOverlay(); }
        break;
      }
      case 'overlevel': {
        const raw = Math.round(num(e.target.value, overLevelOf(pEdit)));
        const v = clamp(raw, 0, 99);
        pEdit.overLevel = v;
        if (String(raw) !== String(v)) e.target.value = String(v);
        if (isWinPart) saveWinPartObj(pEdit);
        else if (isVarPart) { saveVarPartObj(pEdit); renderInspector(); }
        else { renderStage(); renderOverlay(); renderTree(); renderInspector(); }
        break;
      }
      case 'x': pEdit.x = round(num(e.target.value, pEdit.x), 1); paintPart(pEdit); if (!isWinPart) { renderOverlay(); renderSelInfo(); } break;
      case 'y': pEdit.y = round(num(e.target.value, pEdit.y), 1); paintPart(pEdit); if (!isWinPart) { renderOverlay(); renderSelInfo(); } break;
      case 'sx': case 'sy': {
        const f0 = f === 'sx' ? pEdit.sx : pEdit.sy;
        const v = clamp(num(e.target.value, f0), 0.02, 10);
        const k = f0 > 0 ? v / f0 : 1;
        if (f === 'sx') pEdit.sx = v; else pEdit.sy = v;
        if (isWinPart) {
          if (f === 'sx') pEdit.sy = v; else pEdit.sx = v;
          saveWinPartObj(pEdit, true);
          const wi = document.querySelector('#paneInspect [data-f="wp.w"]');
          if (wi && document.activeElement !== wi) wi.value = round(pEdit.w, 1);
          break;
        }
        if (pEdit.hbox && pEdit.hbox.w > 0 && Number.isFinite(k) && k > 0) {
          pEdit.hbox = {
            dx: round(pEdit.hbox.dx * k, 1), dy: round(pEdit.hbox.dy * k, 1),
            w: Math.max(4, round(pEdit.hbox.w * k, 1)), h: Math.max(4, round(pEdit.hbox.h * k, 1)),
          };
          // t30：k 最大 10/0.02 = ×500，不夹会直接甩出画布
          clampHitboxToVis(pEdit);
          syncHbFromBox(pEdit);
        }
        paintPart(pEdit); renderOverlay(); renderSelInfo(); break;
      }
      case 'rot': {
        if (pEdit.overHair) {
          pEdit.rot = 0;
          e.target.value = '0';
          toast('置顶重画的部位不支持旋转：补画是直接贴图，旋转会错位。先关闭置顶重画再旋转。', true);
          break;
        }
        pEdit.rot = num(e.target.value, pEdit.rot); paintPart(pEdit); if (!isWinPart) renderOverlay(); break;
      }
      case 'hbx': pEdit.hb[0] = clamp(num(e.target.value, pEdit.hb[0]), 0.05, 3); if (isWinPart) saveWinPartObj(pEdit); else { if (isVarPart) saveVarPartObj(pEdit, true); renderOverlay(); } break;
      case 'nx': pEdit.nx = round(num(e.target.value, pEdit.nx || 0), 1); if (isWinPart) saveWinPartObj(pEdit); else { if (isVarPart) saveVarPartObj(pEdit, true); renderOverlay(); } break;
      case 'ny': pEdit.ny = round(num(e.target.value, pEdit.ny || 0), 1); if (isWinPart) saveWinPartObj(pEdit); else { if (isVarPart) saveVarPartObj(pEdit, true); renderOverlay(); } break;
      case 'hx': case 'hy': case 'hw': case 'hh': {
        const cur = hitBox(pEdit);
        const next = { dx: cur.dx, dy: cur.dy, w: cur.w, h: cur.h };
        const v = num(e.target.value, 0);
        // t30：检查器输入原来只有下限 4、没有上限 —— 手填 50×50 就是这么来的。
        const vb = visBox(pEdit);
        const maxW = Math.max(4, Math.min(HB_MAX_ABS, vb.w * 1.5 + 2));
        const maxH = Math.max(4, Math.min(HB_MAX_ABS, vb.h * 1.5 + 2));
        if (f === 'hx') next.dx = round(v, 1);
        else if (f === 'hy') next.dy = round(v, 1);
        else if (f === 'hw') {
          next.w = Math.max(4, round(v, 1));
          if (next.w > maxW) { next.w = round(maxW, 1); toast('命中框宽度上限 ' + round(maxW, 1) + '（可见区 ' + Math.round(vb.w) + ' ×1.5）', true); }
        } else {
          next.h = Math.max(4, round(v, 1));
          if (next.h > maxH) { next.h = round(maxH, 1); toast('命中框高度上限 ' + round(maxH, 1) + '（可见区 ' + Math.round(vb.h) + ' ×1.5）', true); }
        }
        pEdit.hbox = next;
        syncHbFromBox(pEdit);
        if (isWinPart) saveWinPartObj(pEdit); else { if (isVarPart) saveVarPartObj(pEdit, true); renderOverlay(); }
        break;
      }
      case 'hby': pEdit.hb[1] = clamp(num(e.target.value, pEdit.hb[1]), 0.05, 3); if (isWinPart) saveWinPartObj(pEdit); else { if (isVarPart) saveVarPartObj(pEdit, true); renderOverlay(); } break;
      case 'sev': pEdit.sev = clamp(Math.round(num(e.target.value, pEdit.sev)), 0, 100); if (isWinPart) saveWinPartObj(pEdit); else renderStage(); break;
      case 'rjwsize': {
        const def = rjwDefOfPart(pEdit);
        if (!pEdit.rjw || !def) break;
        const form = def.forms.find(f2 => f2.f === pEdit.rjw.form) || def.forms[0];
        const n = Math.max(1, form.n);
        pEdit.rjw.size = clamp(Math.round(num(e.target.value, 0)), 0, n - 1);
        pEdit.img = `${form.p}_${pEdit.rjw.size}`;
        paintPart(pEdit);
        const label = e.target.parentElement && e.target.parentElement.querySelector('.unit');
        if (label) label.textContent = `${pEdit.rjw.size + 1} / ${n}`;
        break;
      }
    }
    renderStatus();
  });

  document.addEventListener('change', e => {
    const f = e.target.dataset.f;
    if (!f) return;
    if (f === 'prosth') {
      const p = activeInspectorPart();
      if (p) {
        p.prosth = { img: e.target.value, id: 'custom' };
        if (p._winId) saveWinPartObj(p); else renderStage();
        renderInspector(); pushHistory();
      }
      return;
    }
    if (f === 'rjwform') {
      const p = selPart();
      const def = p && rjwDefOfPart(p);
      if (p && p.rjw && def) {
        const form = def.forms.find(x => x.f === e.target.value) || def.forms[0];
        p.rjw.form = form.f;
        p.rjw.size = clamp(p.rjw.size || 0, 0, Math.max(0, form.n - 1));
        p.img = `${form.p}_${p.rjw.size}`;
        renderStage(); renderInspector(); pushHistory();
      }
      return;
    }
    if (f === 'rjwsize') { pushHistory(); return; }
    if (f.startsWith('wp.')) { pushHistory(); return; }
    if (f.startsWith('p.')) { pushHistory(); doPersist(); saveProjectIndexNow(); return; }
    if (f.startsWith('m.')) return;
    pushHistory();
  });

  const projNameEl = $('#projName');
  if (projNameEl) {
    const syncPatchNameInput = val => {
      const inp = document.querySelector('#panePatch input[data-f="p.name"]');
      if (inp && document.activeElement !== inp) inp.value = val;
    };
    projNameEl.addEventListener('input', e => {
      if (S.preview) {
        e.target.value = (S.project && S.project.name) || '';
        toast('只读预览：要编辑请先退出预览', true);
        return;
      }
      if (!S.project || typeof S.project !== 'object') S.project = {};
      S.project.name = e.target.value;
      syncPatchNameInput(e.target.value);
      persist();
      scheduleIndexSave();
    });
    projNameEl.addEventListener('change', e => {
      if (S.preview) {
        e.target.value = (S.project && S.project.name) || '';
        return;
      }
      if (!S.project || typeof S.project !== 'object') S.project = {};
      S.project.name = e.target.value;
      syncPatchNameInput(e.target.value);
      pushHistory();
      doPersist();
      saveProjectIndexNow();
    });
  }

  document.addEventListener('input', e => {
    const t = e.target;
    if (t && t.id === 'vpPartQ') {
      // t58：添加部位弹窗的搜索框
      if (!S.ui) S.ui = {};
      S.ui.addVpQ = t.value || '';
      renderAddVariantPartList();
      return;
    }
    if (t && t.id === 'vpQ') {
      RT.variantPickQ = t.value || '';
      renderVariantPickBody();
      return;
    }
    if (t && t.id === 'aboutPubId') {
      S.project.publishedFileId = String(t.value || '').trim();
      persistAboutNow(false);
      return;
    }
    if (!t || t.id !== 'aboutTa') return;
    S.project.aboutXml = t.value;
    persistAboutNow(false);
    clearTimeout(window.__aboutTaT);
    window.__aboutTaT = setTimeout(() => {
      try { if (document.querySelector('.modal')) modalSettings(); } catch (err) { }
    }, 900);
  });
}
