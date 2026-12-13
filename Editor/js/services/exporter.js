/* ==========================================================================
   services/exporter.js
   ========================================================================== */

import { D } from '../core/data.js';
import { canvasBounds, overLevelOf, sortParts } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { isPartPanelAdjustable } from '../core/i18n.js';
import { CUSTOM, EXT, LS_ABOUT_KEY, RT, S } from '../core/state.js';
import { imgDim, imgURL } from '../core/texture-cache.js';
import { $, esc, hashStr, icon, round } from '../core/utils.js';
import { NHT_BODY_SCOPES, normalizeBodyScopes, outlineTransformOf } from '../domain/canvas-scope.js';
import { hairColorModeDefaultOn } from '../domain/hair.js';
import { activeCanvas, applyProject, canvasFromBodytype } from '../domain/model.js';
import { decorFollowBidOf, missingHideBidOf } from '../domain/part-actions.js';
import { skel2NoExport } from '../domain/skeleton2.js';
import { updateHarBadge } from '../domain/validation.js';
import { safeSeg } from './art-store.js';
import { persistAboutNow, saveAllCanvasFiles, saveSingleCanvasAndIndex } from './canvas-store.js';
import { ensureGrayArt, flushGrayForCanvas, openTexFix, pushCustomTextures } from './custom-textures.js';
import { LOCAL_HTTP, apiSave } from './host-api.js';
import { beginExportBadScan, buildPatchXML, reportBadVariantNames, xesc } from './xml-export.js';
import { ensureCanvasGroups, isCommonCanvas } from '../ui/canvas-list.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderPatch } from '../ui/patch-pane.js';
import { renderAll } from '../ui/render-root.js';
import { modalSettings } from '../ui/settings-modal.js';
import { fitView } from '../ui/stage.js';

/* ---------------- 导出模组文件（纯模组，不含编辑器） ---------------- */
async function writeTextFile(dirHandle, name, text) {
  const fh = await dirHandle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
}

export function aboutXML() {
  const p = S.project || {};
  const name = p.name || 'NHT Custom Dolls';
  const author = p.author || 'atian';
  const id = p.packageId || 'atian.nht.customdolls';
  return `<?xml version="1.0" encoding="utf-8"?>
<ModMetaData>
  <name>${xesc(name)}</name>
  <author>${xesc(author)}</author>
  <packageId>${xesc(id)}</packageId>
  <supportedVersions>
    <li>1.6</li>
    <li>1.7</li>
  </supportedVersions>
  <description>由 NHT 解剖编辑器导出：包含已注入的补丁与贴图，不含编辑器页面。</description>
</ModMetaData>
`;
}

function modDirtyList() {
  return S.canvases.filter(c => canvasDirty(c));
}

export async function exportModFiles() {
  // 先问版本号：默认用编辑器里保存的 About.xml 的 modVersion
  const v0 = aboutVersion();
  const pub0 = publishedFileIdCurrent();
  openModal(`<div style="width:min(460px,92vw)">
    <div class="modal__head"><span class="idx">MOD</span><h3>导出模组文件</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="field"><label>版本号</label><div class="ctl">
        <input class="inp" id="modExportVersion" value="${esc(v0)}" spellcheck="false" placeholder="例如 0.2">
      </div></div>
      <p class="mini-note" style="margin:2px 0 0">导出的是<b>模组文件夹当前的真实文件</b>（1.6 / 1.7、Patches、Textures、LoadFolders.xml 全部按原结构打包），<b>不会</b>重新生成补丁或改动任何文件；编辑器里未注入的改动不会包含在内。</p>
      <p class="mini-note" style="margin:4px 0 0">版本号留空 = 使用模组里的 <code>About.xml</code> 原样；填写则只覆盖 zip 内 About 的 <code>&lt;modVersion&gt;</code>。</p>
      <p class="mini-note" style="margin:4px 0 0">导出将自动写入 <code>About/PublishedFileId.txt</code>：<b>${pub0 ? esc(pub0) : '（未设置，按模组目录原样）'}</b>（可在「设置 → About」中修改）。</p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--modx" data-act="mod-export-do">导出</button>
    </div></div>`);
  return;
}

export async function exportModFilesStage2() {
  const dirty = modDirtyList();
  if (dirty.length) {
    openModal(`<div style="width:min(520px,92vw)">
      <div class="modal__head"><span class="idx">CHECK</span><h3>还有画布没注入</h3>
        <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="modal__body">
        <div class="mxdirty">
          <b>下面 ${dirty.length} 个画布有改动，但还没注入模组：</b>
          <ul>${dirty.map(c => `<li>${esc(c.title)}</li>`).join('')}</ul>
        </div>
        <p class="mini-note" style="margin:0">导出的是磁盘上的现有模组文件，所以这些<b>尚未注入</b>的改动<b>不会</b>被带上；
          需要包含请先去「多选注入模组」或单画布注入，再导出。</p>
      </div>
      <div class="modal__foot">
        <button class="btn" data-act="close-modal">取消</button>
        <button class="btn btn--modx" data-act="mod-export-go">继续导出</button>
      </div></div>`);
    return;
  }
  await doExportModFiles();
}

