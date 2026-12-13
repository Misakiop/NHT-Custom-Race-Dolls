/* ==========================================================================
   events/actions/part-actions.js (68 actions)
   ========================================================================== */

import { clampHitboxToVis, overLevelOf, recalcVisBox, syncHbFromBox, visBox } from '../../core/geometry.js';
import { persist, pushHistory } from '../../core/history.js';
import { isPartPanelAdjustable } from '../../core/i18n.js';
import { S } from '../../core/state.js';
import { imgDim } from '../../core/texture-cache.js';
import { clamp, round } from '../../core/utils.js';
import { bidLabel, officialBidFor } from '../../domain/body-map.js';
import { activeCanvas, byUid, selPart } from '../../domain/model.js';
import { KGROUP_LABEL, addEmptyPart, applyRaceBodyPartValidity, decorFollowBidOf, deletePart, detachPart, duplicatePart, groupOf, isDecorPart, mirrorPart, missingHideBidOf, reattachPart, select } from '../../domain/part-actions.js';
import { bakeRotation } from '../../domain/validation.js';
import { saveAllCanvasFiles } from '../../services/canvas-store.js';
import { cropSelectedPart, pickMaskForPart } from '../../services/custom-textures.js';
import { WIN_DEF, activeInspectorPart, applyWinPins, commitEditedPart, renderWin, renderWins, saveVarPartObj, saveWinPartObj, winBaseParts, winEl, winState } from '../../ui/detail-windows.js';
import { syncHairSwitches } from '../../ui/hair-pane.js';
import { defaultProsth, renderInspector } from '../../ui/inspector.js';
import { modalHairImport, renderLibrary } from '../../ui/library-pane.js';
import { closeModal, promptPartName, toast } from '../../ui/modal-toast.js';
import { openBidPicker, renderTree } from '../../ui/part-tree.js';
import { renderAll, renderTabs } from '../../ui/render-root.js';
import { paintPart, renderOverlay, renderStage } from '../../ui/stage.js';
import { registerActions } from './registry.js';
import { syncNums } from '../pointer.js';

