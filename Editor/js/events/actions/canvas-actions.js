/* ==========================================================================
   events/actions/canvas-actions.js (92 actions)
   ========================================================================== */

import { D } from '../../core/data.js';
import { canvasBounds, partsExtent } from '../../core/geometry.js';
import { persist, pushHistory } from '../../core/history.js';
import { RT, S, uid } from '../../core/state.js';
import { $, esc, icon } from '../../core/utils.js';
import { applyBodyMapFix, fixCanvasBids, rebuildBodyParts, reimportRaceBodyParts, syncBodyPartsFromGame } from '../../domain/body-map.js';
import { NHT_BODY_SCOPES, canvasAliasDo, canvasAliasModal, canvasFormDupDo, canvasFormDupModal, canvasRaceAliasDo, canvasRaceAliasModal, displayApplyHeight, displayApplyOffset, duplicateFullCanvas, injectFromCanvas, modalCanvasInject, normalizeBodyScopes, normalizeBox, saveDisplayLink, syncDisplayBox, syncDisplayConversionRows, toggleCanvasDefault } from '../../domain/canvas-scope.js';
import { activeCanvas, canvasFromBodytype, ensureRJW, removeRJW, setCanvasRJW } from '../../domain/model.js';
import { revealKindLayers, select, switchCanvas } from '../../domain/part-actions.js';
import { applySkel2, setCanvasSkel2, syncSkel2FromSource } from '../../domain/skeleton2.js';
import { TPL_CATS, applyTemplateSource, clearTemplateSource, ensureCanvasTplMeta, modalTplPick, tplSourceName } from '../../domain/template-source.js';
import { toggleHarBubble, updateHarBadge } from '../../domain/validation.js';
import { saveAllCanvasFiles, saveSingleCanvasAndIndex } from '../../services/canvas-store.js';
import { createFromRace, createRaceCanvas, pickRace } from '../../services/race-import.js';
import { cvComboDo, cvGroupAdd, cvGroupDel, pushTrash, renderCanvasList } from '../../ui/canvas-list.js';
import { renderInspector } from '../../ui/inspector.js';
import { modalImportRace, modalOutlinePick } from '../../ui/library-pane.js';
import { boundOf, closeModal, modalConfirm, modalNewCanvas, modalNewCanvasRender, openModal, toast } from '../../ui/modal-toast.js';
import { renderTree } from '../../ui/part-tree.js';
import { renderAll, renderStatus, renderTabs } from '../../ui/render-root.js';
import { NOTE_COLORS, addNote, fitView, renderKindChips, renderNotes, renderStage, zoomAt } from '../../ui/stage.js';
import { registerActions } from './registry.js';