export async function doExportModFiles() {
  if (!LOCAL_HTTP) {
    toast('导出模组文件需要本地服务：请用「启动编辑器.bat」打开编辑器', true);
    return;
  }
  const prev = S.active;
  progStart('准备导出…', 5);
  try {
    // 直接打包磁盘上的模组文件：不重新生成补丁、不改任何文件
    progStep(1, '读取模组文件…');

    // 3) About 版本
    progStep(3, '写入 About.xml…');
    const aboutTxt = (typeof RT.MOD_EXPORT_VERSION !== 'undefined' && RT.MOD_EXPORT_VERSION)
      ? aboutWithVersion(RT.MOD_EXPORT_VERSION)
      : '';
    if (typeof RT.MOD_EXPORT_VERSION !== 'undefined' && RT.MOD_EXPORT_VERSION) {
      try { aboutSetVersion(RT.MOD_EXPORT_VERSION); } catch (e) { }
    }
    const qs = [];
    if (aboutTxt.trim()) {
      const chk = aboutCheck(aboutTxt);
      if (!chk.ok) {
        toast('About.xml 有错误，先修好再导出：' + chk.errors[0], true);
        S.active = prev;
        setSettingsTab('about'); modalSettings();
        progDone();
        return;
      }
      qs.push('about=' + encodeURIComponent(aboutTxt));
    }
    const pubIdTxt = publishedFileIdCurrent();
    if (pubIdTxt) qs.push('pubid=' + encodeURIComponent(pubIdTxt));
    const aboutQ = qs.length ? ('?' + qs.join('&')) : '';

    // 4) 打包并下载
    progStep(4, '打包模组文件夹…');
    let blob;
    if (RT.HOST && !LOCAL_HTTP) {
      const b64 = (typeof RT.HOST.MakeModZipWithPubId === 'function')
        ? await RT.HOST.MakeModZipWithPubId(aboutTxt && aboutTxt.trim() ? aboutTxt : '', pubIdTxt || '')
        : await RT.HOST.MakeModZip(aboutTxt && aboutTxt.trim() ? aboutTxt : '');
      if (!b64) throw new Error('zip failed');
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], { type: 'application/zip' });
    } else {
      const r = await fetch('/__modzip' + aboutQ, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      blob = await r.blob();
    }
    const d = new Date();
    const ts = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    const base = slug((S.project && S.project.name) || 'NHT_CustomDolls');
    const stampOn = S.settings.zipStamp !== false;
    download(`${base}${stampOn ? '-mod-' + ts : ''}.zip`, blob, 'application/zip');
    progStep(5, '已下载 zip');

    S.active = prev;
    S.canvases.forEach(c => { c.savedSig = canvasSig(c); c.sigVer = CANVAS_SIG_VER; });
    persist();
    progDone();
    toast(`已导出模组文件（${Math.round(blob.size / 1024)} KB，保持原目录结构，不含 Editor/Source 等开发内容）`);
  } catch (e) {
    S.active = prev;
    progDone();
    toast('打包失败：' + (e && e.message), true);
  }
}

/* ---------------- 保存路径设置 ---------------- */
const SAVE_TARGETS = [
  { key: 'project', name: '本地保存（每个画布 → canvases/<种族>/）', hint: 'index.json + 每个画布一个 json，同时生成 nht-project.js', def: 'Editor/canvases/', pick: false },
  { key: 'patch',   name: '注入模组（单个/多选 → Patches/*.xml）', hint: '补丁 XML 写到模组的 Patches/', def: '__MOD__/Patches/', pick: true },
  { key: 'texture', name: '贴图（Textures/）', hint: '部位/发型贴图写到模组 Textures/', def: '__MOD__/Textures/', pick: true },
  { key: 'assets',  name: '素材目录（assets/）', hint: '「按勾选写入」使用的目录', def: 'Editor/assets/', pick: true }
];

export function saveSettings() {
  if (!S.settings || typeof S.settings !== 'object') S.settings = {};
  if (typeof S.settings.checkPath !== 'boolean') S.settings.checkPath = true;
  if (typeof S.settings.tipCanvas !== 'boolean') S.settings.tipCanvas = true;
  if (typeof S.settings.tipTree !== 'boolean') S.settings.tipTree = true;
  if (typeof S.settings.zipStamp !== 'boolean') S.settings.zipStamp = true;
  if (typeof S.settings.autoCrop !== 'boolean') S.settings.autoCrop = false;
  if (!Number.isFinite(Number(S.settings.cropMax))) S.settings.cropMax = 4;
  if (!Array.isArray(S.settings.mineOrder)) S.settings.mineOrder = [];
  if (!S.settings.paths || typeof S.settings.paths !== 'object') S.settings.paths = {};
  SAVE_TARGETS.forEach(t2 => { if (!S.settings.paths[t2.key]) S.settings.paths[t2.key] = t2.def; });
  return S.settings;
}

const SAVE_DIRS = {};

// 手动选的目录句柄（仅本次会话可用）

function pathLabel(key) {
  saveSettings();
  const d = (SAVE_TARGETS.find(x => x.key === key) || {}).def || '';
  return S.settings.paths[key] || String(d).replace('__MOD__', RT.SELF.name);
}

/* 保存前校验路径：本地服务模式固定路径；否则必须有可用目录句柄 */
export async function ensureSavePath(key) {
  saveSettings();
  if (!S.settings.checkPath) return true;                  // 用户关掉了校验
  if (LOCAL_HTTP) return true;                             // 本地服务的路径由 serve.ps1 固定，一定可写
  const h = SAVE_DIRS[key];
  if (!h) {
    toast('还没有选择「' + pathLabel(key) + '」对应的文件夹，点设置里的文件夹图标选一个', true);
    return false;
  }
  try {
    let perm = await h.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await h.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') { toast('没有写入权限：' + pathLabel(key), true); return false; }
    return true;
  } catch (e) { toast('路径不可用：' + e.message, true); return false; }
}

export async function pickSaveDir(key) {
  if (typeof window.showDirectoryPicker !== 'function') { toast('这个浏览器不支持选择文件夹', true); return; }
  try {
    const dir = await window.showDirectoryPicker({ id: 'nht-' + key, mode: 'readwrite' });
    SAVE_DIRS[key] = dir;
    saveSettings();
    S.settings.paths[key] = dir.name + '/';
    renderSettingsPaths();
    toast('已指定：' + S.settings.paths[key]);
  } catch (e) { if (!e || e.name !== 'AbortError') toast('选择失败：' + (e && e.message), true); }
}

export function renderSettingsPaths() {
  const box = document.getElementById('setPaths');
  if (!box) return;
  box.innerHTML = SAVE_TARGETS.map(t2 => `
    <div class="sitem">
      <h4>${esc(t2.name)}</h4>
      <p class="hint">${esc(t2.hint)}</p>
      <div class="spath">
        <input class="inp" data-path="${t2.key}" value="${esc(pathLabel(t2.key))}" spellcheck="false" title="保存路径（可直接编辑）">
        <button class="spath__pick" data-act="set-pick" data-key="${t2.key}" title="手动指定文件夹">${icon('folder')}</button>
      </div>
    </div>`).join('');
}