export function registerPartActions() {
  const _sharedAction1 = (el, e, act) => {
    const p = activeInspectorPart(); if (!p) return;
        const dir = act === 'over-level-up' ? 1 : -1;
        const before = overLevelOf(p);
        const next = clamp(before + dir, 0, 99);
        if (next === before) { toast(dir > 0 ? '已经是最高置顶层级' : '已经是最低置顶层级', true); return; }
        p.overLevel = next;
        if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderStage(); renderOverlay(); }
        renderInspector(); renderTree(); pushHistory();
        toast('置顶层级 ' + (dir > 0 ? '+1' : '-1') + '：' + next);
        return;
  };

  registerActions({
    'reset-scale': (el, e, act) => {
      const p = activeInspectorPart();
          if (!p) { toast('先选中一个部位', true); return; }
          const sx0 = p.sx, sy0 = p.sy;
          if (p._winId) {
            const base = winBaseParts(p._winId, activeCanvas()).find(x => x.key === p._winKey);
            const [iw] = imgDim(p.img);
            p.w = base ? base.w : p.w;
            p.sx = round(p.w / Math.max(1, iw || 1), 3);
            p.sy = p.sx;
            saveWinPartObj(p); renderInspector(); pushHistory();
            toast('小窗部件缩放已恢复默认');
            return;
          }
          if (p.hbox && p.hbox.w > 0 && sx0 > 0 && sy0 > 0) {
            p.hbox = {
              dx: round(p.hbox.dx / sx0, 1), dy: round(p.hbox.dy / sy0, 1),
              w: Math.max(4, round(p.hbox.w / sx0, 1)), h: Math.max(4, round(p.hbox.h / sy0, 1)),
            };
            // t30：sx0 最小 0.02 ⇒ 最多 ÷0.02 = ×50，夹一下别让框爆掉
            clampHitboxToVis(p);
            syncHbFromBox(p);
          }
          p.sx = 1; p.sy = 1;
          if (p._varEdit) { saveVarPartObj(p); renderInspector(); syncNums(p); pushHistory(); toast(`缩放已重置为 100%（原 ${round(sx0, 2)} × ${round(sy0, 2)}）`); return; }
          paintPart(p); renderOverlay(); renderInspector(); syncNums(p);
          persist(); pushHistory();
          toast(`缩放已重置为 100%（原 ${round(sx0, 2)} × ${round(sy0, 2)}）`);
          return;
    },
    'visbox-to-hit': (el, e, act) => {
      const p = activeInspectorPart();
          if (!p) { toast('先选中一个部位', true); return; }
          const vb = visBox(p);
          if (!vb || !(vb.w > 1) || !(vb.h > 1)) { toast('算不出可见框，先点「贴合可见像素」', true); return; }
          p.hbox = { dx: round(vb.dx, 1), dy: round(vb.dy, 1), w: round(vb.w, 1), h: round(vb.h, 1) };
          delete p.hbBad;   // t30：修好后清掉异常标记
          syncHbFromBox(p);
          commitEditedPart(p); renderStage(); renderOverlay(); renderInspector(); pushHistory();
          toast(`命中框已设为可见区 ${Math.round(vb.w)}×${Math.round(vb.h)}（导出判定框同步更新）`);
          return;
    },
    'visbox-recalc': (el, e, act) => {
      const p = activeInspectorPart();
          if (!p) { toast('先选中一个部位', true); return; }
          recalcVisBox(p);
          return;
    },
    'close-modal': (el, e, act) => {
      closeModal(); return;
    },
    'import-hair': (el, e, act) => {
      modalHairImport(); return;
    },
    'pick-bid': (el, e, act) => {
      openBidPicker(); return;
    },
    'pick-win-bid': (el, e, act) => {
      openBidPicker(true); return;
    },
    'pick-decor-dmg-bid': (el, e, act) => {
      openBidPicker('decorDmg'); return;
    },
    'pick-missing-hide-bid': (el, e, act) => {
      openBidPicker('missingHide'); return;
    },
    'select': (el, e, act) => {
      select(el.dataset.uid); return;
    },
    'select-detached': (el, e, act) => {
      const p = byUid(el.dataset.uid); if (p) select(p.uid); return;
    },
    'part-race-restore': (el, e, act) => {
      const c = activeCanvas(); if (!c) return;
          const p = (c.parts || []).find(x => x.uid === el.dataset.uid); if (!p) return;
          p.raceOff = false;
          p.raceForced = true;
          p.raceMissing = true;
          renderAll(); persist(); saveAllCanvasFiles(true);
          toast('已还原部位：种族没有对应身体部位，仍强制绘制');
          return;
    },
    'toggle-vis': (el, e, act) => {
      const p = byUid(el.dataset.uid); if (!p) return;
          p.vis = !p.vis; renderStage(); renderTree(); renderLibrary(); pushHistory(); return;
    },
    'toggle-lock': (el, e, act) => {
      const p = byUid(el.dataset.uid); if (!p) return;
          p.locked = !p.locked; renderTree(); renderStage(); return;
    },
    'group': (el, e, act) => {
      const k = el.dataset.k;
          if (S.ui.allClosed) S.ui.closed[k] = !S.ui.closed[k];
          else S.ui.closed[k] = !S.ui.closed[k];
          renderTree(); return;
    },
    'group-lock': (el, e, act) => {
      const k = el.dataset.k;
          const c = activeCanvas(); if (!c) return;
          const list = c.parts.filter(p => groupOf(p) === k);
          if (!list.length) return;
          const allLocked = list.every(p => p.locked);
          list.forEach(p => p.locked = !allLocked);
          renderStage(); renderTree(); pushHistory();
          toast(`「${KGROUP_LABEL[k] || k}」${allLocked ? '已解锁' : '已锁定'} ${list.length} 个部位`);
          return;
    },
    'group-vis': (el, e, act) => {
      const k = el.dataset.k;
          const c = activeCanvas(); if (!c) return;
          const list = c.parts.filter(p => groupOf(p) === k);
          const any = list.some(p => p.vis);
          list.forEach(p => p.vis = !any);
          renderStage(); renderTree(); pushHistory(); return;
    },
    'collapse-all': (el, e, act) => {
      S.ui.allClosed = !S.ui.allClosed;
          if (S.ui.allClosed) S.ui.closed = {};
          renderTree(); return;
    },
    'layer-up': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) { p.layer = Math.min(29, (p.layer || 0) + 1); if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderStage(); } renderInspector(); renderTree(); pushHistory(); } return;
    },
    'layer-down': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) { p.layer = Math.max(0, (p.layer || 0) - 1); if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderStage(); } renderInspector(); renderTree(); pushHistory(); } return;
    },
    'over-level-up': _sharedAction1,
    'over-level-down': _sharedAction1,
    'part-linktop': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.linkTop = !p.linkTop;
          let cleared = false;
          if (p.linkTop && p.overHair) { p.overHair = false; cleared = true; delete p.layerBefore; }
          if (p.linkTop && !Number.isFinite(p.overLevel)) p.overLevel = 1;
          if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderStage(); }
          renderInspector(); renderTree(); pushHistory();
          toast((p.linkTop ? '已开启联动置顶（模组开关打开时在发型之后重画）' : '已关闭联动置顶')
            + (cleared ? '；置顶重画已关闭（两者互斥）' : ''));
          return;
    },
    'flip': (el, e, act) => {
      const p = activeInspectorPart();
          if (p && p.overHair) {
            toast('置顶重画的部位不支持水平翻转：补画是直接贴图，镜像会错位。先关闭置顶重画再翻转。', true);
            return;
          }
          if (p) {
            p.flip = !p.flip;
            if (p.hbox && p.hbox.w > 0) { p.hbox.dx = -p.hbox.dx; syncHbFromBox(p); }
            paintPart(p);
            if (p._varEdit) saveVarPartObj(p);
            else if (!p._winId) renderOverlay();
            renderInspector(); pushHistory();
          }
          return;
    },
    'rot-reset': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) {
            p.rot = 0; paintPart(p);
            if (p._varEdit) saveVarPartObj(p);
            else if (!p._winId) renderOverlay();
            renderInspector(); pushHistory();
          }
          return;
    },
    'bake-rot': (el, e, act) => {
      bakeRotation(activeInspectorPart()); return;
    },
    'icon-reset': (el, e, act) => {
      const p = activeInspectorPart(); if (p) { p.nx = 0; p.ny = 0; if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderOverlay(); } renderInspector(); pushHistory(); } return;
    },
    'hit-reset': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) { delete p.hbox; if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderOverlay(); } renderInspector(); pushHistory(); toast('命中框已复位'); }
          return;
    },
    'part-hbpx': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) { p.hbPx = !p.hbPx; if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderOverlay(); } renderInspector(); pushHistory(); }
          return;
    },
    'part-hbbig': (el, e, act) => {
      // t30：用户显式声明「这个部位就是要大点击区」——勾上后不再夹紧/告警
          const p = activeInspectorPart();
          if (p) {
            p.hbBig = !p.hbBig;
            if (p.hbBig) delete p.hbBad;
            else if (p.hbox) syncHbFromBox(p);
            if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderOverlay(); renderTree(); }
            renderInspector(); pushHistory();
            toast(p.hbBig ? '已允许该部位使用大判定框：导出时不再夹紧' : '已恢复判定框上限（超过可见区 1.5 倍会被夹紧）');
          }
          return;
    },
    'state': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          const v = e.target.closest('[data-v]');
          if (!v) return;
          p.state = v.dataset.v;
          if (p.state === 'hurt' && !p.sev) p.sev = 35;
          if (p.state === 'prosthetic' && !p.prosth) {
            const cand = defaultProsth(p);
            p.prosth = { img: cand.img, id: cand.id };
          }
          if (p._winId) saveWinPartObj(p); else { renderStage(); renderTree(); }
          renderInspector(); pushHistory();
          return;
    },
    'part-desat': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          const cc = activeCanvas();
          if (!cc || !(cc.kind === 'race' || (cc.race && (cc.race.defName || cc.race.xenotype)) || cc.xenotype)) { toast('只有种族画布的部位可以设置颜色开关', true); return; }
          p.desat = !p.desat;
          if (!p.desat) p.desatDefaultOff = false;
          commitEditedPart(p);
          renderInspector(); syncHairSwitches(); pushHistory();
          toast(p.desat ? '已设为受「部位颜色」开关控制（关闭后会变黑白）' : '已取消颜色开关控制');
          return;
    },
    'part-desat-default-off': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          const cc = activeCanvas();
          if (!cc || !(cc.kind === 'race' || (cc.race && (cc.race.defName || cc.race.xenotype)) || cc.xenotype)) { toast('只有种族画布的部位可以设置默认去色', true); return; }
          p.desatDefaultOff = !p.desatDefaultOff;
          commitEditedPart(p);
          renderInspector(); pushHistory();
          toast(p.desatDefaultOff ? '已设为游戏内默认不显示颜色（按灰度绘制）' : '已恢复为游戏内默认显示颜色');
          return;
    },
    'part-hair-tint': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.hairTint = !p.hairTint;
          if (p.hairTint) p.skinTint = false;
          commitEditedPart(p); if (!p._winId) renderStage();
          renderInspector(); pushHistory();
          toast(p.hairTint ? '已设为跟随小人当前发色（导出 HairTintDef）' : '已取消跟随发色');
          return;
    },
    'part-skin-tint': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.skinTint = !p.skinTint;
          if (p.skinTint) p.hairTint = false;
          commitEditedPart(p); if (!p._winId) renderStage();
          renderInspector(); pushHistory();
          toast(p.skinTint ? '已设为跟随小人当前肤色（导出 SkinTintDef）' : '已取消跟随肤色');
          return;
    },
    'part-mask-import': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          pickMaskForPart(p);
          return;
    },
    'part-mask-clear': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          delete p.mask;
          commitEditedPart(p); if (!p._winId) renderStage();
          renderInspector(); pushHistory();
          toast('已清除蒙版');
          return;
    },
    'part-auto-follow': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.autoFollow = !p.autoFollow;
          commitEditedPart(p); if (!p._winId) renderTree();
          renderInspector(); pushHistory();
          toast(p.autoFollow ? '已开启自动变换（导出 AddonFollowDef）' : '已关闭自动变换');
          return;
    },
    'part-panel-adjust': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.panelAdjust = !isPartPanelAdjustable(p);
          commitEditedPart(p); if (!p._winId) renderStage();
          renderInspector(); pushHistory();
          toast(p.panelAdjust ? '已开启面板可控（重新导出该种族补丁后生效）' : '已关闭面板可控（重新导出该种族补丁后生效）');
          return;
    },
    'part-decor-toggle': (el, e, act) => {
      const p = activeInspectorPart(); const c = activeCanvas(); if (!p || !c || p.source === 'rjw') return;
          if (!isDecorPart(p)) {
            if (p.bid != null && p.bid >= 0) p.bidBeforeDecor = p.bid;
            p.decor = true;
            p.bid = -1;
            p.decorMode = p.decorMode || 'sticker';
            p.decorFollowDmg = !!p.decorFollowDmg;
            if (!p._winId && !p._varEdit) {
              p.armor = false;
              p.raceOff = false;
              p.raceOffAuto = false;
              p.raceMissing = false;
              p.injectMissing = false;
            }
            toast(`「${p.name}」已设为装饰贴纸（不依赖种族 BodyDef，可按需选择穿透或悬停显名）`);
          } else {
            p.decor = false;
            if (p.bidBeforeDecor != null && p.bidBeforeDecor >= 0) {
              p.bid = p.bidBeforeDecor;
            } else if (p._winId) {
              const baseW = winBaseParts(p._winId, c).find(x => x.key === p._winKey);
              p.bid = (baseW && baseW.bid != null && baseW.bid >= 0) ? baseW.bid : 0;
            } else {
              const origBid = officialBidFor(p.id);
              p.bid = origBid != null ? origBid : 0;
            }
            if (!p._winId && !p._varEdit) applyRaceBodyPartValidity(c);
            toast(`「${p.name}」已恢复为真实身体部位绑定（#${p.bid}）`);
          }
          if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderTree(); renderStage(); }
          renderInspector(); pushHistory();
          return;
    },
    'part-decor-mode': (el, e, act) => {
      const p = activeInspectorPart(); if (!p || p.source === 'rjw') return;
          p.decor = true;
          p.bid = -1;
          p.decorMode = el.dataset.v === 'named' ? 'named' : 'sticker';
          if (!p._winId && !p._varEdit) { p.raceOff = false; p.raceOffAuto = false; p.raceMissing = false; p.injectMissing = false; }
          if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderTree(); renderStage(); }
          renderInspector(); pushHistory();
          toast(p.decorMode === 'named' ? '已切为「虚拟部位（悬停显名）」模式' : '已切为「纯贴纸（穿透点击）」模式');
          return;
    },
    'part-decor-dmg': (el, e, act) => {
      const p = activeInspectorPart(); if (!p || p.source === 'rjw') return;
          p.decorFollowDmg = !p.decorFollowDmg;
          if (p.decorFollowDmg && (p.decorFollowBid == null || p.decorFollowBid < 0)) {
            p.decorFollowBid = (p.bidBeforeDecor != null && p.bidBeforeDecor >= 0) ? p.bidBeforeDecor : 0;
          }
          commitEditedPart(p);
          renderInspector(); pushHistory();
          toast(p.decorFollowDmg
            ? ('已开启伤情跟随：' + bidLabel(activeCanvas(), decorFollowBidOf(p)))
            : '已关闭：独立绘制，不受伤情影响');
          return;
    },
    'part-head-missing': (el, e, act) => {
      const p = activeInspectorPart(); if (!p || p.source === 'rjw') return;
          const v = el.dataset.v === 'on' ? 'on' : (el.dataset.v === 'off' ? 'off' : 'auto');
          p.followHeadMissing = v;
          commitEditedPart(p);
          renderInspector(); pushHistory();
          toast(v === 'on'
            ? '已设为「强制跟随头部缺失」（断头/脖子缺失时保留白色轮廓剪影）'
            : (v === 'off' ? '已关闭头部缺失联动：断头时仍保持原样' : '已切回「自动识别头部区域联动」'));
          return;
    },
    'part-hide-missing': (el, e, act) => {
      const p = activeInspectorPart(); if (!p || p.source === 'rjw') return;
          p.hideOnMissing = !p.hideOnMissing;
          if (p.hideOnMissing && (p.hideOnMissingBid == null || p.hideOnMissingBid < 0)) {
            p.hideOnMissingBid = (isDecorPart(p) && p.decorFollowDmg)
              ? decorFollowBidOf(p)
              : (p.bid != null && p.bid >= 0 ? p.bid : (p.bidBeforeDecor != null && p.bidBeforeDecor >= 0 ? p.bidBeforeDecor : 13));
          }
          commitEditedPart(p);
          renderInspector(); pushHistory();
          toast(p.hideOnMissing
            ? ('已开启目标缺失隐藏：' + bidLabel(activeCanvas(), missingHideBidOf(p)))
            : '已关闭目标缺失隐藏：恢复按默认剪影规则显示');
          return;
    },
    'over-hair': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.overHair = !p.overHair;
          const fixed = [];
          if (p.overHair) {
            if (p.linkTop) { p.linkTop = false; fixed.push('联动置顶'); }
            if (!Number.isFinite(p.overLevel)) p.overLevel = 1;
            // 补画时只按 position/width/height 画贴图，镜像和旋转会错位 → 直接关掉
            if (p.flip) { p.flip = false; fixed.push('水平翻转'); }
            if (Number(p.rot || 0) !== 0) { p.rot = 0; fixed.push('旋转'); }
          }
          commitEditedPart(p); if (!p._winId) renderStage();
          renderInspector(); pushHistory();
          toast(p.overHair
            ? `已启用置顶重画：用「置顶层级」排序，补画只支持平移/缩放${fixed.length ? '，已自动关闭 ' + fixed.join('、') : ''}`
            : `已关闭置顶重画：图层恢复为 ${p.layer}`);
          return;
    },
    'bandage': (el, e, act) => {
      const p = activeInspectorPart(); if (!p) return;
          p.bandage = el.dataset.b || '';
          if (p._winId) saveWinPartObj(p); else renderStage();
          renderInspector(); pushHistory();
          return;
    },
    'wound': (el, e, act) => {
      const p = selPart(); if (!p) return;
          p.wound = el.dataset.w;
          renderStage(); renderInspector(); pushHistory();
          return;
    },
    'dup': (el, e, act) => {
      const p = selPart(); if (p) duplicatePart(p); return;
    },
    'mirror': (el, e, act) => {
      const p = selPart(); if (p) mirrorPart(p); return;
    },
    'detach': (el, e, act) => {
      const p = selPart(); if (p) detachPart(p); return;
    },
    'delete-part': (el, e, act) => {
      if (activeCanvas() && activeCanvas().locked) { toast('画布已锁定，先解锁再删除部位', true); return; } const p = byUid(el.dataset.uid); if (p) deletePart(p); return;
    },
    'reattach': (el, e, act) => {
      const p = byUid(el.dataset.uid); if (p) reattachPart(p); return;
    },
    'pick-img': (el, e, act) => {
      S.ui.pick = S.varSel
            ? ('var:' + S.varSel.vid + ':' + S.varSel.uid)
            : (S.winSel ? ('win:' + S.winSel.win + ':' + S.winSel.key) : S.sel);
          S.tab = 'assets';
          renderTabs(); renderLibrary();
          toast('请在素材页点选要替换的贴图');
          return;
    },
    'win-hide': (el, e, act) => {
      const id = el.dataset.win;
          if (!id) return;
          const st = winState(id);
          st.hidden = true;
          renderWins(activeCanvas());
          persist();
          return;
    },
    'win-toggle': (el, e, act) => {
      const id = el.dataset.win;
          if (!id) return;
          const st = winState(id);
          st.hidden = !st.hidden;
          renderWins(activeCanvas());
          persist();
          return;
    },
    'part-armor': (el, e, act) => {
      const p = activeInspectorPart();
          if (p) {
            p.armor = !(p.armor !== false);
            if (p._winId) saveWinPartObj(p); else { commitEditedPart(p); renderAll(); }
            renderInspector(); renderLibrary();
          }
          return;
    },
    'part-crop': (el, e, act) => {
      cropSelectedPart();
          return;
    },
    'group-add': (el, e, act) => {
      const c = activeCanvas();
          if (!c) { toast('先在左侧新建一个画布', true); return; }
          if (el.dataset.k === 'rjw') { toast('RJW 栏由画布的 RJW 开关自动生成', true); return; }
          promptPartName(el.dataset.k, false);
          return;
    },
    'group-add-decor': (el, e, act) => {
      const c = activeCanvas();
          if (!c) { toast('先在左侧新建一个画布', true); return; }
          promptPartName(el.dataset.k || 'body', true);
          return;
    },
    'add-decor-mode': (el, e, act) => {
      S.ui.addDecorMode = el.dataset.v === 'named' ? 'named' : 'sticker';
          document.querySelectorAll('[data-act="add-decor-mode"]').forEach(b => b.classList.toggle('on', b.dataset.v === S.ui.addDecorMode));
          return;
    },
    'new-part-ok': (el, e, act) => {
      const c = activeCanvas();
          if (!c) { closeModal(); return; }
          const gk = S.ui.addGroup || 'body';
          const isDecor = !!S.ui.addIsDecor;
          const name = String(S.ui.addName || '').trim() || (isDecor ? '新装饰' : '新部位');
          const p = addEmptyPart(c, gk, name, isDecor ? { decor: true, decorMode: S.ui.addDecorMode || 'sticker', decorFollowDmg: false } : null);
          S.ui.addIsDecor = false;
          closeModal();
          if (!p) return;
          S.sel = p.uid;
          S.tab = 'assets';
          renderTabs();
          renderAll();
          pushHistory();
          toast(isDecor
            ? `已新建${KGROUP_LABEL[gk] || '外形'}装饰「${name}」（${p.decorMode === 'named' ? '虚拟部位·悬停显名' : '纯贴纸·穿透点击'}）：点一张贴图即可换图`
            : `已新建部位「${name}」，放在「${KGROUP_LABEL[gk] || '外形'}」栏：点一张贴图，或把贴图拖到这一行`);
          return;
    },
    'skin-tint-toggle': (el, e, act) => {
      const c0 = activeCanvas(); if (c0) { c0.skinTintShow = c0.skinTintShow === false; renderStage(); renderInspector(); persist(); pushHistory(); } return;
    },
    'skin-tint-reset': (el, e, act) => {
      const c0 = activeCanvas(); if (c0) { c0.skinTint = '#404253'; c0.skinTintShow = true; renderStage(); renderInspector(); persist(); pushHistory(); } return;
    },
    'pick-part': (el, e, act) => {
      const p = (activeCanvas() || {}).parts.find(x => String(x.uid) === el.dataset.uid); if (p) select(p.uid); return;
    },
    'win-pin': (el, e, act) => {
      const id = el.dataset.win;
          const st = winState(id);
          const wEl = winEl(id);
          if (st.x == null || st.y == null) { st.x = wEl.offsetLeft; st.y = wEl.offsetTop; }
          st.pin = !st.pin;
          applyWinPins();
          persist();
          toast(st.pin ? `「${WIN_DEF[id].title}」已固定窗位` : `「${WIN_DEF[id].title}」已解锁，可拖动 / 缩放`);
          return;
    },
    'win-part-reset': (el, e, act) => {
      if (!S.winSel) return;
          const st = winState(S.winSel.win);
          delete st.parts[S.winSel.key];
          renderWins(activeCanvas());
          renderInspector();
          pushHistory();
          toast('已恢复该部位的默认位置');
          return;
    },
    'win-part-flip': (el, e, act) => {
      if (!S.winSel) return;
          const st = winState(S.winSel.win);
          const cur = st.parts[S.winSel.key] || (st.parts[S.winSel.key] = {});
          const base = winBaseParts(S.winSel.win, activeCanvas()).find(p => p.key === S.winSel.key);
          cur.flip = !(cur.flip != null ? cur.flip : (base ? base.flip : false));
          renderWin(S.winSel.win, activeCanvas());
          pushHistory();
          return;
    },
    'win-sel-clear': (el, e, act) => {
      S.winSel = null;
          renderWins(activeCanvas());
          renderInspector();
          return;
    },
  });
}
