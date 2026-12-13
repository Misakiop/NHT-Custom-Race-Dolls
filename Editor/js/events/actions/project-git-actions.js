/* ==========================================================================
   events/actions/project-git-actions.js (94 actions)
   ========================================================================== */

import { persist, pushHistory, redo, scheduleHarBadgeRefresh, undo } from '../../core/history.js';
import { applyLang } from '../../core/i18n.js';
import { LS_KEY, RT, S } from '../../core/state.js';
import { $, hashStr, num } from '../../core/utils.js';
import { bidLabel, defNameFor, origDefsByBid } from '../../domain/body-map.js';
import { activeCanvas, selPart } from '../../domain/model.js';
import { applyRaceBodyPartValidity } from '../../domain/part-actions.js';
import { skel2NoExport } from '../../domain/skeleton2.js';
import { updateHarBadge } from '../../domain/validation.js';
import { migrateVariantGrays, migrateVariantPaths } from '../../domain/variant.js';
import { artLoadIndex, artSaveIndex, flushImportedArt } from '../../services/art-store.js';
import { persistAboutNow, saveAllCanvasFiles, saveProjectIndexNow, scheduleIndexSave } from '../../services/canvas-store.js';
import { ensureGrayArt, flushGrayForCanvas, refreshDiskTextures, syncCustomPathsFromDisk } from '../../services/custom-textures.js';
import { DEFAULT_PUBLISHED_FILE_ID, aboutSetVersion, aboutVersion, aboutXML, canvasDirty, copyText, doExportModFiles, exportJSON, exportModFiles, exportModFilesStage2, exportPNG, exportPatch, modalMultiExport, multiExportRun, pickSaveDir, savePatchToMod, saveSettings, setSettingsTab } from '../../services/exporter.js';
import { GMK, PUSH_STATE, clearPreview, ensureGitSettings, gitApplyPrefix, gitBranchBad, gitChangeRemote, gitDoPull, gitLog, gitOpenPushDialog, gitPickDir, gitPushNow, gitRefresh, gmkApply, gmkExitView, gmkOpenCanvas, gmkRender, gmkToggle, persistGitNow, pushFindNode, pushRecompute, pushSetAll, renderGitUI, renderPushDialog, renderRepoGear, trashPreview } from '../../services/git-sync.js';
import { LOCAL_HTTP, loadHistoryVersion, openHistory } from '../../services/host-api.js';
import { saveCurrentCanvasFile, saveProjectFile } from '../../services/project-io.js';
import { beginExportBadScan, buildPatchXML, reportBadVariantNames } from '../../services/xml-export.js';
import { renderCanvasList, trashRestore } from '../../ui/canvas-list.js';
import { activeInspectorPart, commitEditedPart, winBaseParts, winState } from '../../ui/detail-windows.js';
import { renderHairPane } from '../../ui/hair-pane.js';
import { renderInspector } from '../../ui/inspector.js';
import { renderLibrary, scrollPaneTop } from '../../ui/library-pane.js';
import { ackNotif, closeModal, collapseNotif, modalGuides, modalHelp, notifPopup, openTipList, seenSet, showNotif, toast } from '../../ui/modal-toast.js';
import { renderTree } from '../../ui/part-tree.js';
import { renderPatch } from '../../ui/patch-pane.js';
import { applyPanelCollapse, helpVersion, refreshAttention, renderAll, renderTabs } from '../../ui/render-root.js';
import { modalSettings, refreshSettingsInPlace } from '../../ui/settings-modal.js';
import { renderGuides, renderStage } from '../../ui/stage.js';
import { registerActions } from './registry.js';

