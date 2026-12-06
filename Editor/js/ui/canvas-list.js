/* ==========================================================================
   ui/canvas-list.js
   ========================================================================== */

import { canvasBounds, sortParts } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { imgDim, imgURL } from '../core/texture-cache.js';
import { $, esc, icon } from '../core/utils.js';
import { NHT_BODY_SCOPES, duplicateFullCanvas, normalizeBodyScopes, scopeLabelZh, toggleCanvasDefault } from '../domain/canvas-scope.js';
import { harHairOf } from '../domain/hair.js';
import { baselineDiffs, canvasHealth } from '../domain/validation.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { baseCanvasFor, canvasSig } from '../services/exporter.js';
import { closeModal, modalConfirm, openModal, toast } from './modal-toast.js';
import { applyPanelCollapse, renderAll } from './render-root.js';
import { stagePartFlip } from './stage.js';

/* ==========================================================================
   RENDER: canvas list
   ========================================================================== */
function isCommonGroup(gid) {
  if (!gid) return false;
  const g = (S.ui && Array.isArray(S.ui.cvGroups)) ? S.ui.cvGroups.find(x => x && x.id === gid) : null;
  return !!(g && /^common$/i.test(String(g.name || '').trim()));
}

export function isCommonCanvas(c) {
  if (!c) return false;
  if (c.skel2Src === true) return true;
  return isCommonGroup(c.group);
}

function applyMoveToGroup(c, gid) {
  if (!c) return;
  const wasCommon = isCommonCanvas(c);
  if (gid) c.group = gid; else c.group = null;
  const nowCommon = isCommonCanvas(c);
  if (nowCommon) {
    c.locked = true;
    c.isDefault = false;
  }
  return { wasCommon, nowCommon };
}

export function ensureCanvasGroups() {
  if (!Array.isArray(S.ui.cvGroups) || !S.ui.cvGroups.length) {
    S.ui.cvGroups = [{ id: 'default', name: 'Default' }, { id: 'alien', name: 'Alien race' }];
  }
  const ids = new Set(S.ui.cvGroups.map(g => g.id));
  // undefined = 还没归类过 → 默认体型进 Default，其余进 Alien race
  // null / '' = 用户主动设为“游离”，保留在未分组里
  S.canvases.forEach(c => {
    if (c.group === undefined) c.group = c.kind === 'default' ? 'default' : 'alien';
    if (c.group && !ids.has(c.group)) c.group = null;
  });
}

export function canvasWarnLevel(c) {
  let lv = '';
  const bump = (sev) => {
    if (sev === 'red') lv = 'red';
    else if (sev === 'yellow' && lv !== 'red') lv = 'yellow';
    else if (sev === 'info' && !lv) lv = 'info';
  };
  try {
    baselineDiffs(c).forEach(d => bump(d.sev));
    canvasHealth(c).forEach(it => {
      if (it.ok) return;
      if (it.key === 'tex') bump('red');
      else if (it.key !== 'baseline') bump('yellow');
    });
  } catch (e) { }
  return lv;
}

