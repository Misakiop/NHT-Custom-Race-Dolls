/* ==========================================================================
   ui/inspector.js
   ========================================================================== */

import { PROSTH, RJW_BY_DOLL, RJW_FORM_NAMES, RJW_PARTS } from '../core/data.js';
import { hitBox, overLevelOf, sortParts, visBox } from '../core/geometry.js';
import { scheduleHarBadgeRefresh } from '../core/history.js';
import { isPartPanelAdjustable, partDisplayName } from '../core/i18n.js';
import { RT, S } from '../core/state.js';
import { imgDim, imgURL, prettyAsset } from '../core/texture-cache.js';
import { $, clamp, esc, icon, round } from '../core/utils.js';
import { bidLabel, defNameSlug, origDefsByBid, partDefName, safeDefName } from '../domain/body-map.js';
import { NHT_BODY_SCOPES, canvasRaceKey, displayHeightRow, displayLinkBar, exportYConvRow, normalizeBodyScopes, outlineTransformOf, resolveRaceScopeWinners, rjwCounts, scopeLabelZh } from '../domain/canvas-scope.js';
import { harHairOf } from '../domain/hair.js';
import { activeCanvas, rjwDefOfPart, rjwSourceDoll, selPart } from '../domain/model.js';
import { decorFollowBidOf, decorModeOf, isDecorPart, missingHideBidOf } from '../domain/part-actions.js';
import { TPL_CATS, ensureCanvasTplMeta, tplAppliedLabel, tplCandidatesFor } from '../domain/template-source.js';
import { autoMaskOfPath } from '../services/custom-textures.js';
import { exportFit } from '../services/xml-export.js';
import { isCommonCanvas } from './canvas-list.js';
import { WIN_DEF, selVarPart, selWinPart, winParts } from './detail-windows.js';
import { BANDAGE_LABELS, WOUNDS, renderKindChips } from './stage.js';

/* ==========================================================================
   RENDER: inspector
   ========================================================================== */

/* 记住哪些折叠是展开的：面板重绘（自动同步）后恢复，否则一展开就又被收回 */
const OPEN_FOLDS = new Set();

function foldKey(d) {
  const sm = d.querySelector('summary');
  return sm ? ('f:' + sm.textContent.trim()) : '';
}

function snapshotFolds(pane) {
  if (!pane) return;
  pane.querySelectorAll('details').forEach(d => {
    const k = foldKey(d);
    if (!k) return;
    if (d.open) OPEN_FOLDS.add(k); else OPEN_FOLDS.delete(k);
  });
}

function restoreFolds(pane) {
  if (!pane) return;
  pane.querySelectorAll('details').forEach(d => {
    const k = foldKey(d);
    if (!k) return;
    if (OPEN_FOLDS.has(k)) d.open = true;
    if (!d.dataset.foldBound) {
      d.dataset.foldBound = '1';
      d.addEventListener('toggle', () => {
        const key = foldKey(d);
        if (!key) return;
        if (d.open) OPEN_FOLDS.add(key); else OPEN_FOLDS.delete(key);
      });
    }
  });
}

export function renderInspector() {
  const pane = $('#paneInspect');
  snapshotFolds(pane);                    // 记住当前展开的折叠
  if (S.varSel && S.tab !== 'global') {
    const vp = selVarPart();
    if (vp) {
      pane.innerHTML = partInspector(vp);
      pane.classList.add('is-part');
      restoreFolds(pane);
      renderKindChips();
      return;
    }
    S.varSel = null;
  }
  if (S.winSel && S.tab !== 'global') {
    const wp = selWinPart();
    pane.innerHTML = wp ? partInspector(wp) : winPartInspector();
    pane.classList.toggle('is-part', !!wp);
    restoreFolds(pane);
    renderKindChips();
    return;
  }
  const p = S.tab === 'global' ? null : selPart();
  pane.innerHTML = p ? partInspector(p) : canvasInspector(activeCanvas());
  pane.classList.toggle('is-part', !!p);
  restoreFolds(pane);
  scheduleHarBadgeRefresh();
  if (!p) enhanceGlobalFolds(pane);
  renderKindChips();
}

function enhanceGlobalFolds(pane) {
  if (!pane) return;
  if (!S.ui.globalOpen) S.ui.globalOpen = {};
  const saved = S.ui.globalOpen;
  const secs = [...pane.querySelectorAll(':scope > .sec')];
  secs.forEach(sec => {
    const head = sec.querySelector('.sec__h');
    if (!head) return;
    const title = String((head.querySelector('b') || {}).textContent || '').trim();
    if (!title) return;
    const isCore = /画布/.test(title);
    const open = Object.prototype.hasOwnProperty.call(saved, title) ? !!saved[title] : isCore;
    const det = document.createElement('details');
    det.className = 'gfold' + (isCore ? ' gfold--core' : '');
    det.open = open;
    const sum = document.createElement('summary');
    sum.appendChild(head);
    const body = document.createElement('div');
    body.className = 'gfold__body';
    while (sec.firstChild) body.appendChild(sec.firstChild);
    det.appendChild(sum);
    det.appendChild(body);
    sec.replaceWith(det);
    det.addEventListener('toggle', () => { saved[title] = det.open; });
  });
}

function winPartInspector() {
  const { win, key } = S.winSel;
  const def = WIN_DEF[win];
  const p = winParts(win, activeCanvas()).find(x => x.key === key);
  if (!def || !p) return `<div class="empty"><b>窗口部位已不存在</b><p>它可能随画布切换被移除了。</p></div>`;
  const c = activeCanvas();
  const orig = origDefsByBid(c).get(p.bid);
  return `
  <div class="selhead">
    <div class="selhead__badge">${esc(String(p.bid >= 0 ? p.bid : '＋'))}</div>
    <div class="selhead__t"><b>${esc(p.name || p.label || key)}</b><span>${esc(def.title)} · ${esc(key)}</span></div>
    <span class="pill pill--a">窗内部件</span>
  </div>

  <div class="rowline" style="margin:0 0 6px">
    <button class="btn btn--xs" data-act="global-props">${icon('layers')}全局属性</button>
    <button class="btn btn--xs" data-act="win-sel-clear">${icon('x')}取消选择</button>
  </div>

  <div class="sec">
    <div class="sec__h"><b>标识 IDENTITY</b></div>
    <div class="field"><label>名称</label><div class="ctl">
      <input class="inp inp--txt" data-f="wp.name" value="${esc(p.name || p.label || key)}" spellcheck="false">
    </div></div>
    <div class="field"><label>defName</label><div class="ctl">
      <div class="inp" style="opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.def || key)}</div>
    </div></div>
    <div class="field"><label>部位</label><div class="ctl">
      <button class="inp inp--pick" data-act="pick-win-bid" title="这个部件所属的真实身体部位（来自模组的 HandDoll / FeetDoll）">
        <span>${p.bid == null || p.bid < 0 ? '— 未绑定' : bidLabel(c, p.bid)}</span>${icon('search')}
      </button>
    </div></div>
    <p class="mini-note" style="margin:2px 0 0">${orig ? `导出会覆盖模组里的 <code>${esc(orig)}</code>。` : '没有绑定身体部位：只在这个小窗里显示。'}</p>
  </div>

  <div class="sec">
    <div class="sec__h"><b>变换 TRANSFORM</b></div>
    <div class="field"><label>位置</label><div class="ctl num2">
      <input class="inp" type="number" data-f="wp.x" value="${round(p.x, 1)}" step="1">
      <input class="inp" type="number" data-f="wp.y" value="${round(p.y, 1)}" step="1">
    </div></div>
    <div class="field"><label>宽度</label><div class="ctl">
      <input class="inp" type="number" data-f="wp.w" value="${round(p.w, 1)}" step="1" style="flex:1"><span class="unit">窗单位</span>
    </div></div>
    <div class="field"><label>旋转</label><div class="ctl">
      <input class="inp" type="number" data-f="wp.rot" value="${round(p.rot || 0, 1)}" step="1" style="flex:1"><span class="unit">°</span>
    </div></div>
    <div class="rowline" style="margin-top:6px">
      <button class="btn btn--sm" data-act="win-part-flip">${icon('flip')}翻转</button>
      <button class="btn btn--sm" data-act="win-part-reset">${icon('rot')}恢复默认</button>
    </div>
    <p class="mini-note">窗口内的排版坐标（以窗口底图为参照），只影响这个小窗，不会移动人偶上的同名部位。拖动窗口本体可移动窗口，右下角可等比缩放，标题栏右上角可固定窗位。</p>
  </div>`;
}

function prosthOptions() {
  const pref = ['PegLeg', 'SimpleProstheticArm', 'WoodenHand', 'WoodenFoot', 'BionicArm', 'BionicLeg', 'ArchotechArm', 'ArchotechLeg'];
  const uniq = [...new Map(PROSTH.map(x => [x.img, x])).values()];
  return uniq.sort((a, b) => prosthRank(a) - prosthRank(b));
}

function prosthRank(x) {
  const pref = ['PegLeg', 'SimpleProstheticArm', 'WoodenHand', 'WoodenFoot', 'BionicArm', 'BionicLeg', 'ArchotechArm', 'ArchotechLeg'];
  const i = pref.findIndex(p => String(x.def || '').toLowerCase().includes(p.toLowerCase()));
  return i < 0 ? 99 : i;
}

export function defaultProsth(p) {
  const hits = PROSTH.filter(x => x.target === p.id);
  if (hits.length) return hits.sort((a, b) => prosthRank(a) - prosthRank(b))[0];
  return prosthOptions()[0] || { img: 'HediffTab/Prosthesis/WoodenPart', id: 'fallback' };
}

