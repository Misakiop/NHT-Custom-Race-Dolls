/* ==========================================================================
   ui/library-pane.js
   ========================================================================== */

import { ASSETS, D } from '../core/data.js';
import { persist, pushHistory } from '../core/history.js';
import { EXT, RT, S } from '../core/state.js';
import { imgURL } from '../core/texture-cache.js';
import { $, esc, icon, norm } from '../core/utils.js';
import { collectHairImportFolders, hairRefBarHTML, hairSubCatOf, refreshHairDiskFolders } from '../domain/hair.js';
import { activeCanvas } from '../domain/model.js';
import { collectMineImportFolders, refreshMineDiskFolders, registerCustomAsset, resolveMineCanonicalPath } from '../domain/part-actions.js';
import { TEX_ON_DISK } from '../domain/validation.js';
import { ART_DIAG, artLoadIndex, artPut, artSaveIndex, fileToDataURL, injectArtChecks, safeSeg, scanSavedHairAssets } from '../services/art-store.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { customCat, customCatFor, isCroppedAsset, mineCats } from '../services/custom-textures.js';
import { copyText } from '../services/exporter.js';
import { LOCAL_HTTP, apiSave } from '../services/host-api.js';
import { upperFirst } from './canvas-list.js';
import { normalizeHairFlags } from './hair-pane.js';
import { openModal, toast } from './modal-toast.js';
import { renderAll } from './render-root.js';

/* ==========================================================================
   RENDER: asset library
   ========================================================================== */
export const CATS = [
  ['all', '全部'], ['mine', '我的素材'], ['race', '种族素材'], ['baseliner', '体型部件'], ['prosthesis', '假体 / 附肢'], ['organs', '器官'],
  ['bones', '骨骼'], ['xeno', '异种'], ['rjw', 'RJW 部位'], ['common', '贴花'], ['icons', '图标'], ['armor', '护甲']
];

export const PRESETS = [
  { label: '尾巴', img: 'HediffTab/Yttakin/FurryTail', x: 0, y: 150, sx: 0.85, sy: 0.85, layer: 6 },
  { label: '触手', img: 'HediffTab/Prosthesis/Tentacle', x: 90, y: 220, sx: 0.9, sy: 0.9, layer: 7 },
  { label: '长触手', img: 'HediffTab/Prosthesis/TentacleLong', x: 110, y: 240, sx: 0.8, sy: 0.8, layer: 7 },
  { label: '肉鞭', img: 'HediffTab/Prosthesis/FleshWhipLong', x: 120, y: 120, sx: 0.7, sy: 0.7, layer: 7 },
  { label: '翼（模拟）', img: 'HediffTab/Prosthesis/TentacleLong', x: 150, y: -150, sx: 1.1, sy: 1.1, layer: 40, pair: true },
  { label: '钩手', img: 'HediffTab/Prosthesis/Hook', x: 150, y: 20, sx: 1, sy: 1, layer: 8 },
  { label: '木腿', img: 'HediffTab/Prosthesis/WoodenLeg', x: 60, y: 300, sx: 1, sy: 1, layer: 8 },
  { label: '猪鼻', img: 'HediffTab/Pigskin/PigNose', x: 0, y: -354, sx: 1.2, sy: 1.2, layer: 16 }
];

/* --- 我的素材: user made sub folders ------------------------------------- */
export function mineState() {
  if (!S.mine || !Array.isArray(S.mine.folders) || !S.mine.folders.length) {
    S.mine = { folders: [{ id: 'f1', name: '未分类', paths: [] }], seq: 2 };
  }
  if (!(S.mine.seq > 0)) S.mine.seq = S.mine.folders.length + 1;
  return S.mine;
}

function mineFolderOf(path) {
  const m = mineState();
  return m.folders.find(f => f.paths && f.paths.includes(path)) || null;
}

export function mineAssign(path, folderId, beforePath) {
  const m = mineState();
  m.folders.forEach(f => { f.paths = (f.paths || []).filter(p => p !== path); });
  const f = m.folders.find(x => x.id === folderId) || m.folders[0];
  if (!f.paths) f.paths = [];
  const at = beforePath ? f.paths.indexOf(beforePath) : -1;
  if (at >= 0) f.paths.splice(at, 0, path); else f.paths.push(path);
  persist();
  renderLibrary();
}

export function mineNewFolder(name) {
  const m = mineState();
  const id = 'f' + (m.seq++);
  m.folders.push({ id, name: name || ('分组 ' + m.folders.length), paths: [] });
  persist();
  renderLibrary();
  return id;
}

export function mineRenameFolder(id, name) {
  const m = mineState();
  const f = m.folders.find(x => x.id === id);
  if (!f) return;
  f.name = String(name || '').trim() || f.name;
  persist();
  renderLibrary();
}

/* right-click menu for any asset tile */
export function assetMenu(path, x, y) {
  closeAssetMenu();
  const cropOn = !!(S.settings && S.settings.autoCrop);
  const cats = (RT.MINE_DIRS && RT.MINE_DIRS.length ? RT.MINE_DIRS.slice() : mineCats(ASSETS || []).map(c => c.name));
  const curCat = (String(path).split('/').length > 2) ? String(path).split('/')[1] : '未分类';
  const catItems = cats.filter(c => c !== curCat).map(c =>
    `<button class="ctx__i" data-act="mine-move-asset" data-p="${esc(path)}" data-cat="${esc(c)}"><span>→</span>${esc(c)}</button>`).join('');
  const el = document.createElement('div');
  el.className = 'ctx';
  el.id = 'assetMenu';
  el.style.left = Math.min(x, window.innerWidth - 230) + 'px';
  el.style.top = Math.min(y, window.innerHeight - 300) + 'px';
  el.innerHTML = `
    <div class="ctx__h">素材</div>
    <div class="ctx__t">${esc(path.split('/').pop())}</div>
    ${(String(path).indexOf('Custom/') === 0)
      ? (!isCroppedAsset(path) ? `<button class="ctx__i" data-act="crop-inplace" data-key="${esc(path)}" title="裁掉透明边缘并覆盖保存当前素材"><span>✂</span>裁剪</button>` : '')
      : `<button class="ctx__i" data-act="crop-save-mod" data-key="${esc(path)}" title="裁掉透明边缘并保存到对应种族的分类"><span>✂</span>裁剪并保存</button>`}
    <button class="ctx__i" data-act="asset-export" data-p="${esc(path)}"><span>⤓</span>导出 PNG（选择保存位置）</button>
    ${assetDiskPath(path) ? `<button class="ctx__i" data-act="asset-reveal" data-p="${esc(path)}"><span>📂</span>打开文件所在文件夹</button>` : ''}
    ${(String(path).indexOf('Custom/') === 0) ? `
      <div class="ctx__h">移动到分类</div>
      <div class="ctx__list">${catItems || '<span class="ctx__empty">没有其它分类</span>'}</div>
      <button class="ctx__i" data-act="mine-new-cat-asset" data-p="${esc(path)}"><span>＋</span>新建分类并保存…</button>` : ''}`;
  document.body.appendChild(el);
}

