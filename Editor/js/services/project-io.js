/* ==========================================================================
   services/project-io.js
   ========================================================================== */

import { doPersist, scheduleHarBadgeRefresh, setSaveStatus } from '../core/history.js';
import { S } from '../core/state.js';
import { now } from '../core/utils.js';
import { hairFits } from '../domain/hair.js';
import { activeCanvas } from '../domain/model.js';
import { migrateAllVariantGrays, migrateVariantGrays, migrateVariantPaths } from '../domain/variant.js';
import { flushImportedArt } from './art-store.js';
import { saveAllCanvasFiles, saveSingleCanvasAndIndex } from './canvas-store.js';
import { ensureGrayArt, flushAllCroppedAssets, flushAllGrayArt, flushCroppedForCanvas, flushGrayForCanvas, organizeCanvasCustomPartTextures } from './custom-textures.js';
import { CANVAS_SIG_VER, canvasSig, ensureSavePath, progDone, progStart, progStep, saveSettings } from './exporter.js';
import { LOCAL_HTTP, apiSave } from './host-api.js';
import { renderCanvasList } from '../ui/canvas-list.js';
import { toast } from '../ui/modal-toast.js';

export function projectPayload() {
  const flags = Object.assign({}, S.flags);
    return { v: 4, savedAt: Date.now(), project: S.project, canvases: S.canvases, active: S.active,
    flags: flags, kinds: Object.assign({}, S.kinds), wins: S.wins, customAssets: S.customAssets,
    mine: S.mine, hairRef: S.hairRef, hairFits: hairFits(),
    trash: S.trash || [],
    ui: {
      open: S.ui.open || {},
      panels: S.ui.panels || {},
      cvGroups: S.ui.cvGroups || [],
      cvCollapsed: S.ui.cvCollapsed || {},
      linkOpen: S.ui.linkOpen || {},
      cvBaseSeeded: !!S.ui.cvBaseSeeded,
      trashOpen: S.ui.trashOpen !== false,
      cat: S.ui.cat, q: S.ui.q
    },
    settings: saveSettings(),
    view: { z: S.view.z, px: S.view.px, py: S.view.py },
    tab: S.tab };
}

let projDir = null;

export async function saveCurrentCanvasFile() {
  if (S.preview) { toast('只读预览中，请先退出预览再保存', true); return; }
  const c = activeCanvas();
  if (!c) { toast('当前没有选中的画布', true); return; }
  if (!LOCAL_HTTP) {
    toast('纯本地网页模式无法写单画布文件，改为保存完整项目…');
    return saveProjectFile();
  }
  if (!(await ensureSavePath('project'))) return;
  progStart('保存当前画布…', 3);
  doPersist();
  try { await ensureGrayArt([c]); } catch (e) { }
  try { await flushGrayForCanvas(c); } catch (e) { }
  progStep(1, '整理当前画布贴图与灰度…');
  try { await migrateVariantGrays(c); } catch (e) { }
  progStep(2, '写入当前画布裁剪与自定义素材…');
  try { await flushCroppedForCanvas(c); } catch (e) { }
  try { await organizeCanvasCustomPartTextures(c); } catch (e) { }
  try { await flushImportedArt(c); } catch (e) { }
  try { await migrateVariantPaths(c); } catch (e) { }
  progStep(3, '写入当前画布文件…');
  const ok = await saveSingleCanvasAndIndex(c, false);
  progDone();
  if (ok) {
    c.savedSig = canvasSig(c);
    c.sigVer = CANVAS_SIG_VER;
    doPersist();
    scheduleHarBadgeRefresh();
    try { renderCanvasList(); } catch (e) { }
    setSaveStatus('已保存画布「' + (c.title || c.doll || c.id) + '」· ' + now());
    toast('已保存当前画布：' + (c.title || c.doll || c.id));
  } else {
    toast('当前画布保存失败，请检查本地服务是否正常运行', true);
  }
}