export function setSettingsTab(tab) { S.ui.settingsTab = tab; }

/* ---------------- About.xml ---------------- */
/* 简单校验：能不能被游戏读取、必填项有没有、packageId 格式对不对 */
export function aboutCheck(text) {
  const out = { ok: false, level: 'bad', errors: [], warns: [], info: {} };
  const raw = String(text || '');
  if (!raw.trim()) { out.errors.push('还没有内容：点「上传 About.xml」或粘贴一份进来'); return out; }
  let doc = null;
  try {
    doc = new DOMParser().parseFromString(raw, 'application/xml');
  } catch (e) {
    out.errors.push('XML 解析失败：' + e.message);
    return out;
  }
  const pe = doc.querySelector('parsererror');
  if (pe) {
    out.errors.push('XML 语法错误：' + (pe.textContent || '').trim().split('\n')[0].slice(0, 200));
    return out;
  }
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'ModMetaData') {
    out.errors.push('根节点必须是 <ModMetaData>，现在是 <' + (root ? root.nodeName : '空') + '>');
    return out;
  }
  const txt = (tag) => {
    const el = root.querySelector(tag);
    if (!el) return '';
    // 只取根节点下的直接子节点，避免 modDependencies 里的 name 混进来
    for (let i = root.children.length - 1; i >= 0; i--) { }
    return (el.textContent || '').trim();
  };
  const name = txt('name'), author = txt('author'), pkg = txt('packageId');
  const vers = Array.from(root.querySelectorAll('supportedVersions > li')).map(x => (x.textContent || '').trim()).filter(Boolean);
  const desc = txt('description');
  const deps = Array.from(root.querySelectorAll('modDependencies > li > packageId')).map(x => (x.textContent || '').trim()).filter(Boolean);
  out.info = { name: name, author: author, packageId: pkg, versions: vers, deps: deps, descLen: desc.length };

  if (!name) out.errors.push('缺少 <name>（模组列表里显示的名字）');
  else if (name.length > 80) out.warns.push('<name> 有点长（' + name.length + ' 字），列表里会被截断');
  if (!pkg) out.errors.push('缺少 <packageId>（下载别人存档时用来定位模组，必须唯一）');
  else if (!/^[A-Za-z0-9_.\-]+$/.test(pkg)) out.errors.push('<packageId> 有非法字符：只能用字母 / 数字 / . _ -');
  else if (pkg.indexOf('.') < 0) out.warns.push('<packageId> 建议写成 author.mod 的格式（例如 atian.nht.customdolls）');
  else if (pkg.length > 100) out.warns.push('<packageId> 太长了');
  if (!author) out.warns.push('缺少 <author>（作者名，可以不填但建议写上）');
  if (!vers.length) out.errors.push('缺少 <supportedVersions>，游戏不知道该在哪个版本加载');
  else {
    const okVers = vers.filter(v => /^(1\.[5-7])$/.test(v));
    if (!okVers.length) out.warns.push('supportedVersions 里没有 1.5 / 1.6 / 1.7：现在是 ' + vers.join('、'));
    if (okVers.indexOf('1.6') < 0) out.warns.push('没有声明 1.6：这个模组在当前版本可能不会显示');
  }
  if (!desc) out.warns.push('缺少 <description>（模组页里的说明，可留空但看起来像坏包）');
  else if (desc.length < 20) out.warns.push('<description> 很短（' + desc.length + ' 字）');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(raw)) out.warns.push('内容里有不可见控制字符，建议删掉');
  if (raw.indexOf('\uFEFF') === 0) out.warns.push('文件带 BOM：RimWorld 能读，但有些工具会出问题，建议存成无 BOM');
  out.ok = out.errors.length === 0;
  out.level = out.ok ? (out.warns.length ? 'warn' : 'ok') : 'bad';
  return out;
}

/* About.xml 版本号：编辑器保存的那份（S.project.aboutXml）里的 <modVersion> */
export function aboutVersion() {
  const m = String(aboutCurrent()).match(/<modVersion>([\s\S]*?)<\/modVersion>/i);
  return m ? m[1].trim() : '';
}

function aboutWithVersion(v) {
  const val = String(v == null ? '' : v).trim();
  let t = aboutCurrent();
  if (!val) return t;
  if (/<modVersion>[\s\S]*?<\/modVersion>/i.test(t)) {
    return t.replace(/<modVersion>[\s\S]*?<\/modVersion>/i, '<modVersion>' + val + '</modVersion>');
  }
  return t.replace(/<\/ModMetaData>/i, '\t<modVersion>' + val + '</modVersion>\n</ModMetaData>');
}

export function aboutSetVersion(v) {
  const t = aboutWithVersion(v);
  if (!t) return false;
  S.project.aboutXml = t;
  try { const ta = document.getElementById('aboutTa'); if (ta) ta.value = t; } catch (e) { }
  persistAboutNow(true);
  return true;
}

export const DEFAULT_PUBLISHED_FILE_ID = '3832548635';

export function saveAboutStore() {
  try {
    if (!S.project || typeof S.project !== 'object') return;
    localStorage.setItem(LS_ABOUT_KEY, JSON.stringify({
      aboutXml: typeof S.project.aboutXml === 'string' ? S.project.aboutXml : '',
      publishedFileId: S.project.publishedFileId,
      aboutUpdatedAt: Number(S.project.aboutUpdatedAt) || 0,
    }));
  } catch (e) { }
}

