/* ==========================================================================
   domain/canvas-scope.js
   ========================================================================== */

import { persist, pushHistory } from '../core/history.js';
import { RT, S, uid } from '../core/state.js';
import { $, esc, icon, round } from '../core/utils.js';
import { activeCanvas } from './model.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { baseTitleOf, formKeyword, isCommonCanvas, renderCanvasList, upperFirst } from '../ui/canvas-list.js';
import { renderInspector } from '../ui/inspector.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

/* ==========================================================================
   适用体型（Male / Female / Fat / Hulk / Kid）、默认画布开关、完整复制画布 & 轮廓变换
   ========================================================================== */
export const NHT_BODY_SCOPES = ['Male', 'Female', 'Fat', 'Hulk', 'Kid'];

const NHT_BODY_SCOPE_ZH = { Male: '男', Female: '女', Fat: '胖', Hulk: '壮', Kid: '童' };

export function scopeLabelZh(k) { return NHT_BODY_SCOPE_ZH[k] || k; }

export function normalizeBodyScopes(arr) {
  if (!Array.isArray(arr) || !arr.length) return NHT_BODY_SCOPES.slice();
  const set = new Set();
  arr.forEach(v => {
    const s = String(v || '').trim().toLowerCase();
    const hit = NHT_BODY_SCOPES.find(k => k.toLowerCase() === s);
    if (hit) set.add(hit);
  });
  return set.size ? NHT_BODY_SCOPES.filter(k => set.has(k)) : NHT_BODY_SCOPES.slice();
}

export function outlineTransformOf(c) {
  const ot = (c && c.outlineTransform && typeof c.outlineTransform === 'object') ? c.outlineTransform : null;
  return {
    x: (ot && Number.isFinite(Number(ot.x))) ? Number(ot.x) : 0,
    y: (ot && Number.isFinite(Number(ot.y))) ? Number(ot.y) : 0,
    sx: (ot && Number.isFinite(Number(ot.sx)) && Number(ot.sx) > 0.01) ? Number(ot.sx) : 1,
    sy: (ot && Number.isFinite(Number(ot.sy)) && Number(ot.sy) > 0.01) ? Number(ot.sy) : 1,
  };
}

export function canvasRaceKey(c) {
  if (!c) return '';
  return String((c.race && (c.race.defName || c.race.name)) || (c.xenotype && c.xenotype !== '*' ? c.xenotype : '') || '').trim();
}

/* 与游戏侧 Dolls.AutoPickFor 完全一致的解析规则：
   给定同一批同种族画布，计算 Male / Female / Fat / Hulk / Kid 各自自动生效的画布。
   规则：
   1) 只考虑勾选了该体型的画布；
   2) 设为默认画布（isDefault=true）优先（+500）；
   3) 适用体型越专一越优先（仅 Kid 1 项 > 4 项 > 全部 5 项，确保专门的 Kid 画布自动接管未覆盖的 Kid 体型）。 */
export function resolveRaceScopeWinners(raceKey, list) {
  const res = {};
  const rk = String(raceKey || '').trim().toLowerCase();
  const peers = (list || S.canvases || []).filter(cv => cv && !isCommonCanvas(cv) && cv.kind === 'race' && canvasRaceKey(cv).toLowerCase() === rk);
  NHT_BODY_SCOPES.forEach(scope => {
    let best = null, bestScore = -1;
    peers.forEach(cv => {
      const sc = normalizeBodyScopes(cv.bodyScopes);
      if (!sc.includes(scope)) return;
      let score = (cv.isDefault ? 500 : 0) + (6 - Math.min(sc.length, 5)) * 20;
      if (score > bestScore) { bestScore = score; best = cv; }
    });
    res[scope] = best;
  });
  return res;
}