function rjwPartSection(p) {
  const def = rjwDefOfPart(p);
  if (!def) return '';
  const st = p.rjw || { form: def.form, size: def.size };
  const form = def.forms.find(f => f.f === st.form) || def.forms[0] || { f: '', n: 1, p: def.defImg };
  const maxN = Math.max(1, form.n);
  const size = clamp(st.size || 0, 0, maxN - 1);
  const formLabel = f => {
    const zh = RJW_FORM_NAMES[f.f] || f.f;
    return `${zh}${f.f && f.f !== zh ? ' · ' + f.f : ''}`;
  };
  return `<div class="sec">
    <div class="sec__h"><b>RJW 形态 FORM</b><span class="tagx">${esc(def.base)}${def.k === 'organ' ? ' · 器官层' : ''}</span></div>
    <div class="field"><label>形态</label><div class="ctl">
      ${def.forms.length > 1
        ? `<select class="inp" data-f="rjwform">${def.forms.map(f => `<option value="${esc(f.f)}"${f.f === form.f ? ' selected' : ''}>${esc(formLabel(f))}</option>`).join('')}</select>`
        : `<div class="inp" style="display:flex;align-items:center;color:#8d9499">${esc(formLabel(form))}</div>`}
    </div></div>
    <div class="field"><label>尺寸</label><div class="ctl">
      <input class="inp" type="range" data-f="rjwsize" min="0" max="${maxN - 1}" step="1" value="${size}" style="height:20px;padding:0;border:0;background:none">
      <span class="unit" style="min-width:34px;text-align:right">${size + 1} / ${maxN}</span>
    </div></div>
    <p class="mini-note">这是模组按部位尺寸切换的贴图档位（${esc(form.p)}_0…${maxN - 1}）。游戏内实际档位由 RJW 的尺寸 Hediff 决定，导出时写入当前档位的 imagePath，供外来种族人偶借用。${def.base === 'Anus' ? ' 肛门由模组画在固定的小窗里：网页上它固定显示在画面右上角的「肛门」窗中，不随画布缩放；坐标仍按模组原值导出。' : ''}</p>
  </div>`;
}

