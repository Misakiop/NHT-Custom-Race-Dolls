/* ==========================================================================
   ui/part-tree.js
   ========================================================================== */

import { RJW_PARTS } from '../core/data.js';
import { partDisplayName, partSubName } from '../core/i18n.js';
import { RT, S } from '../core/state.js';
import { imgURL } from '../core/texture-cache.js';
import { $, esc, icon, norm } from '../core/utils.js';
import { bodyPartList, origDefsByBid } from '../domain/body-map.js';
import { activeCanvas } from '../domain/model.js';
import { KGROUPS, applyRaceBodyPartValidity, decorFollowBidOf, decorModeOf, groupOf, isDecorPart, missingHideBidOf, sortTree } from '../domain/part-actions.js';
import { stateLabel } from '../services/xml-export.js';
import { activeInspectorPart, winParts } from './detail-windows.js';
import { openModal } from './modal-toast.js';

export function openBidPicker(mode) {
  const c = activeCanvas();
  const p = activeInspectorPart();
  const forWindow = mode === true || mode === 'window';
  const forDecorDmg = mode === 'decorDmg';
  const forMissingHide = mode === 'missingHide';
  const wp = forWindow && S.winSel ? winParts(S.winSel.win, c).find(x => x.key === S.winSel.key) : null;
  if (!c || (forWindow ? !wp : !p)) return;
  RT.bidPickFor = forMissingHide ? 'missingHide' : (forDecorDmg ? 'decorDmg' : (forWindow ? 'window' : 'part'));
  const list = bodyPartList(c);
  const orig = (forDecorDmg || forMissingHide) ? new Map() : origDefsByBid(c);
  const cur = forWindow ? wp.bid : (forMissingHide ? missingHideBidOf(p) : (forDecorDmg ? decorFollowBidOf(p) : p.bid));
  const title = forMissingHide ? '选择触发隐藏的部位' : (forDecorDmg ? '选择跟随伤情的部位' : '选择部位');
  const footNote = forMissingHide
    ? `共 ${list.length} 个部位 · 当所选目标部位在游戏中缺失时，该部位将直接完全隐藏（不留白色剪影）`
    : (forDecorDmg
      ? `共 ${list.length} 个部位 · 选择后该装饰将跟随所选部位的受伤变红 / 伤口 / 包扎 / 缺失状态；选「不跟随伤情」将恢复独立绘制`
      : `共 ${list.length} 个部位${orig.size ? ` · 带 defName 的选择会替换模组原部位` : ''} · 标签=部位来源（默认 / 模组名）· 装饰不需要绑定，导出后游戏按 #0 躯干绘制`);
  openModal(`
    <div class="bidpick">
      <div class="modal__head"><span class="idx">PART</span><h3>${title}</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
      <div class="bidpick__search">${icon('search')}<input class="inp inp--txt" id="bidSearch" placeholder="搜索：耳朵 / ear / 翅膀 / wing / 躯干 / #18" spellcheck="false" autocomplete="off"></div>
      <div class="bidpick__list" id="bidList">${bidRows(list, cur, '', orig, c, RT.bidPickFor)}</div>
      <div class="modal__foot"><span class="mini-note" style="margin:0">${footNote}</span><button class="btn" data-act="close-modal">取消</button></div>
    </div>`);
  setTimeout(() => { const i = $('#bidSearch'); if (i) i.focus(); }, 30);
}

/* 当前画布/种族真正拥有的 bodyPartId 集合；null = 无法判断 */
export function canvasBodyIdx(c) {
  const race = (c && c.race) || {};
  const rp = Array.isArray(race.bodyParts) ? race.bodyParts : null;
  if (rp && rp.length) return new Set(rp.map(x => Number(x.i)));
  const defs = Array.isArray(race.bodyDefs) ? race.bodyDefs : null;
  const bdName0 = String(race.bodyDef || '');
  if (defs && defs.length && bdName0 && !/^human$/i.test(bdName0)) {
    const cur = defs.find(d => d.defName === bdName0);
    if (cur && cur.parts && cur.parts.length) return new Set(cur.parts.map(x => Number(x.i)));
  }
  const bd = String(race.bodyDef || '');
  if (bd && !/^human$/i.test(bd)) return null;      // 有自定义身体但没记录部位 → 未知
  return null;
}