export function upperFirst(s) {
  s = String(s == null ? '' : s).trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function formKeyword(c) {
  const raw = String((c && (c.form || c.bodytype)) || '').trim();
  if (!raw || raw === '*') return 'Form';
  const raceWords = (((c && c.race && (c.race.label || c.race.defName)) || '') + ' ' + ((c && c.race && c.race.defName) || ''))
    .toLowerCase().replace(/[_-]+/g, ' ').split(/\s+/).filter(Boolean);
  const drop = new Set(['body', 'small', 'medium', 'large', 'huge', 'mintchoco', 'race', 'form', 'naked']);
  const toks = raw.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
    .split(/\s+/).filter(Boolean)
    .filter(t => {
      const l = t.toLowerCase();
      if (drop.has(l)) return false;
      if (raceWords.includes(l)) return false;
      return true;
    });
  let out = toks.slice(-2).join(' ');
  if (!out) out = raw.split(/[_-\s]+/).filter(Boolean).slice(-1)[0] || 'Form';
  out = upperFirst(out);
  return out.length > 28 ? out.slice(0, 28).trim() : out;
}

export function baseTitleOf(c) {
  const raw = String((c && (c.race && (c.race.label || c.race.defName))) || (c && c.title) || 'Canvas');
  return upperFirst(raw.split('·')[0].trim());
}

export function normalizeCanvasNames() {
  let changed = 0;
  const byId = new Map((S.canvases || []).map(x => [x.id, x]));
  (S.canvases || []).forEach(c => {
    if (!c) return;
    // 用户手动改过名的画布（例如把 Milira Form 改名为 Milian），绝不覆盖标题
    if (c.customTitle) return;
    const rawTitle = String(c.title || '').trim();
    const up = upperFirst(rawTitle || c.doll || 'Canvas');
    let title = up;
    // 老数据：标题里带「·」的形态画布，自动挂到同种族的原始画布下
    if (!c.parentId && rawTitle.indexOf('·') >= 0) {
      const raceKey = (c.race && (c.race.defName || c.race.label)) || '';
      const root = (S.canvases || []).find(x => x !== c && x.kind === 'race' && !x.parentId && !String(x.title || '').includes('·') && ((x.race && (x.race.defName || x.race.label)) || '') === raceKey);
      if (root) c.parentId = root.id;
    }
    // 已经改过名的老形态：用「原始画布名 + 空格」前缀再认一次
    if (!c.parentId) {
      const raceKey = (c.race && (c.race.defName || c.race.label)) || '';
      const root = (S.canvases || []).find(x => x !== c && x.kind === 'race' && !x.parentId && ((x.race && (x.race.defName || x.race.label)) || '') === raceKey && rawTitle.toLowerCase().startsWith(String(upperFirst(x.title)).toLowerCase() + ' '));
      if (root) c.parentId = root.id;
    }
    // 仅对带旧版「·」或空标题的形态画布自动生成名称，不再覆盖用户已经改好的独立标题
    if ((c.parentId && !rawTitle) || rawTitle.indexOf('·') >= 0) {
      let base = 'Canvas';
      if (c.parentId && byId.get(c.parentId)) base = baseTitleOf(byId.get(c.parentId));
      else base = baseTitleOf(c);
      title = upperFirst(base + ' ' + formKeyword(c));
    }
    if (title !== c.title) { c.title = title; changed++; }
  });
  return changed;
}

function cvItemHTML(c, childOf) {
  const on = c.id === S.active;
  const kind = c.kind === 'race' ? 'RACE' : c.kind === 'custom' ? 'NEW' : 'MOD';
  const wl = canvasWarnLevel(c);
  const kids = (S.canvases || []).filter(x => x.parentId === c.id);
  const open = !S.ui.linkOpen || S.ui.linkOpen[c.id] !== false;
  const linkRoot = c.parentId || c.id;
  const linkPalette = ['#49dfbc', '#5cc8ff', '#8f9cff', '#c98bff', '#6fe08a', '#ff7ab8', '#63d6d0', '#9be36f'];
  const linkColor = linkPalette[Math.abs(linkRoot.split('').reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)) % linkPalette.length];
  const linked = !!(c.parentId || kids.length);
  const hasMap = !!(Array.isArray(c.bodyAliases) && c.bodyAliases.length);
  const scopes = normalizeBodyScopes(c.bodyScopes);
  const scopeHint = (c.kind === 'race' && scopes.length < NHT_BODY_SCOPES.length)
    ? (scopes.length === 1 ? (' · 仅' + scopeLabelZh(scopes[0])) : (' · ' + scopes.length + '体型'))
    : '';
  return `<div class="cv-wrap${childOf ? ' cv-wrap--child' : ''}">
    <div class="cv${on ? ' is-on' : ''}${c.locked ? ' is-locked' : ''}${kids.length ? ' cv--parent' : ''}" data-act="canvas" data-id="${esc(c.id)}" draggable="true" title="${esc(c.title)}（右键更多操作）">
      ${kids.length ? `<button class="cv__fold${open ? ' is-open' : ''}" style="--lk:${linkColor}" data-act="cv-link-toggle" data-id="${esc(c.id)}" aria-expanded="${open ? 'true' : 'false'}" title="${open ? '收起' : '展开'} ${kids.length} 个关联形态">${icon('chev')}<b>${kids.length}</b></button>` : ''}
      ${wl ? `<span class="cv__warn cv__warn--${wl}" title="有需要检查的项目"></span>` : ''}
      <div class="cv__fig" data-mini="${esc(c.id)}"></div>
      <div class="cv__txt"><b>${c.locked ? '<span class="cv__lock">🔒</span>' : ''}${esc(c.title)}</b><i>${esc(c.doll)} · ${(c.rjw ? c.parts : c.parts.filter(p => p.source !== 'rjw')).length} 部位${c.rjw ? ' · RJW' : ''}${scopeHint}</i></div>
      <div class="cv__tags${(linked || hasMap) ? ' has-marks' : ''}">
        <div class="cv__tagrow">${c.isDefault ? '<span class="cv__tag cv__tag--def" title="此画布已设为当前种族对应体型的默认画布">默认</span>' : ''}<span class="cv__tag">${kind}</span></div>
        ${harHairOf(c) ? '<span class="cv__tag cv__tag--har" title="这个种族用 HAR 附加件头发（bodyAddon）">HAR</span>' : ''}
        ${(!harHairOf(c) && c.race) ? '<span class="cv__tag cv__tag--hairdef" title="这个种族用原版 HairDef 头发">HAIR</span>' : ''}
        ${(linked || hasMap) ? `<div class="cv__marks">${linked ? `<span class="cv__mark cv__mark--link" style="--lk:${linkColor}" title="关联画布">C</span>` : ''}${hasMap ? `<span class="cv__mark cv__mark--map" style="--lk:${linkColor}" title="有形态映射">M</span>` : ''}</div>` : ''}
      </div>
    </div>
    ${kids.length && open ? `<div class="cv-kids">${kids.map(k => cvItemHTML(k, true)).join('')}</div>` : ''}
  </div>`;
}