export function loadAboutStore() {
  try {
    const raw = localStorage.getItem(LS_ABOUT_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object') ? obj : null;
  } catch (e) { return null; }
}

export function mergeAboutFrom(srcProj) {
  if (!srcProj || typeof srcProj !== 'object') return false;
  if (!S.project || typeof S.project !== 'object') S.project = {};
  const curTs = Number(S.project.aboutUpdatedAt) || 0;
  const srcTs = Number(srcProj.aboutUpdatedAt) || 0;
  const curXml = typeof S.project.aboutXml === 'string' ? S.project.aboutXml : '';
  const srcXml = typeof srcProj.aboutXml === 'string' ? srcProj.aboutXml : '';
  let changed = false;
  if (srcTs > curTs) {
    S.project.aboutXml = srcXml;
    if (srcProj.publishedFileId !== undefined) S.project.publishedFileId = srcProj.publishedFileId;
    S.project.aboutUpdatedAt = srcTs;
    changed = true;
  } else if (curTs === 0 && srcTs === 0) {
    if (!curXml.trim() && srcXml.trim()) {
      S.project.aboutXml = srcXml;
      changed = true;
    }
    if (S.project.publishedFileId === undefined && srcProj.publishedFileId !== undefined) {
      S.project.publishedFileId = srcProj.publishedFileId;
      changed = true;
    }
  }
  return changed;
}

export function aboutCurrent() {
  return String((S.project && S.project.aboutXml) || '');
}

export function publishedFileIdCurrent() {
  if (!S.project || typeof S.project !== 'object') return DEFAULT_PUBLISHED_FILE_ID;
  if (S.project.publishedFileId === undefined) return DEFAULT_PUBLISHED_FILE_ID;
  return String(S.project.publishedFileId || '').trim();
}

export const CANVAS_SIG_VER = 10;

// v10：移除不再导出到 Patches/nht-*.xml 的 race.remap（映射现由游戏端运行时生成），
// 避免游戏开启 Debug / 切换 RJW 写出 body-map-*.json 后导致未改动画布误报未注入
export function canvasSig(c) {
  if (!c) return '';
  return hashStr(JSON.stringify({
    // 部位：位置/缩放/旋转/图层/置顶/联动置顶/部位颜色/可见/镜像/名字/编号
    // 以及命中框、偏移、装甲图标、提示图标偏移、跟随发色、自动变换、bodyType、装饰贴纸配置
    p: (c.parts || []).map(p => [p.img, p.id, p.name, p.bid, p.kind,
      Math.round(p.x || 0), Math.round(p.y || 0),
      +(+p.sx || 1).toFixed(3), +(+p.sy || 1).toFixed(3), Math.round(p.rot || 0),
      p.layer, p.overHair ? 1 : 0, p.linkTop ? 1 : 0, Math.round(overLevelOf(p)),
      p.desat ? 1 : 0, p.desatDefaultOff ? 1 : 0, p.grayImg || '', p.vis === false ? 0 : 1, p.flip ? 1 : 0,
      p.state || 'ok', p.extra || 0,
      p.armor === false ? 0 : 1, p.onlyBad ? 1 : 0, p.nx || 0, p.ny || 0,
      p.hb ? [p.hb[0], p.hb[1]] : null,
      p.hbox ? [Math.round(p.hbox.dx || 0), Math.round(p.hbox.dy || 0), Math.round(p.hbox.w || 0), Math.round(p.hbox.h || 0)] : null,
      p.hbPx ? 1 : 0,
      p.autoFollow ? 1 : 0, p.followAddon || '', p.followPath || '', p.followRot || 0,
      p.bodyType || '', p.hairTint ? 1 : 0, p.skinTint ? 1 : 0, p.mask || '', isPartPanelAdjustable(p) ? 1 : 0,
      p.decor ? 1 : 0, p.decorMode || '', p.decorFollowDmg ? 1 : 0, decorFollowBidOf(p), p.decorLabel || '',
      p.followHeadMissing || 'auto', p.hideOnMissing ? 1 : 0, missingHideBidOf(p)]),
    h: c.hairFit || null, en: !!c.hairFitEnabled, uo: !!c.hairFitUseWhenOff,
    fol: c.hairFollowOffset !== false,
    hp: c.hairPreviewImg || '', hs: c.hairPreviewShow !== false ? 1 : 0,
    hl: Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer : null,
    hb: Number.isFinite(c.hairBackLayer) ? c.hairBackLayer : null,
    ht: c.hairTint || '', hts: c.hairTintShow !== false ? 1 : 0, htps: c.hairTintPartsSync !== false ? 1 : 0,
    st: c.skinTint || '', sts: c.skinTintShow !== false ? 1 : 0,
    hx: c.hairShowInXray ? 1 : 0,
    hd: c.hairDisabled ? 1 : 0,
    eo: c.exportOffset ? [Math.round(c.exportOffset.x || 0), Math.round(c.exportOffset.y || 0)] : null,
    ol: c.outline || '',
    ot: (c.outlineTransform && (Math.abs(c.outlineTransform.x || 0) > 0.01 || Math.abs(c.outlineTransform.y || 0) > 0.01 || Math.abs((c.outlineTransform.sx || 1) - 1) > 0.001 || Math.abs((c.outlineTransform.sy || 1) - 1) > 0.001))
      ? [round(c.outlineTransform.x || 0, 1), round(c.outlineTransform.y || 0, 1), round(c.outlineTransform.sx || 1, 3), round(c.outlineTransform.sy || 1, 3)] : null,
    bs: (Array.isArray(c.bodyScopes) && normalizeBodyScopes(c.bodyScopes).length < NHT_BODY_SCOPES.length) ? normalizeBodyScopes(c.bodyScopes) : null,
    df: c.isDefault ? 1 : 0,
    ase: c.alwaysShowEyes ? 1 : 0,
    gs: [+(c.globalScale == null ? 1 : c.globalScale).toFixed(3), c.scaleHair === false ? 0 : 1],
    hcm: c.hairColorMode === undefined ? null : (c.hairColorMode === hairColorModeDefaultOn(c) ? null : (c.hairColorMode ? 1 : 0)),
    hsa: c.hairSetActive || '',
    hsl: (c.hairSets || []).map(s => [s.id, s.name, s.of, s.key, s.nativeFront ? 1 : 0, s.customFit ? 1 : 0,
      +(+s.scale || 1).toFixed(3), +(+s.offsetX || 0).toFixed(3), +(+s.offsetY || 0).toFixed(3),
      (s.layers || []).map(l => [l && l.p, l && l.role])]),
    d: c.displayBox ? [Math.round(c.displayBox.w), Math.round(c.displayBox.h), c.displayBox.pos] : null,
    meta: [c.doll || '', c.xenotype || '', c.bodytype || '', c.base || '', c.kind || '', c.rjw ? 1 : 0],
    cv: (c.colorVariants || []).map(v => [v.id, v.label, v.hediff, v.xenotype, v.headType || '', v.races || null, v.genes || null,
      Object.entries(Object.assign({}, v.parts || {}, v.extraParts || {})).map(([uid, r]) => [
        uid, r && r.img, r && r.gray, r && r.inheritImg ? 1 : 0, r && r.hide ? 1 : 0,
        r && Number.isFinite(r.x) ? r.x : null, r && Number.isFinite(r.y) ? r.y : null,
        r && Number.isFinite(r.sx) ? r.sx : null, r && Number.isFinite(r.sy) ? r.sy : null,
        r && Number.isFinite(r.rot) ? r.rot : null, r && r.flip != null ? (r.flip ? 1 : 0) : null,
      ])]),
    ba: c.bodyAliases || [],
    ts: (c.tplSrc && (c.tplSrc.body?.on || c.tplSrc.organ?.on || c.tplSrc.bone?.on || c.tplSrc.body?.name || c.tplSrc.organ?.name || c.tplSrc.bone?.name))
      ? ['body', 'organ', 'bone'].map(k => [c.tplSrc[k]?.on ? 1 : 0, c.tplSrc[k]?.name || '']) : null,
    ta: (c.tplApplied && (c.tplApplied.body || c.tplApplied.organ || c.tplApplied.bone))
      ? ['body', 'organ', 'bone'].map(k => c.tplApplied[k] ? [c.tplApplied[k].id, c.tplApplied[k].name || ''] : null) : null,
    rc: c.race ? [c.race.defName, c.race.bodyDef, c.race.nhtIndexed ? 1 : 0,
      (c.race.bodyParts || []).map(x => [x.i, x.def, x.label])] : null
  }));
}

/* 默认体型画布（Male / Female / Fat / Hulk / Kid）如果和 NHT 自带坐标一致，
   就不该被导出成补丁 —— 那样等于用同一份数据覆盖原版，还会盖掉别人的改动。 */

/* 按 bodytype 造一张「原版坐标」画布，并沿用给定画布的 RJW 开关 */
export function baseCanvasFor(c) {
  const bt = (D.bodytypes || []).find(b => b.doll === c.doll) || (D.bodytypes || []).find(b => b.id === c.base);
  if (!bt) return null;
  const fresh = canvasFromBodytype(bt);
  if (c && c.rjw === false) {
    fresh.rjw = false;
    fresh.parts = (fresh.parts || []).filter(p => p.source !== 'rjw');
    fresh.detached = [];
  } else if (c && c.rjw) {
    fresh.rjw = true;
  }
  return fresh;
}

// 运行时从 /__self 读实际模组文件夹名
const PRISTINE_SIG = new Map();

export function canvasIsPristineDefault(c) {
  if (!c || c.kind !== 'default') return false;
  const key = (c.doll || '') + '|' + (c.rjw ? 1 : 0);
  let sig = PRISTINE_SIG.get(key);
  if (!sig) {
    try { const fresh = baseCanvasFor(c); sig = fresh ? canvasSig(fresh) : ''; } catch (e) { sig = ''; }
    if (sig) PRISTINE_SIG.set(key, sig);
  }
  return !!sig && canvasSig(c) === sig;
}

export function migrateCanvasSigs() {
  try {
    (S.canvases || []).forEach(c => {
      if (!c) return;
      if (c.sigVer !== CANVAS_SIG_VER) { c.savedSig = canvasSig(c); c.sigVer = CANVAS_SIG_VER; }
      else if (!c.savedSig) c.savedSig = canvasSig(c);
    });
  } catch (e) { }
}

export function canvasDirty(c) { if (!c || c.kind === 'default' || isCommonCanvas(c)) return false; if (canvasIsPristineDefault(c)) return false; return !c.savedSig || c.savedSig !== canvasSig(c); }

function mxRowHTML(c) {
  const isDefault = c.kind === 'default';
  const isCommon = isCommonCanvas(c);
  const locked = isDefault || isCommon;
  const bad = !locked && canvasDirty(c);
  const prim = !locked && canvasIsPristineDefault(c);
  const right = isCommon ? '<span class="dim" style="margin-left:auto">Common 来源（锁定）</span>'
    : (isDefault ? '<span class="dim" style="margin-left:auto">默认画布（锁定）</span>'
      : (bad ? '<em>已修改</em>'
        : (prim ? '<span class="dim" style="margin-left:auto">默认（NHT 坐标）</span>'
          : '<span class="dim" style="margin-left:auto">未改动</span>')));
  return `<label class="mxrow${locked ? ' is-locked' : ''}"><input type="checkbox" data-mx-cv="${esc(c.id)}"${locked ? ' disabled' : ''}>
      <span>${esc(c.title)}</span>${right}</label>`;
}

export function modalMultiExport() {
  ensureCanvasGroups();
  const st = Object.assign({}, S.ui.mxOpen || {});
  S.ui.mxOpen = st;
  const ids = new Set((S.ui.cvGroups || []).map(g => g.id));
  const groups = (S.ui.cvGroups || []).map(g => ({ id: g.id, name: g.name, items: S.canvases.filter(c => c.group === g.id) }));
  const loose = S.canvases.filter(c => !c.group || !ids.has(c.group));
  if (loose.length) groups.push({ id: '', name: '未分组', items: loose });

  const body = groups.map(g => {
    const hasDirty = g.items.some(c => canvasDirty(c));
    const allLocked = g.items.length > 0 && g.items.every(c => c.kind === 'default' || isCommonCanvas(c));
    // 默认折叠；但组里有“改过没注入”的画布时自动展开；全是默认/Common 来源画布的组永远折叠且锁定
    const shut = allLocked ? true : (st[g.id] === undefined ? !hasDirty : !!st[g.id]);
    return `<div class="mxgrp${shut ? ' is-shut' : ''}" data-mx-g="${esc(g.id)}">
      <div class="mxgrp__h" data-act="mx-group-toggle" data-gid="${esc(g.id)}">
        <button class="mxgrp__chev">${shut ? '▸' : '▾'}</button>
        <input type="checkbox" data-mx-grp="${esc(g.id)}"${allLocked ? ' disabled' : ''}>
        <b>${esc(g.name)}</b><span class="n">${g.items.length}</span>
      </div>
      <div class="mxgrp__b">${g.items.map(mxRowHTML).join('') || '<span class="dim" style="font-size:11px">（空）</span>'}</div>
    </div>`;
  }).join('');

  openModal(`<div style="width:min(560px,92vw)">
    <div class="modal__head"><span class="idx">MULTI</span><h3>多选注入模组</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 8px">勾选要写进 <code>${esc(RT.SELF.name)}/Patches/</code> 的画布，每个画布生成一个 <code>nht-*.xml</code>。
        默认折叠，<b>改过的画布会自动勾上</b>（带「已修改」标记）。</p>
      <div class="artsave__bar" style="margin-bottom:6px">
        <button class="btn btn--xs" data-act="mx-all">全选</button>
        <button class="btn btn--xs" data-act="mx-none">全不选</button>
        <button class="btn btn--xs" data-act="mx-dirty">只选已修改</button>
        <span class="mini-note" id="mxCount" style="margin-left:auto"></span>
      </div>
      <div id="mxList">${body}</div>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--multi" data-act="mx-go">注入选中画布</button>
    </div></div>`);
  mxInit();
}

function mxInit() {
  const box = document.getElementById('mxList');
  if (!box) return;
  const sync = () => {
    // 组 → 子
    box.querySelectorAll('[data-mx-grp]').forEach(g => {
      const gid = g.dataset.mxGrp;
      const rows = [...box.querySelectorAll(`[data-mx-g]`)]
        .filter(d => d.dataset.mxG === gid)
        .flatMap(d => [...d.querySelectorAll('input[data-mx-cv]')]);
      const on = rows.filter(r => r.checked).length;
      g.checked = rows.length > 0 && on === rows.length;
      g.indeterminate = on > 0 && on < rows.length;
    });
    // 子 → 组已由上面处理；计数
    const n = box.querySelectorAll('input[data-mx-cv]:checked').length;
    const el = document.getElementById('mxCount');
    if (el) el.textContent = n + ' 个画布将写入';
  };
  // 默认勾选：已修改的画布
  box.querySelectorAll('input[data-mx-cv]').forEach(cb => {
    const c = S.canvases.find(x => x.id === cb.dataset.mxCv);
    if (c && c.kind !== 'default' && !isCommonCanvas(c) && canvasDirty(c)) cb.checked = true;
  });
  box.addEventListener('change', ev => {
    const t2 = ev.target;
    if (t2.dataset.mxGrp !== undefined) {
      const gid = t2.dataset.mxGrp;
      box.querySelectorAll('[data-mx-g]').forEach(d => {
        if (d.dataset.mxG !== gid) return;
        d.querySelectorAll('input[data-mx-cv]').forEach(cb => { if (!cb.disabled) cb.checked = t2.checked; });
      });
    }
    sync();
  });
  RT.mxSync = sync;
  sync();
}

async function mxSelectedIds() {
  return [...document.querySelectorAll('input[data-mx-cv]:checked')].map(cb => cb.dataset.mxCv);
}

export async function multiExportRun(ids) {
  if (!(await ensureSavePath('patch'))) return;
  const prev = S.active;
  let ok = 0, fail = 0;
  const missing = [];
  beginExportBadScan();       // t58-R3-1：批量导出的清空/提示都放在循环外
  for (const id of ids) {
    const c = S.canvases.find(x => x.id === id);
    if (!c) continue;
    S.active = id;
    try { await ensureGrayArt([c]); } catch (e) { }
    let xml = '';
    try { xml = buildPatchXML('one'); } catch (e) { fail++; continue; }
    const name = 'nht-' + slug(c.doll || c.title) + '.xml';
    const good = await apiSave('to=patch&name=' + encodeURIComponent(name), xml);
    if (!good) { fail++; continue; }
    try {
      const tex = await pushCustomTextures(c);
      if (tex.missing && tex.missing.length) missing.push(...tex.missing);
    } catch (e) { }
    c.savedSig = canvasSig(c); c.sigVer = CANVAS_SIG_VER; c._patchOn = true;
    ok++;
  }
  S.active = prev;
  reportBadVariantNames();    // t58-R3-1
  closeModal();
  renderAll(); persist(); pushHistory();
  try { await saveAllCanvasFiles(true); } catch (e) { }
  toast(`已注入 ${ok} 个画布${fail ? `，失败 ${fail} 个` : ''}${missing.length ? `，缺 ${missing.length} 张贴图` : ''}`, fail > 0);
  if (missing.length) openTexFix(missing);
}

/* ==========================================================================
   exporter
   ========================================================================== */
function download(filename, content, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1200);
}