/* 这个部位在当前身体里存在吗（false = 慎用） */
function bidRisky(c, bid) {
  if (bid == null || bid < 0) return false;
  const set = canvasBodyIdx(c);
  if (set) return !set.has(Number(bid));
  const bd = String((c && c.race && c.race.bodyDef) || '');
  // 身体不是原版 Human、又没有部位表：只把“头面部细节”标成慎用（耳朵/眼睛/鼻/下颌/舌），
  // 躯干四肢这类基本部位不动，免得整页都是慎用
  if (bd && !/^human$/i.test(bd)) return bid === 18 || bid === 19;   // 只点出“耳朵”这类最容易踩坑的
  return false;
}

/* 「慎用」的原因说明（悬停提示用） */
function bidRiskyWhy(c, bid) {
  if (bid == null || bid < 0) return '';
  const race = (c && c.race) || {};
  const mod = race.modName || '这个模组';
  const body = race.bodyDef || '未知身体';
  const set = canvasBodyIdx(c);
  const name = (() => {
    const hit = bodyPartList(c).find(([i]) => Number(i) === Number(bid));
    return hit ? hit[1] : `#${bid}`;
  })();

  if (set && !set.has(Number(bid))) {
    return `「${mod}」的身体定义（${body}）里没有 ${name} 这一项。`
      + `选了它：不参与受伤、游戏里也可能不显示（编辑器能画出来，但 NHT 找不到挂载点）。`
      + `建议改选列表里存在的部位。`;
  }
  if (bid === 18 || bid === 19) {
    return `这就是之前卡住的耳朵问题：Miho 用的是 ${body} 身体，原版 #18/#19「耳朵」在这套身体里没有对应记录 → `
      + `选中后耳朵既画不出来、悬停也没有名称/受伤信息。`
      + `可用做法：改成 #13 头部，再打开「置顶重画」调等级（Miho 耳朵现在就是这么做的）。`;
  }
  return '';
}

function bidRows(list, cur, q, origMap, cv, mode) {
  const raw = String(q || '').trim().toLowerCase();
  const k = norm(raw);
  const orig = origMap || new Map();
  const c0 = cv || activeCanvas();
  const rows = [];
  if (mode === 'missingHide') {
    rows.push({ v: -1, t: '— 关闭目标缺失隐藏（按默认规则显示剪影或原样）', n: '关闭 不隐藏 剪影 disable none' });
  } else if (mode === 'decorDmg') {
    rows.push({ v: -1, t: '— 不跟随伤情（独立绘制，不受任何部位伤情影响）', n: '不跟随 独立绘制 无 none independent' });
  } else {
    rows.push({ v: -1, t: '— 装饰贴纸 / 虚拟部位（不绑定 BodyDef，可选纯贴纸或悬停显名）', n: '装饰 贴纸 虚拟部位 decoration sticker virtual' });
  }
  list.forEach(([i, label, src]) => rows.push({
    v: i, t: `#${i} ${label}`, n: `${label} ${i} ${src || ''}`, d: orig.get(i), src: src || '默认',
    risky: bidRisky(c0, i), why: bidRisky(c0, i) ? bidRiskyWhy(c0, i) : '',
  }));
  const hits = !raw ? rows : rows.filter(r => {
    const hay = (r.t + ' ' + r.n + ' ' + (r.d || '')).toLowerCase();
    if (String(r.v) === raw) return true;                    // plain index
    if (hay.includes(raw)) return true;                      // literal text (works for 中文)
    return !!k && norm(hay).includes(k);                     // and the loose form
  });
  if (!hits.length) return `<p class="mini-note" style="padding:12px">没有匹配的部位。</p>`;
  // exact index / word-start matches float to the top, then the rest
  const score = r => {
    const t = r.t.toLowerCase();
    if (String(r.v) === raw) return 0;
    if (new RegExp('(^|[\\s#])' + raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t)) return 1;
    if (t.includes(raw)) return 2;
    return 3;
  };
  hits.sort((a, b) => (a.v === -1 ? -1 : b.v === -1 ? 1 : score(a) - score(b)) || a.v - b.v);
  return hits.map(r => `<button class="bidrow${r.v === cur ? ' is-on' : ''}${r.risky ? ' is-risky' : ''}" data-act="set-bid" data-bid="${r.v}"
      ${r.risky ? `title="${esc(r.why)}"` : ''}>
      ${r.src ? `<em class="bidrow__src">${esc(r.src)}</em>` : ''}
      ${r.risky ? `<em class="bidrow__bad" title="${esc(r.why || '这个种族的身体里没有该部位：不参与受伤，游戏里可能不显示')}">慎用</em>` : ''}
      <b>${esc(r.t)}</b>
      ${r.d ? `<em class="bidrow__def">${esc(r.d)} · 替换</em>` : ''}
      ${r.v === cur ? '<i>当前</i>' : ''}
    </button>`).join('');
}

