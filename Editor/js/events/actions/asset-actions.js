/* ==========================================================================
   events/actions/asset-actions.js (34 actions)
   ========================================================================== */

import { ASSETMAP, ASSETS } from '../../core/data.js';
import { persist, pushHistory } from '../../core/history.js';
import { CUSTOM, EXT, RT, S } from '../../core/state.js';
import { prettyAsset } from '../../core/texture-cache.js';
import { $ } from '../../core/utils.js';
import { activeCanvas, byUid, selPart } from '../../domain/model.js';
import { addPreset, assignAssetTo } from '../../domain/part-actions.js';
import { regenVariantGrays, saveVariantTexture, variantExtraRec, variantIsExtraUid, variantPartRec } from '../../domain/variant.js';
import { artClearAll, artSaveCount, artSavePlan, artSelList, artSelMatch, artSelToggle, modalArtSave, rebuildArtManifest, saveArtToAssets } from '../../services/art-store.js';
import { saveAllCanvasFiles } from '../../services/canvas-store.js';
import { autoCropApplied, clearGrayCache, customCat, ensureGrayArt, flushGrayForCanvas, grayCatFor, mineMoveAsset, modCategoryFor, openCleanUnusedPatchesModal, openCleanupRestore, openCleanupScanModal, saveCroppedAsset, syncCustomPathsFromDisk } from '../../services/custom-textures.js';
import { apiGray } from '../../services/host-api.js';
import { saveWinPartObj, selWinPart } from '../../ui/detail-windows.js';
import { renderInspector } from '../../ui/inspector.js';
import { closeAssetMenu, exportAsset, mineAssign, mineNewFolder, mineRenameFolder, mineState, modalAssetImport, renderLibrary, revealAsset } from '../../ui/library-pane.js';
import { closeModal, toast } from '../../ui/modal-toast.js';
import { renderAll, renderTabs } from '../../ui/render-root.js';
import { renderStage } from '../../ui/stage.js';
import { variantSetRec } from '../../ui/variant-pane.js';
import { registerActions } from './registry.js';