export function toggleCanvasDefault(c) {
  if (!c) return;
  const next = !c.isDefault;
  c.isDefault = next;
  const cleared = [];
  if (next && c.kind === 'race') {
    const rk = canvasRaceKey(c).toLowerCase();
    const myScopes = normalizeBodyScopes(c.bodyScopes);
    if (rk) {
      // 同种族若存在另一张「默认画布」，且其适用体型已被当前画布完全覆盖（如两张都是全5体型或同样4体型），自动取消旧默认，避免冲突；
      // 若另一张负责不重叠体型（如 Ratkin Kid 仅负责 Kid），则保留其默认状态互不冲突。
      (S.canvases || []).forEach(other => {
        if (!other || other === c || !other.isDefault || other.kind !== 'race') return;
        if (canvasRaceKey(other).toLowerCase() !== rk) return;
        const oScopes = normalizeBodyScopes(other.bodyScopes);
        if (oScopes.every(s => myScopes.includes(s))) {
          other.isDefault = false;
          cleared.push(other.title || other.doll || other.id);
        }
      });
    }
  }
  renderCanvasList(); renderInspector(); pushHistory(); persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  if (next) {
    toast(`已将「${c.title}」设为默认画布` + (cleared.length ? `（已自动取消同范围默认：${cleared.join('、')}）` : ''));
  } else {
    toast(`已取消「${c.title}」的默认画布标记`);
  }
}

export function duplicateFullCanvas(c) {
  if (!c) return null;
  const nc = JSON.parse(JSON.stringify(c));
  nc.id = (c.kind === 'race' ? 'race-' : 'c') + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  // 完整复制时为所有部位生成全新 uid，避免跨画布 uid 引用冲突（并同步更新 colorVariants / tplApplied 中的 uid 键）
  const uidMap = new Map();
  const remapParts = (arr) => (arr || []).forEach(p => {
    if (!p) return;
    const oldUid = p.uid;
    const nu = uid();
    if (oldUid) uidMap.set(oldUid, nu);
    p.uid = nu;
  });
  remapParts(nc.parts);
  remapParts(nc.detached);
  if (Array.isArray(nc.colorVariants)) {
    nc.colorVariants.forEach(v => {
      if (!v) return;
      ['parts', 'extraParts'].forEach(field => {
        if (!v[field] || typeof v[field] !== 'object') return;
        const nextObj = {};
        Object.keys(v[field]).forEach(k => {
          nextObj[uidMap.get(k) || k] = v[field][k];
        });
        v[field] = nextObj;
      });
    });
  }
  // 自动生成唯一画布名与唯一 Doll defName（保留同一 race.defName 与 xenotype）
  const baseTitle = String(c.title || c.doll || 'Canvas').replace(/\s+\d+$/, '').trim() || 'Canvas';
  let tn = 2;
  let nextTitle = baseTitle + ' ' + tn;
  while ((S.canvases || []).some(x => x && String(x.title || '').toLowerCase() === nextTitle.toLowerCase())) {
    tn++; nextTitle = baseTitle + ' ' + tn;
  }
  const baseDoll = String(c.doll || 'Doll').replace(/_\d+$/, '').trim() || 'Doll';
  let dn = 2;
  let nextDoll = baseDoll + '_' + dn;
  while ((S.canvases || []).some(x => x && String(x.doll || '').toLowerCase() === nextDoll.toLowerCase())) {
    dn++; nextDoll = baseDoll + '_' + dn;
  }
  nc.title = nextTitle;
  nc.doll = nextDoll;
  nc.parentId = null;
  nc.locked = false;
  nc.isDefault = false;
  nc.skel2Src = false;
  nc.bodyScopes = normalizeBodyScopes(nc.bodyScopes);
  nc.outlineTransform = outlineTransformOf(nc);
  nc._patchOn = undefined;
  nc.savedSig = undefined;
  nc.sigVer = undefined;
  // 插在原画布后面，方便对照
  const idx = (S.canvases || []).indexOf(c);
  if (idx >= 0) S.canvases.splice(idx + 1, 0, nc);
  else S.canvases.push(nc);
  S.active = nc.id;
  S.sel = null;
  renderAll(); fitView(); pushHistory(); persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  toast(`已完整复制画布：「${nc.title}」（Doll: ${nc.doll}）`);
  return nc;
}

export function rjwCounts(c) {
  const list = c.parts.filter(p => p.source === 'rjw');
  if (!list.length) return '当前画布没有 RJW 部位';
  const shown = list.filter(p => p.vis).length;
  const organs = list.filter(p => p.kind === 'organ').length;
  return `${list.length} 个标记 · ${shown} 可见 · ${organs} 个器官层`;
}

