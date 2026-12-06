/* ==========================================================================
   events/dnd-and-files.js
   ========================================================================== */

import { persist } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { $, $$ } from '../core/utils.js';
import { canvasRaceAliasModal } from '../domain/canvas-scope.js';
import { buildGeneLooks, scanFollowParts } from '../domain/gene-bake.js';
import { addHairFiles, importHairLayerFiles, setHairs } from '../domain/hair.js';
import { activeCanvas, byUid } from '../domain/model.js';
import { addAssetFiles, assignAssetTo, movePartTo } from '../domain/part-actions.js';
import { importVariantFolder } from '../domain/variant.js';
import { hasStoredArt } from '../services/art-store.js';
import { persistAboutNow } from '../services/canvas-store.js';
import { aboutCheck, importJSON } from '../services/exporter.js';
import { createFromRace, parseRaceMod, pickRace, promptRacePick, registerRaceTextures } from '../services/race-import.js';
import { layoutWins } from '../ui/detail-windows.js';
import { renderInspector } from '../ui/inspector.js';
import { addRaceAssets, assetMenu, closeAssetMenu, importOutlineFile, mineAssign, modalImportRace, renderLibrary } from '../ui/library-pane.js';
import { closeModal, modalNewCanvasRender, toast } from '../ui/modal-toast.js';
import { renderAll, renderStatus } from '../ui/render-root.js';
import { modalSettings } from '../ui/settings-modal.js';
import { fitView } from '../ui/stage.js';

/* pull just the art (or just the hairstyles) out of a race mod folder */
export async function importArtFolder(files, mode) {
  const folder = String((files[0] && files[0].webkitRelativePath) || '').split('/')[0] || '模组';
  toast(`正在读取 ${folder}（${files.length} 个文件）…`);
  try {
    const res = await parseRaceMod(files);
    await registerRaceTextures(res);
    const label = res.modName && res.modName !== folder ? res.modName : folder;
    const kind = mode === 'hair' ? 'hair' : 'asset';
    if (mode === 'hair') {
      const n = setHairs(res, label);
      renderLibrary();
      toast(n ? `已收进 ${n} 个发型：${label}` : (res.hairs && res.hairs.length ? '发型都已存在，无需重复导入' : '这个模组里没找到发型贴图'), !n && !(res.hairs && res.hairs.length));
      return n;
    }
    if (hasStoredArt(res.modName || label, kind)) {
      toast(`「${label}」的素材本地已经有了，跳过重复导入`);
      renderLibrary();
      return 0;
    }
    const n = addRaceAssets(res, label);
    renderLibrary();
    toast(n ? `已收进 ${n} 张素材：${label}` : '这个模组里没找到可用素材', !n);
    return n;
  } catch (err) {
    toast('读取失败：' + err.message, true);
    return -1;
  }
}

