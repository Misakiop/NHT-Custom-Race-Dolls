/* ==========================================================================
   main.js — NHT Anatomy Editor Entry Point
   ========================================================================== */

import { ASSETS, D } from './core/data.js';
import { canvasBounds } from './core/geometry.js';
import { doPersist, loadSaved, persist, pushHistory, setSaveStatus } from './core/history.js';
import { applyLang, startI18nObserver } from './core/i18n.js';
import { CUSTOM, EXT, RT, S } from './core/state.js';
import { alphaBoxAsync, imgURL } from './core/texture-cache.js';
import { $, $$, now } from './core/utils.js';
import { applyBodyMapFix, bodyPartList, exportBid, fixBidsWithMap, fixCanvasBids, humanSlotIndex, loadBodyMap, loadRaceRemaps, migrateRaceBids, nhtSlotMap, officialBidFor, raceSlotFor, syncBodyPartsFromGame } from './domain/body-map.js';
import { normalizeBox, placeDisplayBox, syncDisplayBox } from './domain/canvas-scope.js';
import { addonSouthArtMap, addonsForPart, applyGeneState, buildGeneLooks, followRank, geneShortName, isHairLikeAddon, markFollowParts, pickGeneVariant } from './domain/gene-bake.js';
import { HAIR_BACK_DIRS, addHairFiles, ahogeKeyOf, applyHair, applyHairMap, findBackHair, findSideHair, hairBackIndex, hairFits, hairIsBackName, hairIsSideName, hairNormBase, hairPathIsBackDir, harHairOf, isVanillaHairRace, loadHairMap, setHairs, sideHairOf } from './domain/hair.js';
import { activeCanvas, applyProject, pruneGlowLayers, seedProject } from './domain/model.js';
import { addPart, registerCustomAsset } from './domain/part-actions.js';
import { SKEL2_BONES, applySkel2, clearSkel2, setCanvasSkel2, skel2BoneAt, skel2IsMilian, skel2KeyOf, skel2NoExport, skel2ResolveSlot, skel2SlotsOf, skel2Source, skel2SourceBones, skel2State, syncSkel2FromSource } from './domain/skeleton2.js';
import { bakeRotation, canvasHealth, gameCanvasOf, loadBaseline, loadTexIndex, overflowParts, updateHarBadge, validateAll } from './domain/validation.js';
import { migrateAllVariantGrays, migrateGlowVariantPathsSync, migrateVariantGrays } from './domain/variant.js';
import { artClearAll, artNeedsLocalSave, artProgress, artPut, artSavePlan, artSelList, artSelMatch, artSubOf, hydrateArt, injectArtChecks, modalArtProgress, modalArtSave, pickArtDir, saveArtToAssets } from './services/art-store.js';
import { canvasIndexPayload, loadCanvasFiles, saveAllCanvasFiles } from './services/canvas-store.js';
import { autoCropApplied, ensureGrayArt, flushAllGrayArt, flushCroppedForCanvas, flushGrayForCanvas, loadMineDirs, mineMoveAsset, modCategoryFor, pushCustomTextures, syncCustomPathsFromDisk } from './services/custom-textures.js';
import { aboutSetVersion, aboutVersion, canvasDirty, canvasSig, loadAboutStore, mergeAboutFrom, migrateCanvasSigs, progDone, progStart, progStep, renderSettingsPaths, saveAboutStore, savePatchToMod } from './services/exporter.js';
import { ensureGitSettings, gitRefresh, gmkCheckNew, gmkMount, gmkRender, loadGitStore, mergeGitFrom, saveGitStore } from './services/git-sync.js';
import { LOCAL_HTTP, apiSave, loadSelf, mountHostBridge, mountHostRestart } from './services/host-api.js';
import { loadProjectFile, projectPayload, saveProjectFile } from './services/project-io.js';
import { autoAlignRaceBids, cleanTitle, createFromRace, createRaceCanvas, measureAlpha, parseAddonNode, parseRaceMod, pickRace, registerRaceTextures } from './services/race-import.js';
import { buildPatchXML, defPrefix, detailPartXML, dollXML, exportFit, exportHitbox, nhtDefNames, originalHitbox, partXML, uniqueNewId } from './services/xml-export.js';
import { normalizeCanvasNames } from './ui/canvas-list.js';
import { renderHairPane } from './ui/hair-pane.js';
import { ALPHA_DATA, hairSolidAt, partPixelSolid, pickAt } from './ui/hit-test.js';
import { renderInspector } from './ui/inspector.js';
import { addRaceAssets, assetMenu, exportAsset, mineAssign, mineNewFolder, mineRenameFolder, mineState, renderLibrary, renderRefDock } from './ui/library-pane.js';
import { BOUND_PRESETS, boundOf, loadNotice, loadTips, notifHint, toast } from './ui/modal-toast.js';
import { canvasBodyIdx, renderTree } from './ui/part-tree.js';
import { renderPatch } from './ui/patch-pane.js';
import { refreshAttention, renderAll, renderStatus, renderTabs } from './ui/render-root.js';
import { fitView, paintPart, renderSelInfo, renderStage, syncLockChip, syncOffChip, syncRjwChip, syncViewSwitches } from './ui/stage.js';
import { importArtFolder } from './events/dnd-and-files.js';
import { bindAllEvents } from './events/index.js';

