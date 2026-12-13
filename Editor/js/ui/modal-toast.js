/* ==========================================================================
   ui/modal-toast.js
   ========================================================================== */

import { D, RJW_BY_DOLL, RJW_MOD, RJW_PARTS } from '../core/data.js';
import { persist } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { imgURL } from '../core/texture-cache.js';
import { $, esc, hashStr, icon } from '../core/utils.js';
import { activeCanvas } from '../domain/model.js';
import { KGROUP_LABEL } from '../domain/part-actions.js';
import { saveSettings } from '../services/exporter.js';
import { gitApplyPrefix, gitRefresh, renderGitUI } from '../services/git-sync.js';
import { refreshAttention } from './render-root.js';

/* 横栏的两个显示开关（模板是静态 HTML，状态由这里同步） */



/* ---------------- 画布底部轮播提示（内容来自 tips.html） ---------------- */
const TIPS_BUILTIN = [
  '如果你移动不了头发或某个部位，不妨试试先隐藏掉覆盖在其上面的部位。',
];

let TIPS = TIPS_BUILTIN.slice();

let TIP_IDX = 0;

let TIP_TIMER = 0;

export async function loadTips() {
  try {
    const tipsFile = RT.LANG === 'en' ? 'ui/tips-en.html' : 'ui/tips.html';
    const r = await fetch(tipsFile, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    const doc = new DOMParser().parseFromString(txt, 'text/html');
    const items = [...doc.body.querySelectorAll('[data-tip]')]
      .map(el => el.innerHTML.trim())
      .filter(Boolean);
    if (items.length) TIPS = items;
  } catch (e) { /* file:// 下用内置那条 */ }
  TIP_IDX = 0;
  renderTipBar();
  startTipRotation();
}

function renderTipBar() {
  const bar = document.getElementById('tipBar');
  const txt = document.getElementById('tipText');
  if (!bar || !txt) return;
  if (!TIPS.length) { bar.classList.add('is-empty'); return; }
  bar.classList.remove('is-empty');
  txt.innerHTML = TIPS[TIP_IDX % TIPS.length];
}

function startTipRotation() {
  clearInterval(TIP_TIMER);
  if (TIPS.length < 2) return;
  TIP_TIMER = setInterval(() => {
    TIP_IDX = (TIP_IDX + 1) % TIPS.length;
    renderTipBar();
  }, 6000);
}

export function openTipList() {
  const body = TIPS.map((x, i) => `<div class="tiplist__it"><span class="tiplist__n">${i + 1}</span><div>${x}</div></div>`).join('');
  openModal(`
    <div class="modal__head"><span class="idx">TIPS</span><h3>提示（共 ${TIPS.length} 条）</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note">内容来自编辑器目录下的 <code>ui/tips.html</code>，可以自己往里加。</p>
      <div class="tiplist">${body}</div>
    </div>`);
}

/* ---------------- 通知内容：读取 notice.html（可自行排版） ---------------- */
let NOTICE_HTML = '';

let NOTICE_SECTIONS = [];

export let NOTICE_HASH = '';

export function seenGet(kind) { try { return localStorage.getItem('nht.seen.' + kind) || ''; } catch (e) { return ''; } }

export function seenSet(kind, v) { try { localStorage.setItem('nht.seen.' + kind, v || ''); } catch (e) { } }

/* 把 notice.html 拆成「标题 + 内容」的若干段（标题用 h2/h3/h4 或 .nt-h） */
function splitNotice(raw) {
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const root = doc.querySelector('.nt') || doc.body;
  const styles = Array.prototype.map.call(doc.querySelectorAll('style'), x => x.outerHTML).join('');
  const sections = [];
  let cur = null;
  const flush = () => {
    if (cur && (cur.title || cur.parts.length)) sections.push({ title: cur.title, html: cur.parts.join('') });
    cur = null;
  };
  Array.prototype.forEach.call(root.childNodes, node => {
    if (node.nodeType === 1 && node.matches('h1,h2,h3,h4,.nt-h')) {
      flush();
      cur = { title: (node.textContent || '').trim(), parts: [] };
      return;
    }
    if (!cur) cur = { title: '', parts: [] };
    if (node.nodeType === 1) cur.parts.push(node.outerHTML);
    else if ((node.textContent || '').trim()) cur.parts.push('<p>' + esc(node.textContent.trim()) + '</p>');
  });
  flush();
  return { sections, styles };
}

export async function loadNotice() {
  try {
    const r = await fetch('ui/notice.html', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    NOTICE_HTML = txt;
    const parsed = splitNotice(txt);
    NOTICE_SECTIONS = parsed.sections;
    NOTICE_HASH = hashStr(txt);
    const box = document.getElementById('notifBody');
    if (!box) return;
    if (!NOTICE_SECTIONS.length) {
      box.innerHTML = parsed.styles;
    } else if (NOTICE_SECTIONS.length === 1 && !NOTICE_SECTIONS[0].title) {
      box.innerHTML = parsed.styles + NOTICE_SECTIONS[0].html;     // 单段没有标题 → 直接展示
    } else {
      box.innerHTML = parsed.styles + NOTICE_SECTIONS.map((sec, i) => sec.title
        ? `<details class="ntsec"><summary>${esc(sec.title)}</summary><div class="ntsec__b">${sec.html}</div></details>`
        : `<div class="ntsec ntsec--plain">${sec.html}</div>`).join('');
    }
    // 内容变了 → 重新当作“未读”
    if (NOTICE_HASH && seenGet('notice') !== NOTICE_HASH) {
      S.flags.notifAck = false;   // 只亮小红点，不自动展开
    }
    refreshAttention();
  } catch (e) { /* file:// 下读不到就用内置文本 */ }
}

/* ---------------- 通知内容 = Git 提交记录 ---------------- */

export function gitLogsText() {
  return RT.gitState.logs.map(x => '[' + x.time + '] ' + x.kind + '\n' + x.text).join('\n\n');
}

function renderGitNotif() {
  const box = document.getElementById('notifBody');
  if (!box) return;
  const st = RT.gitState.status;
  if (!st || !st.commits || !st.commits.length) {
    box.innerHTML = '<p class="mini-note" style="margin:0">还没有 Git 记录。到「设置 → Git」填好仓库目录，然后在「项目 → Git 同步」里 Push 或拉取一次。</p>';
    return;
  }
  box.innerHTML = st.commits.map(c => `
    <div class="gcard">
      <div class="gcard__d">${esc(c.date || '')} · ${esc(c.author || '')}</div>
      <div class="gcard__s">${esc(c.subject || '')}</div>
      <div class="gcard__h">${esc(c.hash || '')}</div>
    </div>`).join('');
}

export function gitNotifyNewCommits(st) {
  renderGitNotif();
  const top = (st && st.commits && st.commits[0]) ? st.commits[0].hash : '';
  const h = hashStr(top + '|' + ((st && st.commits) ? st.commits.length : 0));
  if (h && h !== NOTICE_HASH) {
    NOTICE_HASH = h;
    if (seenGet('notice') !== h) { S.flags.notifAck = false; }
  }
  try { refreshAttention(); } catch (e) { }
}

/* ---------- 顶栏通知：只有点「收到」才会真正关掉 ---------- */
export function notifPopup() { return document.getElementById('notifPop'); }

function notifBell() { return document.getElementById('notifBtn'); }

function pulseBell(on) {
  const b = notifBell();
  if (b) b.classList.toggle('is-alert', !!on);
}

/* 把气泡挂到 body 上并用 fixed 定位：脱离 topbar 的 stacking context，才能真正压在所有东西之上 */
function placeNotifPop() {
  const pop = notifPopup();
  const btn = notifBell();
  if (!pop || !btn) return;
  const r = btn.getBoundingClientRect();
  pop.style.position = 'fixed';
  pop.style.top = Math.round(r.bottom + 8) + 'px';
  pop.style.right = Math.round(Math.max(8, innerWidth - r.right - 6)) + 'px';
  pop.style.left = 'auto';
}

export function showNotif() {
  const pop = notifPopup();
  if (!pop) return;
  renderGitNotif();
  if (pop.parentElement !== document.body) document.body.appendChild(pop);
  placeNotifPop();
  pop.hidden = false;
  pulseBell(false);
  // 打开气泡不算“看过”：要收起或点「收到」才停止闪烁
  try { refreshAttention(); } catch (e) { }
  const dot = document.getElementById('notifDot');
  if (dot) dot.classList.toggle('is-on', !S.flags.notifAck);
}

/* 只是收起气泡：未点「收到」时让铃铛一直高亮提醒 */
export function collapseNotif() {
  const pop = notifPopup();
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  if (NOTICE_HASH) seenSet('notice', NOTICE_HASH);   // 收起 = 看过了，停止闪烁（没点收到仍留圆点）
  if (!S.flags.notifAck) pulseBell(true);
  try { refreshAttention(); } catch (e) { }
}

export function ackNotif() {
  S.flags.notifAck = true;
  seenSet('notice', NOTICE_HASH);
  const pop = notifPopup();
  if (pop) pop.hidden = true;
  pulseBell(false);
  const dot = document.getElementById('notifDot');
  if (dot) dot.classList.remove('is-on');
  try { refreshAttention(); } catch (e) { }
  persist();
}

/* 进入页面：只在还没点过「收到」时弹一次；收起后不再打扰 */
export function notifHint() {
  if (S.flags.notifAck) return;
  try { pulseBell(true); } catch (e) { }   // 打开页面不再自动展开通知
}

/* ---------- 右下角悬浮：参考发型配置 ---------- */

/* ---------------- 指南（内容来自 ui/guides.js，可自行编辑） ---------------- */
export function modalGuides() {
  const en = RT.LANG === 'en';
  const src = (en && Array.isArray(window.NHT_GUIDES_EN)) ? window.NHT_GUIDES_EN : window.NHT_GUIDES;
  const list = Array.isArray(src) ? src : [];
  const body = list.length
    ? list.map((g, i) => `<div class="gdi">
        <button class="gdi__h" data-act="guide-toggle" data-gi="${i}">
          <span class="gdi__chev">▸</span><b>${esc(g.title || (en ? '(untitled)' : '未命名'))}</b></button>
        <div class="gdi__b" data-gb="${i}" hidden>${g.body || ''}</div>
      </div>`).join('')
    : `<p class="mini-note">${en ? 'No guide content found.' : '没有找到指南内容。'}</p>`;
  openModal(`<div style="width:min(700px,94vw)">
    <div class="modal__head"><span class="idx">GUIDE</span><h3>${en ? 'Guides' : '指南'}</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="gdlist">${body}</div>
      <p class="mini-note" style="margin-top:8px">${en ? 'Content comes from <code>ui/guides.js</code> in the editor folder; edit that file directly.' : '内容来自编辑器目录下的 <code>ui/guides.js</code>，可以直接编辑这个文件。'}</p>
    </div></div>`);
}

/* 问号提示改成气泡：读 title 显示在浮动框里，避免原生 tooltip 又长又窄 */
let QPOP = null;

function ensureQpop() {
  if (QPOP && document.body.contains(QPOP)) return QPOP;
  QPOP = document.createElement('div');
  QPOP.id = 'qpop';
  QPOP.className = 'qpop';
  QPOP.hidden = true;
  document.body.appendChild(QPOP);
  return QPOP;
}

function showQpop(el) {
  const txt = el.getAttribute('data-tip') || el.getAttribute('title') || '';
  if (!txt) return;
  if (!el.getAttribute('data-tip')) { el.setAttribute('data-tip', txt); el.removeAttribute('title'); }
  const pop = ensureQpop();
  pop.textContent = txt;
  pop.hidden = false;
  const r = el.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let x = r.left - w + r.width + 8;
  let y = r.bottom + 8;
  if (x < 8) x = 8;
  if (x + w > innerWidth - 8) x = innerWidth - w - 8;
  if (y + h > innerHeight - 8) y = r.top - h - 8;
  if (y < 8) y = 8;
  pop.style.left = Math.round(x) + 'px';
  pop.style.top = Math.round(y) + 'px';
}

function hideQpop() { if (QPOP) QPOP.hidden = true; }

export function openModal(html) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal" data-modal="1"><div class="modal__box">${html}</div></div>`;
}

export function closeModal() {
  $('#modalRoot').innerHTML = '';
  RT.modalState = null;
  try {
    if (S.ui && S.ui.geneLookResolve) {
      const fn = S.ui.geneLookResolve;
      S.ui.geneLookResolve = null;
      fn(null);
    }
  } catch (e) { }
}

export function modalNewCanvas() {
  RT.modalState = { mode: 'blank', title: '', base: 'female', bounds: 'female', race: null, status: 'idle', err: '' };
  modalNewCanvasRender();
}

/* name a new part before it is created (the ＋ or +装饰 button on a group) */
export function promptPartName(gk, isDecor) {
  S.ui.addGroup = gk;
  S.ui.addIsDecor = !!isDecor;
  S.ui.addDecorMode = S.ui.addDecorMode || 'sticker';
  const grpLab = KGROUP_LABEL[gk] || '外形';
  S.ui.addName = isDecor ? `${grpLab}装饰` : '新部位';
  const viewTip = gk === 'organ' ? '器官视图（打开器官时显示）' : (gk === 'bone' ? '骨骼视图（打开骨骼时显示）' : '外形视图（默认视图显示）');
  openModal(`
    <div style="width:min(450px,86vw)">
    <div class="modal__head"><span class="idx">${isDecor ? 'DECOR' : 'NEW'}</span><h3>${isDecor ? `新建${esc(grpLab)}装饰贴纸` : '新建部位'}</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="field"><label>名称</label><div class="ctl">
        <input class="inp inp--txt" id="newPartName" data-f="ui.addName" value="${esc(S.ui.addName)}" placeholder="${isDecor ? '耳饰 / 蝴蝶结 / 机械核心 / 肋骨装饰' : '狼耳朵 / 尾巴 / 翅膀'}" spellcheck="false">
      </div></div>
      ${isDecor ? `
      <div class="field" style="margin-top:8px"><label>模式</label><div class="ctl">
        <div class="seg" style="width:100%">
          <button data-act="add-decor-mode" data-v="sticker" class="${S.ui.addDecorMode !== 'named' ? 'on' : ''}">纯贴纸（穿透点击）</button>
          <button data-act="add-decor-mode" data-v="named" class="${S.ui.addDecorMode === 'named' ? 'on' : ''}">虚拟部位（悬停显名）</button>
        </div>
      </div></div>
      <p class="mini-note" style="margin-top:8px">归属 <b>${esc(viewTip)}</b>，不依赖种族 BodyDef，默认独立绘制、不受伤情影响（可在右侧「部位属性」随时切换模式并指定跟随任意部位伤情）。</p>` : `
      <p class="mini-note" style="margin-top:10px">会建在「${esc(grpLab)}」栏里，位置在画布中央，之后选中它再点贴图（或把贴图拖到那一行）。</p>`}
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="new-part-ok">创建</button>
    </div>
    </div>`);
  const inp = $('#newPartName');
  if (inp) {
    inp.focus(); inp.select();
    inp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); const b = document.querySelector('[data-act="new-part-ok"]'); if (b) b.click(); }
    });
  }
}