export function registerProjectGitActions() {
  registerActions({
    'bar-more': (el, e, act) => {
      const m = document.getElementById('barMore');
          if (!m) return;
          m.hidden = !m.hidden;
          el.classList.toggle('is-on', !m.hidden);
          return;
    },
    'bar-toggle': (el, e, act) => {
      const bar = document.getElementById('stageBar');
          if (!bar) return;
          const on = !bar.classList.contains('is-collapsed');
          bar.classList.toggle('is-collapsed', on);
          S.flags.barCollapsed = on;
          persist();
          return;
    },
    'scroll-top': (el, e, act) => {
      scrollPaneTop(); return;
    },
    'settings': (el, e, act) => {
      modalSettings(); return;
    },
    'g-prefix': (el, e, act) => {
      gitApplyPrefix(el.dataset.prefix || ''); refreshSettingsInPlace(); return;
    },
    'g-pick': (el, e, act) => {
      gitPickDir(); return;
    },
    'set-tab': (el, e, act) => {
      setSettingsTab(el.dataset.tab); refreshSettingsInPlace(); return;
    },
    'git-change-remote': (el, e, act) => {
      gitChangeRemote(); return;
    },
    'git-test': (el, e, act) => {
      gitRefresh().then(() => {
          if (RT.gitState.status) {
            gitLog('测试连接成功', '分支 ' + RT.gitState.status.branch + ' · 待推送 ' + (RT.gitState.status.ahead || 0) + ' · 待拉取 ' + (RT.gitState.status.behind || 0));
            toast('Git 连接正常');
          } else {
            gitLog('测试连接失败', RT.gitState.stateText || '无法连接仓库');
            toast('Git 连接失败，看下方同步日志', true);
          }
          refreshSettingsInPlace();
        }); return;
    },
    'git-open-folder': (el, e, act) => {
      gitRefresh().then(() => { refreshSettingsInPlace(); toast(RT.gitState.status ? ('分支 ' + RT.gitState.status.branch + ' · 待推送 ' + (RT.gitState.status.ahead || 0) + ' · 待拉取 ' + (RT.gitState.status.behind || 0)) : '还没有连接成功', !RT.gitState.status); }); return;
    },
    'git-use-current': (el, e, act) => {
      const apply = (cur) => {
            ensureGitSettings().branch = cur;
            persistGitNow(true);
            const inp = document.getElementById('gitBranchInput');
            if (inp) inp.value = cur;
            try { renderPatch(); } catch (e) { }
            try { if (document.querySelector('.modal')) refreshSettingsInPlace(); } catch (e) { }
            toast('分支已改为当前分支：' + cur);
          };
          const cur = (RT.gitState.status && RT.gitState.status.branch) || (RT.gitState.remote && RT.gitState.remote.branch) || '';
          if (cur) { apply(cur); return; }
          fetch('/__gitremote?dir=' + encodeURIComponent(ensureGitSettings().dir || ''), { cache: 'no-store' })
            .then(r => r.json())
            .then(j => {
              const b = (j && j.branch) || '';
              if (b) apply(b); else toast('读不到当前分支（仓库没连上？）', true);
            })
            .catch(() => toast('读不到当前分支', true));
          return;
    },
    'git-sync-now': (el, e, act) => {
      e.stopPropagation(); toast('正在连接远端检查…'); gitRefresh(true).then(() => { toast(RT.gitState.status ? '已同步仓库状态' : '同步失败，看下方日志', !RT.gitState.status); }); return;
    },
    'git-prefix': (el, e, act) => {
      const sel = el;
          gitApplyPrefix(sel.value || '');
          renderGitUI();
          gitRefresh();
          return;
    },
    'git-prefix-menu': (el, e, act) => {
      const m = document.getElementById('gitPrefixMenu');
          if (!m) return;
          if (!m.hidden) { m.hidden = true; return; }
          // 面板里有 overflow:hidden，会把绝对定位的菜单裁掉 → 挂到 body 上做成浮层
          if (m.parentElement !== document.body) document.body.appendChild(m);
          const btn = document.querySelector('#gitPrefixSel .gitsel__btn');
          const r = btn ? btn.getBoundingClientRect() : { left: 8, bottom: 8 };
          m.style.position = 'fixed';
          m.style.left = Math.max(8, Math.min(r.left, innerWidth - 210)) + 'px';
          m.style.top = Math.min(r.bottom + 5, innerHeight - 220) + 'px';
          m.style.zIndex = '220000';
          m.style.minWidth = '190px';
          m.hidden = false;
          return;
    },
    'git-prefix-set': (el, e, act) => {
      const m = document.getElementById('gitPrefixMenu');
          if (m) m.hidden = true;
          gitApplyPrefix(el.dataset.prefix || '');
          // 重画右栏，让“分支开头”按钮文字和分支输入框立刻跟着变
          try { renderPatch(); } catch (err) { }
          renderGitUI();
          gitRefresh();
          return;
    },
    'git-gear': (el, e, act) => {
      try { e.stopPropagation(); } catch (err) { }
          setSettingsTab('git');
          modalSettings();
          if (LOCAL_HTTP) gitRefresh().then(() => { refreshSettingsInPlace(); renderRepoGear(); });
          return;
    },
    'gmk-apply-preview': (el, e, act) => {
      const meta = (S.preview && S.preview.meta) || {};
          if (meta.kind === 'git' && meta.rev) { const r = meta.rev, l = meta.rel; clearPreview(); gmkApply(r, l); }
          return;
    },
    'trash-preview': (el, e, act) => {
      trashPreview(el.dataset.trid); return;
    },
    'gmk-exit': (el, e, act) => {
      gmkExitView(); return;
    },
    'gmk-toggle': (el, e, act) => {
      gmkToggle(); return;
    },
    'gmk-fold': (el, e, act) => {
      GMK.openRev = (GMK.openRev === el.dataset.rev) ? '' : el.dataset.rev;
          gmkRender();
          return;
    },
    'gmk-apply': (el, e, act) => {
      try { e.stopPropagation(); } catch (err) { }
          gmkApply(el.dataset.rev, el.dataset.rel);
          return;
    },
    'gmk-card': (el, e, act) => {
      gmkOpenCanvas(el.dataset.rev, el.dataset.rel); return;
    },
    'git-push': (el, e, act) => {
      gitOpenPushDialog(); return;
    },
    'push-check': (el, e, act) => {
      const node = pushFindNode(PUSH_STATE.tree, el.dataset.path);
          if (node && !node.locked) {
            const val = !(node.checked && !node.partial);
            pushSetAll(node, val);
            pushRecompute(PUSH_STATE.tree);
            renderPushDialog();
          }
          return;
    },
    'push-lock': (el, e, act) => {
      const node = pushFindNode(PUSH_STATE.tree, el.dataset.path);
          if (node) {
            node.locked = !node.locked;
            if (node.locked) {
              PUSH_STATE.locked[node.path] = true;
              if (node.type === 'dir') node.open = false;
            } else {
              delete PUSH_STATE.locked[node.path];
            }
            pushRecompute(PUSH_STATE.tree);
            renderPushDialog();
          }
          return;
    },
    'push-fold': (el, e, act) => {
      const node = pushFindNode(PUSH_STATE.tree, el.dataset.path);
          if (node) { node.open = !node.open; renderPushDialog(); }
          return;
    },
    'push-all': (el, e, act) => {
      pushSetAll(PUSH_STATE.tree, true); pushRecompute(PUSH_STATE.tree); renderPushDialog(); return;
    },
    'push-none': (el, e, act) => {
      pushSetAll(PUSH_STATE.tree, false); pushRecompute(PUSH_STATE.tree); renderPushDialog(); return;
    },
    'push-cancel': (el, e, act) => {
      closeModal(); return;
    },
    'push-go': (el, e, act) => {
      gitPushNow(); return;
    },
    'git-pull': (el, e, act) => {
      gitDoPull(); return;
    },
    'mod-export': (el, e, act) => {
      exportModFiles(); return;
    },
    'mod-export-do': (el, e, act) => {
      const inp = document.getElementById('modExportVersion');
          const v = (inp && inp.value || '').trim() || aboutVersion();
          RT.MOD_EXPORT_VERSION = v;
          if (v) { try { aboutSetVersion(v); } catch (e) { } }
          closeModal();
          exportModFilesStage2();
          return;
    },
    'mod-export-go': (el, e, act) => {
      doExportModFiles(); return;
    },
    'set-zipstamp': (el, e, act) => {
      saveSettings(); S.settings.zipStamp = S.settings.zipStamp === false; persist(); scheduleIndexSave(); refreshSettingsInPlace(); return;
    },
    'set-git-sync': (el, e, act) => {
      const git2 = ensureGitSettings(); git2.syncMod = git2.syncMod === false; persistGitNow(true); refreshSettingsInPlace(); return;
    },
    'set-tip-canvas': (el, e, act) => {
      saveSettings(); S.settings.tipCanvas = S.settings.tipCanvas === false; persist(); scheduleIndexSave(); refreshSettingsInPlace(); return;
    },
    'set-tip-tree': (el, e, act) => {
      saveSettings(); S.settings.tipTree = S.settings.tipTree === false; persist(); scheduleIndexSave(); refreshSettingsInPlace(); return;
    },
    'set-checkpath': (el, e, act) => {
      saveSettings();
          S.settings.checkPath = !S.settings.checkPath;
          persist(); scheduleIndexSave();
          modalSettings();
          return;
    },
    'set-pick': (el, e, act) => {
      pickSaveDir(el.dataset.key); return;
    },
    'set-save': (el, e, act) => {
      saveSettings();
          const tab = S.ui.settingsTab || 'paths';
          // 每个页签只校验自己的配置：目前只有 Git 页有校验，其它页不加
          if (tab === 'git') {
            if (gitBranchBad(ensureGitSettings().branch)) {
              toast('分支不能填 main，请改成自己的分支（如 feature-你的名字）', true);
              refreshSettingsInPlace();
              return;
            }
            if (!String(ensureGitSettings().branch || '').trim()) {
              toast('分支不能为空：选一个命名开头，或自己填一个分支名', true);
              refreshSettingsInPlace();
              return;
            }
            persistGitNow(true);
          } else {
            persist();
            saveProjectIndexNow();
          }
          pushHistory();
          closeModal();
          toast(tab === 'git' ? 'Git 设置已保存' : '设置已保存');
          return;
    },
    'multi-export': (el, e, act) => {
      modalMultiExport(); return;
    },
    'mx-group-toggle': (el, e, act) => {
      const gid = el.dataset.gid;
          S.ui.mxOpen = S.ui.mxOpen || {};
          const grp = el.closest('.mxgrp');
          const attrOpen = grp ? !grp.classList.contains('is-shut') : false;
          const next = attrOpen;                  // true = 这次要折叠
          S.ui.mxOpen[gid] = next;
          if (grp) grp.classList.toggle('is-shut', next);
          const chev = grp ? grp.querySelector('.mxgrp__chev') : null;
          if (chev) chev.textContent = next ? '▸' : '▾';
          return;
    },
    'mx-all': (el, e, act) => {
      document.querySelectorAll('input[data-mx-cv]').forEach(cb => { if (!cb.disabled) cb.checked = true; });
          if (RT.mxSync) RT.mxSync(); return;
    },
    'mx-none': (el, e, act) => {
      document.querySelectorAll('input[data-mx-cv]').forEach(cb => { cb.checked = false; });
          if (RT.mxSync) RT.mxSync(); return;
    },
    'mx-dirty': (el, e, act) => {
      document.querySelectorAll('input[data-mx-cv]').forEach(cb => {
            const c = S.canvases.find(x => x.id === cb.dataset.mxCv);
            cb.checked = !!(c && canvasDirty(c));
          });
          if (RT.mxSync) RT.mxSync(); return;
    },
    'mx-go': (el, e, act) => {
      const ids = [...document.querySelectorAll('input[data-mx-cv]:checked')].map(cb => cb.dataset.mxCv);
          if (!ids.length) { toast('先勾选要注入的画布', true); return; }
          if (!LOCAL_HTTP) { toast('多选注入需要本地服务（用 启动编辑器.bat 打开）', true); return; }
          multiExportRun(ids);
          return;
    },
    'panel-toggle': (el, e, act) => {
      const id = el.dataset.panel;
          S.ui.panels = S.ui.panels || {};
          S.ui.panels[id] = !S.ui.panels[id];
          applyPanelCollapse();
          persist();
          return;
    },
    'guides': (el, e, act) => {
      modalGuides(); seenSet('guides', hashStr(JSON.stringify(window.NHT_GUIDES || []))); refreshAttention(); return;
    },
    'guide-toggle': (el, e, act) => {
      const gi = el.dataset.gi;
          const box2 = document.querySelector(`[data-gb="${gi}"]`);
          if (box2) {
            const open2 = box2.hidden;
            box2.hidden = !open2;
            const chev = el.querySelector('.gdi__chev');
            if (chev) chev.textContent = open2 ? '▾' : '▸';
          }
          return;
    },
    'trash-toggle': (el, e, act) => {
      S.ui.trashOpen = !(S.ui.trashOpen !== false); renderCanvasList(); return;
    },
    'trash-restore': (el, e, act) => {
      try { e.stopPropagation(); } catch (err) { } trashRestore(el.dataset.trid); return;
    },
    'trash-del': (el, e, act) => {
      try { e.stopPropagation(); } catch (err) { }
          { const id = el.dataset.trid; const i = S.trash.findIndex(t => t.id === id);
            if (i >= 0) { S.trash.splice(i, 1); if (S.viewOnly === id) S.viewOnly = null; }
            renderCanvasList(); persist(); pushHistory(); toast('已从最近改动中移除'); }
          return;
    },
    'tip-open': (el, e, act) => {
      openTipList(); return;
    },
    'history': (el, e, act) => {
      openHistory(); return;
    },
    'history-load': (el, e, act) => {
      loadHistoryVersion(el.dataset.name); return;
    },
    'notif-toggle': (el, e, act) => {
      const pop = notifPopup();
          if (!pop) return;
          if (pop.hidden) showNotif(); else collapseNotif();
          return;
    },
    'notif-ack': (el, e, act) => {
      ackNotif(); return;
    },
    'guides-toggle': (el, e, act) => {
      S.flags.guides = S.flags.guides === false;
          renderGuides(activeCanvas());
          const sw = document.getElementById('guidesSwitch');
          if (sw) {
            sw.classList.toggle('is-on', S.flags.guides !== false);
            sw.setAttribute('aria-checked', S.flags.guides === false ? 'false' : 'true');
          }
          persist();
          toast(S.flags.guides === false ? '参考线已隐藏（标尺仍在）' : '参考线已显示');
          return;
    },
    'jump-section': (el, e, act) => {
      const want = el.dataset.sec || '';
          const bm = document.getElementById('barMore');
          if (bm) bm.hidden = true;
          const mb = document.getElementById('barMoreBtn'); if (mb) mb.classList.remove('is-on');
          S.tab = 'global'; S.sel = null; S.winSel = null;
          renderTabs(); renderInspector(); renderCanvasList();
          setTimeout(() => {
            const pane = document.getElementById('paneInspect') || document;
            const secs = [...pane.querySelectorAll('.sec')];
            const hit = secs.find(sec => {
              const h = sec.querySelector('.sec__h');
              return h && h.textContent.trim().indexOf(want) === 0;
            });
            if (!hit) {
              const folds = [...pane.querySelectorAll('details.gfold')];
              const fold = folds.find(d => {
                const h = d.querySelector('summary b');
                return h && h.textContent.trim().indexOf(want) === 0;
              });
              if (!fold) { toast((RT.LANG === 'en' ? 'Section not found: ' : '没有找到该分区：') + want, true); return; }
              fold.open = true;
              try { fold.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { }
              fold.classList.add('is-flash');
              setTimeout(() => fold.classList.remove('is-flash'), 1400);
              return;
            }
            try { hit.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { }
            hit.classList.add('is-flash');
            setTimeout(() => hit.classList.remove('is-flash'), 1400);
          }, 40);
          return;
    },
    'set-bid': (el, e, act) => {
      const want = Math.round(num(el.dataset.bid, -1));
          if (RT.bidPickFor === 'missingHide') {
            const p = activeInspectorPart();
            const c = activeCanvas();
            if (!p || !c) return;
            if (want < 0) {
              p.hideOnMissing = false;
              toast('已关闭：目标缺失时不再强制隐藏');
            } else {
              p.hideOnMissing = true;
              p.hideOnMissingBid = want;
              toast('已设置缺失隐藏目标：' + bidLabel(c, want));
            }
            closeModal();
            commitEditedPart(p);
            renderInspector();
            pushHistory();
            return;
          }
          if (RT.bidPickFor === 'decorDmg') {
            const p = activeInspectorPart();
            const c = activeCanvas();
            if (!p || !c) return;
            if (want < 0) {
              p.decorFollowDmg = false;
              toast('已关闭伤情跟随：恢复独立绘制');
            } else {
              p.decorFollowDmg = true;
              p.decorFollowBid = want;
              toast('已设置伤情跟随：' + bidLabel(c, want));
            }
            closeModal();
            commitEditedPart(p);
            renderInspector();
            pushHistory();
            return;
          }
          if (RT.bidPickFor === 'window' && S.winSel) {
            const st = winState(S.winSel.win);
            const curOv = st.parts[S.winSel.key] || {};
            if (want < 0) {
              const baseP = winBaseParts(S.winSel.win, activeCanvas()).find(x => x.key === S.winSel.key);
              const prevBid = (curOv.bid != null && curOv.bid >= 0) ? curOv.bid : (baseP ? baseP.bid : -1);
              st.parts[S.winSel.key] = Object.assign({}, curOv, {
                bid: -1,
                decor: true,
                decorMode: curOv.decorMode || 'sticker',
                decorFollowDmg: !!curOv.decorFollowDmg,
                bidBeforeDecor: prevBid >= 0 ? prevBid : curOv.bidBeforeDecor,
              });
            } else {
              st.parts[S.winSel.key] = Object.assign({}, curOv, { bid: want, decor: false });
            }
            closeModal();
            renderInspector(); renderStage(); persist();
            pushHistory();
            return;
          }
          const p = selPart();
          const c = activeCanvas();
          if (p && c) {
            if (want < 0) {
              if (p.bid != null && p.bid >= 0) p.bidBeforeDecor = p.bid;
              p.bid = -1;
              p.decor = true;
              p.decorMode = p.decorMode || 'sticker';
              p.decorFollowDmg = !!p.decorFollowDmg;
              p.armor = false;
              p.raceOff = false;
              p.raceOffAuto = false;
              p.raceMissing = false;
              p.injectMissing = false;
              p.skel2Missing = false;
              toast(`「${p.name}」已转为装饰贴纸（不依赖种族 BodyDef）`);
            } else {
              p.bid = want;
              p.decor = false;
              p.injectMissing = false;
              p.skel2Missing = false;
              p.raceForced = false;
              p.raceOff = false;
              p.raceOffAuto = false;
              p.raceMissing = false;
              // defName follows the choice: the mod's own name when it exists, otherwise a fresh one
              const next = defNameFor(c, p.bid, p);
              const isOrig = !!origDefsByBid(c).get(p.bid);
              if (next && p.source !== 'rjw') {
                p.id = next;
                if (!p.name || /^Race_|^Custom_|^Part_/.test(p.name)) p.name = next;
                toast(isOrig ? `#${p.bid} → defName = ${next}（替换模组原部位）` : `#${p.bid} → defName = ${next}（新增贴图）`);
              }
              applyRaceBodyPartValidity(c);
            }
            closeModal();
            renderTree(); renderInspector(); renderStage();
            pushHistory();
          }
          return;
    },
    'refresh-textures': (el, e, act) => {
      refreshDiskTextures({ silent: false });
          return;
    },
    'reload-file': (el, e, act) => {
      if (!confirm('确定要丢弃浏览器缓存并从磁盘重新载入项目文件吗？（未点击「本地保存」的画布改动会丢失）')) return;
          try { localStorage.removeItem(LS_KEY); } catch (e) { }
          try {
            const idx = artLoadIndex();
            let changed = false;
            Object.keys(idx).forEach(k => {
              if (/^Custom\//.test(k) && (!RT.DISK_TEX_KEYS || RT.DISK_TEX_KEYS.has(k))) {
                delete idx[k];
                changed = true;
              }
            });
            if (changed) artSaveIndex();
          } catch (e) { }
          location.reload();
          return;
    },
    'host-restart': (el, e, act) => {
      try {
            const wv = window.chrome && window.chrome.webview;
            if (wv) wv.postMessage('restart');
          } catch (e) { }
          return;
    },
    'health-hair': (el, e, act) => {
      S.tab = 'hair';
          renderTabs();
          renderHairPane();
          return;
    },
    'health-gray': (el, e, act) => {
      (async () => {
            try {
              const c = activeCanvas();
              if (c) {
                await ensureGrayArt([c]);
                await flushGrayForCanvas(c);
              }
              renderAll();
              scheduleHarBadgeRefresh();
              toast('已生成并写入 NHTCD_Gray', false);
            } catch (e) { toast('生成灰图失败：' + (e && e.message ? e.message : e), true); }
          })();
          return;
    },
    'health-variant-gray': (el, e, act) => {
      (async () => {
            try {
              const c = activeCanvas();
              if (c) {
                try { await syncCustomPathsFromDisk(true); } catch (e) { }
                await migrateVariantPaths(c);
                await migrateVariantGrays(c);
                await ensureGrayArt([c]);
                await flushGrayForCanvas(c);
                persist();
                try { await saveAllCanvasFiles(true); } catch (e) { }
              }
              renderAll();
              renderLibrary();
              if (c) updateHarBadge(c);
              scheduleHarBadgeRefresh();
              toast('已迁移异种图片/灰度到对应文件夹，并写入 NHTCD_Gray', false);
            } catch (e) { toast('迁移异种灰度失败：' + (e && e.message ? e.message : e), true); }
          })();
          return;
    },
    'health-sync': (el, e, act) => {
      (async () => {
            try {
              const c = activeCanvas();
              const n = c ? await flushImportedArt(c) : 0;
              await syncCustomPathsFromDisk(false);
              renderLibrary();
              renderAll();
              scheduleHarBadgeRefresh();
              toast(n ? ('已写入 ' + n + ' 张导入素材到磁盘') : '已重新同步磁盘素材');
            } catch (e) { toast('同步失败：' + (e && e.message), true); }
          })();
          return;
    },
    'health-inject': (el, e, act) => {
      (async () => {
            try {
              await savePatchToMod();
              const c = activeCanvas(); if (c) c._patchOn = true;
              updateHarBadge(activeCanvas());
            } catch (e) { toast('注入失败：' + (e && e.message), true); }
          })();
          return;
    },
    'export-patch': (el, e, act) => {
      exportPatch(); return;
    },
    'patch-to-mod': (el, e, act) => {
      savePatchToMod(); return;
    },
    'export-json': (el, e, act) => {
      exportJSON(); return;
    },
    'about-up': (el, e, act) => {
      const fi = $('#fileInput');
          fi.accept = '.xml,application/xml,text/xml';
          fi.multiple = false;
          RT.filePurpose = 'about';
          fi.click();
          return;
    },
    'about-load-cur': (el, e, act) => {
      fetch('/__about', { cache: 'no-store' }).then(r => r.json()).then(j => {
            if (j && j.ok) {
              S.project.aboutXml = j.text;
              if (typeof j.publishedFileId === 'string' && j.publishedFileId.trim()) {
                S.project.publishedFileId = j.publishedFileId.trim();
              }
              persistAboutNow(true); modalSettings();
              toast(j.publishedFileId ? '已读取模组目录里的 About.xml 与 PublishedFileId.txt' : '已读取模组目录里的 About.xml');
            } else toast('读取失败：' + ((j && j.error) || '未知错误'), true);
          }).catch(err => toast('读取失败：' + err.message, true));
          return;
    },
    'about-pubid-up': (el, e, act) => {
      const fi = $('#fileInput');
          fi.accept = '.txt,text/plain';
          fi.multiple = false;
          RT.filePurpose = 'pubid';
          fi.click();
          return;
    },
    'about-pubid-load': (el, e, act) => {
      fetch('/__about', { cache: 'no-store' }).then(r => r.json()).then(j => {
            if (j && typeof j.publishedFileId === 'string' && j.publishedFileId.trim()) {
              S.project.publishedFileId = j.publishedFileId.trim();
              persistAboutNow(true); modalSettings();
              toast('已读取模组目录里的 PublishedFileId.txt：' + S.project.publishedFileId);
            } else toast('模组目录里没有找到 PublishedFileId.txt 或内容为空', true);
          }).catch(err => toast('读取失败：' + err.message, true));
          return;
    },
    'about-pubid-default': (el, e, act) => {
      S.project.publishedFileId = DEFAULT_PUBLISHED_FILE_ID;
          persistAboutNow(true); modalSettings();
          toast('PublishedFileId.txt 已恢复默认：' + DEFAULT_PUBLISHED_FILE_ID);
          return;
    },
    'about-pubid-clear': (el, e, act) => {
      S.project.publishedFileId = '';
          persistAboutNow(true); modalSettings();
          toast('已清空 PublishedFileId.txt（导出时按模组目录原样）');
          return;
    },
    'about-auto': (el, e, act) => {
      S.project.aboutXml = aboutXML();
          persistAboutNow(true); modalSettings();
          toast('已按项目信息生成 About.xml');
          return;
    },
    'about-clear': (el, e, act) => {
      S.project.aboutXml = '';
          persistAboutNow(true); modalSettings();
          toast('已清空：导出时会回退到模组目录里的 About.xml');
          return;
    },
    'import-json': (el, e, act) => {
      const fi = $('#fileInput');
          fi.accept = '.json,application/json';
          fi.multiple = false;
          RT.filePurpose = 'json';
          fi.click();
          return;
    },
    'export-png': (el, e, act) => {
      exportPNG(); return;
    },
    'preview-toggle': (el, e, act) => {
      S.ui.previewFull = !S.ui.previewFull; renderPatch(); return;
    },
    'copy-xml': (el, e, act) => {
      const noGoXml = skel2NoExport(activeCanvas());
          if (noGoXml) { toast(noGoXml, true); return; }
          beginExportBadScan();    // t58-R3-1
          const xmlOne = buildPatchXML('one');
          reportBadVariantNames();   // t56-R3
          copyText(xmlOne).then(ok => toast(ok ? '补丁 XML 已复制' : '复制失败，请用导出按钮', !ok));
          return;
    },
    'tab': (el, e, act) => {
      if (el.dataset.global) { S.sel = null; S.winSel = null; }
          S.tab = el.dataset.tab; renderTabs(); renderInspector(); renderTree(); renderStage();
          return;
    },
    'lang-toggle': (el, e, act) => {
      const m = document.getElementById('langMenu');
          if (m) m.hidden = !m.hidden;
          return;
    },
    'lang-set': (el, e, act) => {
      applyLang(el.dataset.lang === 'en' ? 'en' : 'zh');
          const m = document.getElementById('langMenu');
          if (m) m.hidden = true;
          return;
    },
    'undo': (el, e, act) => {
      undo(); return;
    },
    'redo': (el, e, act) => {
      redo(); return;
    },
    'save-current': (el, e, act) => {
      saveCurrentCanvasFile(); return;
    },
    'save': (el, e, act) => {
      saveProjectFile(); return;
    },
    'help': (el, e, act) => {
      modalHelp(); seenSet('help', hashStr(helpVersion())); refreshAttention(); return;
    },
    'export-patch-top': (el, e, act) => {
      exportPatch(); return;
    },
  });
}