function boot() {
  if (S.flags.hairPreview === undefined) S.flags.hairPreview = true;
  const brand = $('#brandMark');
  if (brand) brand.src = imgURL('About/ModIcon');
  const fav = $('#favicon');
  if (fav) fav.href = imgURL('About/ModIcon');
  $$('.chip__ico').forEach(el => {
    const m = el.dataset.m;
    if (!m) return;
    const u = imgURL(m);
    el.style.webkitMaskImage = `url("${u}")`;
    el.style.maskImage = `url("${u}")`;
  });
  try {
    const bar = document.getElementById('stageBar');
    if (bar && S.flags.barCollapsed) bar.classList.add('is-collapsed');
  } catch (e) { }
  const emptyIco = document.querySelector('#stageEmpty .stage__empty-ico');
  if (emptyIco && !emptyIco.querySelector('svg')) {
    const u = imgURL('HediffTab/Common/DNAIcon');
    emptyIco.style.webkitMaskImage = `url("${u}")`;
    emptyIco.style.maskImage = `url("${u}")`;
  }

  // 进入页面时弹一次通知气泡（内容来自 notice.html）
  mountHostBridge();
  setTimeout(() => { loadBaseline().then(() => { try { updateHarBadge(activeCanvas()); } catch (e) { } }); }, 3000);
  mountHostRestart();
  loadNotice();
  loadTips();
  loadSelf().then(() => {
    try {
      const g = ensureGitSettings();
      if (!String(g.dir || '').trim() && RT.SELF.dir) { g.dir = RT.SELF.dir; saveGitStore(); }
    } catch (e) { }
    try { renderSettingsPaths(); } catch (e) { }
    try { renderPatch(); } catch (e) { }
  });
setTimeout(() => { try { notifHint(); } catch (e) { } try { refreshAttention(); } catch (e) { } if (LOCAL_HTTP) { gitRefresh(); loadTexIndex().then(() => { try { renderPatch(); } catch (e) { } }); } }, 700);
  setTimeout(() => { try { if (!S.view.userZoom) fitView(); } catch (e) { } }, 400);

  // 先看浏览器缓存，等文件到了再比 savedAt，谁新用谁（避免旧文件把新数据盖掉）
  const saved = loadSaved();
  if (saved) {
    applyProject(saved);
    if (saved.flags) Object.assign(S.flags, saved.flags);
    if (saved.wins && typeof saved.wins === 'object') S.wins = saved.wins;
    setSaveStatus('已恢复上次工作 · ' + now());
  } else {
    applyProject(seedProject());
    setSaveStatus('已载入模组默认体型');
  }
  {
    const ab = loadAboutStore();
    if (ab) mergeAboutFrom(ab);
    const gs = loadGitStore();
    if (gs) mergeGitFrom(gs);
  }
  let canvasFilesAt = 0;
  loadProjectFile().then(fileProj => {
    if (!fileProj || !Array.isArray(fileProj.canvases) || !fileProj.canvases.length) return;
    const fileAt = Number(fileProj.savedAt) || 0;
    const savedAt = Number((saved && saved.savedAt) || 0);
    if (canvasFilesAt > 0 && fileAt <= canvasFilesAt) return;
    if (saved && savedAt > fileAt) {
      // 浏览器里的更新：只保留在内存里，绝不自动写回 nht-project.js。
      // 以前这里会 apiSave 覆盖文件，导致手动同步进文件的画布/部位被旧缓存冲掉。
      setSaveStatus('已保留浏览器里较新的数据（未写盘）· ' + now());
      window.__mergeInfo = { branch: 'kept-local', savedAt, fileAt, http: LOCAL_HTTP };
      return;
    }
    applyProject(fileProj);
    const gs0 = loadGitStore();
    if (gs0) mergeGitFrom(gs0);
    if (fileProj.flags) { const f = Object.assign({}, fileProj.flags); Object.assign(S.flags, f); }
    if (fileProj.wins && typeof fileProj.wins === 'object') S.wins = fileProj.wins;
    setSaveStatus('已载入 nht-project.js · ' + now());
    migrateCanvasSigs();
    renderAll();
    try { if (typeof persist === 'function') persist(); } catch (e) { }
  });
  if (LOCAL_HTTP) {
    loadCanvasFiles().then(res => {
      if (!res) return;
      // 浏览器里的版本比画布文件新（比如刚调完异种还没落盘就刷新）：
      // 保留内存里的画布，并把它们写回文件，避免异种参数被旧文件覆盖。
      const localAt = Number((saved && saved.savedAt) || 0);
      const fileAt = Number((res.payload && res.payload.savedAt) || 0);
      if (saved && localAt > fileAt) {
        let aboutMerged = false;
        if (res.payload && res.payload.project && mergeAboutFrom(res.payload.project)) {
          aboutMerged = true;
          saveAboutStore();
        }
        if (res.payload && res.payload.settings && res.payload.settings.git && mergeGitFrom(res.payload.settings.git)) {
          aboutMerged = true;
          saveGitStore();
        }
        // 只保留浏览器内存版本，不自动 saveAllCanvasFiles，避免把文件里刚同步的部位冲掉。
        // 但磁盘上新增的画布（外部写入 / 新加的模板画布）必须能出现在列表里：
        // 只追加内存里没有的 id，不覆盖任何已有画布，也不写回文件。
        const knownIds = new Set((S.canvases || []).map(x => x && x.id));
        const extra = (res.canvases || []).filter(c => c && c.id && !knownIds.has(c.id));
        const knownGroups = new Set(((S.ui && S.ui.cvGroups) || []).map(g => g && g.id));
        const extraGroups = ((res.payload && res.payload.cvGroups) || []).filter(g => g && g.id && !knownGroups.has(g.id));
        if (extraGroups.length) S.ui.cvGroups = (S.ui.cvGroups || []).concat(extraGroups);
        if (extra.length) {
          S.canvases = (S.canvases || []).concat(extra);
          S.canvases.forEach(c => { try { pruneGlowLayers(c); } catch (e) { } try { migrateGlowVariantPathsSync(c); } catch (e) { } });
          migrateCanvasSigs();
          try { if (typeof persist === 'function') persist(); } catch (e) { }
          renderAll();
          setSaveStatus('已保留浏览器里较新的数据，并追加磁盘上的 ' + extra.length + ' 张画布 · ' + now());
        } else {
          if (aboutMerged) { try { if (typeof persist === 'function') persist(); } catch (e) { } }
          setSaveStatus('已保留浏览器里较新的画布（未写盘）· ' + now());
        }
        return;
      }
      const keepActive = S.active;                 // 进入页面时用户看到的那张
      canvasFilesAt = Math.max(1, fileAt);
      const prevGitDir = String(ensureGitSettings().dir || '');
      const prevById = new Map((S.canvases || []).map(x => [x.id, x]));
      applyProject(res.payload);
      saveAboutStore();
      const gs1 = loadGitStore();
      if (gs1) mergeGitFrom(gs1);
      saveGitStore();
      if (String(ensureGitSettings().dir || '') !== prevGitDir) {
        RT.gitState.remote = null;
        RT.gitState.status = null;
        try { gitRefresh(); } catch (e) { }
      }
      S.canvases = res.canvases;
      S.canvases.forEach(c => { try { pruneGlowLayers(c); } catch (e) { } try { migrateGlowVariantPathsSync(c); } catch (e) { } });
      // 画布文件可能是旧版本：形态映射/形态列表以项目里较新的数据补齐
      S.canvases.forEach(c => {
        const p = prevById.get(c.id);
        if (!p) return;
        if (!Array.isArray(c.bodyAliases) && Array.isArray(p.bodyAliases)) c.bodyAliases = p.bodyAliases;
        if (!c.parentId && p.parentId) c.parentId = p.parentId;
        if (c.form == null && p.form != null) c.form = p.form;
        if (c.race && p.race && (!Array.isArray(c.race.bodyTypes) || !c.race.bodyTypes.length) && Array.isArray(p.race.bodyTypes) && p.race.bodyTypes.length) {
          c.race.bodyTypes = p.race.bodyTypes;
        }
      });
      migrateCanvasSigs();
      try { normalizeCanvasNames(); saveAllCanvasFiles(true); } catch (e) { }
      if (keepActive && S.canvases.some(c => c.id === keepActive)) S.active = keepActive;
      else if (!S.canvases.some(c => c.id === S.active)) S.active = S.canvases[0].id;
      renderAll();
      try { if (typeof persist === 'function') persist(); } catch (e) { }
      setSaveStatus('已载入 ' + res.canvases.length + ' 个画布文件 · ' + now());
      loadRaceRemaps().then(k => { if (k) { try { renderAll(); } catch (e) { } } }).catch(() => { });
      loadHairMap().then(n => { if (n) { try { renderAll(); renderHairPane(); } catch (e) { } } }).catch(() => { });
      syncCustomPathsFromDisk(true).then(() => { try { renderLibrary(); } catch (e) { } });
    }).catch(() => { });
  }
  if (LOCAL_HTTP) { syncCustomPathsFromDisk(true); loadMineDirs(false); }
  try { gmkMount(); gmkRender(); setTimeout(() => { try { gmkCheckNew(); } catch (e) { } }, 1600); } catch (e) { }
  $('#projName').value = S.project.name;

  // highest uid wins
  S.canvases.forEach(c => [...c.parts, ...(c.detached || [])].forEach(p => {
    const m = /^p([a-z0-9]+)/.exec(p.uid || '');
    if (m) { const n = parseInt(m[1], 36); if (Number.isFinite(n)) RT.uidSeq = Math.max(RT.uidSeq, n); }
  }));

  pushHistory();
  renderAll();
  try { applyLang((S.settings && S.settings.lang) || 'zh'); } catch (e) { }
try { startI18nObserver(); } catch (e) { }
  requestAnimationFrame(() => fitView());
  setTimeout(() => { if (!S.userZoomed) fitView(); }, 260);

  const total = S.canvases.reduce((n, c) => n + c.parts.length, 0);
  setTimeout(() => toast(`已载入 ${S.canvases.length} 个体型画布 · ${total} 个部位`), 400);

  // mod art is stored in the html folder / localStorage, so a refresh keeps it
  // stale page guard: the window hit boxes come from the embedded data
  try {
    const hp = (D.details && D.details.hand && D.details.hand.parts) || [];
    if (!hp.length || !hp[0].hb) {
      toast('页面是旧版本（内嵌数据缺判定框），请按 Ctrl+F5 刷新后再导出', true);
    }
  } catch (e) { }

  hydrateArt().then(n => {
    if (S.hairRef && S.hairRef.img && EXT.has(S.hairRef.img)) {
      applyHair(S.hairRef.img, true);       // bring the reference back silently
      renderAll();
      return;
    }
    // 素材（含发型后层清单）是异步载入的：不管有没有新增，都重画一次，
    // 否则早先渲染出来的"没有后背层"会一直留着
    renderLibrary();
    renderAll();
    renderInspector();
  }).catch(() => {});
}