/* bounding boxes shipped by NHT's own dolls; Alien is the 512 x 1024 draw area (1:1 in game) */
export const BOUND_PRESETS = [
  { id: 'female', label: '标准女性 Female · 320 × 890', box: { x: -160, y: -455, w: 320, h: 890 } },
  { id: 'male', label: '标准男性 Male · 360 × 910', box: { x: -180, y: -465, w: 360, h: 910 } },
  { id: 'fat', label: '肥胖 Fat · 380 × 870', box: { x: -190, y: -440, w: 380, h: 870 } },
  { id: 'hulk', label: '壮硕 Hulk · 440 × 980', box: { x: -220, y: -495, w: 440, h: 980 } },
  { id: 'kid', label: '幼体 Kid · 360 × 900', box: { x: -180, y: -450, w: 360, h: 900 } },
  { id: 'alien', label: 'Alien Race · 512 × 1024（y 下移 49，与游戏画布对齐）', box: { x: -256, y: -460, w: 512, h: 1024 } },
];

export function boundOf(id) {
  const p = BOUND_PRESETS.find(x => x.id === id) || BOUND_PRESETS[0];
  return { x: p.box.x, y: p.box.y, w: p.box.w, h: p.box.h };
}

function boundSelect(st) {
  const cur = st.bounds || 'female';
  const p = BOUND_PRESETS.find(x => x.id === cur) || BOUND_PRESETS[0];
  return `<details class="fold">
        <summary>边界预设 · <b>${esc(p.label)}</b></summary>
        <div class="fold__body">
          <select class="inp" data-f="m.bounds">
            ${BOUND_PRESETS.map(b => `<option value="${b.id}"${cur === b.id ? ' selected' : ''}>${esc(b.label)}</option>`).join('')}
          </select>
          <p class="mini-note">选「Alien Race」时边界正好等于游戏画布 512 × 1024，导出后游戏里和编辑器 1:1；选官方体型则沿用原版娃娃的边界。</p>
        </div>
      </details>`;
}

