/* ==========================================================================
   ui/hair-pane.js
   ========================================================================== */

import { ASSETS } from '../core/data.js';
import { RT, S } from '../core/state.js';
import { imgURL } from '../core/texture-cache.js';
import { esc, icon, round } from '../core/utils.js';
import { ahogeKeyOf, findBackHair, hairColorModeOn, hairCustomFolderOf, hairFlagsHTML, hairIsBackName, hairIsSideDirName, hairLayersHTML, hairOffsetInfo, hairOffsetShift, hairPathIsBackDir, hairSubCatOf, hairTintPartsInfo, lockVanillaHairControls } from '../domain/hair.js';
import { activeCanvas } from '../domain/model.js';
import { hairStatusHTML } from '../domain/validation.js';
import { scanSavedHairAssets } from '../services/art-store.js';
import { upperFirst } from './canvas-list.js';
import { displayGroupName } from './library-pane.js';
import { toast } from './modal-toast.js';

function hairSectionHTML(c) {
  return `  <div class="sec">
    <div class="sec__h"><b>发型 HAIR</b><span class="tagx">模组自绘</span></div>
    <div class="swrow">
      <button class="switch${c.hairFitEnabled ? ' is-on' : ''}" data-act="hairfit-toggle" role="switch"
        aria-checked="${c.hairFitEnabled ? 'true' : 'false'}"
        title="发型重绘：在 NHT 画完头发之后，再按这里的参数补画一遍"><i></i></button>
      <div style="min-width:0">
        <b>发型重绘<span class="qmark" title="发型重绘：在原有头发之上再补画一遍，用这里的位置/缩放/层级参数。主要是让「非 HAR 发型」（原版 HairDef，如 RatKin/Wolfein 那种没有 bodyAddon 的种族）也能显示发色；HAR 种族用它微调。注意：重画只还原贴图，会盖住该部位原有的疤痕/伤口表现。">?</span></b>
      </div>
    </div>
    <div class="field haronly" style="margin-top:6px"><label>缩放 / 偏移X / 偏移Y</label><div class="ctl num3">
      <input class="inp" type="number" data-f="c.hfs" value="${((c.hairFit && c.hairFit.scale) || 0.78).toFixed(3)}" step="0.001" min="0.1" max="3">
      <input class="inp" type="number" data-f="c.hfx" value="${((c.hairFit && c.hairFit.offsetX) || 0).toFixed(3)}" step="0.001">
      <input class="inp" type="number" data-f="c.hfy" value="${((c.hairFit && c.hairFit.offsetY) || -0.21).toFixed(3)}" step="0.001">
    </div></div>
    <div class="swrow" style="margin-top:6px">
      <button class="switch${c.hairFitUseWhenOff ? ' is-on' : ''}" data-act="hairfit-useoff" role="switch"
        aria-checked="${c.hairFitUseWhenOff ? 'true' : 'false'}"
        title="把这套缩放 / 偏移 / 层级写进补丁（NHTCD_HairFit_*）；关闭时游戏用默认值"><i></i></button>
      <div style="min-width:0">
        <b>${c.hairFitUseWhenOff ? '导出发型坐标：开' : '导出发型坐标：关'}</b>
        <span>${c.hairFitUseWhenOff ? '补丁写入 NHTCD_HairFit_*，游戏按这里的数值绘制' : '补丁不写参数，游戏用默认值 0.78 / -0.21'}</span>
      </div>
    </div>
    <div class="swrow" style="margin-top:6px">
      <button class="switch${hairColorModeOn(c) ? ' is-on' : ''}" data-act="hair-color-mode" role="switch"
        aria-checked="${hairColorModeOn(c) ? 'true' : 'false'}"
        title="开启后：头发保留贴图原本的颜色，不会叠加小人的发色染色（身体部位仍默认彩色）；关闭后：头发跟随小人发色染色"><i></i></button>
      <div style="min-width:0">
        <b data-role="hair-color-mode-title">${hairColorModeOn(c) ? '发型保留原图色（不跟随发色）：开' : '发型保留原图色（不跟随发色）：关'}</b>
        <span data-role="hair-color-mode-desc">${hairColorModeOn(c) ? '游戏里头发按贴图原色显示，不随小人发色染色（身体部位仍默认彩色）' : '游戏里头发会跟随小人发色染色；若使用自带颜色的成品发型图，请打开此开关'}</span>
      </div>
    </div>
    <div class="swrow" style="margin-top:6px">
      <button class="switch${c.hairTintShow === false ? '' : ' is-on'}" data-act="hair-tint-toggle" role="switch"
        aria-checked="${c.hairTintShow === false ? 'false' : 'true'}" title="关闭后头发按原图显示（不上色）"><i></i></button>
      <div style="min-width:0"><b>${c.hairTintShow === false ? '已隐藏发色' : '显示发色'}</b>
        <span>只影响编辑器预览</span></div>
      ${hairFlagsHTML(c)}
    </div>
    <div class="field" style="margin-top:6px"><label>发色（预览）</label><div class="ctl">
      <input class="inp" type="color" data-f="c.htint" value="${esc(c.hairTint || '#c8b48a')}"
        style="width:44px;flex:0 0 44px;padding:2px" title="仅编辑器预览：游戏里用的是小人自己的发色">
      <button class="btn btn--sm" data-act="hair-tint-reset" title="恢复默认发色">重置</button>
      <span class="mini-note" style="margin:0">按正片叠底上色，接近游戏里的效果</span>
    </div></div>
    <div class="rowline" style="margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
      <button class="btn btn--sm" data-act="hair-prev-pick">${icon('eye')}选择预览头发</button>
      <button class="btn btn--sm" data-act="hair-prev-toggle">${icon(c.hairPreviewShow === false ? 'eye' : 'eyeoff')}${c.hairPreviewShow === false ? '显示预览' : '隐藏预览'}</button>
      <button class="btn btn--sm${c.hairLocked ? ' btn--on' : ''}" data-act="hair-lock-fit">${icon(c.hairLocked ? 'lock' : 'unlock')}${c.hairLocked ? '已锁定' : '锁定头发'}</button>
      <button class="btn btn--sm${c.hairFrameHide ? ' btn--on' : ''}" data-act="hair-frame" title="隐藏画布上头发预览的角标文字与缩放手柄">${icon('grid')}${c.hairFrameHide ? '已隐藏边框' : '隐藏预览边框'}</button>
    </div>
    <div class="field" style="margin-top:6px"><label>层级</label><div class="ctl">
      <input class="inp" type="number" data-f="c.hlp" step="1" min="0" max="29"
        style="flex:0 0 66px;min-width:66px"
        value="${Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer : (Number.isFinite(c.hairLayer) ? c.hairLayer : 29)}"
        title="主层层级 0–29（编辑器显示 + 写入补丁）">
    </div></div>
    <p class="mini-note" style="margin:2px 0 0">主层层级 · 越大越靠上（后背层固定画在所有部位之下）</p>
    <p class="mini-note offnote">层级同时用于<b class="hl">编辑器显示</b>和<b class="hl">写入补丁</b>（主层 / 后背层各一个）。</p>
    ${c.race && c.race.hairDefCount ? `<p class="mini-note" style="color:#e3b558;margin:4px 0 0">这张画布是「原版 HairDef」头发：缩放/偏移的用法和 HAR 发型完全一样 —— 滚轮缩放、拖动移位，调完就是游戏里的效果。</p>` : ''}
    <div class="sec" style="margin-top:8px">
      <div class="sec__h"><b>发型组合 HAIR LAYERS</b><span class="tagx">组合卡片 · 每卡独立</span></div>
      <p class="mini-note" style="margin:2px 0 6px">每张卡可匹配 <b>HairDef</b> / <b>addon</b>，或设为<b style="color:#6ad1a6">固定(画布)</b>（固定使用指定发型，贴图自动保存到 <code>Textures/${esc(hairCustomFolderOf(c))}/</code> 跟随画布保存）。</p>
      <div id="hairSetList">${hairLayersHTML(c)}</div>
      <div class="rowline" style="margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button class="btn btn--sm" data-act="hair-set-new-fixed" title="新建一张固定发型卡：游戏内不匹配小人发型，直接画这张卡里的贴图，并随画布保存">＋ 新建固定发型卡</button>
        <button class="btn btn--sm" data-act="hair-set-new" title="新建一张按 HairDef / Addon 匹配的组合卡">＋ 新建匹配卡片</button>
        <button class="btn btn--sm" data-act="hair-set-clear-all" style="grid-column:1 / -1" title="删除所有组合卡片">清空全部</button>
      </div>
    </div>
  </div>

  <div class="sec">
    <div class="sec__h"><b>高级 ADVANCED</b><span class="tagx">显示 / 偏移联动</span></div>
    <div class="field" style="margin-top:2px"><label>骨骼 / 器官视图显示</label><div class="ctl">
      <span class="mini-note" style="margin:0 8px 0 0">${c.hairShowInXray ? '显示头发' : '隐藏头发'}</span>
      <button class="switch${c.hairShowInXray ? ' is-on' : ''}" data-act="hair-xray" role="switch" style="margin-left:auto"
        aria-checked="${c.hairShowInXray ? 'true' : 'false'}"
        title="骨骼 / 器官视图里是否显示头发（默认不显示）"><i></i></button>
    </div></div>
    <div class="swrow" style="margin-top:6px">
      <button class="switch${c.hairFollowOffset !== false ? ' is-on' : ''}" data-act="hair-follow" role="switch"
        aria-checked="${c.hairFollowOffset !== false ? 'true' : 'false'}"
        title="让发型跟着「导出偏移」一起移动：导出时自动按画布偏移调整发型坐标（默认开启）"><i></i></button>
      <div style="min-width:0">
        <b>发型跟随偏移</b>
        <span>${hairOffsetInfo(c)}</span>
      </div>
    </div>
    <div class="swrow" style="margin-top:6px">
      <button class="switch${c.hairTintPartsSync !== false ? ' is-on' : ''}" data-act="hair-tint-parts-sync" role="switch"
        aria-checked="${c.hairTintPartsSync !== false ? 'true' : 'false'}"
        title="只影响编辑器预览：开启后，勾了「跟随发色」的部位按上方发色预览；关闭则显示原贴图"><i></i></button>
      <div style="min-width:0">
        <b>部位跟随发色预览</b>
        <span>${hairTintPartsInfo(c)}</span>
      </div>
    </div>
    ${(() => {
      const sh = hairOffsetShift(c);
      if (!c.hairFitEnabled || c.hairFollowOffset !== false) return '';
      if (!sh.ox && !sh.oy) return '';
      const sx = (sh.ox > 0 ? '+' : '') + round(sh.ox, 1);
      const sy = (sh.oy > 0 ? '+' : '') + round(sh.oy, 1);
      return `<p class="mini-note warnline">⚠ 画布设置了导出偏移（X ${sx} / Y ${sy}），但发型的偏移不会跟着移动：导出后头发会与身体错开同样的距离。建议打开「发型跟随偏移」。</p>`;
    })()}
    <p class="mini-note">HAR 种族（如米莉拉）的头发是附加件，模组按这些参数自绘：缩放 1 = 铺满整身，偏移以身高为单位（负值向上）。</p>
  </div>`;
}