export function filterBidList(q) {
  const box = $('#bidList');
  const c = activeCanvas();
  if (!box || !c) return;
  const pCur = activeInspectorPart();
  const cur = RT.bidPickFor === 'window'
    ? (winParts(S.winSel.win, c).find(x => x.key === S.winSel.key) || {}).bid
    : (RT.bidPickFor === 'missingHide' ? missingHideBidOf(pCur)
      : (RT.bidPickFor === 'decorDmg' ? decorFollowBidOf(pCur) : (pCur ? pCur.bid : -2)));
  const orig = (RT.bidPickFor === 'decorDmg' || RT.bidPickFor === 'missingHide') ? new Map() : origDefsByBid(c);
  box.innerHTML = bidRows(bodyPartList(c), cur, q, orig, c, RT.bidPickFor);
}

export function renderTree() {
  const c = activeCanvas();
  const box = $('#tree');
  if (!c) { box.innerHTML = ''; return; }
  applyRaceBodyPartValidity(c);
  const groups = KGROUPS.map(g => {
    const list = sortTree(c.parts.filter(p => groupOf(p) === g.k && !(c.rjw === false && p.source === 'rjw')));
    const closed = S.ui.allClosed ? !S.ui.closed[g.k] : !!S.ui.closed[g.k];
    const ico = g.tag
      ? `<span class="grp__tag">${g.tag}</span>`
      : g.mask
        ? `<span class="ico" style="-webkit-mask-image:url('${imgURL(g.mask)}');mask-image:url('${imgURL(g.mask)}')"></span>`
        : `<span class="ico ico--svg">${icon(g.icon)}</span>`;
    const hideEmpty = g.k === 'rjw' && !c.rjw && !list.length;
    const emptyHint = g.k === 'rjw'
      ? (RJW_PARTS.length
        ? (c.rjw ? '正在同步 RJW 部位…' : 'RJW 开关已关闭 · 在画布工具栏或画布属性中打开')
        : '未载入 RJW Genitalia 数据')
      : '暂无部位';
    return `<div class="grp${closed ? ' is-closed' : ''}" data-grp="${g.k}">
      <div class="grp__head" data-act="group" data-k="${g.k}">
        <span class="grp__chev">${icon('chev')}</span>
        ${ico}
        <b>${g.label}</b><span class="n">${list.length}</span>
        ${(g.k === 'body' || g.k === 'organ' || g.k === 'bone') ? `<button class="row__act grp__adddecor" data-act="group-add-decor" data-k="${g.k}" style="width:auto;padding:0 5px;font-size:10px;line-height:16px;color:#e3b558" title="在这一栏新建装饰贴纸 / 虚拟部位（仅在${g.label}视图显示，不依赖种族 BodyDef）">+装饰</button>` : ''}
        <button class="row__act grp__add" data-act="group-add" data-k="${g.k}" title="在这一栏新建部位（再到素材里点贴图）">${icon('plus')}</button>
        <button class="row__act${list.length && list.every(p => p.locked) ? ' is-active' : ''}" data-act="group-lock" data-k="${g.k}" title="锁定 / 解锁这一栏的全部部位（只影响本栏）">${icon(list.length && list.every(p => p.locked) ? 'lock' : 'unlock')}</button>
        <button class="row__act" data-act="group-vis" data-k="${g.k}" title="显示 / 隐藏整组">${icon(list.some(p => p.vis) ? 'eye' : 'eyeoff')}</button>
      </div>
      <div class="grp__body">${list.map(rowHTML).join('') || `<div style="padding:4px 0 6px 18px;font-size:10px;color:#4d555a">${emptyHint}</div>`}</div>
    </div>`;
  }).join('');

  box.innerHTML = groups;
  renderTrayBar(c);
  $('#partCount').textContent = c.parts.length;
}