export function modalNewCanvasRender() {
  const st = RT.modalState;
  const body = `
    <div class="modal__head"><span class="idx">NEW</span><h3>新建画布</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="cards">
        <button class="card ${st.mode === 'blank' ? 'is-on' : ''}" data-act="mode" data-v="blank">
          <span class="ico">${icon('plus')}</span><b>空白画布</b><p>从零开始，用素材库里的贴图一块块拼出体型。</p>
        </button>
        <button class="card ${st.mode === 'copy' ? 'is-on' : ''}" data-act="mode" data-v="copy">
          <span class="ico">${icon('copy')}</span><b>复制当前</b><p>以「${esc(activeCanvas() ? activeCanvas().title : '—')}」为底稿新建一个异种。</p>
        </button>
        <button class="card ${st.mode === 'race' ? 'is-on' : ''}" data-act="mode" data-v="race">
          <span class="ico">${icon('dna')}</span><b>从种族模组</b><p>读取种族模组文件夹，用种族名称命名画布。</p>
        </button>
      </div>
      <div class="field field--wide" style="margin-top:14px">
        <label>画布名称</label>
        <div class="ctl"><input class="inp inp--txt" data-f="m.title" value="${esc(st.title)}" placeholder="${st.mode === 'race' ? '读取种族模组后自动填入' : '例如：Kurin · 三尾狐'}"></div>
      </div>
      ${boundSelect(st)}
      ${st.mode === 'race' ? `
        <div class="field"><label>几何底稿</label><div class="ctl">
          <select class="inp" data-f="m.base">${D.bodytypes.map(b => `<option value="${b.id}"${st.base === b.id ? ' selected' : ''}>${b.title} · ${b.doll}</option>`).join('')}</select>
        </div></div>
        <div class="filerow">
          <div class="path ${st.race ? 'is-set' : ''}">${st.race ? esc(st.race.root) : '选择种族模组的根文件夹（含 About / Defs / Textures）'}</div>
          <button class="btn btn--sm" data-act="pick-race-dir">${icon('folder')}选择文件夹</button>
        </div>
        ${st.status === 'parsing' ? `<p class="mini-note">正在读取 About.xml 与 Defs…</p>` : ''}
        ${st.err ? `<p class="mini-note" style="color:#e2564a">${esc(st.err)}</p>` : ''}
        ${st.race ? raceInfoHTML(st.race) : ''}
      ` : ''}
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="create-canvas" ${st.mode === 'race' && !st.race ? 'disabled style="opacity:.4"' : ''}>创建画布</button>
    </div>`;
  openModal(body);
}