export const slug = s => String(s || 'patch').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);

/* ---------- progress bar ---------- */
let progTotal = 0, progAt = 0;

export function progStart(label, total) {
  progTotal = Math.max(1, total || 1); progAt = 0;
  const bar = $('#progBar'), fill = $('#progFill'), lab = $('#progLab');
  if (!bar) return;
  bar.hidden = false;
  if (fill) fill.style.width = '0%';
  if (lab) lab.textContent = label;
}

export function progStep(n, label) {
  progAt = Math.min(progTotal, n == null ? progAt + 1 : n);
  const fill = $('#progFill'), lab = $('#progLab');
  if (fill) fill.style.width = Math.round((progAt / progTotal) * 100) + '%';
  if (lab && label) lab.textContent = label;
}

export function progDone() {
  const bar = $('#progBar'), fill = $('#progFill');
  if (fill) fill.style.width = '100%';
  setTimeout(() => { if (bar) bar.hidden = true; if (fill) fill.style.width = '0%'; }, 480);
}

/* t175：把补丁里带 <key> 的部位名同步进 Languages/<语言>/Keyed/NHTCD_PartNames.xml。
   只同步「面板里能选到」的部位（partXML 只给它们写 key），服务端做合并写入。 */
async function savePartNameLangs(xml) {
  if (!LOCAL_HTTP) return 0;
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const lis = doc.getElementsByTagName('li');
    const zh = [], en = [];
    for (let i = 0; i < lis.length; i++) {
      const li = lis[i];
      if (li.getAttribute('Class') !== 'NHT_CustomDolls.PartNameExtension') continue;
      const keyEl = li.getElementsByTagName('key')[0];
      if (!keyEl) continue;
      const key = String(keyEl.textContent || '').trim();
      if (!key) continue;
      const cnEl = li.getElementsByTagName('labelCn')[0];
      const enEl = li.getElementsByTagName('labelEn')[0];
      const cn = cnEl ? String(cnEl.textContent || '').trim() : '';
      const ev = enEl ? String(enEl.textContent || '').trim() : '';
      if (cn) zh.push([key, cn]);
      if (ev || cn) en.push([key, ev || cn]);
    }
    const pack = (list, note) => '<?xml version="1.0" encoding="utf-8"?>\n<LanguageData>\n  <!-- ' + note + ' -->\n' +
      list.map(pair => '  <' + pair[0] + '>' + xesc(pair[1]) + '</' + pair[0] + '>').join('\n') + '\n</LanguageData>\n';
    if (zh.length) await apiSave('to=lang&lang=ChineseSimplified&name=NHTCD_PartNames.xml', pack(zh, 'NHTCD 部位名（中文），可自行修改'));
    if (en.length) await apiSave('to=lang&lang=English&name=NHTCD_PartNames.xml', pack(en, 'NHTCD part names (English), edit freely'));
    return zh.length;
  } catch (e) { return 0; }
}