/* 只要当前就在 HAR 分栏，立刻重绘它，让开关按钮的状态跟上 */

/* HAR 面板的开关状态就地同步（不重建 DOM，避免闪烁/丢焦点） */
export function syncHairSwitches() {
  try {
    const c = activeCanvas();
    if (!c) return;
    const pane = document.getElementById('paneHair');
    if (!pane) return;
    const state = {
      'hairfit-toggle': !!c.hairFitEnabled,
      'hairfit-useoff': !!c.hairFitUseWhenOff,
      'hair-color-mode': hairColorModeOn(c),
      'hair-tint-toggle': c.hairTintShow !== false,
      'hair-tint-parts-sync': c.hairTintPartsSync !== false,
      'hair-back': c.hairBackShow !== false,
      'hair-xray': !!c.hairShowInXray,
      'hair-follow': c.hairFollowOffset !== false,
    };
    pane.querySelectorAll('.switch[data-act]').forEach(el => {
      const act = el.dataset.act;
      if (!(act in state)) return;
      el.classList.toggle('is-on', state[act]);
      el.setAttribute('aria-checked', state[act] ? 'true' : 'false');
    });
    const hcmTitle = pane.querySelector('[data-role="hair-color-mode-title"]');
    if (hcmTitle) hcmTitle.textContent = state['hair-color-mode']
      ? '发型保留原图色（不跟随发色）：开'
      : '发型保留原图色（不跟随发色）：关';
    const hcmDesc = pane.querySelector('[data-role="hair-color-mode-desc"]');
    if (hcmDesc) hcmDesc.textContent = state['hair-color-mode']
      ? '游戏里头发按贴图原色显示，不随小人发色染色（身体部位仍默认彩色）'
      : '游戏里头发会跟随小人发色染色；若使用自带颜色的成品发型图，请打开此开关';
    // 锁定头发：文字 + 图标 + 高亮都要跟着变（之前只改数据，按钮看起来没反应）
    const lockBtn = pane.querySelector('[data-act="hair-lock-fit"]');
    if (lockBtn) {
      const on = !!c.hairLocked;
      lockBtn.classList.toggle('btn--on', on);
      lockBtn.innerHTML = icon(on ? 'lock' : 'unlock') + (on ? '已锁定' : '未锁定');
      lockBtn.title = on ? '头发已锁定，点击解锁' : '锁定头发：对齐好后防止被拖动';
    }
  } catch (e) { }
}

