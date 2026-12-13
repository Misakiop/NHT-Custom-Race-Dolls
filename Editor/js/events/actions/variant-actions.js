/* ==========================================================================
   events/actions/variant-actions.js (46 actions)
   ========================================================================== */

import { canvasBounds } from '../../core/geometry.js';
import { persist, pushHistory } from '../../core/history.js';
import { RT, S } from '../../core/state.js';
import { $, esc, icon, round } from '../../core/utils.js';
import { applyGeneState } from '../../domain/gene-bake.js';
import { activeCanvas, byUid } from '../../domain/model.js';
import { updateVariantDock } from '../../domain/validation.js';
import { geneMatrixData, modalVariantImport, presetGenes, saveVariantTexture, variantExtraMap, variantExtraRec, variantIsExtraUid, variantPartRec, variantRecActive, variantState } from '../../domain/variant.js';
import { saveAllCanvasFiles } from '../../services/canvas-store.js';
import { partDefNamePool } from '../../services/xml-export.js';
import { activeInspectorPart, openVariantPartEdit, saveVarPartObj } from '../../ui/detail-windows.js';
import { renderInspector } from '../../ui/inspector.js';
import { closeModal, openModal, toast } from '../../ui/modal-toast.js';
import { renderTree } from '../../ui/part-tree.js';
import { renderAll, renderTabs } from '../../ui/render-root.js';
import { renderKindChips, renderOverlay, renderSelInfo, renderStage } from '../../ui/stage.js';
import { addVariantPartModalBodyHTML, closeVariantGeomFloat, modalAddVariantPart, renderAddVariantPartList, renderVariantPane, renderVariantPickBody, syncVariantGeomFloat, variantAddPartCreate, variantCropPart, variantGeomCtx, variantPickIsOpen, variantPickLimit, variantPickLimitFor, variantPickModal, variantPickOpen, variantPickUid, variantSetRec, variantVisboxToHit } from '../../ui/variant-pane.js';
import { registerActions } from './registry.js';