export function bindDndAndFileEvents() {
  /* drag a texture from the library onto a part row in the tree */
  document.addEventListener('dragstart', e => {
    const row = e.target.closest && e.target.closest('#tree .row');
    if (row) {
      e.dataTransfer.setData('text/nht-row', row.dataset.uid);
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('is-dragging');
      return;
    }
    const tile = e.target.closest && e.target.closest('.tile');
    if (!tile) return;
    e.dataTransfer.setData('text/plain', tile.dataset.p);
    e.dataTransfer.effectAllowed = 'copy';
    tile.classList.add('is-dragging');
  });

  document.addEventListener('dragend', e => {
    const tile = e.target.closest && e.target.closest('.tile');
    if (tile) tile.classList.remove('is-dragging');
    $$('#tree .row').forEach(r => r.classList.remove('is-drop', 'is-over-top', 'is-over-bottom', 'is-dragging'));
  });

  /* 我的素材: drop a tile onto another folder, or onto a tile to sort inside it */
  const libPane = $('#paneAssets');

  if (libPane) {
    const clearOver = () => $$('#paneAssets [data-drop-folder]').forEach(x => x.classList.remove('is-over'));
    libPane.addEventListener('dragover', e => {
      const t = e.target.closest('[data-drop-folder]');
      if (!t) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clearOver();
      t.classList.add('is-over');
    });
    libPane.addEventListener('dragleave', e => {
      if (!e.relatedTarget || !libPane.contains(e.relatedTarget)) clearOver();
    });
    libPane.addEventListener('drop', e => {
      const t = e.target.closest('[data-drop-folder]');
      if (!t) return;
      e.preventDefault();
      clearOver();
      const path = e.dataTransfer.getData('text/plain');
      if (!path) return;
      const tileEl = e.target.closest('.tile__wrap');
      const before = tileEl && tileEl.dataset.p !== path ? tileEl.dataset.p : null;
      mineAssign(path, t.dataset.dropFolder, before);
    });
    libPane.addEventListener('contextmenu', e => {
      const tile = e.target.closest('.tile');
      if (!tile || !tile.dataset.p) return;
      e.preventDefault();
      assetMenu(tile.dataset.p, e.clientX, e.clientY);
    });
  }

  document.addEventListener('contextmenu', e => {
    const g = e.target.closest && e.target.closest('#overlay .ico');
    if (!g) return;
    e.preventDefault();
    const c = activeCanvas();
    const p = c && (c.parts || []).find(x => x.uid === g.dataset.ico);
    if (!p) return;
    p.armor = !(p.armor !== false);
    persist();
    renderAll();
    renderInspector();
    renderLibrary();
    toast(p.name + '：护甲图标 ' + (p.armor !== false ? '开' : '关'));
  });

  document.addEventListener('click', e => {
    if (e.target.closest('#barMore') || e.target.closest('#barMoreBtn')) return;
    const bm = document.getElementById('barMore');
    if (bm) bm.hidden = true;
    const mb = document.getElementById('barMoreBtn'); if (mb) mb.classList.remove('is-on');
  });

  document.addEventListener('click', e => {
    if (e.target.closest('#assetMenu')) return;
    closeAssetMenu();
  });

  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAssetMenu(); });

  const treeBox = $('#tree');

  if (treeBox) {
    const clearMarks = () => $$('#tree .row').forEach(r => r.classList.remove('is-drop', 'is-over-top', 'is-over-bottom', 'is-dragging'));
    treeBox.addEventListener('dragover', e => {
      const row = e.target.closest('.row');
      if (!row) return;
      e.preventDefault();
      const isRow = e.dataTransfer.types.indexOf('text/nht-row') >= 0;
      e.dataTransfer.dropEffect = isRow ? 'move' : 'copy';
      $$('#tree .row').forEach(r => { if (r !== row) r.classList.remove('is-dark', 'is-drop', 'is-over-top', 'is-over-bottom'); });
      if (isRow) {
        const r = row.getBoundingClientRect();
        const before = (e.clientY - r.top) < r.height / 2;
        row.classList.toggle('is-over-top', before);
        row.classList.toggle('is-over-bottom', !before);
        row.classList.remove('is-drop');
      } else {
        row.classList.add('is-drop');
        row.classList.remove('is-over-top', 'is-over-bottom');
      }
    });
    treeBox.addEventListener('dragleave', e => {
      const row = e.target.closest('.row');
      if (row) row.classList.remove('is-drop', 'is-over-top', 'is-over-bottom');
    });
    treeBox.addEventListener('drop', e => {
      const row = e.target.closest('.row');
      if (!row) return;
      e.preventDefault();
      const rowUid = e.dataTransfer.getData('text/nht-row');
      const r = row.getBoundingClientRect();
      const before = (e.clientY - r.top) < r.height / 2;
      clearMarks();
      if (rowUid) {
        if (movePartTo(rowUid, row.dataset.uid, before)) toast('顺序已更新');
        return;
      }
      const path = e.dataTransfer.getData('text/plain');
      const part = byUid(row.dataset.uid);
      if (part && path) assignAssetTo(part, path);
    });
    treeBox.addEventListener('dragend', clearMarks);
  }

  window.addEventListener('resize', () => { renderStatus(); layoutWins(); if (!S.view.userZoom) fitView(); });

  /* modal backdrop close */
  $('#modalRoot').addEventListener('pointerdown', e => {
    if (e.target.dataset.modal) closeModal();
  });

  $('#dirInput').addEventListener('change', async e => {
    const files = e.target.files;
    if (!files || !files.length) return;
    const st = RT.modalState;
    if (RT.dirPurpose === 'race' && st) {
      st.status = 'parsing'; st.err = ''; st.race = null;
      modalNewCanvasRender();
      try {
        // t52：手动 BodyDef 文件夹里的定义优先（同名覆盖自动扫到的）
        const res = await parseRaceMod(files, RT.pendingBodyFiles, RT.pendingBodyDef);
        await registerRaceTextures(res);
        RT.pendingRace = res;
        RT.pendingBodyFiles = [];
        RT.pendingBodyDef = '';
        // t56-R2：成功导入后清掉 BodyDef 候选，避免下次打开弹窗还显示上一次的过期列表
        RT.pendingBodyDefs = [];
        if (!RT.modalState) return;
        RT.modalState.race = res;
        RT.modalState.status = 'ready';
        if (!RT.modalState.title) RT.modalState.title = res.modName;
        modalNewCanvasRender();
        toast(`已读取模组：${res.modName} · ${res.parts.length} 个部位定义`);
      } catch (err) {
        if (!RT.modalState) return;
        RT.modalState.status = 'error';
        RT.modalState.err = '读取失败：' + err.message;
        modalNewCanvasRender();
      }
      e.target.value = '';
      return;
    }
    if (RT.dirPurpose === 'race-alias') {
      RT.dirPurpose = 'race';
      try {
        const res = await parseRaceMod(files);
        const c = activeCanvas();
        const pkg = String((c && c.race && c.race.packageId) || '');
        if (res.packageId && pkg && res.packageId !== pkg) {
          toast('这个模组的包名是 ' + res.packageId + '，与当前画布的 ' + pkg + ' 不同，已忽略');
        } else {
          if (!S.project.modRaces) S.project.modRaces = {};
          const key = res.packageId || pkg || 'unknown';
          const prev = Array.isArray(S.project.modRaces[key]) ? S.project.modRaces[key] : [];
          const m = new Map(prev.map(x => [x.defName, x]));
          (res.races || []).forEach(x => { if (x && x.defName) m.set(x.defName, { defName: x.defName, label: x.label || x.defName }); });
          S.project.modRaces[key] = Array.from(m.values());
          persist();
          toast('已导入 ' + ((res.races || []).length) + ' 个种族：' + (res.modName || key));
          canvasRaceAliasModal();
        }
      } catch (err) { toast('读取失败：' + err.message); }
      e.target.value = '';
      return;
    }
    if (RT.dirPurpose === 'scan-follow') {
      RT.dirPurpose = 'race';
      const picked = Array.prototype.slice.call(files);
      e.target.value = '';
      await scanFollowParts(picked);
      return;
    }
    if (RT.dirPurpose === 'gene-looks') {
      RT.dirPurpose = 'race';
      const picked = Array.prototype.slice.call(files);
      e.target.value = '';
      await buildGeneLooks(picked);
      return;
    }
    if (RT.dirPurpose === 'variants') {
      RT.dirPurpose = 'race';
      const picked = Array.prototype.slice.call(files);
      e.target.value = '';
      await importVariantFolder(picked);
      return;
    }
    if (RT.dirPurpose === 'assets' || RT.dirPurpose === 'hair') {
      const mode = RT.dirPurpose;
      RT.dirPurpose = 'race';
      // the FileList is live: clearing the input empties it, so take a copy first
      const picked = Array.prototype.slice.call(files);
      e.target.value = '';
      await importArtFolder(picked, mode);
      return;
    }
    if (RT.dirPurpose === 'race') {
      // direct import: read the mod, name the canvas after the race, base on the female doll
      toast(`正在读取种族模组…（${files.length} 个文件）`);
      try {
        const res = await parseRaceMod(files, RT.pendingBodyFiles, RT.pendingBodyDef);
        if (!res.races || !res.races.length) {
          toast('这个模组里没找到种族定义', true);
          e.target.value = '';
          return;
        }
        // t58-R2-1 / t59-A11：候选只在真正导入成功后清 —— 失败时保留，用户重选目录不用再挑一次 BodyDef
        RT.pendingBodyFiles = [];
        RT.pendingBodyDef = '';
        RT.pendingBodyDefs = [];
        await registerRaceTextures(res);
        if (res.races.length > 1) {
          RT.pendingRace = res;
          promptRacePick(res);
          e.target.value = '';
          return;
        }
        pickRace(res, res.races[0].defName);
        createFromRace(res);
      } catch (err) {
        toast('读取失败：' + err.message, true);
      }
    }
    e.target.value = '';
  });

  /* t52：手动的 BodyDef 文件夹 —— 只收 .xml，解析延后到模组根文件夹选完一起做
     （旧版 HTML 里没有这个 input，取不到就跳过，不影响其它功能） */
  const bodyDirEl = $('#bodyDirInput');

  if (bodyDirEl) bodyDirEl.addEventListener('change', e => {
    const all = [...(e.target.files || [])];
    e.target.value = '';
    const xmls = all.filter(f => /\.xml$/i.test(f.name || ''));
    if (!xmls.length) { toast('这个文件夹里没有 .xml', true); return; }
    RT.pendingBodyFiles = xmls;
    RT.pendingBodyDef = '';
    // t55-B6：先把文件夹里的 BodyDef 都列出来，让用户指定用哪个（自动启发式在种族 BODY 缺失时会猜错）
    RT.pendingBodyDefs = [];
    (async () => {
      for (const f of xmls) {
        try {
          const txt = await f.text();
          const doc = new DOMParser().parseFromString(txt, 'application/xml');
          doc.querySelectorAll('BodyDef').forEach(bd => {
            const dn = (bd.querySelector(':scope > defName') || {}).textContent || '';
            const name = String(dn).trim();
            if (!/^[A-Za-z0-9_]+$/.test(name)) return;
            if (RT.pendingBodyDefs.some(x => x.defName === name)) return;
            let n = 0;
            const partsEl = bd.querySelector(':scope > parts');
            if (partsEl) n = partsEl.querySelectorAll(':scope > li').length;
            RT.pendingBodyDefs.push({ defName: name, parts: n });
          });
        } catch (err) { }
      }
      if (!RT.pendingBodyDefs.length) {
        toast('这个文件夹里没读到 BodyDef，仍会按自动识别继续', true);
        RT.dirPurpose = 'race';
        $('#dirInput').click();
        return;
      }
      RT.pendingBodyDefs.sort((a, b) => b.parts - a.parts || a.defName.localeCompare(b.defName));
      modalImportRace();
    })();
  });

  $('#variantXmlInput').addEventListener('change', async e => {
    const picked = [...(e.target.files || [])];
    e.target.value = '';
    if (picked.length) await importVariantFolder(picked, { xml: true });
  });

  $('#assetInput').addEventListener('change', e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    const target = RT.PENDING_ASSET_TARGET;
    RT.PENDING_ASSET_TARGET = null;
    if (files.length) addAssetFiles(files, target);
  });

  $('#outlineInput').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) importOutlineFile(f);
  });

  $('#hairLayerFileInput').addEventListener('change', e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    const sid = RT.PENDING_HAIR_LAYER_SET;
    RT.PENDING_HAIR_LAYER_SET = null;
    if (files.length) importHairLayerFiles(files, sid);
  });

  $('#hairInput').addEventListener('change', e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    const target = RT.PENDING_HAIR_TARGET;
    RT.PENDING_HAIR_TARGET = null;
    const p = addHairFiles(files, target);
    // 导入完回到「选择预览头发」列表，方便直接挑刚导入的
    Promise.resolve(p).then(() => setTimeout(() => {
      const b = document.querySelector('[data-act="hair-prev-pick"]');
      if (b) { try { closeModal(); } catch (err) { } setTimeout(() => b.click(), 60); }
    }, 250));
  });

  $('#fileInput').addEventListener('change', e => {
    if (RT.filePurpose === 'asset') { addAssetFiles(e.target.files); e.target.value = ''; return; }
    const f = e.target.files && e.target.files[0];
    if (RT.filePurpose === 'pubid') {
      if (f) {
        const rd = new FileReader();
        rd.onload = () => {
          S.project.publishedFileId = String(rd.result || '').trim();
          persistAboutNow(true);
          try { modalSettings(); } catch (err) { }
          toast(S.project.publishedFileId
            ? ('PublishedFileId.txt 已载入：' + S.project.publishedFileId)
            : '载入的 PublishedFileId.txt 为空', !S.project.publishedFileId);
        };
        rd.readAsText(f, 'utf-8');
      }
      e.target.value = '';
      return;
    }
    if (RT.filePurpose === 'about') {
      if (f) {
        const rd = new FileReader();
        rd.onload = () => {
          S.project.aboutXml = String(rd.result || '');
          persistAboutNow(true);
          try { modalSettings(); } catch (err) { }
          const chk = aboutCheck(S.project.aboutXml);
          toast(chk.ok ? 'About.xml 已载入（' + (chk.warns.length ? chk.warns.length + ' 条警告' : '格式正常') + '）'
            : 'About.xml 有问题：' + chk.errors[0], !chk.ok);
        };
        rd.readAsText(f, 'utf-8');
      }
      e.target.value = '';
      return;
    }
    if (f) importJSON(f);
    e.target.value = '';
  });
}