export async function saveProjectFile(forcePick) {
  if (!(await ensureSavePath('project'))) return;
  progStart('保存项目…', 3);
  doPersist();                                   // always keep the browser copy current
  try { await ensureGrayArt(S.canvases); } catch (e) { }
  try { await flushAllGrayArt(); } catch (e) { }
  progStep(1, '整理异种灰度目录…');
  try { await migrateAllVariantGrays(); } catch (e) { }
  progStep(1, '已写入浏览器缓存…');
  // 走本地服务：直接写 Editor/nht-project.js
  if (LOCAL_HTTP) {
    // t44-B：保存兜底 —— 先把历史遗留的异种贴图（Custom/<race>/Crop_… 或其它非规范路径）
    // 迁移成 Custom/<race>/<异种名>/<部位>_<素材>，再写 nht-project.js，避免快照里留下游戏不认的路径。
    // 位置必须在 flushAllCroppedAssets() 之后（迁移要能读到已落盘的裁剪素材）、projectPayload() 之前。
    progStep(2, '写入已应用的裁剪素材…');
    try { await flushAllCroppedAssets(); } catch (e) { }
    progStep(2, '迁移异种贴图路径…');
    for (const cc of (S.canvases || [])) { try { await migrateVariantPaths(cc); } catch (e) { } }
    const body = 'window.__NHT_PROJECT=' + JSON.stringify(projectPayload()) + ';';
    const ok = await apiSave('to=project', body);
    if (ok) {
      scheduleHarBadgeRefresh();
      progStep(3, '写入 canvases/*.json + index.json…');
      const okFiles = await saveAllCanvasFiles(true);
      progDone();
      if (okFiles) {
        S.canvases.forEach(cc => { if (cc) { cc.savedSig = canvasSig(cc); cc.sigVer = CANVAS_SIG_VER; } });
        doPersist();
        try { renderCanvasList(); } catch (e) { }
        setSaveStatus('已保存 ' + S.canvases.length + ' 个画布文件 · ' + now());
        toast('画布已分别保存到 Editor/canvases/（' + S.canvases.length + ' 个）');
      } else {
        setSaveStatus('已保存 Editor/nht-project.js · ' + now());
        toast('已保存 nht-project.js，但画布分文件写入失败', true);
      }
      return;
    }
    toast('本地服务写入失败，改用文件夹选择', true);
  }
  if (typeof window.showDirectoryPicker !== 'function') { toast('这个浏览器不支持写文件夹', true); return; }
  if (!projDir || forcePick) {
    try {
      projDir = await window.showDirectoryPicker({ id: 'nht-project-dir', mode: 'readwrite' });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      toast('没有拿到文件夹权限：' + e.message, true);
      return;
    }
  }
  try {
    let perm = 'granted';
    try { perm = await projDir.queryPermission({ mode: 'readwrite' }); } catch (e) { perm = 'prompt'; }
    if (perm !== 'granted') {
      try { perm = await projDir.requestPermission({ mode: 'readwrite' }); } catch (e) { perm = 'denied'; }
    }
    if (perm !== 'granted') {
      projDir = null;
      toast('文件夹权限过期，再点一次重新选择目录', true);
      return;
    }
    progStep(2, '生成项目文件…');
    const body = 'window.__NHT_PROJECT=' + JSON.stringify(projectPayload()) + ';';
    const fh = await projDir.getFileHandle('nht-project.js', { create: true });
    const w = await fh.createWritable();
    await w.write(body);
    await w.close();
    progStep(3, '写入 nht-project.js…');
    progDone();
    setSaveStatus('已保存到 ' + projDir.name + '/nht-project.js · ' + now());
    toast('项目已写入 nht-project.js（' + projDir.name + '）');
  } catch (e) {
    projDir = null;
    toast('保存失败：' + e.message, true);
  }
}

/* read nht-project.js that sits next to the html (script tag, because file:// blocks fetch) */
export function loadProjectFile() {
  return new Promise(resolve => {
    const sc = document.createElement('script');
    sc.src = 'nht-project.js';
    sc.onload = () => resolve(window.__NHT_PROJECT || null);
    sc.onerror = () => resolve(null);
    document.head.appendChild(sc);
  });
}
