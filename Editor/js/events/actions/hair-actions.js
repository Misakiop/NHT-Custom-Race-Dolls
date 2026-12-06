/* ==========================================================================
   events/actions/hair-actions.js (50 actions)
   ========================================================================== */

import { persist, pushHistory } from '../../core/history.js';
import { RT, S } from '../../core/state.js';
import { $ } from '../../core/utils.js';
import { activeHairSet, applyHair, archiveHairSetToCustom, archiveHairTextureToCustom, clearHairRef, hairColorModeOn, hairCustomFolderOf, hairSetBy, hairSetId, hairSetsOf, resetHairFit, setHairZ, syncHairSetFitLive, toggleHairLock, toggleHairVis } from '../../domain/hair.js';
import { activeCanvas } from '../../domain/model.js';
import { customCat } from '../../services/custom-textures.js';
import { closeHairPickFloat, openHairPickModal, renderHairPane, syncHairSwitches } from '../../ui/hair-pane.js';
import { openHairModeMenu, setHairMode } from '../../ui/hit-test.js';
import { renderInspector } from '../../ui/inspector.js';
import { renderRefDock } from '../../ui/library-pane.js';
import { closeModal, toast } from '../../ui/modal-toast.js';
import { paintHairPreview, renderKindChips, renderStage } from '../../ui/stage.js';
import { registerActions } from './registry.js';