/* ---------------- 后台自动同步：有操作就把面板数据刷成最新的 ---------------- */
let AUTO_SYNC_T = 0;

function autoSync(delay) {
  clearTimeout(AUTO_SYNC_T);
  AUTO_SYNC_T = setTimeout(runAutoSync, delay == null ? 200 : delay);
}

function runAutoSync() {
  // 正在拖拽 / 画参考线时别动 DOM
  if (RT.drag || RT.winDrag || RT.hairDrag || RT.guideDrag) { autoSync(160); return; }
  // 这一轮没有数据改动（只是点了一下空白/工具栏）→ 什么都不用重画
  if (!RT.UI_DIRTY) return;
  RT.UI_DIRTY = false;
  const pane = document.getElementById('paneInspect');
  const keepScroll = pane ? pane.scrollTop : 0;
  const ae = document.activeElement;
  const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable);
  try {
    renderStage();
    renderTree();
    renderStatus();
    renderSelInfo();
    if (typeof syncRjwChip === 'function') syncRjwChip();
    if (typeof syncLockChip === 'function') syncLockChip();
    if (typeof syncOffChip === 'function') syncOffChip();
    if (typeof syncViewSwitches === 'function') syncViewSwitches();
    if (!typing) renderInspector();      // 正在输入就不重建，免得丢光标
    renderLibrary();
    renderRefDock();
  } catch (e) { /* 单个渲染失败不该拖垮整页 */ }
  if (pane) pane.scrollTop = keepScroll;
}