function renderTrayBar(c) {
  const bar = $('#trayBar');
  if (!bar) return;
  if (!c || !c.detached.length) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="traybar__head">${icon('scissors')}已拆卸部位<span class="n">${c.detached.length}</span></div>
    ${c.detached.map(p => `<div class="tray__row" data-act="select-detached" data-uid="${p.uid}">
      <span>${esc(p.name)} <em style="font:9px/1 var(--font-mono);font-style:normal;color:#4d555a">#${p.bid >= 0 ? p.bid : '—'}</em></span>
      <button data-act="reattach" data-uid="${p.uid}">装回</button>
      <button data-act="delete-part" data-uid="${p.uid}" style="color:#e2564a;border-color:rgba(226,86,74,.35)">删除</button>
    </div>`).join('')}`;
}

function rowHTML(p) {
  const sel = p.uid === S.sel;
  const cls = ['row'];
  if (sel) cls.push('is-on');
  if (p.state === 'missing') cls.push('is-missing');
  if (!p.vis) cls.push('is-hidden');
  if (p.raceOff) cls.push('is-raceoff', 'has-restore');
  return `<div class="${cls.join(' ')}" data-act="select" data-uid="${p.uid}" draggable="true" title="拖动可以排序 / 换栏">
    <span class="row__dot s-${p.state}" title="${stateLabel(p.state)}"></span>
    <span class="row__name">${esc(partDisplayName(p))}${p.followDetected ? ' <span class="pill pill--a" style="height:14px;padding:0 4px" title="可自动变换：读取小人实际 HAR bodyAddon 的贴图 / 颜色 / 旋转">自动</span>' : ''}${isDecorPart(p) ? (decorModeOf(p) === 'named' ? ' <span class="pill pill--a" style="height:14px;padding:0 4px" title="虚拟部位：不依赖种族 BodyDef，悬停时显示自定义名称">虚拟</span>' : ' <span class="pill" style="height:14px;padding:0 4px;color:#e3b558;border-color:rgba(227,181,88,.4)" title="纯装饰贴纸：仅绘制、点击穿透，不依赖种族 BodyDef">贴纸</span>') : ''}${p.custom ? ' <span class="pill pill--a" style="height:14px;padding:0 4px">自定</span>' : ''}${p.raceOff ? (p.skel2Missing
      ? ' <span class="pill race-off-pill" title="来源骨骼：这个种族 BodyDef 里没有这根骨骼的槽位，已关闭">骨骼未匹配</span>'
      : ' <span class="pill race-off-pill" title="这个种族 BodyDef 里没有这个部位，已关闭">种族无此部位</span>') : ''}${p.hbBad ? ` <span class="pill" style="height:14px;padding:0 4px;color:#e2564a;border-color:rgba(226,86,74,.45)" title="命中框异常（${esc(String(p.hbBad))}）：打开检查器点「设为可见框」即可修好">框异常</span>` : ''}<em>${esc(partSubName(p))}</em></span>
    <span class="row__id">#${p.bid >= 0 ? p.bid : '—'}</span>
    ${p.raceOff && !p.skel2Missing ? `<button class="row__act race-restore" data-act="part-race-restore" data-uid="${p.uid}" title="还原：即使种族没有这个部位，也强制使用">${icon('rot')}</button>` : ''}
    <button class="row__act${p.vis ? '' : ' is-active'}" data-act="toggle-vis" data-uid="${p.uid}" title="显示 / 隐藏">${icon(p.vis ? 'eye' : 'eyeoff')}</button>
    <button class="row__act${p.locked ? ' is-active' : ''}" data-act="toggle-lock" data-uid="${p.uid}" title="锁定位置">${icon(p.locked ? 'lock' : 'unlock')}</button>
  </div>`;
}