export function registerVariantActions() {
  registerActions({
    'variant-import': (el, e, act) => {
      modalVariantImport();
          return;
    },
    'variant-add-manual': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!Array.isArray(c.colorVariants)) c.colorVariants = [];
          const nv = { id: 'v' + Date.now().toString(36) + c.colorVariants.length, label: '新异种', hediff: '', xenotype: '', headType: '', races: [], parts: {}, priority: 0 };
          c.colorVariants.push(nv);
          if (!S.ui.variantSel) S.ui.variantSel = {};
          S.ui.variantSel[c.id] = nv.id;
          renderAll(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          return;
    },
    'variant-race-toggle': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const rn = String(el.dataset.race || '').trim();
          if (!rn) return;
          if (!Array.isArray(v.races)) v.races = [];
          const idx = v.races.indexOf(rn);
          if (idx >= 0) v.races.splice(idx, 1);
          else v.races.push(rn);
          renderVariantPane(); persist();
          try { saveAllCanvasFiles(true); } catch (e) { }
          return;
    },
    'variant-import-mod': (el, e, act) => {
      closeModal();
          RT.dirPurpose = 'variants';
          RT.pendingRace = null;
          const di = document.getElementById('dirInput');
          if (di) di.click();
          return;
    },
    'variant-import-xml': (el, e, act) => {
      closeModal();
          const xi = document.getElementById('variantXmlInput');
          if (xi) xi.click();
          return;
    },
    'scan-follow': (el, e, act) => {
      const c0 = activeCanvas();
          if (!c0 || !c0.race) { toast('这张画布不是从种族模组导入的', true); return; }
          RT.dirPurpose = 'scan-follow';
          $('#dirInput').click();
          return;
    },
    'gene-looks': (el, e, act) => {
      RT.dirPurpose = 'gene-looks';
          RT.pendingRace = null;
          const gi = document.getElementById('dirInput');
          if (gi) gi.click();
          return;
    },
    'gene-look-go': (el, e, act) => {
      const uids = [...document.querySelectorAll('#modalRoot input[type="checkbox"]')]
            .filter(x => x.checked).map(x => x.value);
          const fn = S.ui && S.ui.geneLookResolve;
          if (S.ui) S.ui.geneLookResolve = null;
          closeModal();
          if (fn) fn(uids);
          return;
    },
    'gene-look-cancel': (el, e, act) => {
      const fn = S.ui && S.ui.geneLookResolve;
          if (S.ui) S.ui.geneLookResolve = null;
          closeModal();
          if (fn) fn(null);
          return;
    },
    'variant-dock-toggle': (el, e, act) => {
      S.ui.variantDockClosed = !S.ui.variantDockClosed;
          updateVariantDock(activeCanvas());
          persist();
          return;
    },
    'variant-select': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const id = el.dataset.id;
          const v = (c.colorVariants || []).find(x => x.id === id);
          if (v && v.gen && Array.isArray(v.genes)) {
            if (!c.geneGroups) c.geneGroups = [];
            if (!c.geneState) c.geneState = {};
            c.geneGroups.forEach(g => {
              const hit = (g.genes || []).find(gn => v.genes.indexOf(gn) >= 0);
              c.geneState[g.key] = hit || '';
            });
          }
          const prevSel = S.sel;
          if (S.varSel && S.varSel.vid !== id) S.varSel = null;
          S.ui.variantSel[c.id] = id;
          closeVariantGeomFloat(false);
          // t58/t59-A5：切异种后，原来选中的专属部位在新异种里已解析不到 —— 清掉选择，避免右侧设置页写错记录
          try {
            if (prevSel && !byUid(prevSel)) S.sel = null;
          } catch (e) { }
          renderVariantPane(); renderStage(); persist();
          return;
    },
    'variant-part-group': (el, e, act) => {
      if (!S.ui.variantPartOpen) S.ui.variantPartOpen = {};
          const g = el.dataset.g || '';
          S.ui.variantPartOpen[g] = S.ui.variantPartOpen[g] === false;
          renderVariantPane();
          return;
    },
    'gene-cell': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const m = geneMatrixData(c); if (!m) return;
          if (!c.geneState) c.geneState = {};
          c.geneState[m.skin.key] = el.dataset.skin || '';
          c.geneState[m.glow.key] = el.dataset.glow || '';
          closeVariantGeomFloat(false);
          const v = applyGeneState(c);
          renderVariantPane(); renderStage(); persist();
          if (!v && (el.dataset.skin || el.dataset.glow)) toast('这个基因状态还没有生成异种', true);
          return;
    },
    'gene-preset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const v = (c.colorVariants || []).find(x => x.id === el.dataset.id);
          if (!v) return;
          const m = geneMatrixData(c); if (!m) return;
          let gs = presetGenes(v);
          if (!gs.length) {
            // 旧导入的 Xenotype 异种没有 xenoGenes：Depthborn = 默认皮肤 + Blue；
            // Chemskin = Chemskin + Blue。这样两个预设都能落到“base + 发光层”。
            const key = String((v.xenotype || '') + ' ' + (v.label || '') + ' ' + (v.id || ''));
            const blue = (m.glow.genes || []).find(g => /blue/i.test(g)) || (m.glow.genes || [])[0] || '';
            const chem = (m.skin.genes || []).find(g => /chemskin/i.test(g)) || '';
            if (/depthborn/i.test(key)) gs = blue ? [blue] : [];
            else if (/chemskin/i.test(key)) gs = [chem, blue].filter(Boolean);
            if (gs.length && (!Array.isArray(v.xenoGenes) || !v.xenoGenes.length)) v.xenoGenes = gs.slice();
          }
          if (!gs.length) { toast('这个预设没有基因信息，先重新导入它的 XenotypeDef', true); return; }
          if (!c.geneState) c.geneState = {};
          c.geneState[m.skin.key] = (m.skin.genes || []).find(g => gs.indexOf(g) >= 0) || '';
          c.geneState[m.glow.key] = (m.glow.genes || []).find(g => gs.indexOf(g) >= 0) || '';
          closeVariantGeomFloat(false);
          const hit = applyGeneState(c);
          renderVariantPane(); renderStage(); persist();
          if (!hit) toast('这个预设对应的基因状态还没有生成异种', true);
          return;
    },
    'variant-scope': (el, e, act) => {
      S.ui.variantScope = el.dataset.v === 'all' ? 'all' : 'over';
          renderVariantPane();
          return;
    },
    'variant-base': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          closeVariantGeomFloat(false);
          if (S.varSel && S.varSel.cid === c.id) { S.varSel = null; S.sel = null; }
          S.ui.variantSel[c.id] = null;
          renderVariantPane(); renderStage(); renderInspector(); return;
    },
    'variant-del': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const v = (c.colorVariants || []).find(x => x.id === el.dataset.id);
          if (!v) return;
          openModal(`<div style="width:min(430px,92vw)">
            <div class="modal__head"><span class="idx">VARIANT</span><h3>删除异种</h3>
              <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
            <div class="modal__body"><p class="mini-note">删除「${esc(v.label || v.id)}」以及它的部位覆盖吗？此操作只影响当前画布。</p></div>
            <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button>
              <button class="btn btn--danger" data-act="variant-del-do" data-id="${esc(v.id)}">删除</button></div></div>`);
          return;
    },
    'variant-del-do': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          closeVariantGeomFloat(false);
          if (S.varSel && S.varSel.vid === el.dataset.id) { S.varSel = null; S.sel = null; }
          c.colorVariants = (c.colorVariants || []).filter(v => v.id !== el.dataset.id);
          S.ui.variantSel[c.id] = null;
          closeModal(); renderAll(); persist(); saveAllCanvasFiles(true); return;
    },
    'variant-inherit': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid;
          const baseP = uid ? (c.parts || []).find(x => x.uid === uid) : null;
          if (!baseP || !baseP.img) { toast('找不到可继承的基础部位贴图', true); return; }
          const curRec = variantPartRec(v, uid);
          if (!curRec) variantSetRec(v, uid, { inheritImg: true }, false);
          else if (!curRec.img && !curRec.inheritImg) {
            const next = Object.assign({}, curRec, { inheritImg: true });
            variantSetRec(v, uid, next, false);
          }
          renderVariantPane(); persist(); saveAllCanvasFiles(true);
          openVariantPartEdit(uid, false);
          return;
    },
    'variant-inherit-pick': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v || !variantPickUid) return;
          const uid = variantPickUid;
          const baseP = (c.parts || []).find(x => x.uid === uid);
          if (!baseP || !baseP.img) { toast('找不到可继承的基础部位贴图', true); return; }
          const prev = variantPartRec(v, uid) || {};
          const next = Object.assign({}, prev, { inheritImg: true });
          delete next.img; delete next.gray; delete next.auto;
          variantSetRec(v, uid, next, false);
          closeModal();
          renderVariantPane(); persist(); saveAllCanvasFiles(true);
          openVariantPartEdit(uid, false);
          toast('已切回继承原部位贴图（保留已调坐标）');
          return;
    },
    'variant-inherit-inline': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid || (S.varSel && S.varSel.uid);
          if (!uid) return;
          const baseP = (c.parts || []).find(x => x.uid === uid);
          if (!baseP || !baseP.img) { toast('找不到可继承的基础部位贴图', true); return; }
          const prev = variantPartRec(v, uid) || {};
          const next = Object.assign({}, prev, { inheritImg: true });
          delete next.img; delete next.gray; delete next.auto;
          variantSetRec(v, uid, next, false);
          renderStage(); renderInspector(); renderVariantPane(); persist(); saveAllCanvasFiles(true);
          toast('已切回继承原部位贴图（保留已调坐标）');
          return;
    },
    'variant-edit-back': (el, e, act) => {
      S.varSel = null; S.sel = null;
          S.tab = 'variant';
          renderTabs(); renderStage(); renderOverlay(); renderVariantPane(); renderSelInfo(); renderTree();
          return;
    },
    'variant-part-hide': (el, e, act) => {
      const p = activeInspectorPart();
          if (!p || !p._varEdit || p._varEdit.isExtra) return;
          p.hide = !p.hide;
          saveVarPartObj(p);
          renderInspector(); renderVariantPane(); pushHistory();
          toast(p.hide ? '已设为在此异种中隐藏该部位' : '已恢复显示该部位');
          return;
    },
    'var-extra-kind': (el, e, act) => {
      const p = activeInspectorPart();
          if (!p || !p._varEdit || !p._varEdit.isExtra) return;
          const nk = (el.dataset.v === 'organ' || el.dataset.v === 'bone') ? el.dataset.v : 'body';
          p.kind = nk;
          p.group = nk;
          if (nk === 'organ' || nk === 'bone') S.kinds[nk] = true;
          saveVarPartObj(p);
          renderInspector(); renderVariantPane(); renderKindChips(); pushHistory();
          toast('归属视图已切到：' + (nk === 'organ' ? '器官视图' : (nk === 'bone' ? '骨骼视图' : '外形视图')));
          return;
    },
    'variant-geom': (el, e, act) => {
      const uid = el.dataset.uid;
          if (!uid) return;
          openVariantPartEdit(uid, el.dataset.extra === '1');
          return;
    },
    'variant-geom-close': (el, e, act) => {
      closeVariantGeomFloat(true); renderVariantPane(); return;
    },
    'variant-geom-do': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid || (RT.VG_FLOAT && RT.VG_FLOAT.uid);
          if (!uid) return;
          const rec = variantPartRec(v, uid) || variantExtraRec(v, uid);
          const isExtra = variantIsExtraUid(v, uid) || !!(v.extraParts && v.extraParts[uid]);
          if (!rec || (isExtra ? !rec.img : !variantRecActive(rec))) return;
          const next = Object.assign({}, rec);
          const baseP = isExtra ? null : (c.parts || []).find(x => x.uid === uid);
          const fields = [['x', 'vgX'], ['y', 'vgY'], ['sx', 'vgSX'], ['sy', 'vgSY']];
          fields.forEach(([key, id]) => {
            const raw = (document.getElementById(id) || {}).value;
            if (raw == null || String(raw).trim() === '') { delete next[key]; return; }
            const n = Number(raw);
            if (!Number.isFinite(n) || ((key === 'sx' || key === 'sy') && n <= 0)) { delete next[key]; return; }
            if (!Number.isFinite(rec[key]) && baseP && Number.isFinite(baseP[key]) && Math.abs(n - round(baseP[key], 2)) < 0.001) {
              delete next[key];
              return;
            }
            next[key] = n;
          });
          variantSetRec(v, uid, next, isExtra);
          closeVariantGeomFloat(false);
          renderVariantPane(); renderStage(); persist(); saveAllCanvasFiles(true); return;
    },
    'variant-geom-flip': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          ctx.r.flip = !((ctx.r.flip != null) ? ctx.r.flip : ctx.p.flip);
          renderStage(); renderVariantPane(); syncVariantGeomFloat(true); persist();
          return;
    },
    'variant-geom-rotreset': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          ctx.r.rot = 0;
          renderStage(); renderVariantPane(); syncVariantGeomFloat(true); persist();
          return;
    },
    'variant-geom-screset': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          ctx.r.sx = 1; ctx.r.sy = 1; delete ctx.r.auto;
          renderStage(); renderVariantPane(); syncVariantGeomFloat(true); persist();
          return;
    },
    'variant-geom-hitreset': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          // t52：异种专属部位的命中框存在它自己的记录里
          delete (ctx.isExtra ? ctx.r : ctx.p).hbox;
          renderStage(); renderVariantPane(); syncVariantGeomFloat(true); persist();
          toast('命中框已复位');
          return;
    },
    'variant-geom-crop': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          variantCropPart(ctx);
          return;
    },
    'variant-geom-visbox': (el, e, act) => {
      const ctx = variantGeomCtx(); if (!ctx) return;
          variantVisboxToHit(ctx);
          return;
    },
    'variant-geom-reset': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid || (S.varSel && S.varSel.uid) || (RT.VG_FLOAT && RT.VG_FLOAT.uid);
          if (!uid) return;
          const rec = variantPartRec(v, uid) || variantExtraRec(v, uid);
          const isExtra = variantIsExtraUid(v, uid) || !!(v.extraParts && v.extraParts[uid]);
          if (!rec || (isExtra ? !(rec.img || rec.isNewDecor) : !variantRecActive(rec))) return;
          let next;
          if (isExtra && rec.isNewDecor) {
            const b = canvasBounds(c);
            next = Object.assign({}, rec, {
              x: round(b.x + b.w / 2, 1),
              y: round(b.y + b.h / 2, 1),
              sx: 1, sy: 1, rot: 0, flip: false,
            });
            delete next.hbox;
          } else {
            // t56-R1：「恢复默认」只复位几何/位置，身份字段（defName/标签/灰图）必须保留 ——
            // 否则专属部位会丢掉 name，导出时被判非法名而整行跳过。
            next = rec.img ? { img: rec.img } : { inheritImg: true };
            if (isExtra) {
              if (rec.defName) next.defName = rec.defName;
              if (rec.name) next.name = rec.name;
              if (rec.label) next.label = rec.label;
            }
            if (rec.gray) next.gray = rec.gray;
          }
          // asExtra 必须显式传：extra 的记录若写进 v.parts 会变成悬空覆盖
          variantSetRec(v, uid, next, isExtra);
          syncVariantGeomFloat(true);
          renderVariantPane(); renderStage(); renderOverlay(); renderInspector(); persist();
          toast('已恢复默认坐标与缩放');
          return;
    },
    'variant-pick': (el, e, act) => {
      variantPickModal(el.dataset.uid || (S.varSel && S.varSel.uid)); return;
    },
    'variant-pick-group': (el, e, act) => {
      const key = el.dataset.key || '';
          variantPickOpen[key] = !variantPickIsOpen(key);
          renderVariantPickBody();
          return;
    },
    'variant-pick-more': (el, e, act) => {
      const key = el.dataset.key || '';
          variantPickLimit[key] = variantPickLimitFor(key) + 240;
          renderVariantPickBody();
          return;
    },
    'variant-set': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v || !variantPickUid) return;
          const uid = variantPickUid;
          const isNewPart = RT.variantPickNew;
          RT.variantPickNew = false;
          const src = el.dataset.p;
          (async () => {
            const saved = await saveVariantTexture(c, v, uid, src, RT.variantPickCrop);
            if (!saved || !saved.img) { toast('保存异种贴图失败', true); return; }
            if (isNewPart) {
              // t58 起「+ 添加部位」走 modalAddVariantPart，不再经过这里；保留为旧入口的兜底（无 defName 时导出会跳过该行）
              const nm = String(RT.variantPickNewName || '').trim();
              RT.variantPickNewName = '';
              const base = /^[A-Za-z0-9_]+$/.test(nm) ? nm
                : String(saved.img).split('/').pop().replace(/\.[^.]+$/, '').replace(/_/g, ' ');
              const rec = {
                img: saved.img, name: base, uid,
                layer: 20, x: 0, y: 0, sx: 1, sy: 1, rot: 0, hb: [0.9, 0.9],
              };
              if (saved.gray) rec.gray = saved.gray;
              variantExtraMap(v)[uid] = rec;
            } else {
              if (!v.parts) v.parts = {};
              // 替换已有贴图时保留坐标；异种专属部位的记录不在 v.parts 里
              const prev = variantPartRec(v, uid) || variantExtraRec(v, uid) || {};
              const next = Object.assign({}, prev, { img: saved.img });
              delete next.inheritImg; delete next.auto; delete next.texRef;
              if (saved.gray) next.gray = saved.gray; else delete next.gray;
              variantSetRec(v, uid, next);
            }
            closeModal();
            renderVariantPane(); renderAll(); persist(); saveAllCanvasFiles(true);
            if (S.varSel && S.varSel.uid === uid) { try { renderInspector(); } catch (e) { } }
            // 新建后直接打开调整页，省得用户再找一次
            if (isNewPart) { try { openVariantPartEdit(uid, true); } catch (e) { } }
          })();
          return;
    },
    'variant-add-part': (el, e, act) => {
      // t58：不再要求手填 defName —— 弹窗里支持新增异种专属装饰或从模组自带部位中挑选
          modalAddVariantPart();
          return;
    },
    'variant-add-mode': (el, e, act) => {
      if (!S.ui) S.ui = {};
          const curNm = document.getElementById('vpDecorName');
          if (curNm) S.ui.addVpName = curNm.value;
          S.ui.addVpMode = el.dataset.v === 'bind' ? 'bind' : 'decor';
          const body = document.getElementById('vpAddModalBody');
          if (body) body.innerHTML = addVariantPartModalBodyHTML(activeCanvas());
          if (S.ui.addVpMode === 'bind') renderAddVariantPartList();
          return;
    },
    'variant-add-kind': (el, e, act) => {
      if (!S.ui) S.ui = {};
          const curNm = document.getElementById('vpDecorName');
          if (curNm) S.ui.addVpName = curNm.value;
          S.ui.addVpKind = (el.dataset.v === 'organ' || el.dataset.v === 'bone') ? el.dataset.v : 'body';
          const body = document.getElementById('vpAddModalBody');
          if (body) body.innerHTML = addVariantPartModalBodyHTML(activeCanvas());
          return;
    },
    'variant-add-decormode': (el, e, act) => {
      if (!S.ui) S.ui = {};
          const curNm = document.getElementById('vpDecorName');
          if (curNm) S.ui.addVpName = curNm.value;
          S.ui.addVpDecorMode = el.dataset.v === 'named' ? 'named' : 'sticker';
          const body = document.getElementById('vpAddModalBody');
          if (body) body.innerHTML = addVariantPartModalBodyHTML(activeCanvas());
          return;
    },
    'variant-add-part-pick': (el, e, act) => {
      if (!S.ui) S.ui = {};
          S.ui.addVpSel = String(el.dataset.dn || '');
          const nameEl = document.getElementById('vpPartName');
          const errEl = document.getElementById('vpPartErr');
          if (errEl) errEl.textContent = '';
          if (nameEl && !String(nameEl.value || '').trim()) {
            const pool = partDefNamePool(activeCanvas());
            nameEl.value = String(S.ui.addVpSel).split('_').pop() || pool.get(S.ui.addVpSel) || '';
          }
          renderAddVariantPartList();
          return;
    },
    'variant-add-part-do': (el, e, act) => {
      variantAddPartCreate();
          return;
    },
    'variant-extra-del': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid;
          try { closeVariantGeomFloat(false); } catch (e) { }
          if (S.varSel && S.varSel.uid === uid) { S.varSel = null; S.sel = null; S.tab = 'variant'; renderTabs(); }
          if (v.extraParts && uid) delete v.extraParts[uid];
          renderVariantPane(); renderAll(); persist(); saveAllCanvasFiles(true);
          toast('已删除这个异种专属部位');
          return;
    },
    'variant-clear': (el, e, act) => {
      const c = activeCanvas(); const v = c && variantState(c); if (!v) return;
          const uid = el.dataset.uid;
          if (RT.VG_FLOAT && RT.VG_FLOAT.uid === uid) { try { closeVariantGeomFloat(false); } catch (e) { } }
          if (S.varSel && S.varSel.uid === uid) { S.varSel = null; S.sel = null; S.tab = 'variant'; renderTabs(); }
          // t52：异种专属部位没有基础部位可回退，删掉整条记录
          if (uid && variantIsExtraUid(v, uid)) { if (v.extraParts) delete v.extraParts[uid]; }
          else if (v.parts) delete v.parts[uid];
          renderVariantPane(); renderAll(); persist(); saveAllCanvasFiles(true); return;
    },
  });
}