const TRASH_MAX = 20;

function trashInit() {
  if (!Array.isArray(S.trash)) S.trash = [];
  if (typeof S.ui.trashOpen !== 'boolean') S.ui.trashOpen = true;
}

export function pushTrash(canvas, kind) {
  if (!canvas) return;
  trashInit();
  const t = new Date();
  const hh = String(t.getHours()).padStart(2, '0'), mm = String(t.getMinutes()).padStart(2, '0');
  S.trash.unshift({
    id: 'tr' + Date.now().toString(36),
    kind: kind || '删除',
    time: hh + ':' + mm,
    ts: t.getTime(),
    canvas: JSON.parse(JSON.stringify(canvas)),
  });
  if (S.trash.length > TRASH_MAX) S.trash.length = TRASH_MAX;
}

export function trashRestore(id) {
  if (S.preview) { S.preview = null; document.body.classList.remove('is-preview'); }
  trashInit();
  const idx = S.trash.findIndex(x => x.id === id);
  if (idx < 0) return;
  const item = S.trash[idx];
  const cv = item.canvas;
  const sameId = S.canvases.findIndex(x => x.id === cv.id);
  if (sameId >= 0) {
    // 原位还在（替换）→ 用旧版盖回去
    S.canvases[sameId] = JSON.parse(JSON.stringify(cv));
    S.active = cv.id;
  } else {
    S.canvases.push(JSON.parse(JSON.stringify(cv)));
    S.active = cv.id;
  }
  S.trash.splice(idx, 1);
  S.viewOnly = null;
  renderAll(); persist(); pushHistory();
  toast('已还原画布：' + (cv.title || '') + '（' + item.kind + '）');
}

function trashRow(item) {
  const cv = item.canvas || {};
  const tagCls = item.kind === '替换' ? 'is-replace' : 'is-delete';
  return `<div class="ctr" data-trid="${esc(item.id)}" data-act="trash-preview" title="点击只读预览；右键可还原">
      <div class="cv__fig ctr__fig" data-trm="${esc(item.id)}"></div>
      <div class="ctr__txt"><b>${esc(cv.title || '（无标题）')}</b>
        <i>${esc(cv.doll || '')} · ${(cv.parts || []).length} 部位 · ${esc(item.time)}</i></div>
      <span class="ctr__tag ${tagCls}">${esc(item.kind || '删除')}</span>
      <button class="cvg__x" data-act="trash-del" data-trid="${esc(item.id)}" title="从最近改动中移除">✕</button>
    </div>`;
}