function raceInfoHTML(res) {
  const info = res.race ? (res.race.defName || (res.race.xenotype ? '异种 · ' + res.race.xenotype : '')) : '未检测到种族定义';
  return `<div class="raceinfo">
    <div class="raceinfo__head">${icon('dna')}<b>${esc(res.modName)}</b><span style="margin-left:auto;font:9.5px/1 var(--font-mono);color:#5d6569">${res.fileCount} 个文件</span></div>
    <div class="raceinfo__body">
      <div><span>种族</span><em>${esc(info)}</em></div>
      <div><span>BodyDef</span><em>${esc(res.bodyDefName || '—')}</em></div>
      <div><span>包名</span><em>${esc(res.packageId || '—')}</em></div>
      <div><span>贴图</span><em>${res.matched.length} / ${res.parts.length} 已匹配</em></div>
      <div><span>素材</span><em>${(res.assets || []).length} 张 · 发型贴图 ${(res.hairs || []).length} 组</em></div>
      <div><span>头发</span><em>${(() => {
const h = (res.race && res.race.hairAddon) ? res.harHair : null;
        if (h) return `<b style="color:#7fd18a">HAR 附加件</b> · 共 ${h.count} 张${h.back ? `（后层 ${h.back}）` : ''}`;
        if (res.hairDefCount) return `<b style="color:#e3b558">原版 HairDef</b> · ${res.hairDefCount} 个样式${(res.hairs || []).length ? ` · ${(res.hairs || []).length} 张可用贴图` : ''}`;
        return '<b style="color:#e2564a">未检测到头发</b>';
      })()}</em></div>
    </div>
    
    <div class="raceparts">
      ${res.parts.slice(0, 42).map(p => `<i class="${p.texture ? 'new' : ''}">${esc(p.label || p.defName)}</i>`).join('')}
    </div>
  </div>`;
}