function applyCanvasBodyDef(c, defName) {
  if (!c || !c.race) return;
  const defs = Array.isArray(c.race.bodyDefs) ? c.race.bodyDefs : [];
  const bd = defs.find(d => d && d.defName === defName);
  if (!bd) { toast('没有这张部位表：' + defName, true); return; }
  const oldByIndex = new Map((c.race.bodyParts || []).map(p => [Number(p.i), String(p.def || '')]));
  c.race.bodyDef = defName;
  c.race.bodyParts = (bd.parts || []).map(p => ({ i: Number(p.i), def: String(p.def || ''), label: String(p.label || p.def || ''), src: c.race.modName || '模组' })).sort((a, b) => a.i - b.i);
  const newIndex = new Map();
  c.race.bodyParts.forEach(p => { const k = String(p.def || '').toLowerCase(); if (!newIndex.has(k)) newIndex.set(k, Number(p.i)); });
  let moved = 0, lost = 0;
  (c.parts || []).forEach(p => {
    const od = oldByIndex.get(Number(p.bid));
    if (od === undefined) return;
    const ni = newIndex.get(String(od).toLowerCase());
    if (ni === undefined) { lost++; return; }
    if (ni !== Number(p.bid)) { p.bid = ni; moved++; }
  });
  try { persist(); } catch (e) { }
  try { renderAll(); } catch (e) { }
  toast('部位表已切到 ' + defName + '（' + c.race.bodyParts.length + ' 项）' + (moved ? '，按名称同步 ' + moved + ' 个部位编号' : '') + (lost ? '，' + lost + ' 个部位在新表里找不到' : ''));
}

const VANILLA_BODY_TYPES = ['Male', 'Female', 'Thin', 'Fat', 'Hulk', 'Child', 'Baby'];

export function canvasAliasModal() {
  const c = activeCanvas();
  if (!c) return;
  // t69: Epona 这类种族的 ThingDef 不带 <bodyTypeDefs>，race.bodyTypes 为空 => 下拉无候选。
  // 回退顺序：种族形态表 -> 同种族其它画布已用形态 -> 原版 BodyTypeDef。
  let forms = Array.isArray(c.race && c.race.bodyTypes) ? c.race.bodyTypes.slice() : [];
  if (!forms.length) {
    const base = String((c.race && (c.race.defName || c.race.name)) || '');
    forms = (S.canvases || [])
      .filter(x => x !== c && x.kind === 'race' && x.bodytype && x.bodytype !== '*'
        && String((x.race && (x.race.defName || x.race.name)) || '') === base)
      .map(x => ({ defName: x.bodytype, label: x.bodytype, referenced: true }));
  }
  // t71：只允许模组自带的形态（不再回退原版 7 种体型）
  const used = new Set([c.bodytype, ...(c.bodyAliases || [])].filter(Boolean));
  const avail = forms.filter(f => f.defName && !used.has(f.defName));
  openModal(`<div style="width:min(520px,94vw)">
    <div class="modal__head"><span class="idx">MAP</span><h3>添加形态映射</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 6px">选择要复用「${esc(c.form || c.bodytype || c.title)}」画布的附加形态。</p>
      ${(!c.bodytype || c.bodytype === '*') ? '<p class="mini-note" style="color:#e2a13c;margin:0 0 6px">当前画布的「形态 BodyType」是通配 *，导出时不会写 BodyAliasDef；先把画布绑定到具体形态（如 Thin），映射才会生效。</p>' : ''}
      <div class="field"><label>检测到的形态</label><div class="ctl"><select class="inp" id="aliasPick">
        ${avail.map(f => `<option value="${esc(f.defName)}">${esc(f.label || f.defName)}${f.referenced ? '（引用，未找到定义）' : ''}</option>`).join('') || '<option value="">没有可选项</option>'}
      </select></div></div>
      <div class="field"><label>或手动输入</label><div class="ctl"><input class="inp" id="aliasManual" placeholder="BodyTypeDef defName"></div></div>
      <p class="mini-note" id="aliasErr" style="color:#e2483c;margin:4px 0 0"></p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="canvas-alias-do">添加</button>
    </div></div>`);
}