document.addEventListener('pointerup', () => autoSync(), true);

document.addEventListener('click', () => autoSync(40), true);

document.addEventListener('change', () => autoSync(0), true);

let _unloadFlushing = false;

function flushBeforeUnload() {
  if (_unloadFlushing) return;
  _unloadFlushing = true;
  setTimeout(() => { _unloadFlushing = false; }, 1000);
  try { saveAboutStore(); } catch (e) { }
  if (RT.persistTimer) {
    clearTimeout(RT.persistTimer);
    RT.persistTimer = null;
    try { doPersist(); } catch (e) { }
  }
  if (RT.indexDirty || RT.indexSaveTimer) {
    clearTimeout(RT.indexSaveTimer);
    RT.indexSaveTimer = null;
    if (LOCAL_HTTP && !S.preview) {
      RT.indexDirty = false;
      try {
        const body = JSON.stringify(canvasIndexPayload());
        if (RT.HOST && typeof RT.HOST.SaveCanvasRel === 'function') {
          RT.HOST.SaveCanvasRel('index.json', body);
        } else {
          let sent = false;
          try {
            if (navigator && typeof navigator.sendBeacon === 'function') {
              sent = navigator.sendBeacon('/__canvas-put?rel=index.json', new Blob([body], { type: 'application/json;charset=utf-8' }));
            }
          } catch (e) { }
          if (!sent) {
            fetch('/__canvas-put?rel=index.json', {
              method: 'POST', keepalive: true, cache: 'no-store',
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
              body,
            }).catch(() => {});
          }
        }
      } catch (e) { }
    }
  }
}