function partInspector(p) {
  const c = activeCanvas();
  const isWin = !!(p && p._winId);
  const ve = (p && p._varEdit) || null;
  const isVar = !!ve;
  const isVarBase = !!(ve && !ve.isExtra);
  const isVarExtra = !!(ve && ve.isExtra);
  const imgStr = String((p && p.img) || '');
  const hb = hitBox(p);
  const hbVis = visBox(p);   // t30：命中框异常提示要显示「可见区多大」
  const kindName = isWin
    ? (`窗内部件 · ${(p._winDef && p._winDef.title) || p._winId}`)
    : (isVarBase ? '基础部位覆盖' : (isVarExtra ? (ve.isNewDecor ? '异种专属装饰' : '异种专属部位')
      : ({ body: '外形部位', organ: '器官', bone: '骨骼', eye: '眼睛', custom: '自定义部位' }[p.kind] || p.kind)));
  const prosthOpts = prosthOptions();
  const decorOn = isVarBase ? false : isDecorPart(p);
  const dMode = decorOn ? decorModeOf(p) : 'sticker';
  const decorViewLabel = isWin
    ? `${(p._winDef && p._winDef.title) || '手/脚窗口'}（按种族覆写）`
    : (p.kind === 'organ' ? '器官视图（DollOrgan）' : (p.kind === 'bone' ? '骨骼视图（DollBone）' : '外形视图（DollBodyPart）'));
  const varBanner = isVar ? `<div style="margin:0 0 8px;padding:7px 8px;border:1px solid rgba(255,149,65,.45);border-radius:6px;background:rgba(255,149,65,.09);display:flex;flex-direction:column;gap:5px">
    <div style="font-size:11px;color:#ffb454"><b>正在编辑异种「${esc(ve.label)}」</b> · ${isVarExtra ? (ve.isNewDecor ? '异种专属装饰' : '异种专属部位') : '基础部位覆盖'}</div>
    <div class="rowline" style="gap:4px">
      <button class="btn btn--xs btn--primary" data-act="variant-edit-back">← 返回异种页</button>
      <button class="btn btn--xs" data-act="variant-geom-reset" data-uid="${esc(p.uid)}" title="仅复位位置/缩放/旋转/隐藏">${icon('rot')}恢复默认</button>
      <button class="btn btn--xs btn--danger" data-act="${isVarExtra ? 'variant-extra-del' : 'variant-clear'}" data-uid="${esc(p.uid)}">${isVarExtra ? '删除专属部位' : '移除覆盖'}</button>
    </div>
  </div>` : '';
  const varBindDef = isVarExtra && !ve.isNewDecor ? String(p.defName || p.name || '').trim() : '';
  const varDecorDef = isVarExtra && ve.isNewDecor
    ? safeDefName((c ? (c.doll || c.title || 'Doll') : 'Doll') + '_' + (ve.label || 'Var') + '_' + defNameSlug(p.name || 'Decor'), 'Part')
    : '';
  return `
  ${varBanner}
  <div class="selhead">
    <div class="selhead__badge">${esc(decorOn ? (dMode === 'named' ? '虚' : '贴') : String(p.bid >= 0 ? p.bid : '＋'))}</div>
    <div class="selhead__t"><b>${esc(isWin ? (p.name || p.label || p._winKey) : partDisplayName(p))}</b><span>${esc(isWin ? (p.def || p._winKey) : (varBindDef || varDecorDef || p.id || p.uid))}</span></div>
    <span class="pill ${isWin || isVar || p.custom || decorOn ? 'pill--a' : ''}">${esc(decorOn ? (dMode === 'named' ? '虚拟部位' : '装饰贴纸') : kindName)}</span>
  </div>

  <div class="part-actions">
    <button class="btn btn--sm" data-act="global-props" title="不取消选中，直接查看/编辑画布与项目（全局）属性">${icon('layers')}全局属性</button>
    ${isVar ? `<button class="btn btn--sm" data-act="variant-edit-back" title="返回异种覆盖列表">${icon('layers')}返回异种</button>` : ''}
    ${isWin
      ? `<button class="btn btn--sm" data-act="win-part-reset" title="将该手掌/脚掌部件恢复为默认坐标与贴图">${icon('rot')}恢复默认</button>
    <button class="btn btn--sm" data-act="win-sel-clear" title="取消选择当前小窗部件">${icon('x')}取消选择</button>`
      : `<button class="btn btn--sm" data-act="visbox-recalc" title="按贴图的不透明像素重新计算选框（透明边不算进去）">${icon('scissors')}贴合可见像素</button>
    <button class="btn btn--sm" data-act="visbox-to-hit" title="把当前去透明后的可见框尺寸直接写成命中框（判定框）">${icon('target')}可见框→命中框</button>`}
  </div>

  <div class="sec">
    <div class="sec__h"><b>标识 IDENTITY</b></div>
    ${isVarBase ? `
    <div class="field"><label>部位名称</label><div class="ctl"><div class="inp inp--ro">${esc(partDisplayName(p))}</div></div></div>
    <div class="field"><label>defName ID</label><div class="ctl"><div class="inp inp--ro">${esc(partDefName(c, p))}</div></div></div>
    <div class="field"><label>在此异种中隐藏</label><div class="ctl">
      <button class="switch${p.hide ? ' is-on' : ''}" data-act="variant-part-hide" role="switch"
        aria-checked="${p.hide ? 'true' : 'false'}"
        title="开启后：当前异种下该部位将直接隐藏（不绘制，也不响应悬停/护甲）"><i></i></button>
      <span class="pf-lb" style="color:${p.hide ? '#ff8b7d' : '#8d9499'}">${p.hide ? '已隐藏（此异种不显示该部位）' : '正常显示（按覆盖坐标与贴图绘制）'}</span>
    </div></div>
    <div class="field"><label>贴图 TEXTURE</label><div class="ctl">
      <div class="inp" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;color:${ve.customImg ? '#e8d4bf' : '#8fd9b6'}">${esc(ve.customImg ? (imgStr.split('/').pop() || '无') : ('继承原贴图 · ' + (imgStr.split('/').pop() || '无')))}</div>
      <button class="btn btn--xs" data-act="variant-pick" data-uid="${esc(p.uid)}" title="选择异种覆盖贴图">${ve.customImg ? '换图' : '选图'}</button>
      ${ve.customImg ? `<button class="btn btn--xs" data-act="variant-inherit-inline" data-uid="${esc(p.uid)}" title="切回继承基础部位贴图（保留已调坐标）">切回继承</button>` : ''}
      <button class="iconbtn iconbtn--xs" data-act="part-crop" title="自动裁剪异种贴图透明边，保存到对应异种目录">✂</button>
    </div></div>
    ` : `
    <div class="field"><label>名称 NAME</label><div class="ctl"><input class="inp inp--txt" data-f="name" value="${esc(p.name)}" spellcheck="false"></div></div>
    <div class="field"><label>英文名 NAME (EN)</label><div class="ctl"><input class="inp inp--txt" data-f="nameEn" value="${esc(p.nameEn && p.nameEn !== p.name ? p.nameEn : '')}" spellcheck="false" placeholder="可留空，导出时写入英文翻译"></div></div>
    <div class="field"><label>${varBindDef ? '所属部位 DEF' : 'defName ID'}</label><div class="ctl"><div class="inp inp--ro" id="partDefName" title="${isWin ? '手掌/脚掌窗口部件的原始 defName' : (varBindDef ? '游戏里实际绘制的模组部位 defName（要换请删除后重新绑定）' : '自动生成：种族名 + 部位名（只读，改「名称」会跟着变）')}">${esc(isWin ? (p.def || p._winKey) : (varBindDef || varDecorDef || partDefName(c, p)))}</div></div></div>
    ${isVarExtra && ve.isNewDecor ? `
    <div class="field"><label>归属视图 VIEW</label><div class="ctl">
      <div class="seg" style="width:100%">
        <button data-act="var-extra-kind" data-v="body" class="${p.kind !== 'organ' && p.kind !== 'bone' ? 'on' : ''}">外形</button>
        <button data-act="var-extra-kind" data-v="organ" class="${p.kind === 'organ' ? 'on' : ''}">器官</button>
        <button data-act="var-extra-kind" data-v="bone" class="${p.kind === 'bone' ? 'on' : ''}">骨骼</button>
      </div>
    </div></div>` : ''}
    ${(() => {
      if (isWin && !decorOn && (p.bid == null || p.bid < 0)) return `<p class="mini-note" style="margin:2px 0 0">没有绑定身体部位：只在这个小窗里显示。</p>`;
      if (decorOn) {
        return `<p class="mini-note" style="margin:2px 0 0;color:#e3b558">${dMode === 'named'
          ? '虚拟部位：不依赖种族 BodyDef，游戏里悬停判定框时显示自定义名称，不会误报「躯干」。'
          : '纯装饰贴纸：仅作视觉绘制、点击自动穿透到下方真实部位，不依赖种族 BodyDef。'}（归属：<b>${esc(decorViewLabel)}</b>）</p>`;
      }
      if (!isVarExtra) {
        const orig = origDefsByBid(c).get(p.bid);
        if (orig) return `<p class="mini-note" style="margin:2px 0 0">导出为 <b style="color:#ff9541">替换</b>：模组里那张 <code>${esc(orig)}</code> 会被覆盖。</p>`;
      }
      return '';
    })()}
    ${!isVarExtra ? `<div class="field"><label>部位 PART</label><div class="ctl">
      <button class="inp inp--pick" data-act="${isWin ? 'pick-win-bid' : 'pick-bid'}" title="对应 BodyDef 里的部位序号；点开可以搜索或切换为装饰贴纸">
        <span>${bidLabel(c, decorOn ? -1 : p.bid)}</span>${icon('search')}
      </button>
    </div></div>` : ''}
    ${(p.source !== 'rjw') ? `
    ${!(isVarExtra && !ve.isNewDecor) ? `
    ${!(isVarExtra && ve.isNewDecor) ? `<div class="field"><label>装饰贴纸 DECOR</label><div class="ctl">
      <button class="switch${decorOn ? ' is-on' : ''}" data-act="part-decor-toggle" role="switch"
        aria-checked="${decorOn ? 'true' : 'false'}"
        title="开启后将此部位作为独立装饰贴纸 / 虚拟部位，不依赖种族 BodyDef（缺失部位也可直接启用）"><i></i></button>
      <span class="pf-lb" style="color:${decorOn ? '#e3b558' : '#8d9499'}">${decorOn ? '已启用（不依赖 BodyDef）' : '未启用（按 BodyDef 部位绑定）'}</span>
    </div></div>` : ''}
    ${decorOn ? `
    <div class="field"><label>贴纸模式 MODE</label><div class="ctl">
      <div class="seg" style="width:100%">
        <button data-act="part-decor-mode" data-v="sticker" class="${dMode === 'sticker' ? 'on' : ''}" title="仅画贴图，不拦截鼠标悬停与点击（穿透到下方真实部位）">纯贴纸（穿透）</button>
        <button data-act="part-decor-mode" data-v="named" class="${dMode === 'named' ? 'on' : ''}" title="保留判定框，鼠标悬停时显示自定义部位名称">虚拟部位（显名）</button>
      </div>
    </div></div>
    ${dMode === 'named' ? `<div class="field"><label>悬停名称 TIP</label><div class="ctl"><input class="inp inp--txt" data-f="decorLabel" value="${esc(p.decorLabel || '')}" placeholder="${esc(p.name || '留空默认使用上方名称')}" spellcheck="false"></div></div>` : ''}
    <div class="field"><label>跟随伤情</label><div class="ctl">
      <button class="switch${p.decorFollowDmg ? ' is-on' : ''}" data-act="part-decor-dmg" role="switch"
        aria-checked="${p.decorFollowDmg ? 'true' : 'false'}"
        title="关闭（默认）：始终原样绘制，不受任何部位伤情/伤口/包扎影响；开启：选择任意部位，跟随该部位的伤情表现"><i></i></button>
      <span class="pf-lb" style="color:${p.decorFollowDmg ? '#e3b558' : '#8d9499'}">${p.decorFollowDmg ? '跟随指定部位伤情' : '独立绘制（不受伤情影响）'}</span>
    </div></div>
    ${p.decorFollowDmg ? `
    <div class="field"><label>伤情来源 PART</label><div class="ctl">
      <button class="inp inp--pick" data-act="pick-decor-dmg-bid" title="选择该装饰部位要跟随哪个身体部位的伤情/伤口/缺失状态（支持搜索）">
        <span>${bidLabel(c, decorFollowBidOf(p))}</span>${icon('search')}
      </button>
    </div></div>` : ''}
    <p class="mini-note" style="margin:0 0 6px">${isWin
      ? '手/脚窗口装饰：导出为 <code>NhtHandPartOverride</code>，仅对当前种族生效，不影响其他种族共享的手/脚小窗。'
      : (isVarExtra ? '异种专属装饰：导出为带 <code>VariantOnlyExtension</code> 的独立部件，仅在该异种生效，可在上方「归属视图」切换外形/器官/骨骼。'
        : `视图隔离：当前归属 <b>${esc(decorViewLabel)}</b>，在左侧拖动到「外形 / 器官 / 骨骼」分组即可切换所属视图。`)}</p>` : ''}` : ''}
    ${(!isWin && p.kind !== 'organ' && p.kind !== 'bone' && (!isVarExtra || ve.isNewDecor)) ? `
    <div class="field"><label>头部缺失联动</label><div class="ctl">
      <div class="seg" style="width:100%">
        <button data-act="part-head-missing" data-v="auto" class="${(!p.followHeadMissing || p.followHeadMissing === 'auto') ? 'on' : ''}" title="半自动（默认）：位于头部区域/头饰/光环/角/耳等部位，在断头时（含脖子缺失）自动随头部保留白色轮廓剪影">自动</button>
        <button data-act="part-head-missing" data-v="on" class="${p.followHeadMissing === 'on' ? 'on' : ''}" title="强制随头部缺失联动（断头/脖子缺失时均保留白色轮廓剪影）">跟随</button>
        <button data-act="part-head-missing" data-v="off" class="${p.followHeadMissing === 'off' ? 'on' : ''}" title="关闭头部缺失联动：即使断头也保持原样显示">关闭</button>
      </div>
    </div></div>` : ''}
    ${(!isVarExtra || ve.isNewDecor) ? `
    <div class="field"><label>目标缺失时隐藏</label><div class="ctl">
      <button class="switch${p.hideOnMissing ? ' is-on' : ''}" data-act="part-hide-missing" role="switch"
        aria-checked="${p.hideOnMissing ? 'true' : 'false'}"
        title="开启后：当下方指定的目标身体部位缺失时，本部位直接完全隐藏（不留白色剪影）"><i></i></button>
      <span class="pf-lb" style="color:${p.hideOnMissing ? '#e3b558' : '#8d9499'}">${p.hideOnMissing ? '目标缺失时直接隐藏' : '未启用（按默认剪影规则）'}</span>
    </div></div>
    ${p.hideOnMissing ? `
    <div class="field"><label>隐藏目标 PART</label><div class="ctl">
      <button class="inp inp--pick" data-act="pick-missing-hide-bid" title="选择哪个身体部位缺失时直接隐藏本部位（默认 #13 头部，支持搜索任意部位）">
        <span>${bidLabel(c, missingHideBidOf(p))}</span>${icon('search')}
      </button>
    </div></div>` : ''}` : ''}` : ''}
    ${(!isVarExtra || ve.isNewDecor) ? `
    <div class="field"><label>图层 LAYER</label><div class="ctl">
      <input class="inp" type="number" data-f="layer" value="${p.layer}" step="1" min="0" max="29" title="原版图层 0–29">
      <button class="iconbtn iconbtn--xs" data-act="layer-down" title="下移一层">${icon('arrdn')}</button>
      <button class="iconbtn iconbtn--xs" data-act="layer-up" title="上移一层">${icon('arrup')}</button>
    </div></div>
    <div class="field"><label>置顶层级 TOP LAYER
<span class="qmark" title="置顶系列专用层级（0–99，默认 1）：只有开启「置顶重画」或「联动置顶」时才生效，但数值一直保存。它独立于原版图层 0–29——哪怕填 0，也在所有原版图层之上。越大越靠上。">?</span>
    </label><div class="ctl num2">
      <input class="inp" type="number" data-f="overlevel" value="${overLevelOf(p)}" step="1" min="0" max="99">
      <button class="iconbtn iconbtn--xs" data-act="over-level-down" title="置顶层级 -1">${icon('arrdn')}</button>
      <button class="iconbtn iconbtn--xs" data-act="over-level-up" title="置顶层级 +1">${icon('arrup')}</button>
    </div></div>
    ${(() => {
      if (!c) return '';
      const har = !!harHairOf(c);
      if (!har && !c.hairFitEnabled) return '';
      const hl = Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer
        : (Number.isFinite(c.hairLayer) ? c.hairLayer : 15);
      return `<p class="mini-note" style="color:#e3b558;margin:2px 0 0">${RT.LANG === 'en'
        ? `Current hair layer = <b>${hl}</b>: hair is drawn before the first part with layer ≥ ${hl}, so <b>parts with layer > ${hl} cover the hair</b>; lower ones are covered by the hair.`
        : `当前头发层级 = <b>${hl}</b>：头发会在第一个「图层 ≥ ${hl}」的部位之前绘制，所以<b>图层大于 ${hl} 的部位会盖在头发之上</b>，小于它的会被头发盖住。`}</p>`;
    })()}` : ''}
    <div class="field"><label>贴图 TEXTURE</label><div class="ctl">
      <div class="inp" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;color:#8d9499">${esc(imgStr ? imgStr.split('/').pop() : '未选贴图')}</div>
      <button class="iconbtn iconbtn--xs" data-act="${isVarExtra ? 'variant-pick' : 'pick-img'}" data-uid="${esc(p.uid)}" title="从模组素材选择/替换">${icon('img')}</button>
      <button class="iconbtn iconbtn--xs" data-act="part-crop" title="裁剪：去掉透明边缘，保存到对应目录并换用裁剪后的贴图">✂</button>
    </div></div>
    ${(!isVarExtra || ve.isNewDecor) ? `
    <div class="part-flags">
      <span class="pf">
        <b>置顶</b><span class="qmark" title="置顶重画：所有部位（以及头发）画完之后再补画一遍，永远在最上面，用「置顶层级」排序；会盖掉该部位的疤痕/伤口，建议只给装饰件用。联动置顶：只在模组设置打开「非 HAR 发型按发色重绘」时生效，在补画的发型之后重画，避免被头发盖住；与置顶重画互斥。">?</span>
        <button class="switch${p.overHair ? ' is-on' : ''}" data-act="over-hair" role="switch"
          aria-checked="${p.overHair ? 'true' : 'false'}"
          title="置顶重画：所有部位画完后再画一遍，永远在最上面（用「置顶层级」排序）。装饰物用；会盖掉该部位的疤痕/伤口"><i></i></button><span class="pf-lb">重画</span>
        <button class="switch${p.linkTop ? ' is-on' : ''}" data-act="part-linktop" role="switch"
          aria-checked="${p.linkTop ? 'true' : 'false'}"
          title="联动置顶：只在模组设置打开「非 HAR 发型按发色重绘」时生效；与置顶重画互斥"><i></i></button><span class="pf-lb">联动</span>
      </span>
    </div>
    <div class="part-flags part-flags--sub">
      ${(() => {
        const cc = activeCanvas();
        const raceOk = !!(cc && (cc.kind === 'race' || (cc.race && (cc.race.defName || cc.race.xenotype)) || cc.xenotype));
        return raceOk ? `<span class="pf"><b>色彩</b><span class="qmark" title="受「部位颜色」开关控制：模组设置里关掉总开关（或单独关掉这一格）后，这个部位会以黑白显示；开启时和现在完全一样。只对种族画布有效。">?</span><button class="switch${p.desat ? ' is-on' : ''}" data-act="part-desat" role="switch" aria-checked="${p.desat ? 'true' : 'false'}" title="勾上后，模组设置里关闭「部位颜色」时这个部位会变黑白"><i></i></button></span>${p.desat ? `<span class="pf"><b>默认去色</b><span class="qmark" title="开启后该部位在游戏内默认不显示颜色（按灰度显示），玩家仍可在模组设置中单独开启">?</span><button class="switch${p.desatDefaultOff ? ' is-on' : ''}" data-act="part-desat-default-off" role="switch" aria-checked="${p.desatDefaultOff ? 'true' : 'false'}" title="开启后该部位在游戏内默认不显示颜色（按灰度显示），玩家仍可在模组设置中单独开启"><i></i></button></span>` : ''}` : '';
      })()}
      <span class="pf"><b>发色</b><span class="qmark" title="跟随小人当前发色（story.hairColor）给这个部位着色。适合 bodyAddon colorChannel=hair 的耳朵/尾巴；关色彩时自动不染色。">?</span>
        <button class="switch${p.hairTint ? ' is-on' : ''}" data-act="part-hair-tint" role="switch"
          aria-checked="${p.hairTint ? 'true' : 'false'}"
          title="跟随小人当前发色：导出 HairTintDef，游戏里用 pawn.story.hairColor 给这个部位着色"><i></i></button></span>
      <span class="pf"><b>${RT.LANG === 'en' ? 'Skin' : '肤色'}</b><span class="qmark" title="跟随小人当前肤色（pawn.story.SkinColor，自动兼容 Biotech skinColorOverride / VEF 毛皮随肤色 / HAR 肤色）；支持搭配右侧「蒙版」只染毛皮/皮肤区；与「发色」互斥。">?</span>
        <button class="switch${p.skinTint ? ' is-on' : ''}" data-act="part-skin-tint" role="switch"
          aria-checked="${p.skinTint ? 'true' : 'false'}"
          title="跟随小人当前肤色：导出 SkinTintDef，游戏里用 pawn.story.SkinColor 给这个部位着色"><i></i></button></span>
      <span class="pf"><b>蒙版</b><span class="qmark" title="遮罩贴图：黑色区域不染色、红/白色区域吃发色或肤色（与游戏同一套红通道权重）。导入后自动保存在 Custom/ 下；对该部位执行「把旋转烘焙进贴图」或「裁剪 ✂」时，蒙版会自动跟随同步烘焙。">?</span>
        <button class="btn" style="padding:2px 8px;font-size:11px" data-act="part-mask-import" title="导入蒙版 PNG（烘焙旋转与裁剪时自动同步）">导入</button>
        <button class="btn" style="padding:2px 8px;font-size:11px" data-act="part-mask-clear"${p.mask ? '' : ' disabled'} title="清除蒙版">清除</button>
        <span class="pf-lb" style="opacity:.75;max-width:120px;overflow:hidden;text-overflow:ellipsis">${p.mask ? esc(String(p.mask).split('/').pop()) : '无'}</span></span>
      ${p.followDetected ? `<span class="pf"><b>自动变换</b><span class="qmark" title="读取小人身上对应 HAR bodyAddon 的实际贴图 / 颜色 / 旋转，并替换这个部位的贴图；导出 AddonFollowDef。默认关闭。">?</span><button class="switch${p.autoFollow ? ' is-on' : ''}" data-act="part-auto-follow" role="switch" aria-checked="${p.autoFollow ? 'true' : 'false'}" title="开启后按小人实际 bodyAddon 自动变换（级别 / 颜色）"><i></i></button></span>` : ''}
      ${!isWin ? `<span class="pf"><b>${RT.LANG === 'en' ? 'Panel' : '面板可控'}</b><span class="qmark" title="控制该部位是否出现在游戏内健康面板的微调下拉列表里（非基础外形/装饰部位默认开启，基础身体、骨骼、内脏默认关闭；均可手动开关）">?</span><button class="switch${isPartPanelAdjustable(p) ? ' is-on' : ''}" data-act="part-panel-adjust" role="switch" aria-checked="${isPartPanelAdjustable(p) ? 'true' : 'false'}" title="开启后该部位会出现在游戏内小面板微调下拉中；关闭则隐藏（重新导出该种族补丁后生效）"><i></i></button></span>` : ''}
    </div>
    ${c && (c.parts || []).some(x => x && x.skinTint && !x.raceOff) ? `<div class="field" style="margin-top:4px"><label>${RT.LANG === 'en' ? 'Skin preview' : '肤色预览'}</label><div class="ctl" style="gap:6px">
      <input class="inp" type="color" data-f="c.stint" value="${esc(c.skinTint || '#404253')}" style="width:38px;flex:0 0 38px;padding:2px" title="仅编辑器预览：游戏里实时读取小人 pawn.story.SkinColor">
      <button class="switch${c.skinTintShow === false ? '' : ' is-on'}" data-act="skin-tint-toggle" role="switch" aria-checked="${c.skinTintShow === false ? 'false' : 'true'}" title="${c.skinTintShow === false ? '点击开启肤色预览' : '点击暂停肤色预览'}"><i></i></button>
      <button class="btn btn--sm" data-act="skin-tint-reset" title="恢复默认深灰毛皮色 #404253">重置</button>
    </div></div>` : ''}    ${(!isWin && p.kind === 'eye' && c) ? `<div class="field" style="margin-top:4px"><label>${RT.LANG === 'en' ? 'Always show eyes (canvas)' : '始终显示眼睛（本画布）'}</label><div class="ctl" style="gap:6px">
      <button type="button" class="switch${c.alwaysShowEyes ? ' is-on' : ''}" data-act="canvas-show-eyes" role="switch" aria-checked="${c.alwaysShowEyes ? 'true' : 'false'}" title="开启后仅本画布在游戏内始终显示眼睛（无视原版 NHT 全局关闭眼睛设置），不影响其他补丁与原版娃娃"><i></i></button>
      <span class="mini-note" style="margin:0">${c.alwaysShowEyes ? '游戏内忽略 NHT 隐藏眼睛，仅本补丁显示' : '跟随 NHT 全局开关'}</span>
    </div></div>` : ''}` : ''}
    ${p.followDetected ? `<p class="mini-note" style="margin:-2px 0 6px">HAR bodyAddon：<b>${esc(p.followAddon || p.followPath || '—')}</b> · 自动旋转 ${round(Number(p.followRot) || 0, 1)}°${p.autoFollow ? ' · <b style="color:#86c98a">自动变换已开</b>' : ' · 默认关闭'}</p>` : ''}
    `}
  </div>

  <div class="sec">
    <div class="sec__h"><b>变换 TRANSFORM</b></div>
    <div class="field"><label>位置 POSITION</label><div class="ctl num2">
      <input class="inp" type="number" data-f="x" value="${round(p.x, 1)}" step="1" title="X">
      <input class="inp" type="number" data-f="y" value="${round(p.y, 1)}" step="1" title="Y">
    </div></div>
    <div class="field"><label>缩放 SCALE</label><div class="ctl num2">
      <input class="inp" type="number" data-f="sx" value="${round(p.sx, 2)}" step="0.05" title="横向缩放">
      <input class="inp" type="number" data-f="sy" value="${round(p.sy, 2)}" step="0.05" title="纵向缩放">
    </div></div>
    ${isWin ? `<div class="field"><label>窗口宽度 WIDTH</label><div class="ctl">
      <input class="inp" type="number" data-f="wp.w" value="${round(p.w, 1)}" step="1" style="flex:1"><span class="unit">窗单位</span>
    </div></div>` : ''}
    <div class="field"><label>旋转 ROTATE</label><div class="ctl">
      <input class="inp" type="number" data-f="rot" value="${round(p.rot || 0, 1)}" step="1" style="flex:1"${p.overHair ? ' disabled title="置顶重画不支持旋转"' : ''}>
      <span class="unit">°</span>
      <button class="iconbtn iconbtn--xs" data-act="flip" title="${p.overHair ? '置顶重画不支持水平翻转（补画会错位）' : '水平翻转'}"${p.overHair ? ' disabled style="opacity:.4"' : ''}>${icon('flip')}</button>
      <button class="iconbtn iconbtn--xs" data-act="rot-reset" title="重置旋转">${icon('rot')}</button>
    </div></div>
    <div class="rowline" style="margin-top:6px">
      <button class="btn btn--sm" data-act="reset-scale" title="缩放恢复成 100%（判定框按同比例回退）">${icon('rot')}重置缩放</button>
    </div>
    ${Math.abs(p.rot || 0) > 0.01 ? `<p class="mini-note" style="margin:-2px 0 6px;color:var(--warn)">模组的 DollBodyPart 没有旋转字段，角度不会导出；游戏里会按未旋转显示。<button class="linkbtn" data-act="bake-rot">把旋转烘焙进贴图</button>${(p.mask || autoMaskOfPath(p.img)) ? ' <span style="color:#86c98a">（蒙版将自动同步烘焙）</span>' : ''}</p>` : ''}
  </div>

  <div class="sec">
      <div class="sec__h"><b>命中框 HITBOX</b><span class="tagx">${decorOn && dMode === 'sticker' ? '纯贴纸 · 导出置零' : '可偏移 · 测试模组'}</span></div>
      ${decorOn && dMode === 'sticker' ? `<p class="mini-note" style="margin:0 0 6px;color:#e3b558">当前为「纯贴纸（穿透）」模式，导出时自动将命中框置零以穿透点击；如需悬停显名，请在上方切到「虚拟部位（显名）」。</p>` : ''}
      <div class="field"><label>判定框大小 HITBOX SIZE</label><div class="ctl num2">
        <input class="inp" type="number" data-f="hw" value="${round(hb.w, 1)}" step="1" title="命中框宽度（上限：可见区 ×1.5）">
        <input class="inp" type="number" data-f="hh" value="${round(hb.h, 1)}" step="1" title="命中框高度（上限：可见区 ×1.5）">
        <button class="iconbtn iconbtn--xs" data-act="hit-reset" title="命中框复位（回到居中、按导出比例）">${icon('rot')}</button>
      </div></div>
      ${p.hbBad ? `<p class="mini-note" style="margin:0 0 6px;color:var(--warn)">命中框异常：${esc(String(p.hbBad))}（现在 ${round(hb.w, 1)}×${round(hb.h, 1)}，可见区 ${Math.round(hbVis.w)}×${Math.round(hbVis.h)}）。
        <button class="linkbtn" data-act="visbox-to-hit">设为可见框</button></p>` : ''}
      ${!isVarBase ? `
      <div class="field"><label>允许判定框大于贴图</label><div class="ctl">
        <button class="switch${p.hbBig ? ' is-on' : ''}" data-act="part-hbbig" role="switch"
          aria-checked="${p.hbBig ? 'true' : 'false'}" title="勾上后不夹紧、不告警，用于故意做大的点击区"><i></i></button>
      </div></div>
      <div class="field"><label>判定框偏移 HITBOX OFFSET</label><div class="ctl num2">
        <input class="inp" type="number" data-f="hx" value="${round(hb.dx, 1)}" step="1" title="判定框 X 偏移（画布单位）">
        <input class="inp" type="number" data-f="hy" value="${round(hb.dy, 1)}" step="1" title="判定框 Y 偏移（画布单位）">
      </div></div>
      <div class="field"><label>画布像素直出 HITBOX PIXEL</label><div class="ctl">
        <button class="switch${p.hbPx ? ' is-on' : ''}" data-act="part-hbpx" role="switch"
          aria-checked="${p.hbPx ? 'true' : 'false'}" title="开启后 hitboxScale = 画布 hbox / 512，画布拖多大游戏里就多大"><i></i></button>
      </div></div>
      <p class="mini-note" style="margin:2px 0 0">打开工具栏的「命中框」后可拖角改大小、拖中间圆点改偏移；偏移会按可见宽高比例导出成 <code>HitboxOffsetExtension</code>，由测试模组的 Harmony 补丁生效。</p>
      ` : '<p class="mini-note" style="margin:2px 0 0">基础部位覆盖：可直接修改位置、缩放、旋转/翻转，并在需要时设置命中框尺寸。</p>'}
    </div>
    ${!isVarBase ? `
    <div class="sec">
      <div class="sec__h"><b>护甲图标 ARMOR ICON</b><span class="tagx">护甲 / 提示图标</span></div>
      <div class="field"><label>护甲图标</label><div class="ctl">
        <button class="switch${p.armor !== false ? ' is-on' : ''}" data-act="part-armor" role="switch"
          aria-checked="${p.armor !== false ? 'true' : 'false'}" title="是否在游戏里显示这个部位的护甲覆盖图标"><i></i></button>
      </div></div>
      <div class="field"><label>图标位置 ICON OFFSET</label><div class="ctl num2">
        <input class="inp" type="number" data-f="nx" value="${round(p.nx || 0, 1)}" step="1" title="护甲 / 提示图标的 X 偏移">
        <input class="inp" type="number" data-f="ny" value="${round(p.ny || 0, 1)}" step="1" title="护甲 / 提示图标的 Y 偏移">
        <button class="iconbtn iconbtn--xs" data-act="icon-reset" title="图标回到部位中心">${icon('rot')}</button>
      </div></div>
      <p class="mini-note" style="margin:2px 0 0">图标位置相对于部位中心，用于护甲 / 提示图标。</p>
  </div>` : ''}

  ${p.source === 'rjw' ? rjwPartSection(p) : ''}

  ${!isVar ? `
  <div class="sec">
    <div class="sec__h"><b>状态 CONDITION</b><span class="tagx">受伤 / 缺失 / 假体</span></div>
    <div class="seg" data-act="state">
      <button data-v="ok" class="${p.state === 'ok' ? 'on' : ''}">完好</button>
      <button data-v="hurt" class="${p.state === 'hurt' ? 'on' : ''}">受伤</button>
      <button data-v="missing" class="${p.state === 'missing' ? 'on' : ''}">缺失</button>
      <button data-v="prosthetic" class="${p.state === 'prosthetic' ? 'on' : ''}">假体</button>
    </div>
    ${p.state === 'hurt' ? `
      <div class="field" style="margin-top:8px"><label>伤情 INJURY</label><div class="ctl">
        <input class="inp" type="range" min="1" max="100" data-f="sev" value="${p.sev}" style="height:20px;padding:0;border:0;background:none">
        <span class="unit" style="min-width:26px;text-align:right">${p.sev}%</span>
      </div></div>
      <div class="chips" style="padding:4px 0 0;border:0">
        ${Object.entries(WOUNDS).map(([k, w]) => `<button data-act="wound" data-w="${k}" class="${p.wound === k ? 'on' : ''}">${w.label}</button>`).join('')}
      </div>
      <div class="chips" style="padding:4px 0 0;border:0">
        ${BANDAGE_LABELS.map(([v, n]) => `<button data-act="bandage" data-b="${v}" class="${(p.bandage || '') === v ? 'on' : ''}">${n}</button>`).join('')}
      </div>` : ''}
    ${p.state === 'prosthetic' ? `
      <div class="field" style="margin-top:8px"><label>假体 PROSTHETIC</label><div class="ctl">
        <select class="inp" data-f="prosth">
          <option value="">— 选择假体贴图 —</option>
          ${prosthOpts.map(x => `<option value="${esc(x.img)}"${p.prosth && p.prosth.img === x.img ? ' selected' : ''}>${x.def ? esc(x.def) + ' · ' : ''}${esc(prettyAsset(x.img))}</option>`).join('')}
        </select>
      </div></div>
      <p class="mini-note">缺失状态保留原件轮廓；假体状态用模组 Prosthesis 贴图替换本体。</p>` : ''}
  </div>` : ''}

  <div class="sec">
    <div class="sec__h"><b>操作 ACTIONS</b></div>
    ${isVar ? `
    <div class="rowline" style="margin-bottom:5px">
      <button class="btn btn--sm btn--primary" data-act="variant-edit-back">${icon('layers')}返回异种页</button>
      <button class="btn btn--sm" data-act="variant-geom-reset" data-uid="${esc(p.uid)}">${icon('rot')}恢复默认</button>
    </div>
    <div class="rowline">
      <button class="btn btn--sm btn--danger" data-act="${isVarExtra ? 'variant-extra-del' : 'variant-clear'}" data-uid="${esc(p.uid)}">${icon('trash')}${isVarExtra ? '删除专属部位' : '移除覆盖'}</button>
    </div>
    <p class="mini-note">${isVarExtra
      ? '在画布内可直接拖动、拉角缩放、旋转；所有改动实时写入当前异种专属部位，不影响基础画布与其它异种。'
      : '在画布内可直接拖动、拉角缩放、旋转；未修改的维度继续继承基础部位。'}</p>`
    : (isWin ? `
    <div class="rowline" style="margin-bottom:5px">
      <button class="btn btn--sm" data-act="win-part-flip">${icon('flip')}翻转</button>
      <button class="btn btn--sm" data-act="win-part-reset">${icon('rot')}恢复默认</button>
    </div>
    <div class="rowline">
      <button class="btn btn--sm" data-act="win-sel-clear">${icon('x')}取消选择</button>
    </div>
    <p class="mini-note">窗口内的排版坐标以小窗底图为参照，只影响当前手掌/脚掌小窗；可直接在小窗内拖动部件，或在这里使用完整属性面板调整贴图、图层、判定框与护甲图标。</p>` : `
    <div class="rowline" style="margin-bottom:5px">
      <button class="btn btn--sm" data-act="dup">${icon('copy')}复制</button>
      <button class="btn btn--sm" data-act="mirror">${icon('flip')}镜像成对</button>
    </div>
    <div class="rowline">
      <button class="btn btn--sm" data-act="detach">${icon('scissors')}拆卸</button>
      <button class="btn btn--sm btn--danger" data-act="delete-part" data-uid="${p.uid}">${icon('trash')}删除</button>
    </div>
    <p class="mini-note">镜像会生成左右对称的另一半，适合翅膀、尾巴、附肢成对使用。</p>`)}
  </div>`;
}