export function modalHelp() {
  const en = RT.LANG === 'en';
  const shortcuts = en
    ? `<div>Move part <span><kbd>Arrows</kbd><kbd>Shift</kbd>+10</span></div>
       <div>Zoom canvas <span><kbd>Wheel</kbd></span></div>
       <div>Pan <span><kbd>Space</kbd>+drag</span></div>
       <div>Fit view <span><kbd>F</kbd></span></div>
       <div>Detach part <span><kbd>Delete</kbd></span></div>
       <div>Duplicate part <span><kbd>Ctrl</kbd><kbd>D</kbd></span></div>
       <div>Mirror pair <span><kbd>M</kbd></span></div>
       <div>Layer <span><kbd>[</kbd><kbd>]</kbd></span></div>
       <div>Grid / outline <span><kbd>G</kbd><kbd>O</kbd></span></div>
       <div>Undo / redo <span><kbd>Ctrl</kbd><kbd>Z</kbd></span></div>
       <div>Save canvas / all / cancel <span><kbd>Ctrl</kbd><kbd>S</kbd><kbd>Ctrl+Shift+S</kbd><kbd>Esc</kbd></span></div>`
    : `<div>移动部位 <span><kbd>方向键</kbd><kbd>Shift</kbd>+10</span></div>
       <div>缩放画布 <span><kbd>滚轮</kbd></span></div>
       <div>平移 <span><kbd>空格</kbd>拖动</span></div>
       <div>适配视图 <span><kbd>F</kbd></span></div>
       <div>拆卸部位 <span><kbd>Delete</kbd></span></div>
       <div>复制部位 <span><kbd>Ctrl</kbd><kbd>D</kbd></span></div>
       <div>镜像成对 <span><kbd>M</kbd></span></div>
       <div>图层 <span><kbd>[</kbd><kbd>]</kbd></span></div>
       <div>网格 / 轮廓 <span><kbd>G</kbd><kbd>O</kbd></span></div>
       <div>撤销 / 重做 <span><kbd>Ctrl</kbd><kbd>Z</kbd></span></div>
       <div>保存当前 / 全部 / 取消 <span><kbd>Ctrl</kbd><kbd>S</kbd><kbd>Ctrl+Shift+S</kbd><kbd>Esc</kbd></span></div>`;
  const zhFirst = `
    <h4 class="help-h">画布与部位</h4>
    <p class="help-p"><b>每个体型都是一张独立画布</b>，左侧列表切换。模组 1.6 的 5 个体型（Male / Female / Fat / Hulk / Kid）已全部载入，共 135 个基础部位${RJW_PARTS.length ? `；启用 RJW 后每个体型再增加 ${(RJW_BY_DOLL.get('Male') || []).length} 个生殖 / 胸部标记` : ''}。</p>
    <p class="help-p"><b>拖动</b>部位即可移动；角上的方块缩放、上方圆点旋转。选中后可拆卸到左下「已拆卸」托盘，再装回或拖到新位置。</p>
    <p class="help-p"><b>自定义部位</b>（翅膀、尾巴、触手）来自「素材」页：点一张贴图即添加，它们在受伤 / 缺失 / 假体上和原生部位完全一致。</p>
    <p class="help-p"><b>导入种族</b>选种族模组的根文件夹后直接建画布：画布名用种族自己的名字，默认体型是<b>标准女性</b>，这个体型没有的部位会按种族 BodyDef 里的名称自动新建到「外形」栏。</p>
    <p class="help-p"><b>RJW 开关</b>在画布工具栏右端（也可在画布属性里）。打开后会按 Nice Health Tab - RJW Genitalia 的 Defs 自动补上该体型的 12 个 RJW 标记；关闭则从补丁里移除这些标记。成人向内容，需要 RimJobWorld。</p>
    <p class="help-p"><b>X 光视图</b>：点工具栏的「器官」或「骨骼」后，皮肤会变成深色剪影，只留白色的器官 / 骨骼浮在上面；再点一次回到正常外观。</p>
    <p class="help-p"><b>命中框</b>：点工具栏「命中框」把判定框显示出来，选中的部位会出现四个角柄和中间圆点 —— 拖角柄改大小（跟着部位一起旋转），拖圆点整块移动；属性面板里也能精确输 宽 / 高，或一键复位（判定框固定居中，没有偏移字段）。导出的补丁只写 <code>hitboxScale</code>（宽高比例），偏移量写不进 Defs。</p>
    <p class="help-p"><b>加新部位 / 换贴图</b>：左栏「部位结构」每个分类右边有 <b>＋</b>，点它先给部位起名字，就会建在<b>点的那一栏</b>里；选中这个部位后，在「素材」页点任意贴图，或把贴图直接拖到部位结构里的那一行。素材页的「<b>导入素材</b>」可以把自己电脑里的 PNG / WebP 加进素材库（存在 <b>我的素材</b> 分类里，卡片右上角的 <b>×</b> 连点两次即可删除）。</p>
    <p class="help-p"><b>从种族模组收素材</b>：导入种族时会把这个模组里的贴图一起收进来，按模组名单独归一组（素材页里的「模组 · 名字」，也在 <b>种族素材</b> 分类里）；素材页的分组都可以点标题折叠，默认全部收起。模组里的<b>发型</b>不进素材栏，单独出现在「<b>发型 HAIR</b>」里：点一个就换上去，同一时刻只留一个，自动贴在头部并锁住，不能拖动。</p>
    <p class="help-p"><b>固定小窗</b>：右侧一列小窗（肛门 / RJW 下体 / 手掌·手指 / 脚掌·脚趾）默认停靠在画布右侧并已锁定，缩放画布时它们不会跟着变大；手掌窗里是左右两只手，脚掌窗里是左右两只脚，每个指头、脚趾、掌底都是独立部件。点标题栏右侧的锁解锁后，拖标题栏即可移动、拖右下角可等比缩放；窗内部位可以单独拖动，右侧属性面板还能精确调位置 / 宽度 / 旋转。肛门窗和下体窗的底图和摆位来自 RJW 模组自己的面板数据；下体窗按画布「性别」显示：男＝性腺+生殖器、女＝子宫+卵巢+阴道、无性别＝只显示底图。</p>
    <h4 class="help-h">新功能</h4>
    <p class="help-p"><b>语言切换</b>：顶栏右侧的圆点按钮，橙色 = 中文，蓝色 = English；选择会保存，界面 / 弹窗 / 提示一起切换。</p>
    <p class="help-p"><b>异种</b>：「导入异种」会自动扫描 XenotypeDef / HAR body Hediff / 隐藏外观 Hediff，并生成基因外观；有异种的画布右下角会出现彩色圆点，点圆点切换预览，点「基础」恢复。</p>
    <p class="help-p"><b>发色</b>：耳朵 / 尾巴这类 bodyAddon colorChannel=hair 的部位，在部位属性打开「发色」就会跟随小人当前发色；关闭色彩时自动不染色。</p>
    <p class="help-p"><b>画布检查</b>：画布右上角徽章，红色 = 有缺失或错误；点开可以看贴图 / 灰度 / 异种 / 注入，并直接修复。</p>`;
  const enFirst = `
    <h4 class="help-h">Canvas &amp; parts</h4>
    <p class="help-p"><b>Each body type is a separate canvas</b>; switch in the left list. All 5 body types from mod 1.6 (Male / Female / Fat / Hulk / Kid) are loaded, with 135 base parts${RJW_PARTS.length ? `; with RJW each body type adds ${(RJW_BY_DOLL.get('Male') || []).length} genital / chest markers` : ''}.</p>
    <p class="help-p"><b>Drag</b> a part to move it; corner handles scale, the top dot rotates. You can detach a selected part to the bottom-left Detached tray and put it back or elsewhere.</p>
    <p class="help-p"><b>Custom parts</b> (wings, tails, tentacles) come from Assets: click a texture to add it; they behave like native parts for injured / missing / prosthetic.</p>
    <p class="help-p"><b>Import race</b> picks the race mod root and creates a canvas named after the race; the base is <b>Standard female</b> and parts missing from that body are created under Custom using the race BodyDef names.</p>
    <p class="help-p"><b>RJW switch</b> is at the right end of the canvas toolbar (also in canvas properties). It adds the 12 RJW markers for that body from Nice Health Tab - RJW Genitalia Defs; turning it off removes them. Adult content; requires RimJobWorld.</p>
    <p class="help-p"><b>X-ray view</b>: click Organs or Bones in the toolbar to turn the skin into a dark silhouette with white organs / bones on top; click again to return.</p>
    <p class="help-p"><b>Hitbox</b>: click Hitbox in the toolbar to show it; the selected part gets four corner handles and a center dot — drag handles to resize (rotates with the part), drag the dot to move the whole box. The property panel also takes exact width / height or resets it (fixed centered, no offset field). Exported patches only write <code>hitboxScale</code>; offsets can't be written to Defs.</p>
    <p class="help-p"><b>Add part / change texture</b>: in Part tree, click <b>＋</b> on a column, name the part, and it is created in <b>that column</b>; then click a texture in Assets or drag it onto the part row. Assets → <b>Import assets</b> adds your own PNG / WebP into <b>My assets</b>; click the card's <b>×</b> twice to delete.</p>
    <p class="help-p"><b>Race assets</b>: importing a race also collects the mod's textures into a group named after the mod (Mod · name, also under Race assets); groups collapse by title and start collapsed. Mod <b>hair</b> is separate under <b>Hair HAIR</b>: click one to apply; only one at a time, attached to the head and locked.</p>
    <p class="help-p"><b>Fixed windows</b>: the right-side windows (anus / RJW lower body / palm·fingers / sole·toes) are docked and locked by default and don't scale with the canvas; the palm window has both hands and the sole window both feet, each finger / toe / palm a separate part. Unlock via the title-bar lock to move and resize; parts can be dragged inside and adjusted precisely in the property panel. The anus / lower-body windows use RJW's own panel data; the lower-body window follows the canvas Sex: male = gonads + genitals, female = uterus + ovaries + vagina, none = background only.</p>
    <h4 class="help-h">New features</h4>
    <p class="help-p"><b>Language</b>: the dot button at the top-right; orange = 中文, blue = English. The choice is saved and the UI / dialogs / tips switch together.</p>
    <p class="help-p"><b>Xenotypes</b>: Import xenotypes scans XenotypeDef / HAR body Hediff / hidden appearance Hediff and generates gene looks; canvases with xenotypes show colored dots at the bottom-right — click to preview, click Base to reset.</p>
    <p class="help-p"><b>Hair color</b>: for bodyAddon colorChannel=hair parts such as ears and tails, turn on Hair color in the part properties to follow the pawn's hair color; it is skipped when color is off.</p>
    <p class="help-p"><b>Canvas check</b>: the top-right badge turns red for missing files or errors; click to see textures / grayscale / xenotypes / injection and fix them.</p>`;
  const gitZh = `
    <h4 class="help-h">GIT 书签 · 最近改动</h4>
    <p class="help-p"><b>画布现在一张一个文件</b>（<code>Editor/canvases/&lt;种族&gt;/…json</code>），自动保存只写当前这张。</p>
    <p class="help-p"><b>GIT 书签</b>在「体型画布」面板右边缘：点开能看到仓库里最近 3 个画布版本；<b>点卡片 = 只读预览</b>（不能编辑），要改就点卡片上的「应用」；应用后可「撤销」。</p>
    <p class="help-p"><b>最近改动</b>固定在画布列表下方：保留最近 5 张被替换 / 删除的画布，点一下只读预览，右键只有「还原」。</p>
    <p class="help-p"><b>推送弹窗</b>会先列出本地改动：默认全选，但 <code>Editor/history</code>、<code>nht-project.js</code>、<code>*.bak</code>、编译产物等个人数据默认锁定（红色），避免覆盖别人的仓库。</p>`;
  const gitEn = `
    <h4 class="help-h">GIT bookmark · Recent changes</h4>
    <p class="help-p"><b>Each canvas is now one file</b> (<code>Editor/canvases/&lt;race&gt;/…json</code>); autosave writes only the current one.</p>
    <p class="help-p">The <b>GIT bookmark</b> on the right edge of Body canvases shows the last 3 canvas versions in the repo; <b>clicking a card = read-only preview</b> (not editable); click Apply on the card to edit. Apply can be Undone.</p>
    <p class="help-p"><b>Recent changes</b> below the canvas list keeps the last 5 replaced / deleted canvases; click for read-only preview, right-click offers only Restore.</p>
    <p class="help-p">The <b>push dialog</b> lists local changes first: all checked by default, but <code>Editor/history</code>, <code>nht-project.js</code>, <code>*.bak</code> and build outputs are locked (red) by default to avoid overwriting others.</p>`;
  const body = en
    ? `<div class="help-grid"><div>${enFirst}</div><div><h4 class="help-h">Shortcuts</h4><div class="help-list">${shortcuts}</div></div><div>${gitEn}</div></div>
       <div class="credit"><img src="${imgURL('About/ModIcon')}" alt=""><div><b>Nice Health Tab · Andromeda</b>All hand-drawn anatomy art, icons and outlines come from that mod's Textures/HediffTab (Workshop 3328729902). ${RJW_PARTS.length ? `RJW part textures come from ${esc(RJW_MOD.name)} (${esc(RJW_MOD.author)}) Textures/HediffTab/RJW*.` : ''}The page only handles layout and interaction and does not redraw any art.</div></div>`
    : `<div class="help-grid"><div>${zhFirst}</div><div><h4 class="help-h">快捷键</h4><div class="help-list">${shortcuts}</div></div><div>${gitZh}</div></div>
       <div class="credit"><img src="${imgURL('About/ModIcon')}" alt=""><div><b>Nice Health Tab · Andromeda</b>本页全部手绘解剖贴图、图标与轮廓均来自该模组 Textures/HediffTab（创意工坊 3328729902）。${RJW_PARTS.length ? `RJW 部位贴图来自 ${esc(RJW_MOD.name)}（${esc(RJW_MOD.author)}）的 Textures/HediffTab/RJW*。` : ''}页面只做排版与交互，不重新绘制任何美术资源。</div></div>`;
  openModal(`<div class="modal__head"><span class="idx">HELP</span><h3>${en ? 'Help · shortcuts' : '操作说明 · 快捷键'}</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">${body}</div>
    <div class="modal__foot"><button class="btn btn--primary" data-act="close-modal">${en ? 'Got it' : '知道了'}</button></div>`);
}