export function registerCanvasActions() {
  registerActions({
    'canvas': (el, e, act) => {
      switchCanvas(el.dataset.id); return;
    },
    'cv-group-toggle': (el, e, act) => {
      const gid = el.dataset.gid;
          S.ui.cvCollapsed = S.ui.cvCollapsed || {};
          S.ui.cvCollapsed[gid] = !S.ui.cvCollapsed[gid];
          renderCanvasList(); persist();
          return;
    },
    'cv-group-add': (el, e, act) => {
      cvGroupAdd(); return;
    },
    'cv-group-del': (el, e, act) => {
      cvGroupDel(el.dataset.gid); return;
    },
    'cv-group-del-no': (el, e, act) => {
      const gid = RT.cvGroupPending;
          S.canvases.forEach(c => { if (c.group === gid) c.group = null; });
          S.ui.cvGroups = (S.ui.cvGroups || []).filter(g => g.id !== gid);
          RT.cvGroupPending = null; closeModal(); renderCanvasList(); persist(); pushHistory();
          toast('已删除分组，里面的画布变为未分组');
          return;
    },
    'cv-group-del-yes': (el, e, act) => {
      const gid = RT.cvGroupPending;
          const g = (S.ui.cvGroups || []).find(x => x.id === gid);
          const n = S.canvases.filter(c => c.group === gid).length;
          openModal(`<div style="width:min(410px,86vw)">
            <div class="modal__head"><span class="idx">CONFIRM</span><h3>再次确认</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
            <div class="modal__body"><p class="mini-note" style="margin:0">这会<b>永久删除</b>分组「${esc(g ? g.name : '')}」里的 <b>${n}</b> 个画布及其全部部位。确定吗？</p></div>
            <div class="modal__foot">
              <button class="btn" data-act="close-modal">取消</button>
              <button class="btn btn--danger" data-act="cv-group-del-final">确认删除</button>
            </div></div>`);
          return;
    },
    'cv-group-del-final': (el, e, act) => {
      const gid = RT.cvGroupPending;
          const before = S.canvases.length;
          S.canvases = S.canvases.filter(c => c.group !== gid);
          S.ui.cvGroups = (S.ui.cvGroups || []).filter(g => g.id !== gid);
          if (!S.canvases.length) S.canvases.push(canvasFromBodytype(D.bodytypes[0]));
          if (!S.canvases.some(c => c.id === S.active)) S.active = S.canvases[0].id;
          RT.cvGroupPending = null; closeModal(); renderAll(); fitView(); pushHistory();
          toast(`已删除分组及其中 ${before - S.canvases.length} 个画布`);
          return;
    },
    'har-warn-fix': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          S.tab = 'hair'; S.sel = null;
          renderAll();
          toast('已打开「发型」分栏：检查「发型重绘 / 导出发型坐标」和缩放、偏移');
          return;
    },
    'har-warn-close': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.harBubbleOpen = false;
          updateHarBadge(c);
          return;
    },
    'har-badge': (el, e, act) => {
      toggleHarBubble(); return;
    },
    'har-badge-open': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.harBubbleOpen = false; updateHarBadge(c);
          if (!c.hairFit) c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 };
          c.hairPreviewShow = true;
          S.tab = 'global'; S.sel = null;
          renderAll();
          setTimeout(() => {
            const sec = [...document.querySelectorAll('#paneInspect .sec')].find(x => /发型 HAIR/.test(x.textContent));
            if (sec) {
              sec.scrollIntoView({ block: 'center' });
              const fold = sec.querySelector('details'); if (fold) fold.open = true;
              sec.animate && sec.animate([{ background: 'rgba(227,181,88,.22)' }, { background: 'transparent' }], { duration: 1100 });
            }
          }, 120);
          pushHistory();
          toast('已打开「发型」设置（如需开启「发型重绘」请手动切换）');
          return;
    },
    'global-props': (el, e, act) => {
      S.sel = null; S.winSel = null; S.varSel = null;
          renderStage(); renderInspector(); renderTree();
          toast('已切到全局属性（画布 / 项目）');
          return;
    },
    'auto-center': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.noExportCenter = !c.noExportCenter;
          renderInspector(); persist(); pushHistory();
          toast(c.noExportCenter ? '已关闭自动居中：导出坐标 = 画布坐标 × k + 偏移' : '已开启自动居中：导出时先减内容中心');
          return;
    },
    'gscale-reset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.globalScale = 1;
          renderStage(); renderInspector(); persist(); pushHistory();
          toast('整体缩放已重置为 1.000');
          return;
    },
    'no-center': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.noExportCenter = !c.noExportCenter;
          renderInspector(); persist(); pushHistory();
          toast(c.noExportCenter ? '已关闭自动居中：导出坐标 = 画布坐标 + 偏移' : '已恢复自动居中');
          return;
    },
    'goto-offset': (el, e, act) => {
      const id = el.dataset.id || (activeCanvas() && activeCanvas().id);
          const c2 = S.canvases.find(x => x.id === id);
          if (c2) { S.active = c2.id; }
          S.sel = null; S.winSel = null; S.tab = 'global';
          renderTabs(); renderCanvasList(); renderInspector(); renderStage();
          const input = document.querySelector('input[data-f="c.offx"]');
          if (input) {
            const field = input.closest('.field');
            try { field.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { }
            field.classList.add('is-flash');
            input.focus(); input.select();
            setTimeout(() => field.classList.remove('is-flash'), 1400);
          }
          toast('已跳到导出偏移（X / Y）');
          return;
    },
    'notes-toggle': (el, e, act) => {
      S.flags.notes = S.flags.notes === false;
          renderNotes(activeCanvas());
          const sw = document.getElementById('notesSwitch');
          if (sw) {
            sw.classList.toggle('is-on', S.flags.notes !== false);
            sw.setAttribute('aria-checked', S.flags.notes === false ? 'false' : 'true');
          }
          persist();
          toast(S.flags.notes === false ? '备注贴纸已隐藏' : '备注贴纸已显示');
          return;
    },
    'gear-toggle': (el, e, act) => {
      const p = document.getElementById('gearPanel');
          if (!p) return;
          p.hidden = !p.hidden;
          el.classList.toggle('is-on', !p.hidden);
          return;
    },
    'canvas-lock': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.locked = !c.locked;
          renderStage(); persist();
          toast(c.locked ? '画布已锁定：删除画布/部位已被禁用' : '画布已解锁');
          return;
    },
    'del-canvas': (el, e, act) => {
      const c = S.canvases.find(x => x.id === el.dataset.id);
          if (c && c.locked) { toast('画布已锁定，先解锁再删除', true); return; }
          if (c) modalConfirm('删除画布', `确认删除「${c.title}」？该画布上的 ${c.parts.length} 个部位会一起移除（可撤销）。`, 'del-canvas-ok', c.id);
          e.stopPropagation();
          return;
    },
    'del-canvas-ok': (el, e, act) => {
      const id = el.dataset.id;
          { const cc = S.canvases.find(x => x.id === id); if (cc && cc.locked) { closeModal(); toast('画布已锁定，已取消删除', true); return; } }
          { const cc = S.canvases.find(x => x.id === id); if (cc) pushTrash(cc, '删除'); }
          S.canvases = S.canvases.filter(c => c.id !== id);
          if (!S.canvases.length) S.canvases.push(canvasFromBodytype(D.bodytypes[0]));
          if (!S.canvases.some(c => c.id === S.active)) S.active = S.canvases[0].id;
          S.sel = null; closeModal(); renderAll(); fitView(); pushHistory(); toast('画布已删除');
          return;
    },
    'new-canvas': (el, e, act) => {
      modalNewCanvas(); return;
    },
    'import-race': (el, e, act) => {
      // t52：两种入口 —— 自动识别（默认扫整个模组文件夹）或手动指定 BodyDef 文件夹
          RT.pendingRace = null;
          modalImportRace();
          return;
    },
    'race-pick-auto': (el, e, act) => {
      closeModal();
          RT.pendingBodyFiles = [];
          RT.dirPurpose = 'race';
          $('#dirInput').click();
          return;
    },
    'race-pick-bodydir': (el, e, act) => {
      closeModal();
          // 先选 BodyDef 文件夹，再选模组根文件夹（顺序写进弹窗，避免用户搞反）
          const bdEl = $('#bodyDirInput');
          if (!bdEl) { toast('当前页面还没更新（缺 BodyDef 选择器），请重新构建编辑器页面', true); return; }
          bdEl.click();
          return;
    },
    'race-bodydef-go': (el, e, act) => {
      // t55-B6：把用户指定的身体定义带进后续 parseRaceMod（空 = 自动）
          const sel = document.getElementById('raceBodydefPick');
          RT.pendingBodyDef = sel ? String(sel.value || '') : '';
          closeModal();
          RT.dirPurpose = 'race';
          toast(RT.pendingBodyDef ? ('已指定身体定义 ' + RT.pendingBodyDef + '，接下来选模组根文件夹') : '接下来选模组根文件夹（身体定义自动选择）');
          $('#dirInput').click();
          return;
    },
    'mode': (el, e, act) => {
      const prev = RT.modalState.mode;
          RT.modalState.mode = el.dataset.v;
          if (el.dataset.v === 'race' && (!RT.modalState.bounds || RT.modalState.bounds === 'female')) RT.modalState.bounds = 'alien';
          if (el.dataset.v !== 'race' && prev === 'race' && RT.modalState.bounds === 'alien') RT.modalState.bounds = 'female';
          modalNewCanvasRender();
          return;
    },
    'pick-race-dir': (el, e, act) => {
      RT.dirPurpose = 'race'; $('#dirInput').click(); return;
    },
    'create-canvas': (el, e, act) => {
      const st = RT.modalState; if (!st) return;
          if (st.mode === 'race' && !st.race) { toast('请先选择种族模组文件夹', true); return; }
          let c;
          if (st.mode === 'blank') {
            c = {
              id: 'cv-' + Date.now().toString(36), title: st.title || '新画布', sub: 'custom', kind: 'custom',
              doll: 'CustomDoll', bodytype: '*', gender: '*', xenotype: '*',
              bounds: boundOf(st.bounds), outline: '', desc: '', base: 'male',
              parts: [], detached: [], race: null, rjw: false, notes: '空白画布：从素材库添加部位开始。'
            };
          } else if (st.mode === 'copy') {
            const src = activeCanvas();
            c = JSON.parse(JSON.stringify(src));
            c.id = 'cv-' + Date.now().toString(36);
            c.title = st.title || (src.title + ' 异种');
            c.kind = 'custom';
            c.parts.forEach(p => p.uid = uid());
            c.detached.forEach(p => p.uid = uid());
            c.race = src.race ? { ...src.race } : null;
          } else {
            c = createRaceCanvas(st.race, st.base, st.title || st.race.modName);
            c.bounds = boundOf(st.bounds || 'alien');
            if ((st.bounds || 'alien') === 'alien') {
              // 自建种族默认带一个可见的实际显示框
              c.displayBox = { x: 0, y: 0, w: 512, h: 896, show: true, pos: 'bottom', locked: true };
              syncDisplayBox(c);
            }
          }
          S.canvases.push(c);
          S.active = c.id; S.sel = null;
          revealKindLayers(c);
          closeModal(); renderAll(); fitView(); pushHistory();
          if (c.kind === 'race' && c.race && c.race.added) {
            const first = c.parts.find(p => p.source === 'race');
            if (first) { select(first.uid); }
            toast(`已创建画布：${c.title} · 接入 ${c.race.added} 个种族部位（可拖动定位）`);
          } else {
            toast(`已创建画布：${c.title}（${c.parts.length} 部位）`);
          }
          return;
    },
    'cv-combo-do': (el, e, act) => {
      cvComboDo();
          return;
    },
    'cv-link-toggle': (el, e, act) => {
      const id = el.dataset.id;
          if (!id) return;
          if (!S.ui.linkOpen) S.ui.linkOpen = {};
          S.ui.linkOpen[id] = S.ui.linkOpen[id] === false;
          renderCanvasList();
          persist();
          return;
    },
    'canvas-alias-add': (el, e, act) => {
      canvasAliasModal();
          return;
    },
    'canvas-racealias-open': (el, e, act) => {
      canvasRaceAliasModal();
          return;
    },
    'canvas-racealias-import': (el, e, act) => {
      RT.dirPurpose = 'race-alias';
          $('#dirInput').click();
          return;
    },
    'canvas-racealias-do': (el, e, act) => {
      canvasRaceAliasDo();
          return;
    },
    'canvas-racealias-del': (el, e, act) => {
      const c = activeCanvas();
          if (c && Array.isArray(c.raceAliases)) {
            c.raceAliases = c.raceAliases.filter(x => x !== el.dataset.race);
            renderAll(); persist();
            try { saveAllCanvasFiles(true); } catch (e) { }
            try { canvasRaceAliasModal(); } catch (e) { }
          }
          return;
    },
    'canvas-alias-do': (el, e, act) => {
      canvasAliasDo();
          return;
    },
    'canvas-alias-del': (el, e, act) => {
      const c = activeCanvas();
          if (c && Array.isArray(c.bodyAliases)) {
            c.bodyAliases = c.bodyAliases.filter(x => x !== el.dataset.name);
            renderAll(); persist();
            try { saveAllCanvasFiles(true); } catch (e) { }
          }
          return;
    },
    'canvas-form-dup': (el, e, act) => {
      canvasFormDupModal();
          return;
    },
    'canvas-form-do': (el, e, act) => {
      canvasFormDupDo();
          return;
    },
    'race-pick': (el, e, act) => {
      if (!RT.pendingRace) return;
          const defName = el.dataset.race;
          const res = pickRace(RT.pendingRace, defName);
          closeModal();
          createFromRace(res);
          RT.pendingRace = null;
          return;
    },
    'fix-body-map': (el, e, act) => {
      applyBodyMapFix(); return;
    },
    'sync-body-parts': (el, e, act) => {
      syncBodyPartsFromGame(); return;
    },
    'rebuild-body-parts': (el, e, act) => {
      rebuildBodyParts(activeCanvas()); return;
    },
    'reimport-body-parts': (el, e, act) => {
      reimportRaceBodyParts(activeCanvas()); return;
    },
    'norm-box': (el, e, act) => {
      const c = activeCanvas();
          const n = normalizeBox(c);
          renderStage(); renderInspector(); fitView(); pushHistory();
          toast(n > 0 ? `已把画布缩放到 320×890（${n} 个部位一起缩放，外观不变）` : (n === 0 ? '画布已经是 320×890' : '画布没有包围盒'));
          return;
    },
    'disp-512x890': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const d = c.displayBox;
          if (d) {
            // keep whatever width/height the author typed, only make sure it is visible
            d.show = true;
            syncDisplayBox(c);
            renderStage(); renderInspector(); pushHistory();
            toast(`已显示实际显示框 ${Math.round(d.w)} × ${Math.round(d.h)}`);
            return;
          }
          const w = 512, h = 896;
          c.displayBox = { x: 0, y: 0, w, h, show: true, pos: 'bottom', locked: true };
          syncDisplayBox(c);
          renderStage(); renderInspector(); pushHistory();
          toast('已添加并显示实际显示框 512 × 896');
          return;
    },
    'disp-lock': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!c.displayBox) {
            c.displayBox = { x: 0, y: 0, w: 512, h: 896, show: true, pos: 'bottom', locked: true };
            syncDisplayBox(c);
            renderStage(); renderInspector(); pushHistory();
            toast('已添加实际显示框 512 × 896（已固定）');
            return;
          }
          c.displayBox.locked = !c.displayBox.locked;
          renderStage(); renderInspector(); pushHistory();
          toast(c.displayBox.locked ? '实际显示框已固定（不能拖动）' : '实际显示框已解除固定');
          return;
    },
    'disp-apply-height': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!displayApplyHeight(c)) return;
          syncDisplayConversionRows(c);
          if (RT.DISPLAY_LINK.toOffset) displayApplyOffset(c);
          renderStage(); renderInspector(); persist(); pushHistory();
          return;
    },
    'disp-apply-offset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!displayApplyOffset(c)) return;
          syncDisplayConversionRows(c);
          if (RT.DISPLAY_LINK.toHeight) displayApplyHeight(c);
          renderStage(); renderInspector(); persist(); pushHistory();
          return;
    },
    'disp-auto-height': (el, e, act) => {
      RT.DISPLAY_LINK.toHeight = !RT.DISPLAY_LINK.toHeight; saveDisplayLink();
          const c = activeCanvas();
          if (c && RT.DISPLAY_LINK.toHeight) displayApplyHeight(c);
          renderStage(); renderInspector(); persist();
          return;
    },
    'disp-auto-offset': (el, e, act) => {
      RT.DISPLAY_LINK.toOffset = !RT.DISPLAY_LINK.toOffset; saveDisplayLink();
          const c = activeCanvas();
          if (c && RT.DISPLAY_LINK.toOffset) displayApplyOffset(c);
          renderInspector(); persist();
          return;
    },
    'disp-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!c.displayBox) {
            c.displayBox = { x: 0, y: 0, w: 512, h: 896, show: true, pos: 'bottom', locked: true };
            syncDisplayBox(c);
            renderStage(); renderInspector(); pushHistory();
            toast('已添加并显示实际显示框 512 × 896');
            return;
          }
          c.displayBox.show = !c.displayBox.show;
          renderStage(); renderInspector(); pushHistory();
          toast(c.displayBox.show ? '实际显示框已显示' : '实际显示框已隐藏');
          return;
    },
    'note-add': (el, e, act) => {
      addNote(); return;
    },
    'note-color': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const i = +el.dataset.i;
          const n = c.stickers && c.stickers[i]; if (!n) return;
          n.color = NOTE_COLORS[(NOTE_COLORS.indexOf(n.color) + 1) % NOTE_COLORS.length];
          renderNotes(c); persist();
          return;
    },
    'disp-clear': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          delete c.displayBox;
          renderStage(); pushHistory();
          toast('已清除实际显示框');
          return;
    },
    'fix-bids': (el, e, act) => {
      const c = activeCanvas();
          const n = fixCanvasBids(c);
          renderStage(); renderTree(); renderInspector(); pushHistory();
          toast(n ? `已校正 ${n} 个部位的编号（现在导出就是官方数值）` : '所有部位编号都已经是官方数值');
          return;
    },
    'fit-bounds': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const b = partsExtent(c) || canvasBounds(c);
          c.bounds = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) };
          renderAll(); fitView(); pushHistory();
          toast('边界已按部位外接框适配');
          return;
    },
    'reset-canvas': (el, e, act) => {
      const c = activeCanvas();
          if (!c) return;
          modalConfirm('重置为模组默认', `「${c.title}」会恢复成模组 1.6 原始的部位与坐标，当前修改将被丢弃。`, 'reset-canvas-ok');
          return;
    },
    'reset-canvas-ok': (el, e, act) => {
      const c = activeCanvas();
          if (c) {
            const bt = D.bodytypes.find(b => b.id === c.base) || D.bodytypes[0];
            const fresh = canvasFromBodytype(bt);
            fresh.id = c.id;
            if (!c.rjw) { fresh.rjw = false; removeRJW(fresh); }
            const i = S.canvases.findIndex(x => x.id === c.id);
            if (i >= 0) S.canvases[i] = fresh;
            S.sel = null;
          }
          closeModal(); renderAll(); fitView(); pushHistory();
          toast('已重置为模组默认');
          return;
    },
    'rjw': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          setCanvasRJW(c, !c.rjw);
          return;
    },
    'tpl-pick-open': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          modalTplPick(c);
          return;
    },
    'tpl-pick-sel': (el, e, act) => {
      const cat = el.dataset.cat, id = el.dataset.id;
          if (!cat || !id) return;
          RT.TPL_PICK_SEL[cat] = (RT.TPL_PICK_SEL[cat] === id) ? '' : id;
          const box = document.getElementById('tplPickBody');
          if (box) {
            box.querySelectorAll(`.tpl-pick-item[data-cat="${cat}"]`).forEach(row => {
              row.classList.toggle('is-sel', row.dataset.id === RT.TPL_PICK_SEL[cat]);
            });
          }
          return;
    },
    'tpl-pick-apply-one': (el, e, act) => {
      e.stopPropagation();
          const c = activeCanvas(); if (!c) return;
          const cat = el.dataset.cat, id = el.dataset.id;
          const src = (S.canvases || []).find(x => x && x.id === id);
          if (!src || src === c) { toast('找不到该来源画布', true); return; }
          const res = applyTemplateSource(c, src, cat);
          const total = res.updated + res.added;
          if (!total) return;
          closeModal();
          renderAll(); fitView(); pushHistory(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          const cname = TPL_CATS.find(x => x.k === cat)?.label || cat;
          const sname = tplSourceName(src, cat);
          toast(`已应用${cname}来源「${sname}」：同步 ${res.updated} 项${res.added ? `，新增 ${res.added} 项` : ''}${res.unmatched ? `（${res.unmatched} 项未匹配已关闭）` : ''}`);
          return;
    },
    'tpl-pick-apply-all': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const msgs = [];
          for (const cat of TPL_CATS) {
            const id = RT.TPL_PICK_SEL[cat.k];
            if (!id) continue;
            const src = (S.canvases || []).find(x => x && x.id === id);
            if (!src || src === c) continue;
            const res = applyTemplateSource(c, src, cat.k, true);
            if (res.updated + res.added > 0) {
              msgs.push(`${cat.label}「${tplSourceName(src, cat.k)}」(${res.updated + res.added}项${res.unmatched ? `,${res.unmatched}缺` : ''})`);
            }
          }
          if (!msgs.length) { toast('请先选择至少一个来源画布', true); return; }
          closeModal();
          renderAll(); fitView(); pushHistory(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          toast('已应用来源：' + msgs.join(' · '));
          return;
    },
    'tpl-reapply': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const cat = el.dataset.cat;
          ensureCanvasTplMeta(c);
          const rec = c.tplApplied[cat];
          const src = rec && (S.canvases || []).find(x => x && x.id === rec.id);
          if (!src || src === c) { toast('原来源画布已不存在，请重新选择', true); return; }
          const res = applyTemplateSource(c, src, cat);
          if (!(res.updated + res.added)) return;
          renderAll(); fitView(); pushHistory(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          const cname = TPL_CATS.find(x => x.k === cat)?.label || cat;
          toast(`已重新应用${cname}来源「${tplSourceName(src, cat)}」：同步 ${res.updated} 项${res.added ? `，新增 ${res.added} 项` : ''}${res.unmatched ? `（${res.unmatched} 项未匹配）` : ''}`);
          return;
    },
    'tpl-clear': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const cat = el.dataset.cat;
          clearTemplateSource(c, cat);
          try { saveAllCanvasFiles(true); } catch (e) { }
          return;
    },
    'tpl-src-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const cat = el.dataset.cat;
          if (!['body', 'organ', 'bone'].includes(cat)) return;
          ensureCanvasTplMeta(c);
          const next = !c.tplSrc[cat].on;
          c.tplSrc[cat].on = next;
          if (next && !c.tplSrc[cat].name.trim()) {
            c.tplSrc[cat].name = String(c.title || c.doll || '').trim();
          }
          renderInspector(); pushHistory(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          const cname = TPL_CATS.find(x => x.k === cat)?.label || cat;
          toast(next ? `已将当前画布设为「${cname}」可选来源画布` : `已取消当前画布的「${cname}」来源开关`);
          return;
    },
    'skel2': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          setCanvasSkel2(c, !(c.skel2 && c.skel2.on));
          return;
    },
    'skel2-reapply': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const n = applySkel2(c);
          renderAll(); fitView(); pushHistory(); persist();
          toast(n ? `已重新套用第二套骨骼（${n} 根${(c.skel2 && c.skel2.unmatched) ? `，未匹配 ${c.skel2.unmatched}` : ''}）`
            : '没有可套用的骨骼：确认这张画布有女性种族部位表', !n);
          return;
    },
    'skel2-sync': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const n = syncSkel2FromSource(c);
          renderAll(); fitView(); pushHistory(); persist();
          toast(n ? `已从源头同步 ${n} 根骨骼（${(c.skel2Sync && c.skel2Sync.added) ? `新补 ${c.skel2Sync.added} 根 · ` : ''}保留原有 id 与层级）`
            : '同步失败：确认源头画布（Common · 骨骼源头）里有 14 根骨骼', !n);
          return;
    },
    'rjw-vis': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const list = c.parts.filter(p => p.source === 'rjw');
          if (!list.length) { toast('这张画布还没有 RJW 部位：在「全局属性 → RJW 器官」里启用', true); return; }
          const anyVisible = list.some(p => p.vis !== false);
          list.forEach(p => { p.vis = !anyVisible; });
          renderStage(); renderTree(); renderInspector(); renderStatus(); pushHistory();
          toast(anyVisible ? '已隐藏 RJW 部位' : '已显示 RJW 部位');
          return;
    },
    'rjw-resync': (el, e, act) => {
      const c = activeCanvas(); if (!c || !c.rjw) return;
          removeRJW(c);
          const n = ensureRJW(c);
          renderAll(); fitView(); pushHistory();
          toast(`已按「${c.doll}」重新生成 ${n} 个 RJW 部位`);
          return;
    },
    'rjw-show-all': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.parts.filter(p => p.source === 'rjw').forEach(p => { p.vis = true; });
          renderStage(); renderTree(); renderInspector(); pushHistory();
          toast('RJW 部位已全部显示');
          return;
    },
    'rjw-hide-all': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.parts.filter(p => p.source === 'rjw').forEach(p => { p.vis = false; });
          renderStage(); renderTree(); renderInspector(); pushHistory();
          toast('RJW 部位已全部隐藏');
          return;
    },
    'flag': (el, e, act) => {
      const f = el.dataset.flag;
          S.flags[f] = !S.flags[f];
          renderStage(); renderKindChips();
          if (S.tab === 'inspect' || S.tab === 'global') renderInspector();
          return;
    },
    'outline-import': (el, e, act) => {
      const c = activeCanvas();
          if (!c) { toast('先在左边选一张画布', true); return; }
          try { if (document.querySelector('.modal')) closeModal(); } catch (e) { }
          const oi = $('#outlineInput');
          if (oi) oi.click();
          return;
    },
    'outline-pick': (el, e, act) => {
      modalOutlinePick();
          return;
    },
    'outline-pick-do': (el, e, act) => {
      const c = activeCanvas();
          const key = el.dataset.key || '';
          if (!c || !key) return;
          c.outline = key;
          S.flags.outline = true;
          closeModal();
          renderAll(); persist(); pushHistory();
          try { saveAllCanvasFiles(true); } catch (e) { }
          toast('已切换轮廓贴图：' + key.split('/').pop());
          return;
    },
    'canvas-dup-full': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          duplicateFullCanvas(c);
          return;
    },
    'canvas-inject-open': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          modalCanvasInject(c);
          return;
    },
    'canvas-inject-sel': (el, e, act) => {
      const id = el.dataset.id;
          if (!id) return;
          const st = RT.INJECT_PICK || (RT.INJECT_PICK = { srcId: '', q: '', layout: true, hair: true, variants: true });
          st.srcId = (st.srcId === id) ? '' : id;
          const box = document.getElementById('injectCanvasList');
          if (box) {
            box.querySelectorAll('.tpl-pick-item').forEach(row => {
              row.classList.toggle('is-sel', row.dataset.id === st.srcId);
            });
          }
          return;
    },
    'canvas-inject-now': (el, e, act) => {
      e.stopPropagation();
          const c = activeCanvas(); if (!c) return;
          const id = el.dataset.id;
          const src = (S.canvases || []).find(x => x && x.id === id);
          if (!src || src === c) { toast('找不到该来源画布', true); return; }
          const st = RT.INJECT_PICK || { layout: true, hair: true, variants: true };
          closeModal();
          injectFromCanvas(c, src, { layout: !!st.layout, hair: !!st.hair, variants: !!st.variants });
          return;
    },
    'canvas-inject-run': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const st = RT.INJECT_PICK || {};
          if (!st.srcId) { toast('请先点选一张要注入的来源画布', true); return; }
          const src = (S.canvases || []).find(x => x && x.id === st.srcId);
          if (!src || src === c) { toast('找不到该来源画布', true); return; }
          closeModal();
          injectFromCanvas(c, src, { layout: !!st.layout, hair: !!st.hair, variants: !!st.variants });
          return;
    },
    'canvas-default-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          toggleCanvasDefault(c);
          return;
    },
    'canvas-show-eyes': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.alwaysShowEyes = !c.alwaysShowEyes;
          persist();
          try { saveSingleCanvasAndIndex(c, true); } catch (e) { }
          renderInspector(); pushHistory();
          toast(c.alwaysShowEyes ? '已开启：本画布在游戏内始终显示眼睛（需重新导出补丁生效）' : '已关闭：本画布眼睛恢复跟随原版 NHT 全局设置');
          return;
    },
    'scope-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const k = el.dataset.scope;
          if (!NHT_BODY_SCOPES.includes(k)) return;
          const cur = normalizeBodyScopes(c.bodyScopes);
          let next;
          if (cur.includes(k)) {
            if (cur.length <= 1) { toast('至少保留一个适用体型', true); return; }
            next = cur.filter(x => x !== k);
          } else {
            next = NHT_BODY_SCOPES.filter(x => cur.includes(x) || x === k);
          }
          c.bodyScopes = next;
          renderCanvasList(); renderInspector(); pushHistory(); persist();
          try { saveSingleCanvasAndIndex(c, true); } catch (e) { }
          return;
    },
    'scope-preset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const pr = el.dataset.preset;
          if (pr === 'all') c.bodyScopes = NHT_BODY_SCOPES.slice();
          else if (pr === 'adult') c.bodyScopes = ['Male', 'Female', 'Fat', 'Hulk'];
          else if (pr === 'kid') c.bodyScopes = ['Kid'];
          renderCanvasList(); renderInspector(); pushHistory(); persist();
          try { saveSingleCanvasAndIndex(c, true); } catch (e) { }
          return;
    },
    'outline-edit-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          S.ui.outlineEdit = !S.ui.outlineEdit;
          if (S.ui.outlineEdit) {
            S.flags.outline = true;
            S.sel = null;
            toast('轮廓调整模式：直接在画布上拖动移动，拖动右下角蓝点缩放');
          }
          renderStage(); renderInspector();
          return;
    },
    'outline-xform-reset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.outlineTransform = { x: 0, y: 0, sx: 1, sy: 1 };
          renderStage(); renderInspector(); pushHistory(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          toast('已复位轮廓贴图位置与缩放');
          return;
    },
    'outline-reset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const bt = (D.bodytypes || []).find(b => b.id === c.base)
            || (D.bodytypes || []).find(b => b.doll === c.doll)
            || (D.bodytypes || []).find(b => b.id === 'female')
            || (D.bodytypes || [])[0];
          c.outline = (bt && bt.outline) || 'HediffTab/Baseliner/Female/Outline';
          c.outlineTransform = { x: 0, y: 0, sx: 1, sy: 1 };
          renderAll(); persist(); pushHistory();
          try { saveAllCanvasFiles(true); } catch (e) { }
          toast('已恢复默认轮廓贴图：' + c.outline);
          return;
    },
    'kind': (el, e, act) => {
      const k = el.dataset.kind;
          const show = S.kinds[k] === false;
          S.kinds[k] = show;
          const c = activeCanvas();
          if (c) c.parts.filter(p => p.kind === k).forEach(p => { if (show) p.vis = true; });
          renderStage(); renderTree(); renderKindChips();
          return;
    },
    'stage-bg-toggle': (el, e, act) => {
      S.flags.stageLight = !S.flags.stageLight;
          const on = !!S.flags.stageLight;
          const stEl = $('#stage');
          if (stEl) stEl.classList.toggle('is-light-bg', on);
          const btn = $('#stageBgBtn');
          if (btn) {
            btn.classList.toggle('is-light', on);
            btn.title = on ? '切换画布背景：当前白色（点击切回黑色）' : '切换画布背景：当前黑色（点击切为白色）';
          }
          persist();
          toast(on ? '画布背景已切换为白色' : '画布背景已切换为黑色');
          return;
    },
    'zoom-in': (el, e, act) => {
      zoomAt(S.view.z * 1.2, $('#stage').getBoundingClientRect().left + $('#stage').clientWidth / 2, $('#stage').getBoundingClientRect().top + $('#stage').clientHeight / 2); return;
    },
    'zoom-out': (el, e, act) => {
      zoomAt(S.view.z / 1.2, $('#stage').getBoundingClientRect().left + $('#stage').clientWidth / 2, $('#stage').getBoundingClientRect().top + $('#stage').clientHeight / 2); return;
    },
    'fit': (el, e, act) => {
      fitView(); return;
    },
  });
}