export function registerHairActions() {
  registerActions({
    'refdock-toggle': (el, e, act) => {
      const shutNow = S.ui.refDockShut !== false;   // 与 renderRefDock 的默认值保持一致
          S.ui.refDockShut = !shutNow;
          renderRefDock();
          return;
    },
    'hair-mode': (el, e, act) => {
      openHairModeMenu(); return;
    },
    'hair-mode-preview': (el, e, act) => {
      closeModal(); setHairMode(true, 'preview'); return;
    },
    'hair-mode-ref': (el, e, act) => {
      closeModal(); setHairMode(true, 'ref'); return;
    },
    'scale-hair': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.scaleHair = c.scaleHair === false;
          renderStage(); renderInspector(); persist(); pushHistory();
          toast(c.scaleHair ? '发型将跟随整体缩放' : '发型不再跟随整体缩放');
          return;
    },
    'hair-follow': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairFollowOffset = (c.hairFollowOffset === false);      // 只切自己，不再顺手打开「发型重绘」
          renderStage(); renderInspector(); syncHairSwitches(); persist(); pushHistory();
          toast(c.hairFollowOffset !== false ? '已开启：发型跟随导出偏移' : '已关闭：发型跟随导出偏移');
          return;
    },
    'hair-pick-files': (el, e, act) => {
      const modInp = document.getElementById('hiModInput');
          const subInp = document.getElementById('hiSubInput');
          const modVal = modInp ? modInp.value.trim() : '';
          const subVal = subInp ? subInp.value.trim() : '';
          if (modInp && !modVal) {
            const err = document.getElementById('hiErr');
            if (err) err.textContent = '请先选择或输入模组名（用于创建大文件夹）';
            modInp.focus();
            return;
          }
          RT.PENDING_HAIR_TARGET = { mod: modVal || customCat(), sub: subVal };
          closeModal();
          $('#hairInput').click();
          return;
    },
    'hair-pick-dir': (el, e, act) => {
      closeModal(); RT.dirPurpose = 'hair'; RT.pendingRace = null; $('#dirInput').click(); return;
    },
    'use-hair': (el, e, act) => {
      applyHair(el.dataset.p);
          S.ui.refDockShut = false;   // 点发型 → 展开参考窗
          try { renderRefDock(); } catch (e) { }
          return;
    },
    'hair-clear': (el, e, act) => {
      clearHairRef(); toast('已关掉发型参考'); return;
    },
    'hair-lock': (el, e, act) => {
      toggleHairLock(); return;
    },
    'hair-vis': (el, e, act) => {
      toggleHairVis(); return;
    },
    'hair-up': (el, e, act) => {
      setHairZ(1); return;
    },
    'hair-down': (el, e, act) => {
      setHairZ(-1); return;
    },
    'hair-reset': (el, e, act) => {
      resetHairFit(); return;
    },
    'hairfit-useoff': (el, e, act) => {
      const c0 = activeCanvas();
          if (c0) {
            c0.hairFitUseWhenOff = !c0.hairFitUseWhenOff;
            renderInspector(); syncHairSwitches(); pushHistory();
            toast(c0.hairFitUseWhenOff ? '已开启：导出发型坐标' : '已关闭：导出发型坐标');
          }
          return;
    },
    'hair-color-mode': (el, e, act) => {
      const c0 = activeCanvas();
          if (c0) {
            c0.hairColorMode = !hairColorModeOn(c0);
            renderStage(); renderInspector(); syncHairSwitches(); pushHistory();
            toast(c0.hairColorMode ? '已开启「发型保留原图色（不跟随发色）」' : '已关闭「发型保留原图色」：改为跟随小人发色');
          }
          return;
    },
    'hair-tint-toggle': (el, e, act) => {
      const c0 = activeCanvas(); if (c0) { c0.hairTintShow = c0.hairTintShow === false; renderStage(); renderInspector(); syncHairSwitches(); pushHistory(); } return;
    },
    'hair-tint-parts-sync': (el, e, act) => {
      const c0 = activeCanvas(); if (c0) { c0.hairTintPartsSync = c0.hairTintPartsSync === false; renderStage(); renderInspector(); syncHairSwitches(); pushHistory(); } return;
    },
    'hair-tint-reset': (el, e, act) => {
      const c0 = activeCanvas(); if (c0) { c0.hairTint = '#c8b48a'; renderStage(); renderInspector(); syncHairSwitches(); pushHistory(); } return;
    },
    'hairfit-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairFitEnabled = !c.hairFitEnabled;          // 只切这一个开关，不再联动「导出发型坐标」
          if (c.hairFitEnabled && !c.hairFit) c.hairFit = { scale: 0.78, offsetX: 0, offsetY: -0.21 };
          renderStage(); renderInspector(); syncHairSwitches(); pushHistory();
          toast(c.hairFitEnabled ? '已开启发型重绘' : '已关闭发型重绘');
          return;
    },
    'hair-xray': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairShowInXray = !c.hairShowInXray;
          renderInspector(); syncHairSwitches(); persist();
          toast(c.hairShowInXray ? '骨骼/器官视图会显示头发' : '骨骼/器官视图隐藏头发');
          return;
    },
    'hair-set-new': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const sets = hairSetsOf(c);
          const h = { id: hairSetId(), name: '组合 ' + (sets.length + 1), of: 'hairDef', key: '',
            nativeFront: false, customFit: false, scale: 1, offsetX: 0, offsetY: 0, layers: [] };
          sets.push(h); c.hairSetActive = h.id; c.hairSetPreview = true;
          renderStage(); renderHairPane(); persist(); pushHistory();
          toast('已新建匹配卡片');
          return;
    },
    'hair-set-new-fixed': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const sets = hairSetsOf(c);
          const h = { id: hairSetId(), name: '固定发型 ' + (sets.length + 1), of: 'fixed', key: '',
            nativeFront: false, customFit: false, scale: 1, offsetX: 0, offsetY: 0, layers: [] };
          sets.push(h); c.hairSetActive = h.id; c.hairSetPreview = true;
          c.hairPreviewShow = true;
          renderStage(); renderHairPane(); renderInspector(); persist(); pushHistory();
          toast('已新建固定发型卡（贴图将自动存入 Textures/' + hairCustomFolderOf(c) + '/）');
          return;
    },
    'hair-set-active': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const id = el.dataset.s || '';
          if (c.hairSetActive === id && c.hairSetPreview !== false) {
            c.hairSetPreview = false;              // t162：再点「预览中」→ 取消预览，画布不显示头发
            c.hairPreviewShow = false;
          } else {
            c.hairSetActive = id;
            c.hairSetPreview = true;
            c.hairPreviewShow = true;
          }
          renderStage(); renderHairPane(); renderInspector(); persist(); pushHistory();
          return;
    },
    'hair-set-rename': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          const v = prompt('组合名称', h.name || '');
          if (v == null) return;
          h.name = String(v).trim() || h.name;
          renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-set-key': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          const tip = h.of === 'addon' ? 'addon 路径（例如 Dragonian/Dragonianlike/AddonHairs/DR_Male；留空=任意）' : 'HairDef defName（例如 AG_AngelHairTwo；留空=任意）';
          const v = prompt(tip, h.key || '');
          if (v == null) return;
          h.key = String(v).trim();
          renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-set-of': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          h.of = h.of === 'hairDef' ? 'addon' : (h.of === 'addon' ? 'fixed' : 'hairDef');
          renderHairPane(); persist(); pushHistory();
          if (h.of === 'fixed') {
            if ((h.layers || []).length) {
              archiveHairSetToCustom(c, h);
            } else {
              toast('已切换为「固定(画布)」：游戏内不匹配小人发型，直接使用本卡贴图');
            }
          }
          return;
    },
    'hair-set-native': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          h.nativeFront = !h.nativeFront;
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-set-customfit': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          h.customFit = !h.customFit;
          if (h.customFit) {
            h.scale = Number.isFinite(+h.scale) && +h.scale > 0 ? +h.scale : 1;
            h.offsetX = Number.isFinite(+h.offsetX) ? +h.offsetX : 0;
            h.offsetY = Number.isFinite(+h.offsetY) ? +h.offsetY : 0;
            c.hairSetActive = h.id; c.hairSetPreview = true;
            c.hairPreviewShow = true;
          } else {
            h.scale = 1; h.offsetX = 0; h.offsetY = 0;
          }
          renderStage(); renderHairPane(); renderInspector(); persist(); pushHistory();
          toast(h.customFit
            ? '已开启本卡单独参数（拖动/滚轮仅调整本卡，不影响全局）'
            : '已切回跟随全局参数（本卡偏移与倍率已归零）');
          return;
    },
    'hair-set-fit-reset': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          h.scale = 1; h.offsetX = 0; h.offsetY = 0;
          paintHairPreview(c); syncHairSetFitLive(c, h); persist(); pushHistory();
          toast('已重置本卡参数（回到全局基准）');
          return;
    },
    'hair-set-dup': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s); if (!h) return;
          const sets = hairSetsOf(c);
          const cp = JSON.parse(JSON.stringify(h));
          cp.id = hairSetId(); cp.name = h.name + ' 副本';
          sets.splice(sets.indexOf(h) + 1, 0, cp); c.hairSetActive = cp.id; c.hairSetPreview = true;
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-set-del': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairSets = hairSetsOf(c).filter(h => h.id !== el.dataset.s);
          if (!c.hairSets.some(h => h.id === c.hairSetActive)) c.hairSetActive = c.hairSets[0] ? c.hairSets[0].id : '';
          if (!c.hairSets.length) c.hairSetPreview = true;
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-set-clear-all': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (!confirm('删除所有发型组合卡片？')) return;
          c.hairSets = []; c.hairSetActive = ''; c.hairSetPreview = true;
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-layer-clear': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          h.layers = [];
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-layer-add': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          RT.hairPickTarget = 'layer'; RT.hairPickSet = h.id;
          openHairPickModal();
          toast('从发型库选一张：添加到「' + h.name + '」' + (h.of === 'fixed' ? '（将自动归档到画布 Hair 目录）' : ''));
          return;
    },
    'hair-layer-import': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          RT.PENDING_HAIR_LAYER_SET = h.id;
          const inp = $('#hairLayerFileInput');
          if (inp) inp.click();
          return;
    },
    'hair-layer-del': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          h.layers = (h.layers || []).filter((_, i) => i !== +el.dataset.i);
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-layer-role': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          const l = (h.layers || [])[+el.dataset.i]; if (!l) return;
          l.role = l.role === 'back' ? 'front' : 'back';
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-layer-move': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const h = hairSetBy(c, el.dataset.s) || activeHairSet(c); if (!h) return;
          const a = h.layers || []; const i = +el.dataset.i, d = +el.dataset.d;
          const j = i + d; if (j < 0 || j >= a.length) return;
          const t = a[i]; a[i] = a[j]; a[j] = t;
          renderStage(); renderHairPane(); persist(); pushHistory();
          return;
    },
    'hair-prev-set': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          if (RT.hairPickTarget === 'layer') {
            const hs = hairSetBy(c, RT.hairPickSet) || activeHairSet(c);
            if (!hs) { RT.hairPickTarget = 'preview'; return; }
            const picked = el.dataset.p;
            hs.layers = Array.isArray(hs.layers) ? hs.layers : [];
            RT.hairPickTarget = 'preview'; RT.hairPickSet = null;
            if (el.closest('#hairPickFloat')) closeHairPickFloat();
            if (hs.of === 'fixed') {
              archiveHairTextureToCustom(c, picked).then(savedKey => {
                hs.layers.push({ p: savedKey || picked, role: 'front' });
                c.hairSetActive = hs.id; c.hairSetPreview = true;
                c.hairPreviewShow = true;
                renderStage(); renderHairPane(); renderInspector(); persist(); pushHistory();
                toast('已归档并添加固定发型层：' + String(savedKey || picked));
              });
              return;
            }
            hs.layers.push({ p: picked, role: 'front' });
            c.hairSetActive = hs.id; c.hairSetPreview = true;
            c.hairPreviewShow = true;
            renderStage(); renderHairPane(); renderInspector(); persist(); pushHistory();
            toast('已添加发型层：' + String(picked).split('/').pop());
            return;
          }
          c.hairPreviewImg = el.dataset.p;
          c.hairSetPreview = false;
          c.hairPreviewShow = true;          // 选了预览就一定要看得见
          if (!el.closest('#hairPickFloat')) closeModal();
          renderStage(); renderInspector(); renderHairPane(); syncHairSwitches(); pushHistory();
          toast('头发预览已设为：' + String(el.dataset.p).split('/').pop());
          return;
    },
    'hair-lock-fit': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairLocked = !c.hairLocked;
          renderStage(); renderInspector(); syncHairSwitches(); persist(); pushHistory();
          toast(c.hairLocked ? '头发已锁定（拖动/滚轮不再移动它）' : '头发已解锁');
          return;
    },
    'hair-frame': (el, e, act) => {
      const c0 = activeCanvas(); if (!c0) return;
          c0.hairFrameHide = !c0.hairFrameHide;
          renderStage(); renderHairPane(); persist();
          toast(c0.hairFrameHide ? '已隐藏头发预览边框' : '已显示头发预览边框');
          return;
    },
    'hair-prev-pick': (el, e, act) => {
      openHairPickModal(); return;
    },
    'hair-pick-close': (el, e, act) => {
      closeHairPickFloat(); return;
    },
    'hair-back-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairBackShow = c.hairBackShow === false;
          renderStage(); renderHairPane(); persist();
          return;
    },
    'hair-ahoge-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairAhogeShow = c.hairAhogeShow === false;
          renderStage(); renderHairPane(); persist();
          return;
    },
    'hair-back': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          c.hairBackShow = c.hairBackShow === false;
          renderStage(); renderInspector(); syncHairSwitches(); persist();
          toast(c.hairBackShow === false ? '已隐藏后背层预览' : '已显示后背层预览');
          return;
    },
    'hair-import': (el, e, act) => {
      const hi = $('#hairInput'); if (hi) hi.click(); return;
    },
    'hair-prev-toggle': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const curSet = activeHairSet(c);
          const cardShowing = !!(curSet && (curSet.layers || []).some(l => l && l.p));
          if (cardShowing) {
            c.hairSetPreview = false;
            c.hairPreviewShow = false;
          } else {
            c.hairPreviewShow = c.hairPreviewShow === false;
          }
          renderStage(); renderKindChips(); renderHairPane(); renderInspector(); persist();
          toast(c.hairPreviewShow === false ? '头发预览已隐藏（仅这张画布）' : '头发预览已显示');
          return;
    },
  });
}