function renderTrash() {
  const panel = document.querySelector('.panel--cvs');
  if (!panel) return;
  let box = document.getElementById('cvTrash');
  if (!box) {
    box = document.createElement('div');
    box.id = 'cvTrash';
    panel.appendChild(box);
  }
  box.innerHTML = '';
  trashInit();
  const wrap = document.createElement('div');
  wrap.className = 'ctrash' + (S.ui.trashOpen ? '' : ' is-shut');
  const rows = S.trash.length ? S.trash.map(trashRow).join('') : '<div class="ctrash__empty">还没有被替换或删除的画布</div>';
  wrap.innerHTML = `<div class="ctrash__h" data-act="trash-toggle">
      <span class="ctrash__chev">${S.ui.trashOpen ? '▾' : '▸'}</span><b>最近改动</b>
      <span class="ctrash__n">${S.trash.length}/${TRASH_MAX}</span>
    </div>
    <div class="ctrash__items">${rows}</div>`;
  box.appendChild(wrap);
  if (!S.ui.trashOpen) return;
  S.trash.forEach(item => {
    const fig = wrap.querySelector(`[data-trm="${CSS.escape(item.id)}"]`);
    if (fig) { try { paintMini(fig, item.canvas); } catch (e) { } }
  });
}

export function renderCanvasList() {
  const box = $('#canvasList');
  ensureCanvasGroups();
  const coll = S.ui.cvCollapsed || (S.ui.cvCollapsed = {});
  const ids = new Set(S.ui.cvGroups.map(g => g.id));
  let html = '';
  S.ui.cvGroups.forEach(g => {
    const items = S.canvases.filter(c => (c.group || '') === g.id && !c.parentId);
    const shut = !!coll[g.id];
    const isCom = /^common$/i.test(String(g.name || '').trim());
    html += `<div class="cvg" data-gid="${esc(g.id)}">
      <div class="cvg__h" data-act="cv-group-toggle" data-gid="${esc(g.id)}" data-drag-group="${esc(g.id)}" draggable="true" title="拖动可调整分类顺序；点击折叠 / 展开${isCom ? '（Common 分类下的画布仅作来源引用，不参与注入模组）' : ''}">
        <span class="cvg__grip" title="拖动排序">⋮⋮</span>
        <span class="cvg__chev">${shut ? '▸' : '▾'}</span><b>${esc(g.name)}</b>${isCom ? '<span class="cvg__tip" style="margin-left:4px;color:#b89a66">来源模板</span>' : ''}
        <span class="cvg__n">${items.length}</span>
        <button class="cvg__x" data-act="cv-group-del" data-gid="${esc(g.id)}" title="删除分组">✕</button>
      </div>
      <div class="cvg__items${shut ? ' is-shut' : ''}" data-drop-group="${esc(g.id)}">${items.map(cvItemHTML).join('')}</div>
    </div>`;
  });
  const loose = S.canvases.filter(c => !c.group && !c.parentId);
  if (loose.length) {
    html += `<div class="cvg cvg--loose">
      <div class="cvg__h"><span class="cvg__chev">·</span><b>未分组</b><span class="cvg__n">${loose.length}</span>
        <span class="cvg__tip">拖到分组标题可归类</span></div>
      <div class="cvg__items" data-drop-group="">${loose.map(cvItemHTML).join('')}</div>
    </div>`;
  }
  html += `<button class="cvgadd" data-act="cv-group-add">＋ 新建分组</button>`;
  box.innerHTML = html;
  try { renderTrash(); } catch (e) { }

  $('#cvsCount').textContent = S.canvases.length;
  S.canvases.forEach(c => {
    const fig = box.querySelector(`[data-mini="${CSS.escape(c.id)}"]`);
    if (fig) paintMini(fig, c);
  });
  // 右键菜单（锁定 / 移动分组 / 删除）
  box.querySelectorAll('.cv').forEach(el => {
    el.addEventListener('contextmenu', ev => { ev.preventDefault(); openCvMenu(ev, el.dataset.id); });
  });
  try { bindCanvasDrag(); } catch (e) { }
  try { applyPanelCollapse(); } catch (e) { }
}

export function cvGroupAdd() {
  const name = (window.prompt('新分组名称：', '新分组') || '').trim();
  if (!name) return;
  const id = 'g' + Date.now().toString(36);
  S.ui.cvGroups.push({ id, name });
  renderCanvasList(); persist(); pushHistory();
  toast('已新建分组：' + name);
}