export function registerAssetActions() {
  const _sharedAction1 = (el, e, act) => {
    const on = act === 'art-sel-all';
        document.querySelectorAll('#artSaveList input[type=checkbox]').forEach(i => { i.checked = on; });
        artSaveCount();
        return;
  };

  registerActions({
    'tex-fill': (el, e, act) => {
      const ti = $('#texFillInput'); if (ti) ti.click(); return;
    },
    'import-assets': (el, e, act) => {
      modalAssetImport(); return;
    },
    'asset-pick-files': (el, e, act) => {
      const catInp = document.getElementById('aiCatInput');
          const subInp = document.getElementById('aiSubInput');
          const sub2Inp = document.getElementById('aiSub2Input');
          const catVal = catInp ? catInp.value.trim() : '';
          const subVal = subInp ? subInp.value.trim() : '';
          const sub2Val = (subVal && sub2Inp) ? sub2Inp.value.trim() : '';
          if (catInp && !catVal) {
            const err = document.getElementById('aiErr');
            if (err) err.textContent = '请先选择或输入分类名（用于创建「我的素材」文件夹）';
            catInp.focus();
            return;
          }
          RT.PENDING_ASSET_TARGET = { cat: catVal || customCat() || '未分类', sub: subVal, sub2: sub2Val };
          closeModal();
          $('#assetInput').click();
          return;
    },
    'asset-pick-dir': (el, e, act) => {
      closeModal(); RT.dirPurpose = 'assets'; RT.pendingRace = null; $('#dirInput').click(); return;
    },
    'asset-up': (el, e, act) => {
      const fi = $('#fileInput');
          fi.accept = 'image/*';
          fi.multiple = true;
          RT.filePurpose = 'asset';
          fi.click();
          return;
    },
    'asset-del': (el, e, act) => {
      const path = el.dataset.p;
          const rec = (S.customAssets || []).find(x => x.p === path);
          if (!rec) return;
          if (S.ui.delArm !== path) {
            S.ui.delArm = path;
            renderLibrary();
            clearTimeout(RT.delArmTimer);
            RT.delArmTimer = setTimeout(() => {
              if (S.ui.delArm === path) { S.ui.delArm = null; renderLibrary(); }
            }, 3500);
            toast('再点一次「删除?」确认');
            return;
          }
          clearTimeout(RT.delArmTimer);
          S.ui.delArm = null;
          let used = 0;
          S.canvases.forEach(c => c.parts.forEach(p => { if (p.img === path) { p.img = ''; used++; } }));
          S.customAssets = (S.customAssets || []).filter(x => x.p !== path);
          if (/^Custom\//.test(path)) { try { fetch('/__customdelfile?key=' + encodeURIComponent(path), { cache: 'no-store' }); } catch (e) { } }
          CUSTOM.delete(path);
          ASSETMAP.delete(path);
          const at = ASSETS.findIndex(a => a.p === path);
          if (at >= 0) ASSETS.splice(at, 1);
          renderAll();
          renderLibrary();
          persist();
          toast(`已删除素材「${rec.n || path}」${used ? `，并清空 ${used} 个部位的贴图` : ''}`);
          return;
    },
    'mine-move-asset': (el, e, act) => {
      const key = el.dataset.p, cat = el.dataset.cat;
          if (key && cat) mineMoveAsset(key, cat);
          return;
    },
    'mine-new-cat-asset': (el, e, act) => {
      const key = el.dataset.p;
          const nn = window.prompt('新建分类名称（会创建 Custom 下的文件夹）', '');
          if (key && nn && nn.trim()) mineMoveAsset(key, nn.trim(), true);
          return;
    },
    'clean-scan': (el, e, act) => {
      openCleanupScanModal();
          return;
    },
    'clean-patches': (el, e, act) => {
      openCleanUnusedPatchesModal();
          return;
    },
    'clean-restore': (el, e, act) => {
      openCleanupRestore();
          return;
    },
    'gray-regen': (el, e, act) => {
      (async () => {
            const c = activeCanvas();
            if (!c) { toast('先切到一张画布', true); return; }
            const race = grayCatFor(c);
            const b = await apiGray('backup', race);
            if (!b || !b.ok) { toast('灰度备份失败：' + ((b && b.error) || ''), true); return; }
            const d = await apiGray('delete', race);
            if (!d || !d.ok) { toast('灰度删除失败：' + ((d && d.error) || ''), true); return; }
            clearGrayCache(race);
            try { await ensureGrayArt([c]); await flushGrayForCanvas(c); } catch (e) { }
            // t20：apiGray('delete') 删的是整棵 NHTCD_Gray/<race>/，异种子目录也一起没了；
            // 这里按每个异种自己的 r.img 重新生成灰图（基础灰图上面已单独处理）。
            let vn = 0;
            try { vn = await regenVariantGrays(c, { force: true }); } catch (e) { }
            try { await saveAllCanvasFiles(true); } catch (e) { }   // 新的 r.gray 要落进 canvases/*.json，否则重开工程又丢
            if (typeof syncCustomPathsFromDisk === 'function') await syncCustomPathsFromDisk(true);
            renderInspector(); renderStage();
            toast('灰度图已重新生成（异种 ' + vn + ' 张；备份：' + (b.name || '') + '）');
          })();
          return;
    },
    'gray-restore': (el, e, act) => {
      (async () => {
            const c = activeCanvas();
            if (!c) { toast('先切到一张画布', true); return; }
            const race = grayCatFor(c);
            const l = await apiGray('list', race);
            const name = (l && l.backups && l.backups[0]) || '';
            if (!name) { toast('没有灰度备份', true); return; }
            if (!window.confirm('还原灰度备份 ' + name + '？当前灰度目录会被替换。')) return;
            const r = await apiGray('restore', race, name);
            if (!r || !r.ok) { toast('灰度还原失败：' + ((r && r.error) || ''), true); return; }
            clearGrayCache(race);
            try { await ensureGrayArt([c]); await flushGrayForCanvas(c); } catch (e) { }
            // t20：备份还原是整目录替换，备份里可能是旧命名或缺少异种灰图；按 r.img 补齐（已存在的合法文件不动）
            try { await regenVariantGrays(c, { force: false }); } catch (e) { }
            try { await saveAllCanvasFiles(true); } catch (e) { }
            if (typeof syncCustomPathsFromDisk === 'function') await syncCustomPathsFromDisk(true);
            renderInspector(); renderStage();
            toast('已还原灰度备份：' + name);
          })();
          return;
    },
    'crop-toggle': (el, e, act) => {
      S.settings.autoCrop = !(S.settings && S.settings.autoCrop);
          persist();
          renderLibrary();
          toast(S.settings.autoCrop ? '自动裁剪：开（点素材会裁剪并缓存）' : '自动裁剪：关');
          return;
    },
    'crop-inplace': (el, e, act) => {
      const k = el.dataset.key;
          if (k) saveCroppedAsset(k, 'inplace');
          return;
    },
    'crop-save-mod': (el, e, act) => {
      const k = el.dataset.key;
          if (k) saveCroppedAsset(k, 'new', modCategoryFor(k));
          return;
    },
    'mine-new': (el, e, act) => {
      const name = window.prompt('新建子栏名称', '分组 ' + (mineState().folders.length + 1));
          if (name != null) mineNewFolder(name);
          return;
    },
    'mine-rename': (el, e, act) => {
      const f = mineState().folders.find(x => x.id === el.dataset.folder);
          if (!f) return;
          const name = window.prompt('重命名子栏', f.name);
          if (name != null) mineRenameFolder(f.id, name);
          return;
    },
    'asset-to-folder': (el, e, act) => {
      const path = el.dataset.p;
          // 复制到子栏: mod art also gets a copy under 我的素材, the mod group keeps its own
          if (!ASSETS.some(a => a.p === path && a.cat === 'mine')) {
            const src = ASSETS.find(a => a.p === path);
            const dim = EXT.get(path) || {};
            const w = (src && src.w) || dim.w | 0, h = (src && src.h) || dim.h | 0;
            ASSETS.push({ p: path, n: (src && src.n) || path.split('/').pop(), g: '我的素材', cat: 'mine', w, h, custom: true });
            if (!(S.customAssets || []).some(x => x.p === path)) {
              S.customAssets = S.customAssets || [];
              S.customAssets.push({ p: path, w, h });
            }
          }
          mineAssign(path, el.dataset.folder);
          closeAssetMenu();
          return;
    },
    'asset-export': (el, e, act) => {
      exportAsset(el.dataset.p);
          closeAssetMenu();
          return;
    },
    'asset-reveal': (el, e, act) => {
      revealAsset(el.dataset.p);
          closeAssetMenu();
          return;
    },
    'asset-new-folder': (el, e, act) => {
      const name = window.prompt('新建子栏名称并放入这张素材', '分组 ' + (mineState().folders.length + 1));
          if (name != null) {
            const id = mineNewFolder(name);
            mineAssign(el.dataset.p, id);
          }
          closeAssetMenu();
          return;
    },
    'lib-cat': (el, e, act) => {
      S.ui.cat = el.dataset.cat; renderLibrary(); return;
    },
    'lib-grp': (el, e, act) => {
      if (!S.ui.open) S.ui.open = {};
          const g = el.dataset.g;
          S.ui.open[g] = !S.ui.open[g];
          renderLibrary();
          return;
    },
    'art-save': (el, e, act) => {
      modalArtSave(); return;
    },
    'art-rebuild': (el, e, act) => {
      rebuildArtManifest(); return;
    },
    'art-chk': (el, e, act) => {
      artSelToggle(el.dataset.key);
          renderLibrary();
          return;
    },
    'art-save-pick': (el, e, act) => {
      const sel = artSelList();
          let plan;
          if (sel.length) {
            plan = artSavePlan().filter(e => artSelMatch(e, sel));
            if (!plan.length) { toast('勾选的栏里没有能写入磁盘的素材', true); return; }
          } else {
            const cat = S.ui.cat || 'all';
            if (cat === 'all') { toast('先在分组标题右侧勾选要保存的栏，或先选一个分类', true); return; }
            plan = artSavePlan().filter(e => {
              if (cat === 'mine') return e.cat === 'mine';
              return e.cat === cat;
            });
            if (!plan.length) { toast('当前分类里没有能写入磁盘的素材', true); return; }
            toast(`未勾选分组，保存当前分类：${plan.length} 张…`);
          }
          if (!plan.length) { toast('没有可保存的素材', true); return; }
          toast(`正在保存 ${plan.length} 张素材…`);
          Promise.resolve(saveArtToAssets(plan)).catch(err => toast('保存失败：' + (err && err.message ? err.message : err), true));
          return;
    },
    'art-save-go': (el, e, act) => {
      const keys = [...document.querySelectorAll('#artSaveList input[type=checkbox]:checked')]
            .map(i => i.dataset.key);
          const pick = (RT.ART_SAVE_PLAN || []).filter(p => keys.includes(p.key));
          if (!pick.length) { toast('一个都没勾选，先勾选要保存的素材', true); return; }
          closeModal();
          saveArtToAssets(pick);
          return;
    },
    'art-sel-all': _sharedAction1,
    'art-sel-none': _sharedAction1,
    'art-clear': (el, e, act) => {
      artClearAll();
          for (let i = ASSETS.length - 1; i >= 0; i--) if (ASSETS[i].cat === 'race') ASSETS.splice(i, 1);
          RT.HAIRS = [];
          renderLibrary();
          toast('本地素材已清空（画布上的贴图引用还在，但刷新后会失效）');
          return;
    },
    'add-asset': (el, e, act) => {
      const path = el.dataset.p;
          if (S.ui.pick && String(S.ui.pick).indexOf('var:') === 0) {
            const rest = String(S.ui.pick).slice(4);
            const colAt = rest.indexOf(':');
            const vid = colAt >= 0 ? rest.slice(0, colAt) : '';
            const uid = colAt >= 0 ? rest.slice(colAt + 1) : '';
            const c = activeCanvas();
            const v = c && (c.colorVariants || []).find(x => x && x.id === vid);
            S.ui.pick = null;
            if (c && v && uid) {
              const isExtra = variantIsExtraUid(v, uid) || !!(v.extraParts && v.extraParts[uid]);
              const crop = !!(S.settings && S.settings.autoCrop);
              (async () => {
                const saved = await saveVariantTexture(c, v, uid, path, crop);
                if (!saved || !saved.img) { toast('保存异种贴图失败', true); return; }
                const prev = variantPartRec(v, uid) || variantExtraRec(v, uid) || {};
                const next = Object.assign({}, prev, { img: saved.img });
                delete next.inheritImg; delete next.auto;
                if (saved.gray) next.gray = saved.gray; else delete next.gray;
                variantSetRec(v, uid, next, isExtra);
                S.varSel = { cid: c.id, vid: v.id, uid, isExtra };
                S.sel = uid; S.tab = 'inspect';
                renderTabs(); renderAll(); persist(); saveAllCanvasFiles(true);
                toast('异种贴图已更新：' + prettyAsset(path));
              })();
            }
            return;
          }
          if (S.ui.pick && String(S.ui.pick).indexOf('win:') === 0) {
            const parts3 = String(S.ui.pick).split(':');
            const wid = parts3[1], wkey = parts3.slice(2).join(':');
            S.ui.pick = null;
            S.winSel = { win: wid, key: wkey };
            const wp = selWinPart();
            if (wp) {
              wp.img = path;
              saveWinPartObj(wp);
              renderInspector();
              pushHistory();
              toast(`「${wp.name || wkey}」已替换贴图：${prettyAsset(path)}`);
            }
            return;
          }
          if (!S.ui.pick && S.winSel) {
            const wp = selWinPart();
            if (wp) {
              wp.img = path;
              saveWinPartObj(wp);
              renderInspector();
              pushHistory();
              toast(`「${wp.name || wp._winKey}」已替换贴图：${prettyAsset(path)}`);
              return;
            }
          }
          const target = S.ui.pick ? byUid(S.ui.pick) : selPart();
          if (!target) {
            toast('先在「部位结构」里点 ＋ 新建一个部位（或选中已有部位），再点贴图', true);
            return;
          }
          S.ui.pick = null;
          assignAssetTo(target, path);
          if (S.settings && S.settings.autoCrop) autoCropApplied(target, path);
          return;
    },
    'preset': (el, e, act) => {
      addPreset(+el.dataset.i); return;
    },
  });
}