export function modalConfirm(title, msg, act, data) {
  openModal(`
    <div class="modal__head"><span class="idx">!</span><h3>${esc(title)}</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body"><p class="help-p" style="margin:0">${esc(msg)}</p></div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--danger" data-act="${act}" ${data ? `data-id="${esc(data)}"` : ''}>确认</button>
    </div>`);
}

/* ==========================================================================
   toast
   ========================================================================== */
export function toast(msg, danger) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (danger ? ' is-danger' : '');
  el.innerHTML = `${icon(danger ? 'warn' : 'check')}<span>${esc(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 2400);
  setTimeout(() => el.remove(), 2800);
}

export function bindOverlayEvents() {
  document.addEventListener('mouseover', e => {
    const q = e.target.closest && e.target.closest('.qmark');
    if (q) showQpop(q);
  });

  document.addEventListener('mouseout', e => {
    const q = e.target.closest && e.target.closest('.qmark');
    if (q) hideQpop();
  });

  document.addEventListener('click', e => {
    const q = e.target.closest && e.target.closest('.qmark');
    if (q) { showQpop(q); e.preventDefault(); }
    else hideQpop();
  });

  window.addEventListener('scroll', hideQpop, true);

  /* 分支前缀下拉：切换时改写分支名并刷新状态 */
  document.addEventListener('change', e => {
    const el = e.target && e.target.closest && e.target.closest('[data-act="git-prefix"]');
    if (!el) return;
    try {
      gitApplyPrefix(el.value || '');
      renderGitUI();
      gitRefresh();
    } catch (err) { }
  });

  /* 分支前缀菜单：点其它地方收起 */
  document.addEventListener('pointerdown', e => {
    const menu = document.getElementById('gitPrefixMenu');
    if (!menu || menu.hidden) return;
    if (e.target.closest && (e.target.closest('#gitPrefixSel') || e.target.closest('#gitPrefixMenu'))) return;
    menu.hidden = true;
  });

  /* 回收站行：右键只有「还原」 */
  document.addEventListener('contextmenu', e => {
    const row = e.target.closest && e.target.closest('.ctr');
    if (!row) return;
    e.preventDefault();
    document.querySelectorAll('.ctrmenu').forEach(m => m.remove());
    const m = document.createElement('div');
    m.className = 'ctrmenu';
    m.innerHTML = `<button class="cvmenu__i" data-act="trash-restore" data-trid="${esc(row.dataset.trid)}">↩ 还原</button>`;
    document.body.appendChild(m);
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.min(e.clientX, innerWidth - w - 8) + 'px';
    m.style.top = Math.min(e.clientY, innerHeight - h - 8) + 'px';
  });

  document.addEventListener('click', e => {
    if (e.target.closest && e.target.closest('.ctrmenu')) return;
    document.querySelectorAll('.ctrmenu').forEach(m => m.remove());
  });

  /* 全站悬浮提示：任何带 title / data-tip 的元素都用同一套气泡 */
  document.addEventListener('mouseover', e => {
    const el = e.target.closest && e.target.closest('[title], [data-tip]');
    if (!el) return;
    if (el.classList && el.classList.contains('qmark')) return;   // 问号单独处理
    saveSettings();
    if (S.settings.tipCanvas === false && el.closest('#canvasList')) return;
    if (S.settings.tipTree === false && el.closest('#tree')) return;
    showQpop(el);
  });

  document.addEventListener('mouseout', e => {
    const el = e.target.closest && e.target.closest('[title], [data-tip]');
    if (el) hideQpop();
  });

  window.addEventListener('resize', () => {
    const pop = notifPopup();
    if (pop && !pop.hidden) placeNotifPop();
  });
}