export function cvGroupDel(gid) {
  const g = (S.ui.cvGroups || []).find(x => x.id === gid);
  if (!g) return;
  const items = S.canvases.filter(c => c.group === gid);
  if (!items.length) {
    S.ui.cvGroups = S.ui.cvGroups.filter(x => x.id !== gid);
    renderCanvasList(); persist(); pushHistory();
    toast('已删除空分组：' + g.name);
    return;
  }
  RT.cvGroupPending = gid;
  openModal(`<div style="width:min(430px,86vw)">
    <div class="modal__head"><span class="idx">GROUP</span><h3>删除分组「${esc(g.name)}」</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0">这个分组里还有 <b>${items.length}</b> 个画布。<br>
      • 选择「是」→ 连同这些画布一起删除（还会再确认一次）<br>
      • 选择「否」→ 只删分组，画布变成「未分组」保留下来</p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn" data-act="cv-group-del-no">否，保留画布</button>
      <button class="btn btn--danger" data-act="cv-group-del-yes">是，一起删除</button>
    </div></div>`);
}

/* ---------- 画布右键菜单 ---------- */
let cvMenuEl = null;

function closeCvMenu() { if (cvMenuEl) { cvMenuEl.remove(); cvMenuEl = null; } }

/* 默认体型画布恢复成 NHT 自带坐标：用最新的 bodytype 定义重建，保留 id / 标题 / 分组 */
function resetCanvasToBase(id) {
  const cv = S.canvases.find(x => x.id === id);
  if (!cv || cv.kind !== 'default') return;
  const fresh = baseCanvasFor(cv);
  if (!fresh) { toast('找不到这个体型的原始定义', true); return; }
  fresh.id = cv.id;
  fresh.title = cv.title;
  fresh.group = cv.group;
  fresh.locked = cv.locked;
  fresh.savedSig = canvasSig(fresh);
  const idx = S.canvases.indexOf(cv);
  S.canvases[idx] = fresh;
  if (S.active === cv.id) S.sel = null;
  renderAll(); persist(); pushHistory();
  toast('已恢复「' + (cv.title || '') + '」为 NHT 原始坐标（这张画布不会再导出补丁）');
}

let cvComboLeader = null;

function cvComboModal(leader) {
  if (!leader) return;
  cvComboLeader = leader.id;
  const candidates = (S.canvases || []).filter(x => x !== leader);
  const isAncestor = (maybeAncestor, node) => {
    let p = node && node.parentId;
    while (p) {
      if (p === maybeAncestor.id) return true;
      const n = (S.canvases || []).find(y => y.id === p);
      p = n && n.parentId;
    }
    return false;
  };
  openModal(`<div style="width:min(560px,94vw)">
    <div class="modal__head"><span class="idx">GROUP</span><h3>选择卡片成组合</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 8px">组长：<b>${esc(leader.title)}</b>（组长始终显示，不会被折叠）</p>
      <div class="cvcombo">
        ${candidates.map(x => {
          const blocked = isAncestor(x, leader);
          return `<label class="cvcombo__row${blocked ? ' is-off' : ''}"><input type="checkbox" data-combo="${esc(x.id)}" ${x.parentId === leader.id ? 'checked' : ''} ${blocked ? 'disabled' : ''}><b>${esc(x.title)}</b><span>${esc(x.doll)}</span>${blocked ? '<em>不能选为组员</em>' : ''}</label>`;
        }).join('') || '<p class="mini-note">没有其它画布</p>'}
      </div>
      <p class="mini-note" style="margin:8px 0 0">选中的卡片会成为组长的组员，默认折叠在组长下面。</p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="cv-combo-do">组合</button>
    </div></div>`);
}

export function cvComboDo() {
  const leader = (S.canvases || []).find(x => x.id === cvComboLeader);
  if (!leader) return;
  const ids = [...document.querySelectorAll('input[data-combo]:checked')].map(x => x.dataset.combo);
  leader.parentId = null;
  // 取消勾选的原组员：从组长下移出
  (S.canvases || []).forEach(c => {
    if (c && c.parentId === leader.id && !ids.includes(c.id)) c.parentId = null;
  });
  let n = 0;
  ids.forEach(id => {
    if (id === leader.id) return;
    const c = (S.canvases || []).find(x => x.id === id);
    if (!c) return;
    c.parentId = leader.id;
    n++;
  });
  if (!S.ui.linkOpen) S.ui.linkOpen = {};
  S.ui.linkOpen[leader.id] = false;   // 组员默认折叠
  try { closeModal(); } catch (e) { }
  renderAll();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  toast('已组合：' + leader.title + ' + ' + n + ' 个组员');
}