export function canvasAliasDo() {
  const c = activeCanvas();
  if (!c) return;
  const sel = document.getElementById('aliasPick');
  const man = document.getElementById('aliasManual');
  const body = (man && man.value.trim()) || (sel && sel.value) || '';
  const err = document.getElementById('aliasErr');
  if (!body) { if (err) err.textContent = '没有可添加的形态'; return; }
  if (body === c.bodytype) { if (err) err.textContent = '不能映射到当前形态本身'; return; }
  if (!Array.isArray(c.bodyAliases)) c.bodyAliases = [];
  if (c.bodyAliases.includes(body)) { if (err) err.textContent = '已经添加过'; return; }
  c.bodyAliases.push(body);
  try { closeModal(); } catch (e) { }
  renderAll();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  toast('已添加映射：' + body + ' → ' + (c.bodytype || '*'));
}

function samePkgRaceCandidates(c) {
  const ownRace = String((c.race && (c.race.defName || c.race.name)) || '');
  const pkg = String((c.race && c.race.packageId) || '');
  const list = [];
  const seen = new Set([ownRace]);
  const recorded = (pkg && S.project.modRaces && S.project.modRaces[pkg]) || [];
  recorded.forEach(r => {
    if (r && r.defName && !seen.has(r.defName)) { seen.add(r.defName); list.push({ race: r.defName, label: r.label || r.defName }); }
  });
  (S.canvases || []).forEach(x => {
    if (x === c || x.kind !== 'race') return;
    if (String((x.race && x.race.packageId) || '') !== pkg) return;
    const rn = String((x.race && (x.race.defName || x.race.name)) || '');
    if (rn && !seen.has(rn)) { seen.add(rn); list.push({ race: rn, label: rn }); }
  });
  return { pkg: pkg, list: list };
}

export function canvasRaceAliasModal() {
  const c = activeCanvas();
  if (!c) return;
  const cand = samePkgRaceCandidates(c);
  const mapped = Array.isArray(c.raceAliases) ? c.raceAliases : [];
  openModal(`<div style="width:min(520px,94vw)">
    <div class="modal__head"><span class="idx">RACE</span><h3>种族映射 · 复用本画布</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 6px">把本画布的娃娃与贴图共享给同一模组里的其它种族（ThingDef），导出为 <b>RaceAliasDef</b>。</p>
      ${mapped.length ? `<div class="field"><label>已映射的种族</label><div class="ctl" style="display:flex;gap:6px;flex-wrap:wrap">${mapped.map(r => `<span class="pill" style="display:inline-flex;align-items:center;gap:4px;background:#3a2a10;border:1px solid #e2a13c;color:#e2a13c">${esc(r)}<button class="iconbtn" data-act="canvas-racealias-del" data-race="${esc(r)}" style="width:16px;height:16px">×</button></span>`).join('')}</div></div>` : ''}
      <div class="field"><label>映射到本模组的其他种族（ThingDef，可加多个）</label><div class="ctl"><select class="inp" id="aliasRacePick">
        ${cand.list.map(x => `<option value="${esc(x.race)}">${esc(x.race)} · ${esc(x.label || '')}</option>`).join('') || '<option value="">没有可选的同模组种族</option>'}
      </select></div></div>
      <div class="ctl" style="margin-top:6px"><button class="btn" data-act="canvas-racealias-import">从模组文件夹导入种族…</button></div>
      <p class="mini-note" style="margin:4px 0 0">${cand.pkg ? `仅限同模组（${esc(cand.pkg)}）的种族；` : ''}若下拉为空，点上面按钮导入该种族模组的文件夹。</p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="canvas-racealias-do">添加种族映射</button>
    </div></div>`);
}