window.addEventListener('beforeunload', flushBeforeUnload);

window.addEventListener('pagehide', flushBeforeUnload);

bindAllEvents();
boot();

/* dev hook: open the page with #dev to script the editor from the console */
if (location.hash === '#dev') {
  window.__nhtDev = { S, D, EXT, parseRaceMod, buildGeneLooks, applyGeneState, pickGeneVariant, geneShortName, parseAddonNode, findBackHair, hairBackIndex, bodyPartList, canvasBodyIdx, aboutVersion, aboutSetVersion, harHairOf, isVanillaHairRace, findBackHair, ahogeKeyOf, hairPathIsBackDir, hairIsBackName, syncCustomPathsFromDisk, autoCropApplied, flushCroppedForCanvas, assetMenu, mineMoveAsset, modCategoryFor, cleanTitle, hairNormBase, HAIRS: RT.HAIRS, HAIR_BACK_DIRS, canvasDirty, canvasSig, loadHairMap, applyHairMap, ensureGrayArt, migrateVariantGrays, migrateAllVariantGrays, flushGrayForCanvas, flushAllGrayArt, savePatchToMod, saveProjectFile, hairNormBase, hairIsBackName, migrateRaceBids, nhtSlotMap, autoAlignRaceBids, syncBodyPartsFromGame, loadBodyMap, fixBidsWithMap, applyBodyMapFix, registerRaceTextures, createRaceCanvas, pickRace, createFromRace, addRaceAssets, setHairs, applyHair, renderAll, fitView, pushHistory, renderTabs, renderInspector, renderTree, addPart, canvasBounds, validateAll, buildPatchXML, renderStatus, importArtFolder, addHairFiles, saveArtToAssets, artSavePlan, artSelMatch, artSubOf, modalArtSave, artProgress, modalArtProgress, pickArtDir, artClearAll, artPut, hydrateArt, getHAIRS: () => RT.HAIRS, getASSETS: () => ASSETS, artNeedsLocalSave, injectArtChecks, artSelList, setDiskArt: (rows) => { RT.DISK_ART = rows || []; }, progStart, progStep, progDone, renderLibrary, imgURL, alphaBoxAsync, applyProject, partXML, exportFit, syncDisplayBox, placeDisplayBox, renderInspector, renderStage, getModalState: () => RT.modalState, boundOf, BOUND_PRESETS, normalizeBox, dollXML, projectPayload, hairFits, detailPartXML, raceSlotFor, apiSave, pickAt, hairSolidAt, pushCustomTextures, partPixelSolid, alphaDataOf: (k) => ALPHA_DATA.get(k) || null, fixCanvasBids, officialBidFor, exportHitbox, originalHitbox, defPrefix, uniqueNewId, nhtDefNames, exportBid, humanSlotIndex, paintPart, registerCustomAsset, CUSTOM, measureAlpha, alphaBoxAsync, bakeRotation, overflowParts, gameCanvasOf, validateAll, canvasHealth, mineState, mineAssign, mineNewFolder, mineRenameFolder, assetMenu, exportAsset, markFollowParts, addonSouthArtMap, addonsForPart, isHairLikeAddon, followRank, findSideHair, sideHairOf, hairIsSideName, skel2State, skel2KeyOf, skel2ResolveSlot, applySkel2, clearSkel2, setCanvasSkel2, skel2Source, SKEL2_BONES, syncSkel2FromSource, skel2IsMilian, skel2BoneAt, skel2SlotsOf, skel2SourceBones, skel2NoExport };
}