export function closeAssetMenu() {
  const el = $('#assetMenu');
  if (el) el.remove();
}

/* the png on disk (only for art that lives in the html folder, not memory blobs) */
function assetDiskPath(key) {
  const rec = EXT.get(key) || {};
  const url = String(rec.url || '');
  if (!/^(assets|Custom)\//i.test(url)) return null;
  const base = location.href.replace(/[?#].*$/, '').replace(/\/[^/]*$/, '');
  let abs = base + '/' + url;
  try { abs = decodeURI(abs); } catch (e) { }
  return abs.replace(/^file:\/\/\//i, '').replace(/\//g, '\\');
}

export async function revealAsset(path) {
  const abs = assetDiskPath(path);
  if (!abs) {
    toast('这张图在浏览器内存里，没有磁盘路径；先用「保存到 assets/」或「导出 PNG」落盘', true);
    return;
  }
  await copyText(abs);
  toast('路径已复制：' + abs + '（粘贴到资源管理器地址栏）');
}

export async function exportAsset(path) {
  const e = EXT.get(path);
  const url = e && e.url;
  if (!url) { toast('导不出来：这张图不在本地缓存里', true); return; }
  const name = String(path).split('/').pop() + '.png';
  // prefer a real "save as" dialog so the user picks the folder
  if (typeof window.showSaveFilePicker === 'function') {
    let handle = null;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'PNG 图片', accept: { 'image/png': ['.png'] } }]
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;   // cancelled
    }
    if (handle) {
      try {
        let blob = null;
        try { blob = await (await fetch(url)).blob(); } catch (err) { blob = null; }
        if (!blob) { toast('导不出来：这张图不在本地缓存里', true); return; }
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        toast('已保存到 ' + (handle.name || name));
      } catch (err) {
        toast('保存失败：' + err.message, true);
      }
      return;
    }
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已导出 ' + name);
}

export function renderRefDock() {
  const box = document.getElementById('refDockBody');
  const dock = document.getElementById('refDock');
  const dot = document.getElementById('refDot');
  if (!box || !dock) return;
  // 只在「素材」分栏出现
  if (S.tab !== 'assets') { dock.hidden = true; if (dot) dot.hidden = true; return; }
  const shut = S.ui.refDockShut !== false;   // 默认收起
  dock.hidden = shut;                        // 收起 → 整个面板隐藏
  if (dot) dot.hidden = !shut;               // 只剩一个圆形悬浮按钮
  if (shut) return;
  if (box.contains(document.activeElement)) return;   // 正在输入就别重建
  box.innerHTML = hairRefBarHTML();
}

export function scrollPaneTop() {
  const panes = document.querySelectorAll('.pane');
  panes.forEach(p => { p.scrollTop = 0; });
  const body = document.querySelector('.panel__body');
  if (body) body.scrollTop = 0;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function renderLibrary() {
  try { scanSavedHairAssets(); } catch (e) { }
  const pane = $('#paneAssets');
  // 记住搜索框的焦点/光标/滚动位置：重建面板后要还原，否则输入一个字就失焦
  const act = document.activeElement;
  const wasTyping = !!(act && act.dataset && act.dataset.f === 'lib.q' && pane.contains(act));
  const caret = wasTyping ? act.selectionStart : null;
  const keepScroll = pane ? pane.scrollTop : 0;
  const q = norm(S.ui.q);
  const cat = S.ui.cat;
  const rank = a => (a.cat === 'race' ? 0 : (a.cat === 'mine' ? 1 : 2));
  // group first, then cap per group: a single global cap used to swallow every group
  // that came after the (large) race-mod assets
  const matches = ASSETS.filter(a => (cat === 'all' || a.cat === cat) && (!q || norm(a.p).includes(q) || norm(a.n).includes(q)))
    .sort((a, b) => rank(a) - rank(b));
  const groups = [];
  if (cat === 'all') {
    const byG = new Map();
    matches.forEach(a => {
      let g = a.cat === 'rjw' ? '模组 · RJW 器官'
        : (a.cat === 'race' && a.g && !/^模组/.test(a.g) ? ('模组 · ' + a.g) : a.g);
      if (!g) g = '未分类';
      g = displayGroupName(g);
      if (!byG.has(g)) byG.set(g, []);
      byG.get(g).push(a);
    });
    // RJW art gets its own top-level group, the same way race mods do
    byG.forEach((items, g) => groups.push({ g, items, total: items.length }));
  } else if (cat === 'rjw') {
    const byG = new Map();
    matches.forEach(a => {
      const g = a.g || '其它';
      if (!byG.has(g)) byG.set(g, []);
      byG.get(g).push(a);
    });
    byG.forEach((items, g) => groups.push({ g, items, total: items.length }));
  } else if (cat === 'race') {
    const byG = new Map();
    matches.forEach(a => {
      const raw = a.g || a.modKey || '种族素材';
      const g = displayGroupName(/^模组/.test(raw) ? raw : ('模组 · ' + raw));
      if (!byG.has(g)) byG.set(g, []);
      byG.get(g).push(a);
    });
    byG.forEach((items, g) => groups.push({ g, items, total: items.length }));
  } else {
    groups.push({ g: '', items: matches, total: matches.length });
  }
  groups.sort((a, b) => {
    const rank = g => (g === '我的素材' ? 0 : (/^模组/.test(g) ? 1 : 2));
    const d = rank(a.g) - rank(b.g);
    return d || String(a.g).localeCompare(String(b.g));
  });
  if (!S.ui.open) S.ui.open = {};      // group -> expanded; everything starts collapsed
  const tile = a => `<button class="tile" draggable="true" data-act="add-asset" data-p="${esc(a.p)}" title="${esc(a.p)}${a.custom ? ' · 本机素材' : ''}">
      <span class="tile__img"><i style="background-image:url('${imgURL(a.p)}')"></i></span>
      <b>${esc(a.n)}</b><i class="d">${a.w}×${a.h}</i>
      ${a.custom ? `<span class="tile__del${S.ui.delArm === a.p ? ' is-arm' : ''}" data-act="asset-del" data-p="${esc(a.p)}" title="${S.ui.delArm === a.p ? '再点一次删除' : '从素材库删除'}">${S.ui.delArm === a.p ? '删除?' : '×'}</span>` : ''}
    </button>`;
  normalizeHairFlags();
  const hairHits = RT.HAIRS.filter(h => !q || norm(h.n).includes(q));
  const hairOpen = !!S.ui.open['__hair'];
  const hairMods = [];
  {
    const byMod = new Map();
    hairHits.forEach(h => {
      const k = displayGroupName(h.g || h.modKey || '本地导入');
      if (!byMod.has(k)) byMod.set(k, []);
      byMod.get(k).push(h);
    });
    [...byMod.entries()].sort((a, b) => b[1].length - a[1].length).forEach(e => hairMods.push(e));
  }
  const grp = (g, items, total) => {
    if (!g) return `<div class="grid">${items.map(tile).join('')}</div>`;
    const open = !!S.ui.open[g];
    // 我的素材 has its own layout: user made sub folders, drag to sort, rename
    if (g === '我的素材') {
      const cats = mineCats(items);
      const open = !!S.ui.open['我的素材'];
      const mineHead = `<div class="libgrp libgrp--mine${open ? ' is-open' : ''}" data-act="lib-grp" data-g="我的素材"><span>${open ? '▾' : '▸'}</span><b>★ 我的素材</b><i>${items.length}</i></div>`;
      if (!open) return mineHead;
      const body = cats.map(cat => {
        const key = 'mine:' + cat.name;
        const so = !!S.ui.open[key];
        const list = cat.list;
        const head = `<div class="libgrp sub mine__f libgrp--cat${so ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(key)}"
            draggable="true" data-minecat="${esc(cat.name)}">
            <span>${so ? '▾' : '▸'}</span><b>${esc(upperFirst(cat.name))}</b><i>${list.length}</i>
            <button class="row__act" data-act="mine-rename-cat" data-cat="${esc(cat.name)}" title="重命名分类（会改文件夹名）">${icon('tag')}</button>
            <button class="row__act" data-act="mine-del-cat" data-cat="${esc(cat.name)}" title="删除分类（会删除文件夹）">${icon('trash')}</button>
          </div>`;
        let inner = '';
        if (so) {
          const prefixLo = ('Custom/' + cat.name + '/').toLowerCase();
          const renderMineGrid = arr => `<div class="grid">${arr.map(a => `<span class="tile__wrap" draggable="true" data-p="${esc(a.p)}">${tile(a)}</span>`).join('')}</div>`;
          const mkNode = () => ({ files: [], children: new Map(), childKey: new Map() });
          const rootNode = mkNode();
          list.forEach(a => {
            const p0 = String(a && a.p || '').replace(/\\/g, '/');
            const rel = p0.toLowerCase().indexOf(prefixLo) === 0 ? p0.slice(prefixLo.length) : '';
            const segs = rel ? rel.split('/').slice(0, -1).filter(Boolean) : [];
            let cur = rootNode;
            segs.forEach(seg => {
              const lo = seg.toLowerCase();
              let cname = cur.childKey.get(lo);
              if (!cname) { cname = seg; cur.childKey.set(lo, cname); }
              if (!cur.children.has(cname)) cur.children.set(cname, mkNode());
              cur = cur.children.get(cname);
            });
            cur.files.push(a);
          });
          const countNode = nd => {
            let total = nd.files.length;
            nd.children.forEach(ch => { total += countNode(ch); });
            return total;
          };
          const renderBranch = (nd, keyBase, depth) => {
            if (!nd.children.size) return renderMineGrid(nd.files);
            const entries = [...nd.children.entries()];
            if (nd.files.length) entries.push(['默认', { files: nd.files, children: new Map() }]);
            entries.sort((a, b) => (a[0] === '默认' ? 1 : b[0] === '默认' ? -1 : a[0].localeCompare(b[0], 'zh')));
            return entries.map(([subName, subNode]) => {
              const skey = keyBase + '|' + subName;
              const sso = !!S.ui.open[skey];
              const subCls = 'sub' + Math.min(4, depth + 1);
              const pad = 12 + depth * 12;
              return `<div class="libgrp sub ${subCls}${sso ? ' is-open' : ''}" style="padding-left:${pad}px" data-act="lib-grp" data-g="${esc(skey)}">
                  <span>${sso ? '▾' : '▸'}</span><b>${esc(subName)}</b><i>${countNode(subNode)}</i></div>
                ${sso ? renderBranch(subNode, skey, depth + 1) : ''}`;
            }).join('');
          };
          inner = renderBranch(rootNode, key, 1);
        }
        return head + inner;
      }).join('');
      return mineHead + `<p class="mini-note" style="padding:2px 4px 6px">拖动分类可排序 · 点标签改名 / 删除会同步 Custom 文件夹</p>` + body;
    }

    // mod groups get one more level: sub-folders (the body part the art belongs to)
    if (/^模组/.test(g)) {
      let inner = '';
      if (open) {
        const bySub = new Map();
        items.forEach(a => {
          const parts = String(a.p).split('/');
          const sub = a.cat === 'rjw' ? (a.g || '其它') : (parts.length > 1 ? parts[parts.length - 2] : '其它');
          if (!bySub.has(sub)) bySub.set(sub, []);
          bySub.get(sub).push(a);
        });
        inner = [...bySub.entries()].sort((a, b) => b[1].length - a[1].length).map(([sub, list]) => {
          const key = g + '|' + sub;
          const so = !!S.ui.open[key];
          // t105：不再截断到 90 张（那是"素材好像少了"的主要来源），全部渲染；
          // 分组默认折叠，只有展开的组才会建 DOM，几千张也不会卡。
          const shown = list;
          const more = '';
          return `<div class="libgrp sub${so ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(key)}">
              <span>${so ? '▾' : '▸'}</span><b>${esc(upperFirst(sub))}</b><i>${list.length}</i></div>
            ${so ? `<div class="grid">${shown.map(tile).join('')}</div>${more}` : ''}`;
        }).join('');
      }
      return `<div class="libgrp${open ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(g)}"><span>${open ? '▾' : '▸'}</span><b>${esc(g)}</b><i>${total || items.length}</i></div>${inner}`;
    }
    const shown = items;
    const more = '';
    return `<div class="libgrp${open ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(g)}"><span>${open ? '▾' : '▸'}</span><b>${esc(g)}</b><i>${total || items.length}</i></div>
      ${open ? `<div class="grid">${shown.map(tile).join('')}</div>${more}` : ''}`;
  };
  pane.innerHTML = `
    <div class="libtop">
      <div class="libsearch">${icon('search')}<input class="inp inp--txt" data-f="lib.q" value="${esc(S.ui.q)}" placeholder="搜索贴图：翅膀 / tail / organ …" spellcheck="false"></div>
      <select class="inp libcat" id="libCat" title="素材分类">${CATS.map(([k, l]) => {
        const n = k === 'all' ? ASSETS.length : ASSETS.filter(a => a.cat === k).length;
        return `<option value="${k}"${S.ui.cat === k ? ' selected' : ''}>${l} (${n})</option>`;
      }).join('')}</select>
    </div>
    <div class="libact">
      <button class="btn btn--sm${S.settings && S.settings.autoCrop ? ' btn--on' : ' btn--off'}" data-act="crop-toggle"
        title="自动裁剪：点击素材时把透明边缘裁掉并缓存（最多 ${S.settings && S.settings.cropMax ? S.settings.cropMax : 4} 个）。只有真正用到画布上的素材会在本地保存时写进 Custom。">✂ 自动裁剪</button>
      <button class="btn btn--sm" data-act="import-assets" title="从图片文件或整个模组文件夹把素材收进素材库">${icon('folder')}导入素材</button>
      <button class="btn btn--sm" data-act="import-hair" title="从图片文件或模组文件夹导入发型">${icon('folder')}导入发型</button>
    </div>
    ${hairHits.length ? `<p class="mini-note hairhint">点发型贴图放到头上当参考；拖动移动、滚轮缩放。</p>
      <div class="libgrp hair${hairOpen ? ' is-open' : ''}" data-act="lib-grp" data-g="__hair">
        <span>${hairOpen ? '▾' : '▸'}</span><b>发型 HAIR</b><i>${hairHits.length}</i></div>
      ${hairOpen ? hairMods.map(([mod, items]) => {
        const key = '__hair:' + mod;
        const open = !!S.ui.open[key];
        const hasSubs = items.some(h => !!hairSubCatOf(h));
        const renderHairTiles = list => `<div class="grid">${list.map(h => `<button class="tile tile--hair" data-act="use-hair" data-p="${esc(h.p)}" title="${esc(h.p)}">
              <span class="tile__img"><i style="background-image:url('${imgURL(h.p)}')"></i></span>
              <b>${esc(upperFirst(h.n))}</b><i class="d">点击套用</i>
            </button>`).join('')}</div>`;
        let bodyHtml = '';
        if (open) {
          if (hasSubs) {
            const bySub = new Map();
            items.forEach(h => {
              const sc = hairSubCatOf(h) || '默认';
              if (!bySub.has(sc)) bySub.set(sc, []);
              bySub.get(sc).push(h);
            });
            bodyHtml = [...bySub.entries()].sort((a, b) => (a[0] === '默认' ? 1 : b[0] === '默认' ? -1 : a[0].localeCompare(b[0], 'zh'))).map(([sub, list]) => {
              const skey = '__hair:' + mod + '|' + sub;
              const so = !!S.ui.open[skey];
              return `<div class="libgrp hair sub sub2${so ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(skey)}">
                  <span>${so ? '▾' : '▸'}</span><b>${esc(sub)}</b><i>${list.length}</i></div>
                ${so ? renderHairTiles(list) : ''}`;
            }).join('');
          } else {
            bodyHtml = renderHairTiles(items);
          }
        }
        return `<div class="libgrp hair sub${open ? ' is-open' : ''}" data-act="lib-grp" data-g="${esc(key)}">
            <span>${open ? '▾' : '▸'}</span><b>${esc(mod)}</b><i>${items.length}</i></div>
          ${bodyHtml}`;
      }).join('') : ''}
    ` : ''}

    <div class="presets">
      <div class="sec__h" style="margin:0"><b>添加顺序 HOW TO ADD</b></div>
      <p class="mini-note" style="margin:2px 0 0">① 在左侧「部位结构」点每一栏的 <b>＋</b> 新建一个空部位；② 选中它；③ 点这里的贴图，或把贴图<b>直接拖到那一条部位上</b>。</p>
    </div>
    ${groups.map(g => grp(g.g, g.items, g.total)).join('') || `<p class="mini-note" style="padding:14px 12px">没有匹配的贴图。</p>`}
    <p class="libnote">共 ${ASSETS.length} 张贴图：Nice Health Tab 的 <code>Textures/HediffTab</code>${ASSETS.some(a => a.cat === 'race') ? '，以及导入的种族模组素材（<code>种族素材</code>）' : ''}。种族素材和发型存在浏览器本地，刷新不丢；<button class="linkbtn" data-act="art-rebuild" title="扫描 Editor/assets/，把已存在但没写进清单的模组素材重新收录">重建模组素材清单（assets/）</button> · <span style="opacity:.75">诊断：清单 ${ART_DIAG.manifest} · 磁盘 ${ART_DIAG.index} · 已补 ${ART_DIAG.added} · 素材 ${ASSETS.length} · 发型 ${RT.HAIRS.length} · 坏行 ${ART_DIAG.bad}${ART_DIAG.err ? ' · ⚠ ' + esc(ART_DIAG.err) : ''}</span>${S.ui.pick ? '<br><b style="color:#ff9541">当前处于「替换贴图」模式 —— 点选一张即可替换所选部位。</b>' : ''}${cat === 'rjw' && activeCanvas() && !activeCanvas().rjw ? '<br><b style="color:#e3b558">当前画布的 RJW 开关是关闭的，这里仍可手动取用 RJW 贴图。</b>' : ''}</p>`;

  // 还原搜索框焦点 / 光标 / 滚动位置（否则输入一个字就失焦）
  if (wasTyping || RT.SEARCH_FOCUS) {
    const box2 = pane.querySelector('input[data-f="lib.q"]');
    if (box2) {
      box2.focus();
      try {
        const c0 = RT.SEARCH_FOCUS ? RT.SEARCH_FOCUS.caret : caret;
        const pos = c0 == null ? box2.value.length : Math.min(c0, box2.value.length);
        box2.setSelectionRange(pos, pos);
      } catch (e) { }
    }
  }
  if (pane) pane.scrollTop = keepScroll;
  try { renderRefDock(); } catch (e) { }
  try { injectArtChecks(); } catch (e) { }
}

/* every image the imported race mod ships, one collapsible group per race */
export function modShortName(raw) {
  let s = String(raw == null ? '' : raw).trim();
  s = s.replace(/^模组\s*·\s*/, '');
  s = s.split(/\s*[~,，|]\s*/)[0];                 // "Mincho, The Mint..." → Mincho
  s = s.replace(/\s*[-–—]\s*(HAR|ver\.?|version).*$/i, '');
  s = s.replace(/\s*\(.*?\)\s*$/i, '').trim();
  s = s.replace(/\s+HAR\s*ver\.?$/i, '').replace(/\s+Race$/i, '').trim();
  return upperFirst(s || '模组');
}

export function displayGroupName(g) {
  if (!g) return g;
  const raw = String(g);
  const prefixed = raw.indexOf('模组') === 0;
  const short = modShortName(raw);
  return prefixed ? ('模组 · ' + short) : short;
}

export function addRaceAssets(res, label) {
  // t144：分组按模组名（而不是种族名），一个模组里的素材集中在一组
  const modKey = res.modName || label || '模组';
  const g = '模组 · ' + modShortName(res.modName || label || '模组');
  const known = new Set(ASSETS.map(a => a.p));
  let n = 0;
  (res.assets || []).forEach(a => {
    if (!a.key || known.has(a.key)) return;
    const dim = EXT.get(a.key);
    if (!dim) return;
    const rec = {
      p: a.key, n: a.key.split('/').pop(), g, cat: 'race',
      w: dim.w | 0, h: dim.h | 0, ext: true, modKey
    };
    ASSETS.push(rec);
    known.add(a.key);
    n++;
    if (a.file) artPut({ key: a.key, blob: a.file, w: rec.w, h: rec.h, name: rec.n, group: g, cat: 'asset', modKey });
  });
  return n;
}

export async function importOutlineFile(file) {
  const c = activeCanvas();
  if (!c) { toast('先在左边选一张画布', true); return; }
  if (!file || (!/^image\//.test(file.type || '') && !/\.(png|webp|gif|jpe?g)$/i.test(file.name || ''))) {
    toast('请选择 PNG / WebP / JPG 图片', true);
    return;
  }
  try {
    const rawUrl = await fileToDataURL(file);
    const im = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('图片读取失败'));
      img.src = rawUrl;
    });
    const w = im.naturalWidth || 512, h = im.naturalHeight || 1024;
    let pngData = rawUrl;
    if (!/^data:image\/png/i.test(rawUrl)) {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(im, 0, 0);
      pngData = cv.toDataURL('image/png');
    }
    const baseName = String(file.name || 'Outline').replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'Outline';
    const cat = customCatFor(c);
    const key = 'Custom/' + cat + '/' + baseName;
    const rec = { p: key, n: baseName, w, h, cat, data: pngData };
    if (!S.customAssets) S.customAssets = [];
    const idx = S.customAssets.findIndex(x => x && x.p === key);
    if (idx >= 0) S.customAssets[idx] = rec; else S.customAssets.push(rec);
    registerCustomAsset(rec);
    EXT.set(key, { url: pngData, w, h });
    try {
      const aidx = artLoadIndex();
      aidx[key] = { d: pngData, w, h };
      artSaveIndex();
    } catch (e) { }
    let savedDisk = false;
    if (LOCAL_HTTP) {
      try {
        savedDisk = await apiSave('to=texture&key=' + encodeURIComponent(key), pngData);
        if (savedDisk) {
          TEX_ON_DISK.add(key);
          if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
        }
      } catch (e) { }
    }
    c.outline = key;
    S.flags.outline = true;
    renderAll();
    renderLibrary();
    persist();
    pushHistory();
    try { saveAllCanvasFiles(true); } catch (e) { }
    toast(`已导入轮廓图：${key}（${w}×${h}${savedDisk ? '，已写入 Textures/' : ''}）`);
  } catch (err) {
    toast('导入轮廓图失败：' + (err && err.message ? err.message : err), true);
  }
}

export function modalOutlinePick() {
  const c = activeCanvas();
  if (!c) { toast('先在左边选一张画布', true); return; }
  const cur = String(c.outline || '').trim();
  const seen = new Set();
  const items = [];
  const add = (key, label, sub) => {
    const k = String(key || '').trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    items.push({ key: k, label: label || k.split('/').pop(), sub: sub || k });
  };
  (D.bodytypes || []).forEach(b => {
    if (b && b.outline) add(b.outline, (b.title || b.doll || b.id) + ' · 内置轮廓', b.outline);
  });
  (S.customAssets || []).forEach(a => {
    if (a && a.p && /outline|轮廓|剪影/i.test(a.p + ' ' + (a.n || ''))) add(a.p, a.n || a.p.split('/').pop(), a.p);
  });
  if (RT.DISK_TEX_KEYS) {
    RT.DISK_TEX_KEYS.forEach(k => {
      if (/outline|轮廓|剪影/i.test(k)) add(k, k.split('/').pop(), k);
    });
  }
  (S.customAssets || []).forEach(a => {
    if (a && a.p && String(a.p).indexOf('Custom/') === 0) add(a.p, a.n || a.p.split('/').pop(), a.p);
  });
  const cards = items.map(it => `<button class="outline-card${it.key === cur ? ' is-on' : ''}" data-act="outline-pick-do" data-key="${esc(it.key)}" title="${esc(it.key)}">
    <img src="${imgURL(it.key)}" alt="" onerror="this.style.opacity='.2'">
    <b>${esc(it.label)}</b>
    <span>${esc(it.sub)}</span>
  </button>`).join('');
  openModal(`<div style="width:min(620px,92vw)">
    <div class="modal__head"><span class="idx">OUTLINE</span><h3>选择背景轮廓图</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 8px">优先列出内置 Outline 与名称含 Outline/轮廓 的素材；也可以直接点下面按钮从电脑导入新图片。</p>
      <div class="outline-grid">${cards || '<p class="mini-note">暂无可选素材</p>'}</div>
    </div>
    <div class="modal__foot">
      <button class="btn btn--primary" data-act="outline-import">从电脑导入新轮廓图…</button>
      <button class="btn" data-act="close-modal">取消</button>
    </div></div>`);
}

/* assets: pick images from this computer (with up to 3-level folder under 我的素材), or pull a whole mod folder */
export function modalAssetImport() {
  const byCanvas = (S.ui && S.ui.mineImportLastByCanvas && S.active) ? S.ui.mineImportLastByCanvas[S.active] : null;
  const globalLast = (S.ui && S.ui.mineImportLast) || {};
  const curCanvasCat = customCat() || '未分类';
  const canUseGlobal = !globalLast.canvasId || globalLast.canvasId === S.active
    || String(globalLast.cat || '').trim().toLowerCase() === curCanvasCat.toLowerCase();
  const last = byCanvas || (canUseGlobal ? globalLast : { cat: curCanvasCat, sub: '', sub2: '' });
  const initFolders = collectMineImportFolders();
  const initResolved = resolveMineCanonicalPath(
    String(last.cat || '').trim() || curCanvasCat,
    String(last.sub || '').trim(),
    String(last.sub2 || '').trim(),
    initFolders
  );
  const initCat = initResolved.cat || curCanvasCat;
  const initSub = initResolved.sub;
  const initSub2 = initSub ? initResolved.sub2 : '';

  const renderForm = (syncInputs = false) => {
    const folders = collectMineImportFolders();
    const { cats, subs, subs2 } = folders;
    const catInp = document.getElementById('aiCatInput');
    const subInp = document.getElementById('aiSubInput');
    const sub2Inp = document.getElementById('aiSub2Input');
    const rawCat = catInp ? catInp.value.trim() : initCat;
    const rawSub = subInp ? subInp.value.trim() : initSub;
    const rawSub2 = (rawSub && sub2Inp) ? sub2Inp.value.trim() : (rawSub ? initSub2 : '');
    const res = resolveMineCanonicalPath(rawCat, rawSub, rawSub2, folders);
    if (syncInputs) {
      if (catInp && document.activeElement !== catInp && res.matchedCat && res.matchedCat !== rawCat) {
        catInp.value = res.matchedCat;
      }
      if (subInp && document.activeElement !== subInp && res.matchedSub && res.matchedSub !== rawSub) {
        subInp.value = res.matchedSub;
      }
      if (sub2Inp && document.activeElement !== sub2Inp && res.matchedSub2 && res.matchedSub2 !== rawSub2) {
        sub2Inp.value = res.matchedSub2;
      }
    }
    const effCat = res.matchedCat || rawCat;
    const effSub = res.matchedSub || rawSub;
    const effSub2 = effSub ? (res.matchedSub2 || rawSub2) : '';
    const catSel = document.getElementById('aiCatSel');
    const subSel = document.getElementById('aiSubSel');
    const sub2Sel = document.getElementById('aiSub2Sel');
    const sub2Wrap = document.getElementById('aiSub2Wrap');
    if (catSel) {
      catSel.innerHTML = `<option value="__new__">＋ 手动输入新分类名…</option>`
        + cats.map(c => `<option value="${esc(c)}"${c === res.matchedCat ? ' selected' : ''}>${esc(c)}</option>`).join('');
      if (!res.matchedCat) catSel.value = '__new__';
    }
    const subList = (res.matchedCat && subs[res.matchedCat]) || [];
    if (subSel) {
      subSel.innerHTML = `<option value="">（无二级分类，直接放入该目录）</option>`
        + subList.map(s => `<option value="${esc(s)}"${s === res.matchedSub ? ' selected' : ''}>${esc(s)}</option>`).join('')
        + `<option value="__new__">＋ 新建二级分类文件夹…</option>`;
      if (rawSub && !res.matchedSub) subSel.value = '__new__';
      else if (!rawSub) subSel.value = '';
    }
    if (sub2Wrap) sub2Wrap.style.display = effSub ? '' : 'none';
    const sub2List = (res.matchedCat && res.matchedSub && subs2[res.matchedCat + '/' + res.matchedSub]) || [];
    if (sub2Sel) {
      sub2Sel.innerHTML = `<option value="">（无三级分类，直接放入二级目录）</option>`
        + sub2List.map(s => `<option value="${esc(s)}"${s === res.matchedSub2 ? ' selected' : ''}>${esc(s)}</option>`).join('')
        + `<option value="__new__">＋ 新建三级分类文件夹…</option>`;
      if (rawSub2 && !res.matchedSub2) sub2Sel.value = '__new__';
      else if (!rawSub2) sub2Sel.value = '';
    }
    const prev = document.getElementById('aiPathPrev');
    if (prev) {
      const cs = effCat ? safeSeg(effCat) : '<一级分类>';
      const ss = effSub ? (safeSeg(effSub) + '/') : '';
      const ss2 = (effSub && effSub2) ? (safeSeg(effSub2) + '/') : '';
      prev.textContent = `Textures/Custom/${cs}/${ss}${ss2}<图片名>.png`;
    }
  };

  openModal(`
    <div style="width:min(490px,92vw)">
      <div class="modal__head"><span class="idx">ASSET</span><h3>导入素材</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="modal__body">
        <div class="sec__h" style="margin:0 0 6px"><b>① 选择图片导入（存入「我的素材」，支持三级分类）</b></div>
        <div class="field"><label>已有大分类</label><div class="ctl">
          <select class="inp" id="aiCatSel"></select>
        </div></div>
        <div class="field"><label>一级分类（大文件夹）</label><div class="ctl">
          <input class="inp inp--txt" id="aiCatInput" value="${esc(initCat)}" placeholder="输入分类名，如 The Dead Man's Switch / Milian" spellcheck="false">
        </div></div>
        <div class="field"><label>已有二级分类</label><div class="ctl">
          <select class="inp" id="aiSubSel"></select>
        </div></div>
        <div class="field"><label>二级子分类（可选）</label><div class="ctl">
          <input class="inp inp--txt" id="aiSubInput" value="${esc(initSub)}" placeholder="可选：留空放根目录，或填如 Lady / Bones / Organs" spellcheck="false">
        </div></div>
        <div id="aiSub2Wrap">
          <div class="field"><label>已有三级分类</label><div class="ctl">
            <select class="inp" id="aiSub2Sel"></select>
          </div></div>
          <div class="field"><label>三级子分类（可选）</label><div class="ctl">
            <input class="inp inp--txt" id="aiSub2Input" value="${esc(initSub2)}" placeholder="可选：留空放二级目录，或填如 LadyBody / LadyHair" spellcheck="false">
          </div></div>
        </div>
        <p class="mini-note" style="margin:4px 0 6px">保存目录预览：<code id="aiPathPrev"></code></p>
        <p class="mini-note" id="aiErr" style="color:#e2564a;margin:0 0 6px"></p>
        <button type="button" class="btn btn--wide btn--primary" data-act="asset-pick-files">${icon('img')}选择图片（PNG / WebP，可多选）</button>

        <div class="sec__h" style="margin:14px 0 6px;padding-top:10px;border-top:1px solid var(--line)"><b>② 自动识别导入（模组文件夹）</b></div>
        <button type="button" class="btn btn--wide" data-act="asset-pick-dir">${icon('folder')}从模组文件夹导入</button>
        <p class="mini-note" style="margin:8px 0 0">手动选图会存进「★ 我的素材 → 一级 → 二级 → 三级」（对应 <code>Textures/Custom/</code>），后续导入可直接复用已建目录。</p>
      </div>
      <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button></div>
    </div>`);

  renderForm(true);
  const catSel = document.getElementById('aiCatSel');
  const catInp = document.getElementById('aiCatInput');
  const subSel = document.getElementById('aiSubSel');
  const subInp = document.getElementById('aiSubInput');
  const sub2Sel = document.getElementById('aiSub2Sel');
  const sub2Inp = document.getElementById('aiSub2Input');
  const errEl = document.getElementById('aiErr');
  if (catSel) catSel.addEventListener('change', () => {
    if (catSel.value === '__new__') {
      if (catInp) { catInp.value = ''; catInp.focus(); }
    } else if (catInp) {
      catInp.value = catSel.value;
    }
    if (errEl) errEl.textContent = '';
    renderForm();
  });
  if (catInp) catInp.addEventListener('input', () => {
    if (errEl) errEl.textContent = '';
    renderForm();
  });
  if (subSel) subSel.addEventListener('change', () => {
    if (subSel.value === '__new__') {
      if (subInp) { subInp.value = ''; subInp.focus(); }
    } else if (subInp) {
      subInp.value = subSel.value;
    }
    if (!subInp || !subInp.value.trim()) { if (sub2Inp) sub2Inp.value = ''; }
    renderForm();
  });
  if (subInp) subInp.addEventListener('input', () => renderForm());
  if (sub2Sel) sub2Sel.addEventListener('change', () => {
    if (sub2Sel.value === '__new__') {
      if (sub2Inp) { sub2Inp.value = ''; sub2Inp.focus(); }
    } else if (sub2Inp) {
      sub2Inp.value = sub2Sel.value;
    }
    renderForm();
  });
  if (sub2Inp) sub2Inp.addEventListener('input', () => renderForm());

  refreshMineDiskFolders().then(() => {
    if (document.getElementById('aiCatSel')) renderForm(true);
  }).catch(() => { });
}

/* t52：导入种族 —— 默认自动扫模组根文件夹；找不到 BodyDef 时可手动指定 BodyDef 文件夹 */
export function modalImportRace() {
  const haveBd = Array.isArray(RT.pendingBodyDefs) && RT.pendingBodyDefs.length > 0;
  const bdOpts = haveBd
    ? `<option value="">自动选择</option>` + RT.pendingBodyDefs.map(b =>
      `<option value="${esc(b.defName)}"${RT.pendingBodyDef === b.defName ? ' selected' : ''}>${esc(b.defName)}（${b.parts} 部位）</option>`).join('')
    : '';
  openModal(`
    <div style="width:min(520px,92vw)">
      <div class="modal__head"><span class="idx">RACE</span><h3>导入种族</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="modal__body">
        <p class="mini-note" style="margin:0 0 10px">选模组的根文件夹，程序会从里面读 ThingDef / 贴图 / 发型 / BodyAddon，并按性别挑一个合适的 BodyDef 建画布。</p>
        ${haveBd ? `
        <div class="vgfloat__sec" style="margin-top:2px">身体定义 BODY</div>
        <p class="mini-note" style="margin:0 0 6px">已从 BodyDef 文件夹读到 ${RT.pendingBodyDefs.length} 个定义。自动选择会依次按「种族 BODY 精确匹配 → 与种族 defName 同名 → corePart 命中 → parts 最多」挑选；不对就在下面手动指定。</p>
        <select class="inp" id="raceBodydefPick" style="width:100%;margin-bottom:8px">${bdOpts}</select>
        <div class="rowline" style="flex-direction:column;gap:8px">
          <button class="btn btn--wide btn--primary" data-act="race-bodydir-go">${icon('folder')}继续：选择模组根文件夹</button>
          <button class="btn btn--wide" data-act="race-pick-bodydir">${icon('folder')}重新选择 BodyDef 文件夹</button>
        </div>
        <p class="mini-note" style="margin:10px 0 0">顺序：<b>先选 BodyDef 文件夹 → 可指定身体定义 → 再选模组根文件夹</b>，其余数据仍然从模组根文件夹读。</p>
        ` : `
        <div class="rowline" style="flex-direction:column;gap:8px">
          <button class="btn btn--wide" data-act="race-pick-auto">${icon('folder')}自动识别（选择模组根文件夹）</button>
          <button class="btn btn--wide" data-act="race-pick-bodydir">${icon('folder')}手动选择 BodyDef 文件夹</button>
        </div>
        <p class="mini-note" style="margin:10px 0 0">少数模组把 BodyDef 放在很深的子目录（例如 <code>1.7/Core/Defs/BodyDefs</code>），文件太多时自动识别可能扫不到。这时用第二项：<b>先选 BodyDef 文件夹，再选模组根文件夹</b>，其余数据仍然从模组根文件夹读。</p>
        `}
      </div>
      <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button></div>
    </div>`);
}

/* hairstyles: pick pictures from this computer (with custom mod folder & hair sub-category), or pull a whole mod folder */
export function modalHairImport() {
  const last = (S.ui && S.ui.hairImportLast) || {};
  const initMod = String(last.mod || '').trim() || customCat();
  const initSub = String(last.sub || '').trim();

  const renderForm = () => {
    const { mods, subs } = collectHairImportFolders();
    const modInp = document.getElementById('hiModInput');
    const subInp = document.getElementById('hiSubInput');
    const curMod = modInp ? modInp.value.trim() : initMod;
    const curSub = subInp ? subInp.value.trim() : initSub;
    const modSel = document.getElementById('hiModSel');
    const subSel = document.getElementById('hiSubSel');
    if (modSel) {
      modSel.innerHTML = `<option value="__new__">＋ 手动输入新模组名…</option>`
        + mods.map(m => `<option value="${esc(m)}"${m === curMod ? ' selected' : ''}>${esc(m)}</option>`).join('');
      if (!mods.includes(curMod)) modSel.value = '__new__';
    }
    const subList = subs[curMod] || [];
    if (subSel) {
      subSel.innerHTML = `<option value="">（无子分类，直接放入 hair/）</option>`
        + subList.map(s => `<option value="${esc(s)}"${s === curSub ? ' selected' : ''}>${esc(s)}</option>`).join('')
        + `<option value="__new__">＋ 新建分类子文件夹…</option>`;
      if (curSub && !subList.includes(curSub)) subSel.value = '__new__';
      else if (!curSub) subSel.value = '';
    }
    const prev = document.getElementById('hiPathPrev');
    if (prev) {
      const ms = curMod ? safeSeg(curMod) : '<模组名>';
      const ss = curSub ? (safeSeg(curSub) + '/') : '';
      prev.textContent = `assets/${ms}/hair/${ss}<图片名>.png`;
    }
  };

  openModal(`
    <div style="width:min(480px,92vw)">
      <div class="modal__head"><span class="idx">HAIR</span><h3>导入发型</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="modal__body">
        <div class="sec__h" style="margin:0 0 6px"><b>① 选择图片导入（手动指定目录）</b></div>
        <div class="field"><label>已有模组目录</label><div class="ctl">
          <select class="inp" id="hiModSel"></select>
        </div></div>
        <div class="field"><label>模组名（大文件夹）</label><div class="ctl">
          <input class="inp inp--txt" id="hiModInput" value="${esc(initMod)}" placeholder="输入模组名，如 Ratkin / MyHairMod" spellcheck="false">
        </div></div>
        <div class="field"><label>已有 hair 分类</label><div class="ctl">
          <select class="inp" id="hiSubSel"></select>
        </div></div>
        <div class="field"><label>分类子文件夹</label><div class="ctl">
          <input class="inp inp--txt" id="hiSubInput" value="${esc(initSub)}" placeholder="可选：留空放 hair/，或填如 长发 / 后发 / 呆毛" spellcheck="false">
        </div></div>
        <p class="mini-note" style="margin:4px 0 6px">保存目录预览：<code id="hiPathPrev"></code></p>
        <p class="mini-note" id="hiErr" style="color:#e2564a;margin:0 0 6px"></p>
        <button type="button" class="btn btn--wide btn--primary" data-act="hair-pick-files">${icon('img')}选择图片（PNG / WebP，可多选）</button>

        <div class="sec__h" style="margin:14px 0 6px;padding-top:10px;border-top:1px solid var(--line)"><b>② 自动识别导入（模组文件夹）</b></div>
        <button type="button" class="btn btn--wide" data-act="hair-pick-dir">${icon('folder')}从模组文件夹导入</button>
        <p class="mini-note" style="margin:8px 0 0">导入后会显示在「发型 HAIR → 模组名 → 分类」下；勾选对应栏后点「保存选择的素材」即可写入 <code>assets/</code>，后续导入可直接复用已建目录。</p>
      </div>
      <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button></div>
    </div>`);

  renderForm();
  const modSel = document.getElementById('hiModSel');
  const modInp = document.getElementById('hiModInput');
  const subSel = document.getElementById('hiSubSel');
  const subInp = document.getElementById('hiSubInput');
  const errEl = document.getElementById('hiErr');
  if (modSel) modSel.addEventListener('change', () => {
    if (modSel.value === '__new__') {
      if (modInp) { modInp.value = ''; modInp.focus(); }
    } else if (modInp) {
      modInp.value = modSel.value;
    }
    if (errEl) errEl.textContent = '';
    renderForm();
  });
  if (modInp) modInp.addEventListener('input', () => {
    if (errEl) errEl.textContent = '';
    renderForm();
  });
  if (subSel) subSel.addEventListener('change', () => {
    if (subSel.value === '__new__') {
      if (subInp) { subInp.value = ''; subInp.focus(); }
    } else if (subInp) {
      subInp.value = subSel.value;
    }
    renderForm();
  });
  if (subInp) subInp.addEventListener('input', () => renderForm());

  // 异步刷新磁盘上 Editor/assets/ 里的已有模组和 hair 子目录
  refreshHairDiskFolders().then(() => {
    if (document.getElementById('hiModSel')) renderForm();
  }).catch(() => { });
}