export async function savePatchToMod() {
  if (!(await ensureSavePath('patch'))) return;
  const cur = activeCanvas();
  const noGo = skel2NoExport(cur);
  if (noGo) { toast(noGo, true); return; }
  // 灰度图必须在这一步就落盘：只调用 ensureGrayArt 只会写进浏览器缓存，
  // 补丁里虽然已经有 _NHTCD_Gray 部件，游戏却找不到对应 PNG，关色彩后部位会消失。
  try { await ensureGrayArt(cur ? [cur] : []); } catch (e) { }
  try { await flushGrayForCanvas(cur); } catch (e) { }
  beginExportBadScan();      // t58-R3-1：清空由调用方负责，buildPatchXML 不再清
  const xml = buildPatchXML('one');
  reportBadVariantNames();   // t56-R3
  const name = 'nht-' + slug(cur ? (cur.doll || cur.title) : 'patch') + '.xml';
  if (LOCAL_HTTP) {
    apiSave('to=patch&name=' + encodeURIComponent(name), xml).then(async ok => {
      if (!ok) { toast('本地服务写入 Patches 失败', true); return; }
      try { await savePartNameLangs(xml); } catch (e) { }
      const tex = await pushCustomTextures(cur);
      try {
        cur.savedSig = canvasSig(cur); cur.sigVer = CANVAS_SIG_VER; cur._patchOn = true;
        updateHarBadge(cur); persist();
        await saveSingleCanvasAndIndex(cur, true);
      } catch (e) { }
      if (tex.missing.length) {
        toast(`已写入 Patches/${name}，但有 ${tex.missing.length} 张贴图缺失`, true);
        openTexFix(tex.missing);
      } else if (tex.ok) {
        toast(`已写入 Patches/${name}（仅当前画布）· 附带 ${tex.ok} 张贴图`);
      } else {
        toast('已写入模组 Patches/' + name + '（仅当前画布）');
      }
    });
    return;
  }
  if (typeof window.showDirectoryPicker !== 'function') {
    download(name, xml, 'application/xml');
    toast('这个浏览器不支持直接写文件夹，已改为下载', true);
    return;
  }
  if (!RT.injectDir) {
    // ask until we get a real mod root: picking Patches/ or Textures/ would nest everything
    for (let tries = 0; tries < 3 && !RT.injectDir; tries++) {
      let dir;
      try {
        dir = await window.showDirectoryPicker({ id: 'nht-inject-mod', mode: 'readwrite' });
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        toast('没有拿到文件夹权限：' + e.message, true);
        return;
      }
      const low = (dir.name || '').toLowerCase();
      if (low === 'patches' || low === 'textures' || low === 'defs' || low === 'about') {
        toast('请选模组根目录（能看到 About、Patches 的那一层），不是 ' + dir.name + ' 本身', true);
        continue;
      }
      let hasAbout = false;
      try { await dir.getDirectoryHandle('About'); hasAbout = true; } catch (e) { hasAbout = false; }
      if (!hasAbout) {
        toast('这个文件夹里没有 About/ —— 再选一次模组根目录', true);
        continue;
      }
      RT.injectDir = dir;
    }
    if (!RT.injectDir) return;
  }
  try {
    // 任意模组文件夹都可以注入
    let isMod = false;
    try { await RT.injectDir.getDirectoryHandle('About'); isMod = true; } catch (e) { isMod = false; }
    progStart('准备写入…', 4);
    progStep(1, '写入补丁…');
    const patches = await RT.injectDir.getDirectoryHandle('Patches', { create: true });
    const fh = await patches.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(xml);
    await w.close();

    // the patch may point at art imported from this computer (Custom/...): those pixels only
    // live in the browser, so write them next to the patch or the game cannot load them
    let texCount = 0, texMissing = 0;
    const imgs = [];
    (cur ? cur.parts : []).forEach(p => { if (p.img && String(p.img).indexOf('Custom/') === 0) imgs.push(p.img); });
    if (cur && cur.outline && String(cur.outline).indexOf('Custom/') === 0 && imgs.indexOf(cur.outline) < 0) imgs.push(cur.outline);
    S.customAssets.forEach(a => { if (a.p && String(a.p).indexOf('Custom/') === 0 && imgs.indexOf(a.p) < 0) imgs.push(a.p); });
    progTotal = 2 + Math.max(1, imgs.length);
    progStep(2, `写入贴图 0/${imgs.length}…`);
    let texI = 0;
    for (const key of imgs) {
      texI++;
      progStep(2 + texI, `写入贴图 ${texI}/${imgs.length}…`);
      const rec = CUSTOM.get(key) || EXT.get(key) || {};
      const url = rec.data || (/^data:/.test(rec.url || '') ? rec.url : null);
      if (!url) { texMissing++; continue; }
      try {
        const blob = await (await fetch(url)).blob();
        let dir = await RT.injectDir.getDirectoryHandle('Textures', { create: true });
        const segs = String(key).split('/');
        const file = segs.pop() + '.png';
        for (const seg of segs) dir = await dir.getDirectoryHandle(safeSeg(seg), { create: true });
        const tf = await dir.getFileHandle(safeSeg(file), { create: true });
        const tw = await tf.createWritable();
        await tw.write(blob);
        await tw.close();
        texCount++;
      } catch (e) { texMissing++; }
    }

    progDone();
    toast(`已写入 ${RT.injectDir.name}/Patches/${name}`
      + (texCount ? ` + ${texCount} 张贴图到 Textures/` : '')
      + (texMissing ? `（${texMissing} 张没找到素材，游戏里会缺图）` : '')
      + (isMod ? '' : '（这个文件夹没有 About/，确认选的是模组根目录）'));
    renderPatch();
  } catch (e) {
    RT.injectDir = null;                 // recover on the next click instead of staying dead
    toast('写入失败：' + e.message + '（再点一次会重新选文件夹）', true);
  }
}