export function canvasRaceAliasDo() {
  const c = activeCanvas();
  if (!c) return;
  const sel = document.getElementById('aliasRacePick');
  const from = sel && sel.value ? String(sel.value).trim() : '';
  if (!from) { toast('没有可选的同模组种族'); return; }
  if (!Array.isArray(c.raceAliases)) c.raceAliases = [];
  if (c.raceAliases.includes(from)) { toast('已经添加过'); return; }
  c.raceAliases.push(from);
  renderAll();
  try { canvasRaceAliasModal(); } catch (e) { }
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  toast('已添加种族映射：' + from + ' → ' + (c.doll || ''));
}

export function canvasFormDupModal() {
  const c = activeCanvas();
  if (!c) return;
  const race = c.race || {};
  const base = race.defName || race.name || c.doll || '';
  const sibs = (S.canvases || []).filter(x => x !== c && x.kind === 'race' && x.race && (x.race.defName || x.race.name) === base);
  const used = new Set([c.bodytype, ...sibs.map(x => x.bodytype)].filter(x => x && x !== '*'));
  const cached = Array.isArray(race.bodyTypes) ? race.bodyTypes : [];
  const avail = cached.filter(bt => !used.has(bt.defName));
  const extra = [...new Set(sibs.map(x => x.bodytype).filter(x => x && x !== '*'))].filter(x => !cached.some(bt => bt.defName === x));

  const picker = avail.length
    ? `<div class="field"><label>检测到的形态</label><div class="ctl"><select class="inp" id="formPick">${avail.map((bt, i) => `<option value="${i}">${esc(bt.label || bt.defName)}（${esc(bt.defName)}）</option>`).join('')}<option value="manual">手动输入…</option></select></div></div>`
    : '';

  openModal(`<div style="width:min(540px,94vw)">
    <div class="modal__head"><span class="idx">FORM</span><h3>复制为另一形态</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      ${picker}
      <div class="field"><label>形态名</label><div class="ctl"><input class="inp" id="formName" placeholder="如 Slime / Humanlike"></div></div>
      <div class="field"><label>形态 BodyType</label><div class="ctl"><input class="inp" id="formBody" list="formBodyList" placeholder="BodyTypeDef defName"><datalist id="formBodyList">${[...cached.map(x => x.defName), ...extra].map(x => `<option value="${esc(x)}">`).join('')}</datalist></div></div>
      <div class="field"><label>新 Doll 名</label><div class="ctl"><input class="inp" id="formDoll"></div></div>
      <p class="mini-note" style="margin:6px 0 0">${cached.length ? `已从种族数据读取 <b>${cached.length}</b> 个形态。` : '没有检测到形态列表，可手动输入，或参考同种族已用 BodyType。'} NHT 会按小人的 <code>bodyType</code> 自动选择对应 Doll。</p>
      <p class="mini-note" id="formErr" style="color:#e2483c;margin:4px 0 0"></p>
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="canvas-form-do">复制</button>
    </div></div>`);

  const autoDoll = (formName, body) => {
    const stem = String(c.doll || race.defName || 'doll');
    const tag = String(formName || body || 'form').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'form';
    let id = stem + '_' + tag;
    let n = 2;
    while ((S.canvases || []).some(x => x !== c && x.doll === id)) id = stem + '_' + tag + '_' + (n++);
    return id;
  };
  const fill = (bt) => {
    if (!bt) return;
    const nm = bt.label || bt.defName;
    const nameEl = document.getElementById('formName');
    const bodyEl = document.getElementById('formBody');
    const dollEl = document.getElementById('formDoll');
    if (nameEl) nameEl.value = nm;
    if (bodyEl) bodyEl.value = bt.defName;
    if (dollEl) dollEl.value = autoDoll(nm, bt.defName);
  };
  const sel = document.getElementById('formPick');
  if (sel) {
    sel.onchange = () => {
      if (sel.value === 'manual') return;
      fill(avail[Number(sel.value)]);
    };
    if (avail.length) fill(avail[0]);
  } else {
    const dollEl = document.getElementById('formDoll');
    if (dollEl) dollEl.value = autoDoll('form', '');
  }
}