function canvasInspector(c) {
  if (!c) return `<div class="empty">没有画布</div>`;
  const race = c.race;
  ensureCanvasTplMeta(c);
  const tplAppliedTags = TPL_CATS.map(cat => {
    const rec = c.tplApplied[cat.k];
    if (!rec || !rec.id) return '';
    const lbl = tplAppliedLabel(c, cat.k);
    const missTxt = rec.unmatched ? ` · 未匹配 ${rec.unmatched}` : '';
    const tip = `${cat.label}来源：${lbl}${rec.count ? `（${rec.count} 项${missTxt}）` : ''}`;
    return `<span class="tpl-tag tpl-tag--${cat.k}" title="${esc(tip)}">
      <em>${cat.label}</em><b>${esc(lbl)}</b>${rec.unmatched ? `<em style="color:#ff7b72">(${rec.unmatched}缺)</em>` : ''}
      <button type="button" class="iconbtn" data-act="tpl-reapply" data-cat="${cat.k}" title="从「${esc(lbl)}」重新应用${cat.label}">${icon('rot')}</button>
      <button type="button" class="iconbtn" data-act="tpl-clear" data-cat="${cat.k}" title="${cat.k === 'bone' ? '移除已应用的骨骼来源并还原默认骨骼' : `清除${cat.label}来源标签`}">${icon('x')}</button>
    </span>`;
  }).filter(Boolean).join('');
  const tplAnyAvail = TPL_CATS.some(cat => tplCandidatesFor(cat.k, c).length > 0);
  const stack = sortParts(c.parts.filter(p => p.vis !== false && !(c.rjw === false && p.source === 'rjw'))).reverse();
  const stackRows = stack.slice(0, 80).map(p => `<button class="stack__row${p.uid === S.sel ? ' is-on' : ''}" data-act="pick-part" data-uid="${p.uid}" title="选中这个部位">
      <span class="stack__n">${esc(partDisplayName(p))}</span>
      <b>${p.layer}${p.extra ? ` <em>+${p.extra}</em>` : ''}</b>
    </button>`).join('');
  return `
  <div class="selhead">
    <div class="selhead__badge">${icon('body')}</div>
    <div class="selhead__t"><b>${esc(c.title)}</b><span>${esc(c.doll)} · ${c.parts.length} 部位 / ${c.detached.length} 已拆卸</span></div>
    <span class="pill ${c.kind === 'race' ? 'pill--c' : c.kind === 'default' ? '' : 'pill--a'}">${c.kind === 'race' ? '种族' : c.kind === 'default' ? '默认体型' : '自建'}</span>
  </div>
  <div class="canvas-actions">
    <button type="button" class="btn btn--sm" data-act="canvas-dup-full" title="将整个画布完整复制为一张新画布（含全部部位、轮廓、异种与设置）">❐ 复制画布</button>
    <button type="button" class="btn btn--sm btn--primary" data-act="canvas-inject-open" title="选择另一张画布，将其部位与外观数据注入当前画布（保留当前种族与 BodyDef，缺失部位自动标红关闭）">⇣ 选择画布注入</button>
  </div>
  ${displayLinkBar()}

  <div class="sec">
    <div class="sec__h"><b>画布 CANVAS</b></div>
    <div class="field"><label>名称</label><div class="ctl"><input class="inp inp--txt" data-f="c.title" value="${esc(c.title)}" spellcheck="false"></div></div>
    <div class="field"><label>形态</label><div class="ctl"><input class="inp inp--txt" data-f="c.form" value="${esc(c.form || '')}" placeholder="如 Slime / Humanlike" spellcheck="false"></div></div>
    <div class="field"><label>形态 BodyType</label><div class="ctl"><input class="inp inp--txt" data-f="c.bodytype" value="${esc(c.bodytype)}" placeholder="Mincho_Body_..." spellcheck="false"></div></div>
    <div class="field"><label>Doll</label><div class="ctl"><input class="inp" data-f="c.doll" value="${esc(c.doll)}" spellcheck="false"></div></div>
    ${c.kind !== 'race' ? `<div class="rowline" style="margin:4px 0 2px;gap:5px">
      <button type="button" class="btn btn--sm" data-act="canvas-form-dup">＋ 复制为另一形态</button>
    </div>` : ''}
    <div class="field"><label>性别</label><div class="ctl"><input class="inp" data-f="c.gender" value="${esc(c.gender)}" spellcheck="false"></div></div>
    <div class="field"><label>异种</label><div class="ctl"><input class="inp" data-f="c.xenotype" value="${esc(c.xenotype)}" spellcheck="false"></div></div>
    ${race ? `<div class="field"><label>种族</label><div class="ctl"><input class="inp" data-f="c.raceDef" value="${esc(race.defName || '')}" spellcheck="false"></div></div>` : ''}
  </div>

  ${c.kind === 'race' ? (() => {
    const scopes = normalizeBodyScopes(c.bodyScopes);
    const rk = canvasRaceKey(c);
    const winners = rk ? resolveRaceScopeWinners(rk) : {};
    return `<div class="sec">
    <div class="sec__h"><b>适用体型与默认画布 BODY SCOPE</b><span class="tagx">${scopes.length === 5 ? '全部 5 体型' : (scopes.length + ' / 5 体型')}</span></div>
    <div class="swrow">
      <button type="button" class="switch${c.isDefault ? ' is-on' : ''}" data-act="canvas-default-toggle" role="switch" aria-checked="${c.isDefault ? 'true' : 'false'}" title="开启后，游戏内本种族勾选的适用体型默认优先使用此画布，且同步反映到模组设置"><i></i></button>
      <div style="min-width:0">
        <b>${c.isDefault ? '已设为默认画布' : '设为默认画布'}</b>
        <span>${c.isDefault ? '勾选的体型在游戏内默认优先使用此画布（左侧卡片显示「默认」标识）' : '开启后优先于同种族普通画布生效；旧画布仍保留在模组设置可选项中'}</span>
      </div>
    </div>
    <div class="swrow" style="margin-top:6px">
      <button type="button" class="switch${c.alwaysShowEyes ? ' is-on' : ''}" data-act="canvas-show-eyes" role="switch" aria-checked="${c.alwaysShowEyes ? 'true' : 'false'}" title="开启后仅本画布在游戏内始终显示眼睛（无视原版 NHT 全局关闭眼睛设置），不影响其他补丁与原版娃娃"><i></i></button>
      <div style="min-width:0">
        <b>${c.alwaysShowEyes ? '已开启：始终显示眼睛' : '始终显示眼睛'}</b>
        <span>${c.alwaysShowEyes ? '游戏内忽略原版 NHT 全局隐藏眼睛开关，仅对本画布生效（不影响其他种族/原版娃娃）' : '默认跟随原版 NHT 全局设置；开启后仅本补丁单独显示眼睛'}</span>
      </div>
    </div>
    <div style="margin-top:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:3px">
        <span style="font-size:10.5px;color:var(--muted)">适用体型（可多选，全选 = 全部体型应用）</span>
      </div>
      <div class="scope-chips">
        ${NHT_BODY_SCOPES.map(k => `<button type="button" class="scope-chip${scopes.includes(k) ? ' is-on' : ''}" data-act="scope-toggle" data-scope="${k}">${k} · ${scopeLabelZh(k)}</button>`).join('')}
      </div>
      <div class="rowline" style="gap:4px">
        <button type="button" class="btn btn--xs" data-act="scope-preset" data-preset="all">全选 (5)</button>
        <button type="button" class="btn btn--xs" data-act="scope-preset" data-preset="adult">仅成人 (4)</button>
        <button type="button" class="btn btn--xs" data-act="scope-preset" data-preset="kid">仅 Kid</button>
      </div>
    </div>
    ${rk ? `<div class="scope-map" title="当前种族 5 个体型在游戏内「自动」模式下的生效画布">${NHT_BODY_SCOPES.map(k => {
      const w = winners[k];
      if (!w) return `<span class="is-none">${scopeLabelZh(k)}→原版</span>`;
      const isMe = w.id === c.id;
      return `<span class="${isMe ? 'is-me' : ''}">${scopeLabelZh(k)}→${esc(w.title || w.doll)}</span>`;
    }).join('')}</div>` : ''}
    <p class="mini-note">未勾选的体型会自动交给同种族指向该体型的画布（如单设「仅 Kid」的画布会自动接管童体型）；游戏内模组设置也会同步显示当前默认画布，旧画布仍作为可选项保留。</p>
  </div>`;
  })() : ''}

  ${c.kind === 'race' ? `<div class="sec">
    <div class="sec__h"><b>形态映射 BODY MAPPING</b></div>
    <div class="rowline" style="flex-wrap:wrap;gap:4px">${(c.bodyAliases || []).map(n => `<span class="pill pill--c" style="display:inline-flex;align-items:center;gap:4px">${esc(n)}<button class="iconbtn" data-act="canvas-alias-del" data-name="${esc(n)}" title="移除映射" style="width:16px;height:16px">${icon('x')}</button></span>`).join('') || '<span class="mini-note">还没有映射</span>'}</div>
    <div class="rowline" style="margin-top:4px;gap:5px">
      <button class="btn btn--sm" data-act="canvas-form-dup">＋ 复制为另一形态</button>
      <button class="btn btn--sm" data-act="canvas-alias-add">＋ 添加映射</button>
    </div>
    <p class="mini-note" style="margin:4px 0 0">复制为另一形态会以当前画布为模板新建同种族的另一个 BodyType；映射让附加形态（如 Slime_YR_Bote）复用本画布的 Doll，导出为 BodyAliasDef。</p>
    <div class="rowline" style="flex-wrap:wrap;gap:4px;margin-top:8px">${(c.raceAliases || []).map(n => `<span class="pill" style="display:inline-flex;align-items:center;gap:4px;background:#3a2a10;border:1px solid #e2a13c;color:#e2a13c">${esc(n)}<button class="iconbtn" data-act="canvas-racealias-del" data-race="${esc(n)}" title="移除种族映射" style="width:16px;height:16px">${icon('x')}</button></span>`).join('') || '<span class="mini-note">暂无种族映射</span>'}</div>
    <div class="rowline" style="margin-top:4px;gap:5px">
      <button class="btn btn--sm" data-act="canvas-racealias-open">＋ 种族映射</button>
    </div>
  </div>` : ''}

  <div class="sec">
    <div class="sec__h"><b>图层顺序 STACK</b><span class="mini-note" style="margin:0">上面的盖住下面的</span></div>
    <div class="stack">${stackRows || '<p class="mini-note">这张画布还没有部位</p>'}</div>
    ${stack.length > 80 ? `<p class="mini-note">只列出最上面 80 个（共 ${stack.length}）</p>` : ''}
  </div>

  <div class="sec">
    <div class="sec__h"><b>RJW 器官 RJW</b><span class="tagx">RimJobWorld</span><span class="wip">未完成</span></div>
    <div class="swrow">
      <button class="switch${c.rjw ? ' is-on' : ''}" data-act="rjw" role="switch" aria-checked="${c.rjw ? 'true' : 'false'}" ${RJW_PARTS.length ? '' : 'disabled'}><i></i></button>
      <div style="min-width:0">
        <b>${c.rjw ? '已启用' : '未启用'}</b>
        <span>${rjwCounts(c)}</span>
      </div>
    </div>
    <p class="mini-note">${RJW_PARTS.length
      ? `打开后按模组 Defs 自动补上 <b>${(RJW_BY_DOLL.get(rjwSourceDoll(c)) || []).length}</b> 个 RJW 标记（借自 <b>${esc(rjwSourceDoll(c))}</b> 体型的坐标）。默认可见性遵循模组设置：男性不绘胸部、扶她不绘性腺、儿童人偶不绘标记。器官层的标记要另外点工具栏的「器官」才显示，和这个开关互不影响。`
      : '未载入 RJW Genitalia 数据。'}</p>
    <div class="rowline" style="margin-top:6px">
      <button class="btn btn--sm" data-act="rjw-show-all" ${c.rjw ? '' : 'disabled style="opacity:.4"'}>${icon('eye')}全部显示</button>
      <button class="btn btn--sm" data-act="rjw-hide-all" ${c.rjw ? '' : 'disabled style="opacity:.4"'}>${icon('eyeoff')}全部隐藏</button>
      <button class="btn btn--sm" data-act="rjw-resync" title="按当前 Doll 名与基础体型重新生成 RJW 部位" ${c.rjw ? '' : 'disabled style="opacity:.4"'}>${icon('rot')}重新同步</button>
    </div>
    <p class="mini-note">下体窗按<b>性别</b>取舍：男 = 性腺 + 生殖器（缺一个会用模组默认补上，总是一起出现），女 = 子宫 + 阴道 + 卵巢，其他/无 = 只显示底图。这里填 <b>Male</b> / <b>Female</b> / <b>none</b> 即可控制；填 <b>*</b> 时跟随体型（Male/Fat/Hulk 算男、Female 算女、Kid 不显示）。</p>
  </div>

  <div class="sec">
    <div class="sec__h"><b>来源画布 TEMPLATE SOURCE</b><span class="tagx">${isCommonCanvas(c) ? 'Common · 不注入' : '体型 / 器官 / 骨骼'}</span></div>
    ${tplAppliedTags
      ? `<div class="tpl-tags">${tplAppliedTags}</div>`
      : `<p class="mini-note" style="margin:0 0 6px">当前未应用任何来源画布。</p>`}
    <div class="rowline">
      <button type="button" class="btn btn--sm btn--primary" data-act="tpl-pick-open" title="按体型、器官、骨骼分类选择来源画布并应用到当前画布">${icon('body')}选择来源画布并应用</button>
    </div>
    <p class="mini-note" style="margin:5px 0 0">${tplAnyAvail
      ? '应用来源画布时，只同步对应分类（体型 / 器官 / 骨骼）的贴图及位置参数，<b>不改变部位分配和其他分类</b>。'
      : '尚未有可选来源画布：请在任意画布下方打开「体型 / 器官 / 骨骼」来源开关。'}</p>

    <div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--line)">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
        <b style="font-size:10.5px;color:var(--muted);letter-spacing:.04em">设为可选来源画布</b>
        <span class="mini-note" style="margin:0">开关 + 来源名称</span>
      </div>
      <div class="tpl-src-list">
        ${TPL_CATS.map(cat => {
          const st = c.tplSrc[cat.k] || { on: false, name: '' };
          return `<div class="tpl-src-row${st.on ? '' : ' is-off'}">
            <button type="button" class="switch${st.on ? ' is-on' : ''}" data-act="tpl-src-toggle" data-cat="${cat.k}" role="switch" aria-checked="${st.on ? 'true' : 'false'}" title="将当前画布的「${cat.label}」设为可选来源画布"><i></i></button>
            <span class="tpl-src-lbl">${cat.label}</span>
            <input class="inp inp--txt" data-f="c.tplName.${cat.k}" value="${esc(st.name || '')}" placeholder="${esc((c.title || '当前画布') + '（' + cat.label + '）')}" title="此画布作为${cat.label}来源画布时的显示名称" spellcheck="false">
          </div>`;
        }).join('')}
      </div>
      <p class="mini-note" style="margin:5px 0 0">开启后，其他画布可在「选择来源画布并应用」的对应分类中看到并应用本画布的贴图与位置参数。</p>
    </div>
  </div>

    <div class="sec">
    <div class="sec__h"><b>边界 BOUNDS</b><span class="tagx">BoundingBox</span></div>
    <div class="field"><label>X / Y</label><div class="ctl num2">
      <input class="inp" type="number" data-f="c.bx" value="${round(c.bounds.x, 1)}" step="0.1">
      <input class="inp" type="number" data-f="c.by" value="${round(c.bounds.y, 1)}" step="0.1">
    </div></div>
    <div class="field"><label>宽 / 高</label><div class="ctl num2">
      <input class="inp" type="number" data-f="c.bw" value="${round(c.bounds.w, 1)}" step="0.1">
      <input class="inp" type="number" data-f="c.bh" value="${round(c.bounds.h, 1)}" step="0.1">
    </div></div>
    <p class="mini-note">写进补丁的 &lt;BoundingBox&gt;：决定游戏里娃娃的大小（框越小娃娃越大）。</p>
    <details class="fold">
      <summary>功能</summary>
      <div class="fold__body">
        <div class="rowline" style="flex-direction:column;align-items:stretch;gap:6px">
        <button class="btn btn--sm" data-act="fix-bids">${icon('body')}按官方 def 校正部位编号</button>
        <button class="btn btn--sm" data-act="norm-box">${icon('target')}缩放到官方包围盒 320×890</button>
        <button class="btn btn--sm" data-act="fit-bounds">${icon('target')}按部位适配边界</button>
        </div>
      </div>
    </details>
  </div>

  <div class="sec">
    <div class="sec__h"><b>导出偏移 EXPORT OFFSET</b><span class="tagx">offsetX / offsetY</span></div>
    <div class="field"><label>X / Y</label><div class="ctl num2">
      <input class="inp" type="number" data-f="c.offx" value="${round((c.exportOffset && c.exportOffset.x) || 0, 1)}" step="0.1">
      <input class="inp" type="number" data-f="c.offy" value="${round((c.exportOffset && c.exportOffset.y) || 0, 1)}" step="0.1">
    </div></div>
    ${exportYConvRow(c)}
    <p class="mini-note">在所有部位的导出坐标上统一加一个固定量（单位 = 游戏画布 512×1024 的像素）。它只改变部位在框里的位置，编辑器画面不变。</p>
    <p class="mini-note offnote">怎么填：<b class="hl">Y 填正数 → 游戏里整体向下移</b>；<b class="hl">Y 填负数 → 整体向上移</b>。<b class="hl">X 正数向右、负数向左</b>。数值单位是像素，<b class="hl">37.5 ≈ 全身高度的 3.7%</b>，一般微调在 ±5 ~ ±40 之间。</p>
    <div class="swrow" style="margin-top:8px">
      <button class="switch${c.noExportCenter ? '' : ' is-on'}" data-act="auto-center" role="switch"
        aria-checked="${c.noExportCenter ? 'false' : 'true'}"
        title="开启：导出时先减内容中心，加/删部件会让整体位置漂移；关闭：导出坐标 = 画布坐标 × k + 偏移（固定）"><i></i></button>
      <div style="min-width:0">
        <b>自动居中</b>
        <span class="offnote">${c.noExportCenter
          ? '当前：<b class="hl">不居中</b>。导出位置 = 画布位置 + 上面的偏移，<b class="hl">加/删部件都不会让整体位置变</b>。'
          : '当前：<b class="hl">自动居中</b>。导出前会把内容整体挪一下，让它的<b class="hl">上下中心对准原点</b>；挪多少由内容大小自动算，所以<b class="hl">加头饰、拉翅膀、隐藏部件都会让它变</b>。'}</span>
      </div>
    </div>
    <p class="mini-note offnote" style="margin-top:6px">一句话记：<b class="hl">开启 = 自动对准内容中心（数值会自己变）</b>；<b class="hl">关闭 = 位置定死</b>，只认上面填的偏移。想要稳定就关闭，再把想下移的量写进偏移。</p>
    <details class="fold">
      <summary>它怎么算的</summary>
      <div class="fold__body">
        <p class="mini-note">顺序：① 部件原坐标 → ② 减去内容中心（自动居中）→ ③ 乘缩放 k → ④ 加上这里的偏移 → 写入 &lt;position&gt;。</p>
        <p class="mini-note">k = min(512 ÷ 内容宽, 1024 ÷ 内容高, 1)；内容中心 = 所有部位外接框的中心。</p>
        <p class="mini-note">公式：<code>导出X = (x − cx) · k + offsetX</code>，<code>导出Y = (y − cy) · k + offsetY</code>。</p>
        <p class="mini-note">不受它影响：<b>BoundingBox</b>（边界）、<b>实际显示框</b>、编辑器里的画面。导出后所有部位（含内脏、骨骼与异种坐标覆盖）以及<b>背景轮廓图 Outline</b> 都会同步跟随偏移。</p>
      </div>
    </details>
  </div>

  <div class="sec">
    <div class="sec__h"><b>整体缩放 GLOBAL SCALE</b><span class="tagx">sx / sy</span></div>
    <div class="field"><label>缩放</label><div class="ctl num2">
      <input class="inp" type="number" data-f="c.gscale" value="${round(c.globalScale == null ? 1 : c.globalScale, 3)}" step="0.01" min="0.1" max="3">
      <button class="btn btn--xs" data-act="gscale-reset" title="恢复 1.000（原始大小）">重置</button>
    </div></div>
    <div class="swrow" style="margin-top:8px">
      <button class="switch${c.scaleHair !== false ? ' is-on' : ''}" data-act="scale-hair" role="switch"
        aria-checked="${c.scaleHair !== false ? 'true' : 'false'}"
        title="开启：导出时 hairFit 的缩放/偏移也乘整体缩放；关闭：发型保持原大小"><i></i></button>
      <div style="min-width:0">
        <b>发型跟随缩放</b>
        <span class="offnote">${c.scaleHair !== false
          ? '当前：<b class="hl">跟随</b>。整体缩到 0.5 时，发型的 scale / offset 也一起乘 0.5。'
          : '当前：<b class="hl">不跟随</b>。身体缩小后，发型仍按原来的 scale / offset 绘制。'}</span>
      </div>
    </div>
    <p class="mini-note">作用于<b>所有部位</b>（位置、尺寸、判定框）以及预览；显示框、边界、参考线不缩放。用于整只娃娃偏大时统一缩小，<b class="hl">0.5 = 一半</b>，1.0 = 原始大小。</p>
    <p class="mini-note offnote">导出仍围绕<b class="hl">当前内容中心</b>缩放：不会因为改这个值让娃娃跑偏。当前导出 k = <b class="hl">${round(exportFit(c).k, 3)}</b>（含自动适配）。</p>
  </div>

  <div class="sec">
    <div class="sec__h"><b>实际显示框 DISPLAY</b><span class="tagx">NHT 面板显示区域</span></div>
    <div class="field"><label>宽 / 高</label><div class="ctl num2">
      <input class="inp" type="number" data-f="c.dw" value="${c.displayBox ? round(c.displayBox.w, 0) : 512}" step="1" min="16">
      <input class="inp" type="number" data-f="c.dh" value="${c.displayBox ? round(c.displayBox.h, 0) : 896}" step="1" min="16">
    </div></div>
    ${displayHeightRow(c)}
    <div class="rowline" style="margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
      <button class="btn btn--sm" data-act="disp-toggle">${icon(c.displayBox && c.displayBox.show !== false ? 'eyeoff' : 'eye')}${c.displayBox && c.displayBox.show !== false ? '隐藏' : '显示'}实际显示框</button>

      <button class="btn btn--sm" data-act="disp-lock">${icon('lock')}${c.displayBox && c.displayBox.locked ? '解除固定' : '固定'}显示框</button>
    </div>
    <div class="field" style="margin-top:6px"><label>位置</label><div class="ctl">
      <select class="inp" data-f="c.dpos">
        ${[['bottom', '贴底居中'], ['middle', '居中'], ['top', '贴顶居中'], ['free', '自定义（画布拖动）']].map(([v, n]) =>
          `<option value="${v}"${(c.displayBox && (c.displayBox.pos || 'bottom')) === v ? ' selected' : ''}>${n}</option>`).join('')}
      </select>
    </div></div>
    <p class="mini-note">画布上那个蓝色框：游戏里 NHT 面板真正显示的区域。部位超出它会被标红提示（提示只看部位锚点）。</p>
  </div>

    <div class="sec">
    <div class="sec__h"><b>部位映射 BODY MAPPING</b><span class="tagx">补丁 / 游戏对照</span></div>
    ${(Array.isArray(c.race && c.race.bodyDefs) && c.race.bodyDefs.length >= 1) ? `<div class="field"><label>部位表 BodyDef</label><div class="ctl"><select class="inp" data-act="canvas-bodydef-pick">${c.race.bodyDefs.map(d => `<option value="${esc(d.defName)}"${d.defName === c.race.bodyDef ? ' selected' : ''}>${esc(d.defName)}（${(d.parts || []).length} 项）</option>`).join('')}</select></div></div>` : ''}
    <div class="rowline" style="margin-top:4px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
      <button class="btn btn--sm" data-act="fix-body-map" title="读取模组写出的 body-map，把部位编号修正成游戏使用的 NHT 槽位">${icon('dna')}按对照表修正编号</button>
      <button class="btn btn--sm" data-act="sync-body-parts" title="把游戏里自动注册的部位（含 64+ 的尾巴等）同步进「部位」下拉">${icon('refresh')}同步游戏部位表</button>
      <button class="btn btn--sm" data-act="rebuild-body-parts" title="清空当前画布的种族部位表，再从种族 BodyDef 的 parts 重新生成">${icon('dna')}重新获取种族部位表</button>
      <button class="btn btn--sm" data-act="reimport-body-parts" title="清空当前画布的种族部位表，再从种族 BodyDef 的 parts 重新导入">${icon('dl')}重新导入种族部位表</button>
    </div>
    <p class="mini-note" style="margin:4px 0 0">编辑器会优先读 <code>Patches/nht-&lt;种族&gt;.xml</code> 的 <code>DollBodyPart</code> 编号；没有补丁时才回退到 body-map / 猜测。</p>
  </div>
<div class="sec">
    <div class="sec__h"><b>自动变换 AUTO FOLLOW</b><span class="tagx">HAR bodyAddon</span></div>
    <p class="mini-note" style="margin:2px 0 6px">扫描当前画布：把有自定义 colorChannel 的 bodyAddon 部位标记出来；开关默认关闭，之后在部位属性里单独打开。</p>
    <button class="btn btn--sm" data-act="scan-follow">${icon('dna')}扫描现有画布</button>
  </div>


    </div>
  </div>

  <div class="sec">
    <div class="sec__h"><b>轮廓贴图 OUTLINE</b><span class="tagx">内脏 / 骨骼背景</span></div>
    ${(() => {
      const ol = String(c.outline || '').trim();
      const [ow, oh] = ol ? imgDim(ol) : [0, 0];
      const ot = outlineTransformOf(c);
      const dimTxt = (ow > 1 && oh > 1) ? `${ow} × ${oh} px` : (ol ? '等待贴图加载' : '未设置');
      return `<div class="outline-prev">
        <div class="outline-prev__img">${ol ? `<img src="${imgURL(ol)}" alt="Outline" onerror="this.style.opacity='.2'">` : '<span style="font-size:10px;color:var(--dim)">无</span>'}</div>
        <div class="outline-prev__meta">
          <b title="${esc(ol)}">${esc(ol ? ol.split('/').pop() : '未设置轮廓图')}</b>
          <span>${esc(dimTxt)} · ${round(ot.sx, 2)}×${round(ot.sy, 2)}</span>
        </div>
      </div>`;
    })()}
    <div class="field"><label>投影</label><div class="ctl">
      <input class="inp inp--txt" data-f="c.outline" value="${esc(c.outline || '')}" spellcheck="false" placeholder="HediffTab/.../Outline">
    </div></div>
    ${(() => {
      const ot = outlineTransformOf(c);
      const uni = round((ot.sx + ot.sy) / 2, 3);
      return `<div class="field" style="margin-top:6px"><label>位置 X / Y</label><div class="ctl num2">
        <input class="inp" type="number" data-f="c.olx" value="${round(ot.x, 1)}" step="1" title="轮廓贴图 X 偏移（画布坐标）">
        <input class="inp" type="number" data-f="c.oly" value="${round(ot.y, 1)}" step="1" title="轮廓贴图 Y 偏移（画布坐标）">
      </div></div>
      <div class="field"><label>缩放 宽 / 高</label><div class="ctl num2">
        <input class="inp" type="number" data-f="c.olsx" value="${round(ot.sx, 3)}" step="0.02" min="0.05" max="5" title="轮廓贴图横向缩放">
        <input class="inp" type="number" data-f="c.olsy" value="${round(ot.sy, 3)}" step="0.02" min="0.05" max="5" title="轮廓贴图纵向缩放">
      </div></div>
      <div class="field"><label>等比缩放</label><div class="ctl" style="display:flex;align-items:center;gap:6px">
        <input class="inp" type="range" data-f="c.ols" min="0.2" max="2.5" step="0.01" value="${clamp(uni, 0.2, 2.5)}" style="flex:1;padding:0;height:18px">
        <span class="unit" id="olScaleUnit">${round(uni, 2)}×</span>
      </div></div>`;
    })()}
    <div class="rowline" style="margin-top:6px;gap:5px;flex-wrap:wrap">
      <button type="button" class="btn btn--sm btn--primary" data-act="outline-import" title="从电脑导入一张 PNG/WebP/JPG 作为当前画布的 Outline 背景轮廓图">${icon('plus')}导入轮廓图</button>
      <button type="button" class="btn btn--sm" data-act="outline-pick" title="从内置 Outline 或已导入素材中选择">从素材选</button>
      <button type="button" class="btn btn--sm" data-act="outline-reset" title="恢复为当前体型的默认 Outline">恢复默认</button>
    </div>
    <div class="rowline" style="margin-top:5px;gap:5px">
      <button type="button" class="btn btn--sm${S.ui.outlineEdit ? ' btn--primary' : ''}" data-act="outline-edit-toggle" title="开启后可直接在画布上拖动轮廓图位置，拖动右下角蓝点缩放">${S.ui.outlineEdit ? '✓ 完成画布调整' : '✥ 画布拖动/缩放'}</button>
      <button type="button" class="btn btn--sm" data-act="outline-xform-reset" title="将轮廓贴图位置和缩放复位为 (0, 0) / 1.0×">复位位置/缩放</button>
    </div>
    <div class="swrow" style="margin-top:7px">
      <button type="button" class="switch${S.flags.outline ? ' is-on' : ''}" data-act="flag" data-flag="outline" role="switch"
        aria-checked="${S.flags.outline ? 'true' : 'false'}"
        title="在画布上预览背景轮廓图（快捷键 O）"><i></i></button>
      <div style="min-width:0">
        <b>画布显示轮廓（O）</b>
        <span class="offnote">游戏里切换到「内脏 / 骨骼」视图时显示此轮廓图，并同步应用这里的偏移、缩放及导出偏移。</span>
      </div>
    </div>
  </div>

  ${race ? `<div class="sec">
    <div class="sec__h"><b>种族来源 SOURCE</b></div>
    <div class="kv">
      <b>模组</b><span>${esc(race.modName || '—')}</span>
      <b>包名</b><span>${esc(race.packageId || '—')}</span>
      <b>BodyDef</b><span>${esc(race.bodyDef || '—')}</span>
      <b>部位</b><span>${esc((race.partCount || 0) + ' 个 · 新增 ' + (race.added || 0))}</span>
    </div>
  </div>` : ''}

  <div class="sec">
    <div class="sec__h"><b>说明 NOTES</b></div>
    <textarea class="inp inp--txt" data-f="c.notes" rows="3" style="height:auto;padding:6px 7px;line-height:1.6;resize:vertical" placeholder="这个画布的用途…">${esc(c.notes || '')}</textarea>
    <p class="mini-note">提示：切换画布 = 切换一套独立的部位布局。默认 5 个体型画布来自模组 1.6 Defs。</p>
  </div>

  ${c.kind !== 'default' ? `<div class="sec sec--tight">
    <div class="sec__actions">
      <button class="btn btn--xs btn--danger" data-act="del-canvas" data-id="${esc(c.id)}" title="删除这张画布">${icon('trash')}删除画布</button>
    </div>
  </div>` : `<div class="sec">
    <div class="sec__actions">
      <button class="btn btn--xs" data-act="reset-canvas">${icon('rot')}重置为模组默认</button>
    </div>
    <p class="mini-note">恢复模组 1.6 Defs 里这个体型的原始坐标与部位，当前修改会被丢弃（可撤销）。</p>
  </div>`}`;
}