export function exportPatch() {
  const cur0 = activeCanvas();
  const noGo = skel2NoExport(cur0);
  if (noGo) { toast(noGo, true); return; }
  beginExportBadScan();      // t58-R3-1
  const xml = buildPatchXML('one');
  reportBadVariantNames();   // t56-R3
  const cur = cur0;
  const scopeName = cur ? (cur.doll || cur.title || 'canvas') : 'canvas';
  download(`${slug(S.project.name)}_${scopeName}.xml`, xml, 'application/xml');
  toast('补丁已导出 · ' + (cur ? cur.title : '当前画布'));
}

export function exportJSON() {
  const one = true;   // project JSON keeps the current canvas (same as the patch)
  const list = one ? [activeCanvas()].filter(Boolean) : S.canvases;
  const payload = {
    format: 'nht-anatomy-editor', version: 3, savedAt: new Date().toISOString(),
    project: S.project, canvases: one ? list : S.canvases, active: one ? (list[0] || {}).id : S.active,
    wins: S.wins,
    customAssets: S.customAssets,
    mine: S.mine,
    hairRef: S.hairRef
  };
  download(`${slug(S.project.name)}${one ? '_' + slug((list[0] || {}).title || 'canvas') : '_all'}.json`, JSON.stringify(payload, null, 2), 'application/json');
  toast(one ? '当前画布 JSON 已导出' : '项目 JSON 已导出');
}