export function canvasFormDupDo() {
  const c = activeCanvas();
  if (!c) return;
  const name = ($('#formName') || {}).value ? $('#formName').value.trim() : '';
  const body = ($('#formBody') || {}).value ? $('#formBody').value.trim() : '';
  const doll = ($('#formDoll') || {}).value ? $('#formDoll').value.trim() : '';
  const err = $('#formErr');
  if (!name) { if (err) err.textContent = '形态名不能为空'; return; }
  if (!body) { if (err) err.textContent = 'BodyType 不能为空'; return; }
  if (!doll) { if (err) err.textContent = 'Doll 名不能为空'; return; }
  if ((S.canvases || []).some(x => x !== c && x.doll === doll)) { if (err) err.textContent = 'Doll 名已存在：' + doll; return; }
  const nc = JSON.parse(JSON.stringify(c));
  nc.id = 'c' + Date.now().toString(36);
  const rootId = c.parentId || c.id;
  nc.parentId = rootId;
  const rootC = c.parentId ? ((S.canvases || []).find(x => x.id === c.parentId) || c) : c;
  nc.title = upperFirst(baseTitleOf(rootC) + ' ' + formKeyword({ form: name, bodytype: body, race: c.race }));
  nc.doll = doll;
  nc.form = name;
  nc.bodytype = body;
  nc.bodyAliases = [];   // 映射属于原形态，不复制给新形态
  nc.locked = false;
  nc.harBubbleOpen = false;
  nc._patchOn = undefined;
  nc.savedSig = undefined;
  nc.sigVer = undefined;
  S.canvases.push(nc);
  if (!S.ui.linkOpen) S.ui.linkOpen = {};
  S.ui.linkOpen[rootId] = true;
  S.active = nc.id;
  try { closeModal(); } catch (e) { }
  renderAll();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  pushHistory();
  toast('已创建形态：' + name + '（' + doll + '）');
}

/* 实际显示高度 <-> 导出 Y 偏移：唯一换算口径 */
export const DISPLAY_BASE_H = 890;

const DISPLAY_EXPORT_SCALE = 1.259;

export function saveDisplayLink() {
  try { localStorage.setItem('nht.displayLink', JSON.stringify(RT.DISPLAY_LINK)); } catch (e) { }
}

function displayHeightFromOffset(y) { return DISPLAY_BASE_H + Number(y) * DISPLAY_EXPORT_SCALE; }

function displayOffsetFromHeight(h) { return (Number(h) - DISPLAY_BASE_H) / DISPLAY_EXPORT_SCALE; }

function displayInputBad(sel) {
  const inp = document.querySelector('#paneInspect ' + sel);
  if (!inp) return false;
  const raw = String(inp.value == null ? '' : inp.value).trim();
  return raw === '' || !Number.isFinite(Number(raw));
}

function displayHeightConv(c, bad) {
  const y = c && c.exportOffset ? Number(c.exportOffset.y) : 0;
  const valid = !bad && Number.isFinite(y);
  const raw = valid ? displayHeightFromOffset(y) : NaN;
  const val = valid ? Math.max(1, raw) : NaN;
  const cur = c && c.displayBox ? Number(c.displayBox.h) : NaN;
  const diff = valid && Number.isFinite(cur) ? Math.abs(val - cur) : Infinity;
  return { valid, raw, val, cur, diff, clamped: valid && raw < 1 };
}

function displayOffsetConv(c, bad) {
  const h = c && c.displayBox ? Number(c.displayBox.h) : NaN;
  const valid = !bad && Number.isFinite(h);
  const raw = valid ? displayOffsetFromHeight(h) : NaN;
  const cur = c && c.exportOffset ? Number(c.exportOffset.y) : 0;
  const diff = valid && Number.isFinite(cur) ? Math.abs(raw - cur) : Infinity;
  return { valid, raw, cur, diff };
}

export function displayApplyHeight(c) {
  if (!c) return;
  if (displayInputBad('[data-f="c.offy"]')) return false;
  const info = displayHeightConv(c);
  if (!info.valid) return false;
  if (!c.displayBox) c.displayBox = { x: 0, y: 0, w: 512, h: DISPLAY_BASE_H, show: true, pos: 'bottom', locked: true };
  c.displayBox.h = Math.max(1, info.raw);       // 内部保存未舍入值
  syncDisplayBox(c);
  return true;
}