function openCvMenu(ev, id) {
  const c = S.canvases.find(x => x.id === id);
  if (!c) return;
  closeCvMenu();
  const groups = S.ui.cvGroups || [];
  const menu = document.createElement('div');
  menu.className = 'cvmenu';
  menu.innerHTML = `
    <button class="cvmenu__i" data-cvm="dup"><span class="cvmenu__ico">❐</span>复制画布</button>
    <button class="cvmenu__i${c.isDefault ? ' is-on' : ''}" data-cvm="default"><span class="cvmenu__ico">★</span>${c.isDefault ? '取消默认画布' : '设为默认画布'}</button>
    <button class="cvmenu__i${c.locked ? ' is-on' : ''}" data-cvm="lock"><span class="cvmenu__ico">${c.locked ? '🔒' : '🔓'}</span>${c.locked ? '解除锁定' : '锁定画布'}</button>
    <button class="cvmenu__i" data-cvm="combo">▣ 选择卡片成组合…</button>
    <div class="cvmenu__sep"></div>
    <div class="cvmenu__lbl">移动到分组</div>
    ${groups.map(g => `<button class="cvmenu__i${c.group === g.id ? ' is-on' : ''}" data-cvm="move" data-gid="${esc(g.id)}">${c.group === g.id ? '✓ ' : ''}${esc(g.name)}</button>`).join('')}
    ${c.group ? '<button class="cvmenu__i" data-cvm="move" data-gid="">移出分组（游离）</button>' : ''}
    <div class="cvmenu__sep"></div>
    ${c.kind === 'default' ? `<button class="cvmenu__i" data-cvm="reset-base" data-id="${esc(c.id)}" title="把这张画布恢复成 Nice Health Tab 自带的坐标（恢复后不会导出补丁）">↺ 恢复 NHT 原始坐标</button>` : `<button class="cvmenu__i cvmenu__i--danger" data-cvm="del">删除画布</button>`}
  `;
  document.body.appendChild(menu);
  const w = menu.offsetWidth, h = menu.offsetHeight;
  let x = ev.clientX, y = ev.clientY;
  if (x + w > innerWidth - 8) x = innerWidth - w - 8;
  if (y + h > innerHeight - 8) y = innerHeight - h - 8;
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-cvm]');
    if (!b) return;
    e.stopPropagation();
    const act = b.dataset.cvm;
    if (act === 'reset-base') {
      const id = b.dataset.id || c.id;
      resetCanvasToBase(id);
      closeCvMenu();
      return;
    }
    if (act === 'dup') {
      closeCvMenu();
      duplicateFullCanvas(c);
      return;
    }
    if (act === 'default') {
      closeCvMenu();
      toggleCanvasDefault(c);
      return;
    }
    if (act === 'lock') {
      if (c.locked) { c.locked = false; toast('已解除锁定'); }
      else { c.locked = true; toast('已锁定画布'); }
      closeCvMenu(); renderAll(); persist(); pushHistory();
    } else if (act === 'combo') {
      closeCvMenu();
      cvComboModal(c);
    } else if (act === 'move') {
      const gid = b.dataset.gid || '';
      const mv = applyMoveToGroup(c, gid);
      closeCvMenu(); renderAll(); persist(); pushHistory();
      try { saveAllCanvasFiles(true); } catch (e) { }
      const g = (S.ui.cvGroups || []).find(x => x.id === gid);
      if (mv && mv.nowCommon) toast(`已移入「${g ? g.name : 'Common'}」：仅用于来源引用，不参与注入模组并已锁定`);
      else toast(g ? `已移动到「${g.name}」` : '已移出分组');
    } else if (act === 'del') {
      closeCvMenu();
      if (c.locked) { toast('画布已锁定，先解锁再删除', true); return; }
      modalConfirm('删除画布', `确认删除「${c.title}」？该画布上的 ${c.parts.length} 个部位会一起移除（可撤销）。`, 'del-canvas-ok', c.id);
    }
  });
  cvMenuEl = menu;
}

/* 画布列表 & 分类栏拖动排序 */
let cvDragId = null;