export function importJSON(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const st = JSON.parse(fr.result);
      if (!st.canvases || !Array.isArray(st.canvases) || !st.canvases.length) throw new Error('缺少 canvases');
      applyProject(st);
      renderAll(); fitView(); pushHistory();
      toast(`已导入项目 · ${S.canvases.length} 个画布`);
    } catch (err) {
      toast('导入失败：' + err.message, true);
    }
  };
  fr.readAsText(file);
}

export async function exportPNG() {
  const c = activeCanvas(); if (!c) return;
  const b = canvasBounds(c);
  const scale = 2;
  const cv = document.createElement('canvas');
  cv.width = Math.round(b.w * scale); cv.height = Math.round(b.h * scale);
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  const list = sortParts(c.parts.filter(p => p.vis !== false && !(c.rjw !== true && p.source === 'rjw') && (p.kind === 'body' || p.kind === 'eye' || p.kind === 'custom' || S.kinds[p.kind] !== false)));
  try {
    if (S.flags.outline && c.outline) {
      const [ow, oh] = imgDim(c.outline);
      const ot = outlineTransformOf(c);
      const im = await loadImg(imgURL(c.outline));
      const dw = ow * ot.sx, dh = oh * ot.sy;
      ctx.globalAlpha = 0.85;
      ctx.drawImage(im, ot.x - dw / 2 - b.x, ot.y - dh / 2 - b.y, dw, dh);
      ctx.globalAlpha = 1;
    }
    for (const p of list) {
      const [w, h] = imgDim(p.img);
      const im = await loadImg(p.state === 'prosthetic' && p.prosth ? imgURL(p.prosth.img) : imgURL(p.img));
      ctx.save();
      ctx.translate(p.x - b.x, p.y - b.y);
      ctx.rotate((p.rot || 0) * Math.PI / 180);
      ctx.scale(p.flip ? -p.sx : p.sx, p.sy);
      ctx.drawImage(im, -w / 2, -h / 2, w, h);
      ctx.restore();
      if (p.state === 'missing') {
        ctx.save();
        ctx.translate(p.x - b.x, p.y - b.y);
        ctx.strokeStyle = 'rgba(226,86,74,.9)'; ctx.lineWidth = 2 / scale;
        ctx.beginPath(); ctx.moveTo(-w * p.sx * .3, -h * p.sy * .3); ctx.lineTo(w * p.sx * .3, h * p.sy * .3);
        ctx.moveTo(w * p.sx * .3, -h * p.sy * .3); ctx.lineTo(-w * p.sx * .3, h * p.sy * .3); ctx.stroke();
        ctx.restore();
      }
    }
    const url = cv.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url; a.download = `${slug(c.title)}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    toast('画布 PNG 已导出（2× 透明底）');
  } catch (err) {
    toast('PNG 导出失败：' + err.message, true);
  }
}

export function copyText(text) {
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  };
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallback());
  }
  return Promise.resolve(fallback());
}

function loadImg(src) {  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('贴图加载失败'));
    im.src = src;
  });
}