export function displayApplyOffset(c) {
  if (!c) return;
  if (displayInputBad('[data-f="c.dh"]')) return false;
  const info = displayOffsetConv(c);
  if (!info.valid) return false;
  if (!c.exportOffset) c.exportOffset = { x: 0, y: 0 };
  c.exportOffset.y = info.raw;                  // 内部保存未舍入值
  return true;
}

export function displayLinkBar() {
  const on = (v) => v ? ' is-on' : '';
  return `<div class="displaylink" role="group" aria-label="高度与偏移自动换算">
    <span class="displaylink__t">自动换算</span>
    <div class="dlsw"><button type="button" class="switch${on(RT.DISPLAY_LINK.toHeight)}" data-act="disp-auto-height"
      role="switch" aria-checked="${RT.DISPLAY_LINK.toHeight ? 'true' : 'false'}" title="导出 Y 偏移变化时，自动写入实际显示高度"><i></i></button><b>偏移 → 高度</b></div>
    <div class="dlsw"><button type="button" class="switch${on(RT.DISPLAY_LINK.toOffset)}" data-act="disp-auto-offset"
      role="switch" aria-checked="${RT.DISPLAY_LINK.toOffset ? 'true' : 'false'}" title="实际显示高度变化时，自动写入导出 Y 偏移"><i></i></button><b>高度 → 偏移</b></div>
  </div>`;
}

export function displayHeightRow(c) {
  const info = displayHeightConv(c);
  const auto = RT.DISPLAY_LINK.toHeight;
  const shown = info.valid ? String(Math.round(info.val)) : '—';
  const disabled = auto || !info.valid || info.diff < 0.01;
  const title = !info.valid ? '导出 Y 偏移无效' : (info.clamped ? '高度已钳制到 1px' : (auto ? '已自动应用' : (info.diff < 0.01 ? '与当前高度相同' : '把换算值写入实际显示高度')));
  return `<div class="field displayconv"><label>实际显示高度</label><div class="ctl">
    <input class="inp conv-val${auto && info.valid ? ' is-auto' : ''}" id="dispConvHeight" type="text" readonly value="${shown}" title="${title}">
    <button type="button" class="btn btn--sm conv-apply${auto ? ' is-auto' : ''}" id="dispApplyHeight" data-act="disp-apply-height" ${disabled ? 'disabled' : ''} title="${title}">${auto ? '已自动' : '应用'}</button>
  </div></div>`;
}

export function exportYConvRow(c) {
  const info = displayOffsetConv(c);
  const auto = RT.DISPLAY_LINK.toOffset;
  const shown = info.valid ? String(Math.round(info.raw)) : '—';
  const disabled = auto || !info.valid || info.diff < 0.01;
  const title = !info.valid ? '实际显示高度无效' : (auto ? '已自动应用' : (info.diff < 0.01 ? '与当前偏移相同' : '把换算值写入导出 Y 偏移'));
  return `<div class="field displayconv"><label>Y 偏移（换算）</label><div class="ctl">
    <input class="inp conv-val${auto && info.valid ? ' is-auto' : ''}" id="dispConvOffset" type="text" readonly value="${shown}" title="${title}">
    <button type="button" class="btn btn--sm conv-apply${auto ? ' is-auto' : ''}" id="dispApplyOffset" data-act="disp-apply-offset" ${disabled ? 'disabled' : ''} title="${title}">${auto ? '已自动' : '应用'}</button>
  </div></div>`;
}