export function refreshHairPaneIfActive() {
  try { if (S.tab === 'hair') renderHairPane(); } catch (e) { }
}

function hairPickNum(x) {
  const m = String((x && (x.n || x.p)) || '').match(/(\d+)/);
  return m ? Number(m[1]) : 999999;
}

function hairPickData() {
  const list = [];
  const seen = new Set();
  const sigs = new Set();
  const sigNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
  // 按真实路径文件名去重（剥掉 assets/<mod>/ 和 .png），不再用剥离过方向后缀的显示名 n 去重，
  // 防止 Front_south / Front_east / Front_north 或 Rear_south / Rear_west 互相误吞
  const sigOf = (p) => {
    const clean = String(p || '').replace(/\\/g, '/').replace(/^assets\/[^/]+\//i, '').replace(/\.png$/i, '');
    const parts = clean.split('/').filter(Boolean);
    const file = parts.length ? parts[parts.length - 1] : '';
    const dir = parts.slice(-4, -1).map(s => s.toLowerCase()).join('/');
    return sigNorm(file) + '|' + dir;
  };
  const groupOf = h => displayGroupName(h.g || h.modKey || h.mod || '').replace(/^模组\s*·\s*/, '');
  const add = (p, n, g, aFlag, bFlag, subVal) => {
    if (!p || seen.has(p)) return;
    const sig = sigOf(p);
    if (sigs.has(sig)) return;
    seen.add(p);
    sigs.add(sig);
    const isBack = !hairIsSideDirName(p) && !!bFlag;
    const hb = isBack || !!findBackHair(p);
    const ha = !!aFlag || !!ahogeKeyOf(p);
    const sub = String(subVal || hairSubCatOf(p) || '').trim();
    list.push({ p, n, m: groupOf({ g, modKey: g }), sub, a: !!aFlag, b: isBack, hb, ha });
  };
  (typeof RT.HAIRS !== 'undefined' ? RT.HAIRS : []).forEach(h => {
    if (!h || !h.p) return;
    const fn = h.p.split('/').pop();
    const n = h.n || fn;
    add(h.p, n, h.g || h.modKey || h.mod || '', !!h.a || /ahoge|uppermore/i.test(h.p),
      !!h.b || hairPathIsBackDir(h.p) || hairIsBackName(fn) || /(^|[\/_-])lower([\/_-]|$)/i.test(h.p) || /(^|[\/_-])hair[_-]?back([\/_-]|$)/i.test(h.p) || /(^|[\/_-])back([\/_.-]|$)/i.test(h.p) || /backhair/i.test(h.p),
      h.sub || '');
  });
  ASSETS.forEach(a => {
    if (!a || !a.p) return;
    if (!/hair/i.test(a.p) && !/hair/i.test(a.n || '')) return;
    const fn = a.p.split('/').pop();
    add(a.p, a.n || fn, a.g || a.modKey || a.mod || '',
      /ahoge|uppermore/i.test(a.p),
      hairPathIsBackDir(a.p) || hairIsBackName(fn) || /(^|[\/_-])lower([\/_-]|$)/i.test(a.p) || /(^|[\/_-])hair[_-]?back([\/_-]|$)/i.test(a.p) || /(^|[\/_-])back([\/_.-]|$)/i.test(a.p) || /backhair/i.test(a.p), '');
  });
  return list.filter(x => {
    if (RT.hairPickHideAhoge && x.a) return false;
    if (RT.hairPickHideBack && x.b) return false;
    return true;
  });
}

function hairPickBodyHTML() {
  const items = hairPickData();
  if (!items.length) return '<p class="mini-note" style="padding:10px">没有符合当前筛选的发型。</p>';
  const groups = new Map();
  items.forEach(x => {
    const key = x.m || '其它';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(x);
  });
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const sortRows = arr => {
    const rows = arr.slice();
    if (RT.hairPickSort === 'asc') rows.sort((a, b) => hairPickNum(a) - hairPickNum(b) || String(a.n).localeCompare(String(b.n)));
    if (RT.hairPickSort === 'desc') rows.sort((a, b) => hairPickNum(b) - hairPickNum(a) || String(a.n).localeCompare(String(b.n)));
    return rows;
  };
  const renderGrid = rows => `<div class="grid">${rows.slice(0, 300).map(x => `
        <button class="tile tile--hair" data-act="hair-prev-set" data-p="${esc(x.p)}" title="${esc(x.p)}">
          <span class="tile__img"><i style="background-image:url('${imgURL(x.p)}')"></i></span>
          <b>${esc(upperFirst(x.n))}</b>
          ${(x.hb || x.ha) ? `<span class="hair-badges">${x.hb ? '<em class="hb hb--b" title="有后脑层">B</em>' : ''}${x.ha ? '<em class="hb hb--d" title="有呆毛">D</em>' : ''}</span>` : ''}
        </button>`).join('')}</div>`;
  return ordered.map(([mod, arr]) => {
    const hasSubs = arr.some(x => !!x.sub);
    let inner = '';
    if (hasSubs) {
      const bySub = new Map();
      arr.forEach(x => {
        const sc = x.sub || '默认';
        if (!bySub.has(sc)) bySub.set(sc, []);
        bySub.get(sc).push(x);
      });
      inner = [...bySub.entries()]
        .sort((a, b) => (a[0] === '默认' ? 1 : b[0] === '默认' ? -1 : a[0].localeCompare(b[0], 'zh')))
        .map(([sub, list]) => `<details class="fold" open style="margin-left:10px">
          <summary>${esc(sub)} <span style="opacity:.6">（${list.length}）</span></summary>
          ${renderGrid(sortRows(list))}
        </details>`).join('');
    } else {
      inner = renderGrid(sortRows(arr));
    }
    return `<details class="fold">
      <summary>${esc(mod)} <span style="opacity:.6">（${arr.length}）</span></summary>
      ${inner}
    </details>`;
  }).join('') + '<p class="mini-note" style="margin:6px 0 0">每组最多显示 300 张；可用上方导入更多，或按名称搜索。</p>';
}

export function renderHairPickBody() {
  const box = document.getElementById('hairPickList');
  if (box) box.innerHTML = hairPickBodyHTML();
}

export function closeHairPickFloat() {
  const el = document.getElementById('hairPickFloat');
  if (el) el.remove();
}

export function openHairPickModal() {
  const c = activeCanvas(); if (!c) return;
  const old = document.getElementById('hairPickFloat');
  if (old) { old.remove(); return; }
  // 打开弹窗时异步重扫磁盘 assets/，补齐新放入或新导入的发型并实时刷新列表
  try {
    scanSavedHairAssets(true).then(n => {
      if (n > 0 && document.getElementById('hairPickFloat')) renderHairPickBody();
    });
  } catch (e) { }
  if (!hairPickData().length && !(typeof RT.HAIRS !== 'undefined' && RT.HAIRS.length)) {
    toast('素材库/发型里还没有贴图，先「导入发型」或「导入素材」', true);
    return;
  }
  const html = `
  <div id="hairPickFloat" class="hpfloat">
    <div class="hpfloat__bar" id="hairPickBar">
      <span class="idx">HAIR</span><b>选择预览头发</b>
      <i>拖动标题移动 · 拖右下角缩放</i>
      <button class="iconbtn x" data-act="hair-pick-close" title="关闭">${icon('x')}</button>
    </div>
    <div class="hpfloat__body">
      <p class="mini-note">按模组分组。点一张贴图作为编辑器里的头发预览；窗口不会挡住画布，可随时拖动/缩放。</p>
      <div class="rowline" style="margin:0 0 7px;gap:7px;align-items:center;flex-wrap:wrap">
        <button class="btn btn--sm" data-act="hair-import">${icon('plus')}导入模组发型…</button>
        <label class="hpick-chk"><input type="checkbox" id="hpHideAhoge" ${RT.hairPickHideAhoge ? 'checked' : ''}>隐藏呆毛</label>
        <label class="hpick-chk"><input type="checkbox" id="hpHideBack" ${RT.hairPickHideBack ? 'checked' : ''}>隐藏后脑层</label>
        <label class="hpick-chk">排序
          <select class="inp hpick-sort" id="hpSort">
            <option value="default"${RT.hairPickSort === 'default' ? ' selected' : ''}>默认</option>
            <option value="asc"${RT.hairPickSort === 'asc' ? ' selected' : ''}>数值 ↑</option>
            <option value="desc"${RT.hairPickSort === 'desc' ? ' selected' : ''}>数值 ↓</option>
          </select>
        </label>
      </div>
      <div id="hairPickList">${hairPickBodyHTML()}</div>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  const box = document.getElementById('hairPickFloat');
  const bar = document.getElementById('hairPickBar');
  const vw = window.innerWidth, vh = window.innerHeight;
  box.style.width = Math.min(640, Math.max(380, vw * 0.42)) + 'px';
  box.style.height = Math.min(760, Math.max(420, vh * 0.74)) + 'px';
  let d = null;
  bar.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    const r = box.getBoundingClientRect();
    d = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    try { bar.setPointerCapture(e.pointerId); } catch (err) { }
  });
  bar.addEventListener('pointermove', e => {
    if (!d) return;
    e.preventDefault();
    const w = box.offsetWidth, h = box.offsetHeight;
    const x = Math.max(4, Math.min(window.innerWidth - w - 4, e.clientX - d.dx));
    const y = Math.max(4, Math.min(window.innerHeight - 40, e.clientY - d.dy));
    box.style.left = x + 'px';
    box.style.top = y + 'px';
    box.style.right = 'auto';
    box.style.bottom = 'auto';
  });
  const end = () => { d = null; };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}

export function normalizeHairFlags() {
  (typeof RT.HAIRS !== 'undefined' ? RT.HAIRS : []).forEach(h => {
    if (!h || !h.p) return;
    if (hairIsSideDirName(h.p)) { h.b = false; return; }
    const fn = h.p.split('/').pop();
    if (hairPathIsBackDir(h.p) || hairIsBackName(fn) || /(^|[\/_-])lower([\/_-]|$)/i.test(h.p)) h.b = true;
  });
}

export function renderHairPane() {
  const pane = document.getElementById('paneHair');
  try { scanSavedHairAssets(); } catch (e) { }
  if (!pane) return;
  const c = activeCanvas();
  if (!c) {
    pane.innerHTML = '<p class="mini-note" style="padding:14px">先在左边选一张画布。</p>';
    return;
  }
  normalizeHairFlags();
  const head = `<div class="selhead"><div class="selhead__badge">${esc(String(c.doll || '').slice(0, 1).toUpperCase())}</div>
    <div class="selhead__t"><b>${esc(c.title || '')}</b><span>${esc(c.doll || '')} · 发型显示设置</span></div></div>`;
  pane.classList.add('is-hair');
  pane.innerHTML = head + (typeof hairSectionHTML === 'function' ? hairSectionHTML(c) : '') + hairStatusHTML(c);
  try { lockVanillaHairControls(c, pane); } catch (e) { }
}