let cvGroupDragId = null;

function bindCanvasDrag() {
  const box = document.getElementById('canvasList');
  if (!box) return;
  box.querySelectorAll('img').forEach(i => { i.draggable = false; });

  const clearGroupMarks = () => {
    box.querySelectorAll('.cvg').forEach(x => x.classList.remove('is-gdragging', 'is-gover-top', 'is-gover-bot'));
    box.querySelectorAll('.cvg__h').forEach(x => x.classList.remove('is-drop'));
  };

  // 1) 分类栏自由拖动排序（+ 拖画布卡片到折叠的分类标题也能直接移入该分类）
  box.querySelectorAll('.cvg[data-gid]').forEach(grpEl => {
    const gid = grpEl.dataset.gid;
    const head = grpEl.querySelector('.cvg__h[data-drag-group]');
    if (head) {
      head.addEventListener('dragstart', ev => {
        if (ev.target.closest('.cvg__x')) { ev.preventDefault(); return; }
        cvGroupDragId = gid;
        cvDragId = null;
        grpEl.classList.add('is-gdragging');
        try { ev.dataTransfer.setData('text/plain', 'grp:' + gid); ev.dataTransfer.effectAllowed = 'move'; } catch (e) { }
      });
      head.addEventListener('dragend', () => {
        cvGroupDragId = null;
        clearGroupMarks();
      });
    }
    grpEl.addEventListener('dragover', ev => {
      if (cvGroupDragId) {
        if (cvGroupDragId === gid) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        const r = grpEl.getBoundingClientRect();
        const before = (ev.clientY - r.top) < r.height * 0.5;
        grpEl.classList.toggle('is-gover-top', before);
        grpEl.classList.toggle('is-gover-bot', !before);
        return;
      }
      if (cvDragId && head && (ev.target === head || head.contains(ev.target))) {
        ev.preventDefault();
        head.classList.add('is-drop');
      }
    });
    grpEl.addEventListener('dragleave', ev => {
      if (!grpEl.contains(ev.relatedTarget)) {
        grpEl.classList.remove('is-gover-top', 'is-gover-bot');
        if (head) head.classList.remove('is-drop');
      }
    });
    grpEl.addEventListener('drop', ev => {
      if (cvGroupDragId) {
        ev.preventDefault();
        ev.stopPropagation();
        const fromGid = cvGroupDragId;
        cvGroupDragId = null;
        const r = grpEl.getBoundingClientRect();
        const before = (ev.clientY - r.top) < r.height * 0.5;
        clearGroupMarks();
        if (!fromGid || fromGid === gid) return;
        const arr = S.ui.cvGroups || [];
        const fi = arr.findIndex(g => g && g.id === fromGid);
        if (fi < 0) return;
        const [movedG] = arr.splice(fi, 1);
        let ti = arr.findIndex(g => g && g.id === gid);
        if (ti < 0) arr.push(movedG);
        else arr.splice(before ? ti : ti + 1, 0, movedG);
        renderCanvasList(); persist(); pushHistory();
        toast(`已调整分类顺序：${movedG.name}`);
        return;
      }
      if (cvDragId && head && (ev.target === head || head.contains(ev.target))) {
        ev.preventDefault();
        ev.stopPropagation();
        head.classList.remove('is-drop');
        const from = cvDragId;
        const moved = S.canvases.find(c => c.id === from);
        if (!moved) return;
        const mv = applyMoveToGroup(moved, gid);
        renderAll(); persist(); pushHistory();
        try { saveAllCanvasFiles(true); } catch (e) { }
        const g = (S.ui.cvGroups || []).find(x => x.id === gid);
        if (mv && mv.nowCommon) toast(`已移入「${g ? g.name : 'Common'}」：仅用于来源引用，不参与注入模组并已锁定`);
        else toast(g ? `已移动到「${g.name}」` : '已移出分组');
      }
    });
  });

  // 2) 画布卡片拖动到分组容器
  box.querySelectorAll('[data-drop-group]').forEach(zone => {
    zone.addEventListener('dragover', ev => {
      if (!cvDragId) return;
      ev.preventDefault(); zone.classList.add('is-drop');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-drop'));
    zone.addEventListener('drop', ev => {
      if (!cvDragId) return;
      ev.preventDefault(); zone.classList.remove('is-drop');
      const from = cvDragId; if (!from) return;
      const moved = S.canvases.find(c => c.id === from); if (!moved) return;
      const gid = zone.dataset.dropGroup || '';
      const mv = applyMoveToGroup(moved, gid);
      renderAll(); persist(); pushHistory();
      try { saveAllCanvasFiles(true); } catch (e) { }
      const g = (S.ui.cvGroups || []).find(x => x.id === gid);
      if (mv && mv.nowCommon) toast(`已移入「${g ? g.name : 'Common'}」：仅用于来源引用，不参与注入模组并已锁定`);
      else toast(g ? `已移动到「${g.name}」` : '已移出分组');
    });
  });

  // 3) 画布卡片排序 / 跨分组移动
  box.querySelectorAll('.cv').forEach(el => {
    el.draggable = true;
    el.addEventListener('dragstart', ev => {
      ev.stopPropagation();
      cvDragId = el.dataset.id;
      cvGroupDragId = null;
      try { window.getSelection().removeAllRanges(); } catch (e) { }
      el.classList.add('is-dragging');
      try { ev.dataTransfer.setData('text/plain', cvDragId); ev.dataTransfer.effectAllowed = 'move'; } catch (e) { }
    });
    el.addEventListener('dragend', () => {
      cvDragId = null;
      box.querySelectorAll('.cv').forEach(x => x.classList.remove('is-dragging', 'is-over'));
      clearGroupMarks();
    });
    el.addEventListener('dragover', ev => {
      if (!cvDragId || el.dataset.id === cvDragId) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      el.classList.add('is-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('is-over'));
    el.addEventListener('drop', ev => {
      if (!cvDragId) return;
      ev.preventDefault();
      ev.stopPropagation();
      el.classList.remove('is-over');
      const from = cvDragId, to = el.dataset.id;
      if (!from || !to || from === to) return;
      const i = S.canvases.findIndex(c => c.id === from);
      const j = S.canvases.findIndex(c => c.id === to);
      if (i < 0 || j < 0) return;
      const [moved] = S.canvases.splice(i, 1);
      const tgt = S.canvases[Math.min(j, S.canvases.length - 1)];
      const wantGroup = tgt ? tgt.group : '';
      const mv = applyMoveToGroup(moved, wantGroup || '');
      S.canvases.splice(j, 0, moved);      // 放到目标位置
      renderAll();
      persist(); pushHistory();
      try { saveAllCanvasFiles(true); } catch (e) { }
      if (mv && mv.nowCommon && !mv.wasCommon) toast(`已移入「Common」：仅用于来源引用，不参与注入模组并已锁定`);
      else toast(`已调整画布顺序：${moved.title}`);
    });
  });
}

export function paintMini(box, c) {
  const W = box.clientWidth || 40, H = box.clientHeight || 52;
  const mini = document.createElement('div');
  mini.className = 'mini';
  if (!c.parts.length) {
    const d = document.createElement('div');
    d.style.cssText = 'transform:translate(-50%,-50%);width:14px;height:14px;color:#39423f';
    d.innerHTML = icon('plus');
    mini.appendChild(d);
    box.appendChild(mini);
    return;
  }
  const b = canvasBounds(c);
  const k = Math.min((W - 8) / b.w, (H - 8) / b.h);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  sortParts(c.parts.filter(p => p.vis !== false && p.img)).forEach(p => {
    const [w, h] = imgDim(p.img);
    const d = document.createElement('div');
    d.style.width = Math.max(0.5, w * p.sx * k) + 'px';
    d.style.height = Math.max(0.5, h * p.sy * k) + 'px';
    d.style.transform = `translate(-50%,-50%) translate(${(p.x - cx) * k}px,${(p.y - cy) * k}px) rotate(${p.rot || 0}deg)`;
    const im = document.createElement('img');
    im.src = imgURL(p.img);
    im.style.transform = stagePartFlip(p) ? 'scaleX(-1)' : '';
    d.appendChild(im);
    if (p.state === 'missing') d.style.opacity = '.35';
    mini.appendChild(d);
  });
  box.appendChild(mini);
}

export function bindCanvasListEvents() {
  document.addEventListener('click', () => closeCvMenu());

  document.addEventListener('contextmenu', e => { if (!e.target.closest('.cv')) closeCvMenu(); });
}