export function syncDisplayConversionRows(c) {
  const pane = document.getElementById('paneInspect');
  if (!pane || !c) return;
  const hv = displayHeightConv(c, displayInputBad('[data-f="c.offy"]'));
  const ov = displayOffsetConv(c, displayInputBad('[data-f="c.dh"]'));
  const set = (sel, val, auto, title, dis) => {
    const inp = pane.querySelector(sel);
    if (inp) { if (document.activeElement !== inp) inp.value = val; inp.title = title; inp.classList.toggle('is-auto', !!auto); }
    const btn = pane.querySelector(sel === '#dispConvHeight' ? '#dispApplyHeight' : '#dispApplyOffset');
    if (btn) {
      btn.disabled = !!dis;
      btn.textContent = auto ? '已自动' : '应用';
      btn.title = title;
      btn.classList.toggle('is-auto', !!auto);
    }
  };
  set('#dispConvHeight', hv.valid ? String(Math.round(hv.val)) : '—', RT.DISPLAY_LINK.toHeight && hv.valid,
    !hv.valid ? '导出 Y 偏移无效' : (hv.clamped ? '高度已钳制到 1px' : (RT.DISPLAY_LINK.toHeight ? '已自动应用' : (hv.diff < 0.01 ? '与当前高度相同' : '把换算值写入实际显示高度'))),
    RT.DISPLAY_LINK.toHeight || !hv.valid || hv.diff < 0.01);
  set('#dispConvOffset', ov.valid ? String(Math.round(ov.raw)) : '—', RT.DISPLAY_LINK.toOffset && ov.valid,
    !ov.valid ? '实际显示高度无效' : (RT.DISPLAY_LINK.toOffset ? '已自动应用' : (ov.diff < 0.01 ? '与当前偏移相同' : '把换算值写入导出 Y 偏移')),
    RT.DISPLAY_LINK.toOffset || !ov.valid || ov.diff < 0.01);
  // 同步原始输入框（不抢焦点）
  const dh = pane.querySelector('[data-f="c.dh"]');
  if (dh && document.activeElement !== dh && c.displayBox) dh.value = round(c.displayBox.h, 0);
  const oy = pane.querySelector('[data-f="c.offy"]');
  if (oy && document.activeElement !== oy && c.exportOffset) oy.value = round(c.exportOffset.y, 1);
}

/* shrink/expand the whole canvas into the stock doll box. Positions, sizes and hit boxes are
   multiplied by the same factor, so nothing visibly changes — but the doll then lives in the
   same coordinate space as NHT's own dolls (320 x 890). */
export function normalizeBox(c) {
  if (!c || !c.bounds || !(c.bounds.w > 1)) return -1;
  const k = 320 / c.bounds.w;
  if (Math.abs(k - 1) < 0.002) { c.bounds = { x: -160, y: -455, w: 320, h: 890 }; delete c.gameBox; return 0; }
  (c.parts || []).forEach(p => {
    p.x = Math.round(p.x * k * 100) / 100;
    p.y = Math.round(p.y * k * 100) / 100;
    p.sx = Math.round((p.sx || 1) * k * 1000) / 1000;
    p.sy = Math.round((p.sy || 1) * k * 1000) / 1000;
    if (p.hbox) {
      p.hbox = { dx: p.hbox.dx * k, dy: p.hbox.dy * k, w: p.hbox.w * k, h: p.hbox.h * k };
    }
  });
  c.bounds = { x: -160, y: -455, w: 320, h: 890 };   // same box as the stock Female doll
  if (c.displayBox) syncDisplayBox(c);
  delete c.gameBox;                                  // the in-game canvas stays 512 x 1024
  return (c.parts || []).length;
}

/* the extra frame hugs the bottom edge and stays centred, so only its size needs editing */
export function syncDisplayBox(c) {
  const d = c && c.displayBox, b = c && c.bounds;
  if (!d || !b) return;
  if (d.pos && d.pos !== 'free') return placeDisplayBox(c, d.pos);
  d.x = b.x + (b.w - d.w) / 2;
  d.y = b.y + b.h - d.h;
}

/* align the display frame: bottom / middle / top, or 自定义 (free drag) */
export function placeDisplayBox(c, mode) {
  const d = c && c.displayBox, b = c && c.bounds;
  if (!d || !b) return;
  d.pos = mode || 'bottom';
  d.x = b.x + (b.w - d.w) / 2;
  if (d.pos === 'top') d.y = b.y;
  else if (d.pos === 'middle') d.y = b.y + (b.h - d.h) / 2;
  else d.y = b.y + b.h - d.h;
}

export function bindCanvasScopeEvents() {
  document.addEventListener('change', e => {
    const t = e.target;
    if (!t || !t.dataset || t.dataset.act !== 'canvas-bodydef-pick') return;
    const c = activeCanvas();
    if (c) applyCanvasBodyDef(c, t.value || '');
  });
}
