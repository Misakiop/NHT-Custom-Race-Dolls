/* ==========================================================================
   ui/variant-pane.js
   ========================================================================== */

import { ASSETS } from '../core/data.js';
import { canvasBounds, hitBox, syncHbFromBox, visBox } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { partDisplayName } from '../core/i18n.js';
import { RT, S } from '../core/state.js';
import { imgURL } from '../core/texture-cache.js';
import { clamp, esc, icon, norm, round } from '../core/utils.js';
import { geneShortName } from '../domain/gene-bake.js';
import { activeCanvas } from '../domain/model.js';
import { KGROUPS, applyRaceBodyPartValidity, groupOf } from '../domain/part-actions.js';
import { geneCellVariant, geneDotColor, geneMatrixData, migrateGlowVariantPathsSync, sameGeneSet, saveVariantTexture, variantEffImg, variantExtraAsPart, variantExtraDefName, variantExtraMap, variantExtraParts, variantExtraRec, variantIsExtraUid, variantOverCount, variantPartRec, variantRecActive, variantRecHasGeom, variantState } from '../domain/variant.js';
import { saveAllCanvasFiles, scheduleVariantCanvasSave } from '../services/canvas-store.js';
import { exportPartNameMap, partDefNamePool } from '../services/xml-export.js';
import { upperFirst } from './canvas-list.js';
import { openVariantPartEdit } from './detail-windows.js';
import { CATS, displayGroupName } from './library-pane.js';
import { closeModal, openModal, toast } from './modal-toast.js';
import { renderStage } from './stage.js';

function renderGeneMatrix(c, cur, m) {
  const overN = v => v ? variantOverCount(v) : 0;
  const cell = (r, col) => {
    const genes = [r.gene, col.gene].filter(Boolean);
    const v = genes.length ? geneCellVariant(c, genes) : null;
    const isBase = !genes.length;
    const on = isBase ? !cur : !!(cur && cur.gen && sameGeneSet(cur.genes, genes));
    const dis = !isBase && !v;
    const dot = isBase ? '#5d6569' : geneDotColor(col.gene || r.gene);
    const title = isBase ? '基础贴图' : (genes.map(g => geneShortName(g)).join(' + ') + (v ? ' · 覆盖 ' + overN(v) + ' 处' : ' · 未生成'));
    return `<button class="gmx__c${on ? ' is-on' : ''}${dis ? ' is-off' : ''}" data-act="gene-cell" data-skin="${esc(r.gene)}" data-glow="${esc(col.gene)}"${dis ? ' disabled' : ''} title="${esc(title)}"><i class="gmx__dot" style="--c:${dot}"></i></button>`;
  };
  const head = `<div class="gmx__h"><b></b>${m.cols.map(col => `<b>${esc(col.label)}</b>`).join('')}</div>`;
  const rows = m.rows.map(r => `<div class="gmx__r"><b>${esc(r.label)}</b>${m.cols.map(col => cell(r, col)).join('')}</div>`).join('');
  return `<div class="gmx" style="--gcols:${m.cols.length}">${head}${rows}</div>`;
}

export function renderVariantPane() {
  const pane = document.getElementById('paneVariant');
  if (!pane) return;
  const c = activeCanvas();
  if (!c) { pane.innerHTML = '<p class="mini-note" style="padding:14px">先在左边选一张画布。</p>'; return; }
  try { migrateGlowVariantPathsSync(c); } catch (e) { }
  applyRaceBodyPartValidity(c);
  const vs = Array.isArray(c.colorVariants) ? c.colorVariants : [];
  const cur = variantState(c);
  const m = geneMatrixData(c);
  const genCount = vs.filter(v => v && v.gen).length;
  const head = `<div class="selhead"><div class="selhead__badge">${icon('tag')}</div>
    <div class="selhead__t"><b>${esc(c.title)}</b><span>异种 · ${genCount ? '基因 ' + genCount : ''}${genCount && (vs.length - genCount) ? ' / ' : ''}${(vs.length - genCount) ? '其他 ' + (vs.length - genCount) : (genCount ? '' : vs.length + ' 个')}</span></div></div>`;
  const actions = `<div class="rowline" style="margin:6px 0 5px;gap:5px;flex-wrap:wrap">
      <button class="btn btn--sm btn--primary" data-act="variant-import" title="扫描模组补全缺失的异种（已有异种会直接跳过，不覆盖）">${icon('plus')}导入异种（自动补缺）</button>
      <button class="btn btn--sm" data-act="variant-add-manual" title="手动新建一条异种规则（可按型号/头型/Hediff/基因匹配）">${icon('plus')}新建异种</button>
      <button class="btn btn--sm btn--danger" data-act="variant-del" data-id="${esc(cur ? cur.id : '')}" ${cur ? '' : 'disabled'} title="${cur ? ('删除当前选中的异种「' + esc(cur.label || cur.id) + '」') : '先选中一个异种再删除'}">${icon('trash')}删除异种</button>
    </div>`;

  const overCount = cur ? variantOverCount(cur) : 0;
  const matrixHtml = m ? `<div class="sec">
    <div class="sec__h"><b>外观状态 GENE LOOK</b><span class="tagx">${m.rows.length} × ${m.cols.length}</span></div>
    ${renderGeneMatrix(c, cur, m)}
    <p class="mini-note" style="margin:6px 0 0">当前：<b style="color:#e8d4bf">${esc(cur ? cur.label : '基础贴图')}</b>${cur && overCount ? ` · 覆盖 ${overCount} 处` : ''}
      ${cur ? `<button class="linkbtn" data-act="variant-base" style="margin-left:6px">清除</button>` : ''}</p>
    ${(() => {
      const presets = vs.filter(v => !v.gen && v.xenotype && !Object.keys(v.parts || {}).length);
      return presets.length ? `<div class="gpresets"><span>异种预设</span>${presets.map(v => `<button class="gpreset" data-act="gene-preset" data-id="${esc(v.id)}" title="套用这个异种的基因状态">${esc(v.label || v.xenotype)}</button>`).join('')}</div>` : '';
    })()}
    <p class="mini-note">游戏里按小人的基因自动匹配；这里只切换编辑器预览。</p>
  </div>` : '';

  const hasMatrix = !!m;
  const others = vs.filter(v => (!hasMatrix || !v.gen) && (v.hediff || v.headType || (Array.isArray(v.races) && v.races.length) || variantOverCount(v) || !hasMatrix));
  const otherRows = others.map(v => {
    const n = variantOverCount(v);
    const vr = Array.isArray(v.races) ? v.races.filter(Boolean) : [];
    const trigger = v.gen ? ('基因 · ' + (v.genes || []).map(g => geneShortName(g)).join(' + '))
      : ((vr.length && v.headType) ? (`型号(${vr.length}) + 头型 · ${v.headType}`)
      : (vr.length ? (`型号(${vr.length}) · ${vr.slice(0, 2).join(', ')}${vr.length > 2 ? '…' : ''}`)
      : (v.headType ? ('头型 · ' + v.headType)
      : (v.hediff ? ('Hediff · ' + v.hediff) : (v.xenotype ? ('异种 · ' + v.xenotype) : '手动')))));
    return `<div class="varpickitem">
      <button class="varpickrow${cur && cur.id === v.id ? ' is-on' : ''}" data-act="variant-select" data-id="${esc(v.id)}">
        <i></i><b>${esc(v.label || v.id)}</b><span>${esc(trigger)}${n ? ' · ' + n + ' 处覆盖' : ''}</span></button>
      <button class="iconbtn varpickdel" data-act="variant-del" data-id="${esc(v.id)}" title="删除「${esc(v.label || v.id)}」">${icon('trash')}</button>
    </div>`;
  }).join('');
  const otherHtml = (others.length || !hasMatrix) ? `<div class="sec">
    <div class="sec__h"><b>其他异种</b><span class="tagx">${others.length}</span></div>
    <div class="varpicklist">
      ${!hasMatrix ? `<button class="varpickrow${!cur ? ' is-on' : ''}" data-act="variant-base"><i></i><b>基础贴图</b><span>所有未覆盖部位使用基础</span></button>` : ''}
      ${otherRows}
    </div>
    ${others.length || hasMatrix ? '' : '<p class="mini-note" style="margin:6px 0 0">还没有异种。点上面的「导入异种」读取 XenotypeDef / Hediff 异种；种族画布还可以生成基因外观。</p>'}
  </div>` : '';

  const extraPartList = cur ? variantExtraParts(cur) : [];
  const visCanvasParts = (c.parts || []).filter(p => p.img && !(c.rjw !== true && p.source === 'rjw'));
  const overParts = cur
    ? visCanvasParts.filter(p => variantRecActive(variantPartRec(cur, p.uid))).concat(extraPartList)
    : [];
  const allParts = visCanvasParts.concat(extraPartList);
  const onlyOver = S.ui.variantScope !== 'all';
  const scopeBar = cur ? `<div class="rowline" style="margin:2px 0 6px;gap:4px">
      <button class="btn btn--xs${onlyOver ? ' btn--on' : ''}" data-act="variant-scope" data-v="over">只看覆盖 ${overParts.length}</button>
      <button class="btn btn--xs${!onlyOver ? ' btn--on' : ''}" data-act="variant-scope" data-v="all">全部 ${allParts.length}</button>
    </div>` : '';
  const partItems = cur ? (onlyOver ? overParts : allParts) : [];
  if (!S.ui.variantPartOpen) S.ui.variantPartOpen = {};
  const partRow = (p) => {
    // t52：异种专属部位没有基础部位，记录在 cur.extraParts[uid]，其它逻辑与覆盖一致
    const isExtra = p.source === 'variant-extra' || variantIsExtraUid(cur, p.uid);
    const rec = isExtra ? variantExtraRec(cur, p.uid) : variantPartRec(cur, p.uid);
    const customImg = !!(rec && rec.img);
    const isHidden = !!(!isExtra && rec && rec.hide);
    const hasOver = isExtra ? !!(rec && (rec.img || rec.isNewDecor)) : variantRecActive(rec);
    const src = (rec && rec.img) || p.img || '';
    const tuned = !(rec && rec.auto) && variantRecHasGeom(rec);
    const isTail = /tail|尾/i.test(String(p.nameEn || '') + ' ' + String(p.name || '') + ' ' + String(p.id || ''));
    const tag = isExtra
      ? (rec && rec.isNewDecor ? ('异种专属装饰' + (rec.img ? '' : ' · 待选图')) : '异种专属')
      : (isHidden
        ? '此异种中已隐藏'
        : (customImg
          ? ('覆盖' + (tuned ? ' · 已调坐标' : ''))
          : (hasOver ? ('继承原贴图' + (tuned ? ' · 已调坐标' : ' · 待调坐标')) : '继承基础贴图')));
    const acts = hasOver
      ? `<span class="varrow__acts">
          <button class="btn btn--xs" data-act="variant-geom" data-uid="${esc(p.uid)}" data-extra="${isExtra ? '1' : '0'}">调整</button>
          <button class="btn btn--xs" data-act="variant-pick" data-uid="${esc(p.uid)}">${customImg ? '更换' : (isExtra ? '选图' : '换图')}</button>
          ${isExtra
            ? `<button class="iconbtn" data-act="variant-extra-del" data-uid="${esc(p.uid)}" title="删除这个异种专属部位（不影响基础画布）">${icon('x')}</button>`
            : `<button class="iconbtn" data-act="variant-clear" data-uid="${esc(p.uid)}" title="移除覆盖（恢复基础）">${icon('x')}</button>`}
        </span>`
      : `<span class="varrow__acts">
          <button class="btn btn--xs" data-act="variant-inherit" data-uid="${esc(p.uid)}" title="继承原部位贴图与数据，直接加入覆盖并调整">调整</button>
          <button class="btn btn--xs" data-act="variant-pick" data-uid="${esc(p.uid)}" title="选择一张新贴图替换该部位">选图</button>
        </span>`;
    return `<div class="varrow${p.raceOff ? ' is-raceoff' : ''}">
      <span class="varrow__img" style="${src ? `background-image:url('${imgURL(src)}')` : 'opacity:.45'}"></span>
      <span class="varrow__t"><b>${esc(partDisplayName(p) || p.name || p.id || '新装饰')}</b><i>${p.raceOff ? '<span class="race-off-pill">种族无此部位</span>' : (isHidden ? '<span style="color:#ff8b7d">此异种中已隐藏</span>' : tag)}${isTail && hasOver && !isHidden ? ' · 左右自动' : ''}</i></span>
      ${acts}
    </div>`;
  };
  const pgMap = new Map();
  partItems.forEach(p => {
    const g = groupOf(p);
    if (!pgMap.has(g)) pgMap.set(g, []);
    pgMap.get(g).push(p);
  });
  const pgOrder = KGROUPS.map(g => g.k).filter(k => pgMap.has(k));
  pgMap.forEach((_, k) => { if (pgOrder.indexOf(k) < 0) pgOrder.push(k); });
  const partListHtml = pgOrder.map(k => {
    const items = pgMap.get(k) || [];
    const label = (KGROUPS.find(g => g.k === k) || {}).label || k;
    const open = S.ui.variantPartOpen[k] !== false;
    return `<div class="vpcvgroup">
      <button class="vpcvgroup__h" data-act="variant-part-group" data-g="${esc(k)}">
        <span>${open ? '▾' : '▸'}</span><b>${esc(label)}</b><i>${items.length}</i>
      </button>
      ${open ? `<div class="varlist">${items.map(partRow).join('')}</div>` : ''}
    </div>`;
  }).join('');

  let detail = '';
  if (cur) {
    if (cur.gen) {
      detail = `<div class="sec">
        <div class="sec__h sec__h--plain"><b style="flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(cur.label || '基因异种')}</b><button class="btn btn--xs btn--danger" style="margin-left:auto;flex:0 0 auto" data-act="variant-del" data-id="${esc(cur.id)}" title="删除当前基因异种">${icon('trash')}删除</button></div>
        <p class="mini-note" style="margin:2px 0">基因：${(cur.genes || []).map(g => `<b>${esc(geneShortName(g))}</b>`).join(' + ')} · 优先级 ${Number(cur.priority) || 0}</p>
        <p class="mini-note">由「生成基因外观」生成；再次导入会跳过已有项，仅补缺新增。下面的部位覆盖可以单独调整。</p>
      </div>`;
    } else {
      const curRaces = Array.isArray(cur.races) ? cur.races.filter(Boolean) : [];
      const curRaceSet = new Set(curRaces);
      const aliasPool = Array.from(new Set([...(Array.isArray(c.raceAliases) ? c.raceAliases : []), ...curRaces].filter(Boolean)));
      const racePills = aliasPool.length ? `<div class="field"><label>快速勾选型号</label><div class="ctl" style="display:flex;gap:4px;flex-wrap:wrap">${aliasPool.map(rn => {
        const on = curRaceSet.has(rn);
        return `<button class="btn btn--xs${on ? ' btn--on' : ''}" data-act="variant-race-toggle" data-race="${esc(rn)}" title="${esc(rn)}">${esc(rn.replace(/^Milian_Mechanoid_/i, ''))}</button>`;
      }).join('')}</div></div>` : '';
      const condHint = (curRaces.length && cur.headType)
        ? '同时填写了适用型号与头型：类人按头型（HeadType）匹配，机械体/无头型按适用型号（ThingDef）匹配。'
        : (curRaces.length ? '仅对所选型号（ThingDef）生效；未选中的型号继续使用基础画布。'
        : (cur.headType ? '仅对使用此头型（HeadTypeDef）的小人生效。'
        : (cur.xenotype ? '异种变体：按异种区分同一体型的贴图。' : '当前小人带有这个 Hediff 时，选中的部位改用覆盖贴图。')));
      detail = `<details class="fold">
        <summary>条件与名称 · <b>${esc(cur.label || '异种')}</b></summary>
        <div class="fold__body">
          <div class="field"><label>名称</label><div class="ctl"><input class="inp" data-f="vf.label" value="${esc(cur.label || '')}" spellcheck="false"></div></div>
          <div class="field"><label>头型 HeadType</label><div class="ctl"><input class="inp" data-f="vf.headType" value="${esc(cur.headType || '')}" placeholder="如 MilianHeadN1（留空不限）" spellcheck="false"></div></div>
          <div class="field"><label>适用型号 / 种族</label><div class="ctl"><input class="inp" data-f="vf.races" value="${esc(curRaces.join(', '))}" placeholder="逗号分隔 ThingDef（留空不限）" spellcheck="false"></div></div>
          ${racePills}
          <div class="field"><label>Hediff</label><div class="ctl"><input class="inp" data-f="vf.hediff" value="${esc(cur.hediff || '')}" placeholder="Mincho_BluePolarBear_Hediff" spellcheck="false"></div></div>
          ${cur.xenotype ? `<div class="field"><label>异种</label><div class="ctl"><input class="inp" data-f="vf.xenotype" value="${esc(cur.xenotype)}" spellcheck="false"></div></div>` : ''}
          <div class="field"><label>基因（逗号分隔）</label><div class="ctl"><input class="inp" data-f="vf.genes" value="${esc((cur.genes || []).join(', '))}" placeholder="Moyo2_Glow_Blue, Moyo2_Skin_Chemskin" spellcheck="false"></div></div>
          <div class="field"><label>优先级</label><div class="ctl"><input class="inp" type="number" data-f="vf.priority" value="${Number(cur.priority) || 0}" step="1" title="多条异种同时命中时，数字大的先生效"></div></div>
          <p class="mini-note">${condHint}</p>
          <button class="btn btn--xs btn--danger" data-act="variant-del" data-id="${esc(cur.id)}" style="margin-top:4px">${icon('trash')}删除这个异种</button>
        </div>
      </details>`;
    }
  }

  const partSec = `<div class="sec">
    <div class="sec__h"><b>部位覆盖</b>
      ${cur ? `<button class="linkbtn" data-act="variant-add-part" title="只给当前异种新增一个部位；不会改动基础画布">+ 添加部位</button>` : ''}
      <span class="tagx">${cur ? (onlyOver ? overParts.length : allParts.length) : 0}</span></div>
    ${scopeBar}
    ${cur ? (partListHtml || '<p class="mini-note">当前异种还没有部位覆盖；点「全部」选择要覆盖的部位，或点「+ 添加部位」新增一个只属于这个异种的部位。</p>')
      : '<p class="mini-note">当前是基础贴图，没有异种覆盖。点上面的基因格或异种再编辑部位。</p>'}
  </div>`;

  pane.innerHTML = head + actions + matrixHtml + otherHtml + detail + partSec;
}

export function closeVariantGeomFloat(save) {
  if (RT.VG_FLOAT && save !== false) {
    try { persist(); saveAllCanvasFiles(true); } catch (e) { }
  }
  if (RT.VG_FLOAT && RT.VG_FLOAT.el && RT.VG_FLOAT.el.parentNode) RT.VG_FLOAT.el.parentNode.removeChild(RT.VG_FLOAT.el);
  RT.VG_FLOAT = null;
}

export function variantGeomCtx() {
  if (!RT.VG_FLOAT) return null;
  const c = activeCanvas();
  if (!c || c.id !== RT.VG_FLOAT.cid) return null;
  const v = (c.colorVariants || []).find(x => x.id === RT.VG_FLOAT.vid);
  if (!v) return null;
  let p = (c.parts || []).find(x => x.uid === RT.VG_FLOAT.uid);
  let r = variantPartRec(v, RT.VG_FLOAT.uid);
  let isExtra = false;
  if (!p) {
    // t52：异种专属部位没有基础部位，用记录包装成部位对象（p 是只读视图，几何改动写回 r）
    const er = variantExtraRec(v, RT.VG_FLOAT.uid);
    if (er) { p = variantExtraAsPart(v, RT.VG_FLOAT.uid); r = er; isExtra = true; }
  }
  if (!p || !r || (isExtra ? !r.img : !variantRecActive(r)) || !variantEffImg(p, r)) return null;
  return { c, v, p, r, isExtra };
}

/* t52：写回几何记录 —— 异种专属部位写 extraParts，覆盖基础部位的写 parts。
   asExtra 显式传入（新记录还没写进 extraParts 时 variantIsExtraUid 判不出来）。 */
export function variantSetRec(v, uid, rec, asExtra) {
  if (!v || !uid || !rec) return;
  if (asExtra === undefined) asExtra = variantIsExtraUid(v, uid);
  if (asExtra) { variantExtraMap(v)[uid] = rec; return; }
  if (!v.parts) v.parts = {};
  v.parts[uid] = rec;
}

export function syncVariantGeomFloat(force) {
  if (!RT.VG_FLOAT) return;
  const ctx = variantGeomCtx();
  if (!ctx) { closeVariantGeomFloat(false); return; }
  const { p, r } = ctx;
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!force && document.activeElement === el) return;
    el.value = String(round(val, 2));
  };
  set('vgX', Number.isFinite(r.x) ? r.x : p.x);
  set('vgY', Number.isFinite(r.y) ? r.y : p.y);
  const sx = Number.isFinite(r.sx) ? r.sx : p.sx;
  const sy = Number.isFinite(r.sy) ? r.sy : p.sy;
  set('vgSX', sx);
  set('vgSY', sy);
  set('vgRot', Number.isFinite(r.rot) ? r.rot : (p.rot || 0));
  const hb = hitBox(p);
  set('vgHW', hb.w);
  set('vgHH', hb.h);
  const flipBtn = document.getElementById('vgFlip');
  if (flipBtn) flipBtn.classList.toggle('btn--on', !!((r.flip != null) ? r.flip : p.flip));
  const sc = Math.abs(sx - sy) < 0.001 ? sx : sx;
  const range = document.getElementById('vgScale');
  const num = document.getElementById('vgScaleN');
  if (range && (force || document.activeElement !== range)) range.value = String(clamp(sc, 0.1, 3));
  if (num && (force || document.activeElement !== num)) num.value = String(round(sc, 2));
}

function variantGeomInput(e, commit) {
  const t = e.target;
  const key = t && t.dataset && t.dataset.vg;
  if (!key) return;
  const ctx = variantGeomCtx();
  if (!ctx) { closeVariantGeomFloat(false); return; }
  const { v, r } = ctx;
  const rec = Object.assign({}, r);
  const raw = String(t.value == null ? '' : t.value).trim();
  if (key === 'hw' || key === 'hh') {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return;
    // t52：异种专属部位的命中框存在它自己的记录里；基础部位仍写在基础部位上
    const owner = ctx.isExtra ? ctx.r : ctx.p;
    const cur = hitBox(owner);
    owner.hbox = {
      dx: cur.dx, dy: cur.dy,
      w: key === 'hw' ? clamp(n, 1, 4000) : cur.w,
      h: key === 'hh' ? clamp(n, 1, 4000) : cur.h,
    };
    syncHbFromBox(owner);
    try { renderStage(); } catch (err) { }
    persist();
    scheduleVariantCanvasSave();
    if (commit) { try { renderVariantPane(); } catch (err) { } }
    return;
  }
  if (key === 'scale') {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return;
    rec.sx = n; rec.sy = n;
    const otherId = t.id === 'vgScale' ? 'vgScaleN' : 'vgScale';
    const other = document.getElementById(otherId);
    if (other) other.value = otherId === 'vgScale' ? String(clamp(n, 0.1, 3)) : String(round(n, 2));
    ['vgSX', 'vgSY'].forEach(id => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = String(round(n, 2));
    });
  } else {
    if (raw === '') delete rec[key];
    else {
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      if ((key === 'sx' || key === 'sy') && n <= 0) return;
      rec[key] = n;
    }
    if (key === 'sx' || key === 'sy') {
      if (Number.isFinite(rec.sx) && Number.isFinite(rec.sy) && Math.abs(rec.sx - rec.sy) < 0.001) {
        const range = document.getElementById('vgScale');
        const num = document.getElementById('vgScaleN');
        if (range && document.activeElement !== range) range.value = String(clamp(rec.sx, 0.1, 3));
        if (num && document.activeElement !== num) num.value = String(round(rec.sx, 2));
      }
    }
  }
  variantSetRec(v, RT.VG_FLOAT.uid, rec, ctx.isExtra);
  try { renderStage(); } catch (err) { }
  persist();
  scheduleVariantCanvasSave();
  if (commit) { try { renderVariantPane(); } catch (err) { } }
}

export async function variantCropPart(ctx) {
  try {
    const { c, v, p, r } = ctx;
    const imgSrc = variantEffImg(p, r);
    if (!imgSrc) return;
    // t44-A：改走 saveVariantTexture，输出规范路径 Custom/<race>/<异种名>/<部位>_<素材>（同时生成 _Gray）。
    // 旧实现 saveCroppedAsset(r.img,'new',customCatFor(c)) 会把文件写成 Custom/<race>/Crop_<素材>_<hash>，
    // buildPatchXML 认不出这个命名，导出后异种部位会退回默认贴图，等于裁剪白做。
    const uid = (RT.VG_FLOAT && RT.VG_FLOAT.uid) || (ctx.p && ctx.p.uid);
    if (!uid) { toast('裁剪失败：找不到部位 uid，请先在异种页选中该部位', true); return; }
    const saved = await saveVariantTexture(c, v, uid, imgSrc, true);
    if (!saved || !saved.img || saved.img === imgSrc) return;   // 保存失败或已在该目录（幂等）
    // 回写方式与 variant-set 一致：保留原 rec 的几何字段，只换 img / gray
    const prevRec = variantPartRec(v, uid) || variantExtraRec(v, uid);
    const prev = (prevRec && typeof prevRec === 'object') ? prevRec : (prevRec ? { img: String(prevRec) } : {});
    const next = Object.assign({}, prev, { img: saved.img });
    delete next.inheritImg;
    delete next.texRef;
    if (saved.gray) next.gray = saved.gray; else delete next.gray;
    variantSetRec(v, uid, next, ctx.isExtra);
    try { renderStage(); renderVariantPane(); } catch (e) { }
    try { syncVariantGeomFloat(true); } catch (e) { }
    persist();
    scheduleVariantCanvasSave();
    toast('已自动裁剪异种贴图：' + saved.img.split('/').pop() + (saved.gray ? '（含灰度）' : ''));
  } catch (e) { toast('裁剪失败：' + (e && e.message), true); }
}

export function variantVisboxToHit(ctx) {
  const { p, r } = ctx;
  const vp = Object.assign({}, p, {
    img: variantEffImg(p, r),
    sx: Number.isFinite(r.sx) ? r.sx : p.sx,
    sy: Number.isFinite(r.sy) ? r.sy : p.sy,
    flip: (r.flip != null) ? r.flip : p.flip,
  });
  const vb = visBox(vp);
  if (!vb || !(vb.w > 1) || !(vb.h > 1)) {
    toast('算不出可见框，先点「自动裁剪透明区域」或等贴图解码', true);
    return;
  }
  // t55-B2：专属部位的命中框写在它自己的记录里（原来写的是临时包装对象，closeVariantGeomFloat 后就丢了）
  const owner = ctx.isExtra ? ctx.r : p;
  owner.hbox = { dx: round(vb.dx, 1), dy: round(vb.dy, 1), w: round(vb.w, 1), h: round(vb.h, 1) };
  syncHbFromBox(owner);
  if (ctx.isExtra) {
    const uid = (RT.VG_FLOAT && RT.VG_FLOAT.uid) || (ctx.p && ctx.p.uid);
    if (uid) variantSetRec(ctx.v, uid, ctx.r, true);
  }
  try { renderStage(); renderVariantPane(); } catch (e) { }
  try { syncVariantGeomFloat(true); } catch (e) { }
  persist();
  scheduleVariantCanvasSave();
  toast(`命中框已设为异种可见区 ${Math.round(vb.w)}×${Math.round(vb.h)}`);
}

function variantGeomFloat(uid) {
  closeVariantGeomFloat(false);
  const c = activeCanvas();
  if (!c) return;
  const v = variantState(c);
  if (!v) { toast('先选一个异种', true); return; }
  // t52：异种专属部位（uid 不在 c.parts）同样可以打开调整面板
  const p = (c.parts || []).find(x => x.uid === uid)
    || (variantExtraRec(v, uid) ? variantExtraAsPart(v, uid) : null);
  const r = variantPartRec(v, uid) || variantExtraRec(v, uid);
  const isExtraP = !!(p && p.source === 'variant-extra');
  if (!p || !r || (isExtraP ? !r.img : !variantRecActive(r)) || !variantEffImg(p, r)) { toast('这个部位尚未加入异种覆盖', true); return; }
  // t58：专属部位所属的模组部位（defName）只在上面只读显示 —— 名称在「+ 添加部位」弹窗里定，不再手填 defName
  const extraDef = (p && p.source === 'variant-extra') ? variantExtraDefName(r) : '';
  const el = document.createElement('div');
  el.className = 'vgfloat';
  el.id = 'vgFloat';
  const pos = (S.ui && S.ui.vgFloatPos) || null;
  const w = 276;
  const stageEl = document.getElementById('stage');
  const sr = stageEl ? stageEl.getBoundingClientRect() : null;
  let left = pos ? Number(pos.left)
    : (sr ? Math.max(8, sr.right - w - 14) : Math.max(8, window.innerWidth - w - 26));
  let top = pos ? Number(pos.top) : (sr ? Math.max(8, sr.top + 56) : 112);
  left = clamp(Number.isFinite(left) ? left : 8, 4, Math.max(4, window.innerWidth - w - 4));
  top = clamp(Number.isFinite(top) ? top : 112, 4, Math.max(4, window.innerHeight - 190));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  el.innerHTML = `<div class="vgfloat__h" data-vg-drag="1">
      <b>调整异种部位</b><em>${esc(p.name || p.nameEn || p.id)} · ${esc(v.label || v.id)}</em>
      <button class="iconbtn" data-act="variant-geom-close" title="关闭">${icon('x')}</button>
    </div>
    <div class="vgfloat__b">
      ${extraDef ? `<div class="vgfloat__sec">所属部位 PART</div>
      <div class="vgfloat__row vgfloat__row--one"><label>defName</label><input class="inp" type="text" id="vgDefName" value="${esc(extraDef)}" readonly title="游戏里实际绘制的 BodyPartDef；要换请删掉这个专属部位后重新添加"></div>` : ''}
      <div class="vgfloat__sec">变换 TRANSFORM</div>
      <div class="vgfloat__row"><label>X</label><input class="inp" type="number" id="vgX" data-vg="x" step="0.5"><label>Y</label><input class="inp" type="number" id="vgY" data-vg="y" step="0.5"></div>
      <div class="vgfloat__row vgfloat__row--one"><label>缩放</label><input type="range" id="vgScale" data-vg="scale" min="0.1" max="3" step="0.01"><input class="inp" type="number" id="vgScaleN" data-vg="scale" step="0.01" min="0.1" max="5"></div>
      <div class="vgfloat__row"><label>宽</label><input class="inp" type="number" id="vgSX" data-vg="sx" step="0.01" min="0.01"><label>高</label><input class="inp" type="number" id="vgSY" data-vg="sy" step="0.01" min="0.01"></div>
      <div class="vgfloat__row"><label>旋转</label><input class="inp" type="number" id="vgRot" data-vg="rot" step="1"><label></label><button class="btn btn--xs" id="vgFlip" data-act="variant-geom-flip" title="水平翻转（只影响编辑器预览）">翻转</button></div>
      <div class="vgfloat__row vgfloat__row--one"><label></label><button class="btn btn--xs" data-act="variant-geom-screset" title="缩放恢复 100%">重置缩放</button><button class="btn btn--xs" data-act="variant-geom-rotreset" title="旋转归零">旋转归零</button></div>
      <div class="vgfloat__sec">命中框 HITBOX</div>
      <div class="vgfloat__row"><label>宽</label><input class="inp" type="number" id="vgHW" data-vg="hw" step="1" min="1"><label>高</label><input class="inp" type="number" id="vgHH" data-vg="hh" step="1" min="1"></div>
      <div class="vgfloat__row vgfloat__row--one"><label></label><button class="btn btn--xs" data-act="variant-geom-hitreset" title="命中框恢复自动（按贴图比例）">复位命中框</button></div>
      <div class="vgfloat__sec">贴图 TEXTURE</div>
      ${(!r.img && !extraDef) ? `<p class="mini-note" style="margin:0 0 4px">当前继承基础贴图（改坐标即可直接导出）</p>` : ''}
      <div class="vgfloat__btns">
        ${(!r.img && !extraDef) ? `<button class="btn btn--xs" data-act="variant-pick" data-uid="${esc(uid)}">替换贴图…</button>` : ''}
        <button class="btn btn--xs" data-act="variant-geom-crop" title="把异种贴图的透明边裁掉，生成新的异种贴图">自动裁剪透明区域</button>
        <button class="btn btn--xs" data-act="variant-geom-visbox" title="按异种贴图的可见像素设置基础部位命中框">可见框→命中框</button>
      </div>
      <p class="mini-note">拖动标题栏移动 · 留空 = 继承基础 · 缩放同时改宽/高 · 旋转/翻转只影响编辑器预览；命中框和贴图裁剪作用于实际导出的部位/异种。</p>
    </div>
    <div class="vgfloat__f">
      <button class="btn btn--danger" data-act="variant-geom-reset" data-uid="${esc(uid)}">恢复默认</button>
      <button class="btn btn--primary" data-act="variant-geom-do" data-uid="${esc(uid)}">完成</button>
    </div>`;
  document.body.appendChild(el);
  RT.VG_FLOAT = { el, cid: c.id, vid: v.id, uid };
  const head = el.querySelector('.vgfloat__h');
  let drag = null;
  head.addEventListener('pointerdown', ev => {
    if (ev.target.closest('button')) return;
    ev.preventDefault();
    drag = { dx: ev.clientX - el.offsetLeft, dy: ev.clientY - el.offsetTop };
    try { head.setPointerCapture(ev.pointerId); } catch (e) { }
  });
  head.addEventListener('pointermove', ev => {
    if (!drag) return;
    const nl = clamp(ev.clientX - drag.dx, 4, Math.max(4, window.innerWidth - el.offsetWidth - 4));
    const nt = clamp(ev.clientY - drag.dy, 4, Math.max(4, window.innerHeight - el.offsetHeight - 4));
    el.style.left = nl + 'px';
    el.style.top = nt + 'px';
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    if (S.ui) S.ui.vgFloatPos = { left: el.offsetLeft, top: el.offsetTop };
  };
  head.addEventListener('pointerup', endDrag);
  head.addEventListener('pointercancel', endDrag);
  el.addEventListener('input', ev => variantGeomInput(ev, false));
  el.addEventListener('change', ev => variantGeomInput(ev, true));
  syncVariantGeomFloat(true);
}

export let variantPickUid = null;

const VP_CATS = [
  ['all', '全部'],
  ['mine', '我的素材'],
  ['race', '种族素材'],
  ['body', '身体部件'],
  ['organs', '器官 / 骨骼'],
  ['rjw', 'RJW'],
  ['other', '其它'],
];

function variantCatMatch(a, sel) {
  const cat = String((a && a.cat) || '');
  if (sel === 'all') return true;
  if (sel === 'mine') return cat === 'mine';
  if (sel === 'race') return cat === 'race';
  if (sel === 'body') return cat === 'baseliner' || cat === 'prosthesis' || cat === 'xeno' || cat === 'common' || cat === 'armor';
  if (sel === 'organs') return cat === 'organs' || cat === 'bones';
  if (sel === 'rjw') return cat === 'rjw';
  if (sel === 'other') return !(cat === 'mine' || cat === 'race' || cat === 'baseliner' || cat === 'prosthesis' || cat === 'xeno' || cat === 'common' || cat === 'armor' || cat === 'organs' || cat === 'bones' || cat === 'rjw');
  return true;
}

function variantPickSource() {
  const seen = new Set();
  const out = [];
  (ASSETS || []).forEach(a => {
    if (!a || !a.p || seen.has(a.p)) return;
    if (a.cat === 'hair') return;
    if (/(^|\/)(hair|hair_?back)(\/|$)/i.test(String(a.p))) return;
    seen.add(a.p);
    out.push(a);
  });
  return out;
}

export let variantPickOpen = {};

export let variantPickLimit = {};

export function variantPickIsOpen(key) {
  if (Object.prototype.hasOwnProperty.call(variantPickOpen, key)) return !!variantPickOpen[key];
  if (RT.variantPickQ) return true;
  return key === 'mine';
}

export function variantPickLimitFor(key) {
  const n = Number(variantPickLimit[key]);
  return Number.isFinite(n) && n > 0 ? n : 240;
}

function variantPickGroups() {
  const q = norm(RT.variantPickQ);
  const rows = variantPickSource().filter(a => {
    if (!variantCatMatch(a, RT.variantPickCat)) return false;
    if (q && !norm(a.n).includes(q) && !norm(a.p).includes(q)) return false;
    return true;
  });
  const mine = [];
  const by = new Map();
  rows.forEach(a => {
    if (a.cat === 'mine') { mine.push(a); return; }
    let g = '';
    if (a.cat === 'rjw') g = '模组 · RJW 器官';
    else if (a.cat === 'race') g = displayGroupName(a.g || ('模组 · ' + (a.modKey || '种族素材')));
    else {
      const hit = CATS.find(x => x[0] === a.cat);
      g = hit ? hit[1] : (a.g || '其它素材');
    }
    if (!by.has(g)) by.set(g, []);
    by.get(g).push(a);
  });

  const out = [];
  if (mine.length) {
    const subs = new Map();
    mine.forEach(a => {
      const parts = String(a.p).split('/');
      const sub = upperFirst(parts.length > 2 ? parts[1] : '未分类');
      if (!subs.has(sub)) subs.set(sub, []);
      subs.get(sub).push(a);
    });
    out.push({ key: 'mine', label: '★ 我的素材', items: mine, subs: [...subs.entries()] });
  }
  [...by.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .forEach(([g, items]) => out.push({ key: 'g:' + g, label: g, items }));
  return out;
}

function variantPickCard(a) {
  return `<button class="varpick" data-act="variant-set" data-p="${esc(a.p)}" title="${esc(a.p)}">
    <span style="background-image:url('${imgURL(a.p)}')"></span><b>${esc(upperFirst(a.n || a.p.split('/').pop()))}</b></button>`;
}

function variantPickGrid(items, key) {
  const limit = variantPickLimitFor(key);
  const shown = items.slice(0, limit);
  const more = items.length > shown.length;
  return `<div class="varpickgrid">${shown.map(variantPickCard).join('')}</div>
    ${more ? `<button class="btn btn--sm vpmore" data-act="variant-pick-more" data-key="${esc(key)}">还有 ${items.length - shown.length} 张 · 显示更多</button>` : ''}`;
}

function variantPickBodyHTML() {
  const groups = variantPickGroups();
  if (!groups.length) return '<p class="mini-note" style="padding:12px">没有匹配的素材。</p>';
  return groups.map(g => {
    if (g.key === 'mine') {
      const open = variantPickIsOpen('mine');
      const subHtml = open ? g.subs.map(([sub, items]) => {
        const sk = 'mine:' + sub;
        const so = variantPickIsOpen(sk);
        return `<div class="vpgroup vpgroup--sub">
          <div class="vphead vphead--toggle vphead--sub" data-act="variant-pick-group" data-key="${esc(sk)}">
            <span class="vpchev">${so ? '▾' : '▸'}</span><b>${esc(sub)}</b><i>${items.length}</i></div>
          ${so ? variantPickGrid(items, sk) : ''}
        </div>`;
      }).join('') : '';
      return `<div class="vpgroup">
        <div class="vphead vphead--toggle" data-act="variant-pick-group" data-key="mine">
          <span class="vpchev">${open ? '▾' : '▸'}</span><b>★ 我的素材</b><i>${g.items.length}</i></div>
        ${subHtml}
      </div>`;
    }
    const open = variantPickIsOpen(g.key);
    return `<div class="vpgroup">
      <div class="vphead vphead--toggle" data-act="variant-pick-group" data-key="${esc(g.key)}">
        <span class="vpchev">${open ? '▾' : '▸'}</span><b>${esc(g.label)}</b><i>${g.items.length}</i></div>
      ${open ? variantPickGrid(g.items, g.key) : ''}
    </div>`;
  }).join('');
}

export function renderVariantPickBody() {
  const body = document.getElementById('varPickBody');
  if (body) body.innerHTML = variantPickBodyHTML();
}

/* 异种「+ 添加部位」：支持「新增异种专属装饰部位」与「绑定已有部位（含基础装饰）」两种模式 */
export function modalAddVariantPart() {
  const c = activeCanvas();
  const v = c && variantState(c);
  if (!v) { toast('先选一个异种', true); return; }
  if (!S.ui) S.ui = {};
  S.ui.addVpMode = S.ui.addVpMode === 'bind' ? 'bind' : 'decor';
  S.ui.addVpKind = 'body';
  S.ui.addVpDecorMode = 'sticker';
  S.ui.addVpQ = '';
  S.ui.addVpSel = '';
  S.ui.addVpName = '';
  openModal(`<div style="width:min(620px,94vw)">
    <div class="modal__head"><span class="idx">ADD PART</span><h3>添加异种专属部位 · ${esc(v.label || v.id)}</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body" id="vpAddModalBody">${addVariantPartModalBodyHTML(c)}</div>
    <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="variant-add-part-do">创建并进入调整页</button></div></div>`);
  if (S.ui.addVpMode === 'bind') renderAddVariantPartList();
}

export function addVariantPartModalBodyHTML(c) {
  const mode = (S.ui && S.ui.addVpMode) === 'bind' ? 'bind' : 'decor';
  const vk = (S.ui && S.ui.addVpKind) || 'body';
  const dm = (S.ui && S.ui.addVpDecorMode) === 'named' ? 'named' : 'sticker';
  const seg = `<div class="seg" style="margin-bottom:10px;width:100%">
    <button data-act="variant-add-mode" data-v="decor" class="${mode === 'decor' ? 'on' : ''}">✨ 新增异种专属装饰（推荐）</button>
    <button data-act="variant-add-mode" data-v="bind" class="${mode === 'bind' ? 'on' : ''}">绑定已有部位（覆盖/分叉）</button>
  </div>`;
  if (mode === 'decor') {
    return seg + `
      <p class="mini-note" style="margin:0 0 8px">新建一个<b>只在该异种生效</b>的独立装饰部位（皇冠、翅膀、尾巴、纹身等），不依赖种族 BodyDef，也不会出现在基础种族或其它异种身上；创建后直接进入完整部位调整页。</p>
      <div class="field"><label>显示名称</label>
        <div class="ctl"><input class="inp inp--txt" id="vpDecorName" value="${esc((S.ui && S.ui.addVpName) || '')}" placeholder="如：皇家光环 / 异种角 / 专属翅膀" spellcheck="false"></div></div>
      <div class="field"><label>归属视图</label>
        <div class="ctl"><div class="seg" style="width:100%">
          <button data-act="variant-add-kind" data-v="body" class="${vk === 'body' ? 'on' : ''}">外形视图</button>
          <button data-act="variant-add-kind" data-v="organ" class="${vk === 'organ' ? 'on' : ''}">器官视图</button>
          <button data-act="variant-add-kind" data-v="bone" class="${vk === 'bone' ? 'on' : ''}">骨骼视图</button>
        </div></div></div>
      <div class="field"><label>贴纸模式</label>
        <div class="ctl"><div class="seg" style="width:100%">
          <button data-act="variant-add-decormode" data-v="sticker" class="${dm === 'sticker' ? 'on' : ''}">纯贴纸（点击穿透）</button>
          <button data-act="variant-add-decormode" data-v="named" class="${dm === 'named' ? 'on' : ''}">虚拟部位（悬停显名）</button>
        </div></div></div>
      <p class="mini-note" id="vpPartErr" style="color:#e2483c;margin:6px 0 0"></p>`;
  }
  return seg + `
    <p class="mini-note" style="margin:0 0 8px">从模组自带部位或基础装饰部位里挑一个（决定游戏里画在哪个部位槽位），再给它起个显示名。同一个部位可添加多条。</p>
    <div class="libsearch" style="margin-bottom:8px">${icon('search')}<input class="inp inp--txt" id="vpPartQ" placeholder="搜索部位：耳朵 / tail / 装饰 …" spellcheck="false" value="${esc((S.ui && S.ui.addVpQ) || '')}"></div>
    <div id="vpPartList" style="max-height:min(44vh,340px);overflow:auto"></div>
    <div class="field" style="margin-top:10px"><label>显示名称</label>
      <div class="ctl"><input class="inp inp--txt" id="vpPartName" placeholder="留空则用部位 defName" spellcheck="false"></div></div>
    <p class="mini-note" id="vpPartErr" style="color:#e2483c;margin:6px 0 0"></p>`;
}

export function renderAddVariantPartList() {
  const box = document.getElementById('vpPartList');
  if (!box) return;
  const c = activeCanvas();
  const pool = partDefNamePool(c);
  const q = norm(String((S.ui && S.ui.addVpQ) || ''));
  const rows = [];
  pool.forEach((label, dn) => {
    if (q && norm(dn).indexOf(q) < 0 && norm(label).indexOf(q) < 0) return;
    rows.push([dn, label]);
  });
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  if (!rows.length) { box.innerHTML = '<p class="mini-note">没有匹配的部位</p>'; return; }
  const sel = (S.ui && S.ui.addVpSel) || '';
  box.innerHTML = rows.slice(0, 400).map(([dn, label]) =>
    `<button class="stack__row${dn === sel ? ' is-on' : ''}" data-act="variant-add-part-pick" data-dn="${esc(dn)}" title="${esc(dn)}">
       <b>${esc(dn)}</b><em>${esc(label || '')}</em></button>`).join('');
}

export function variantAddPartCreate() {
  const c = activeCanvas();
  const v = c && variantState(c);
  if (!c || !v) { toast('先选一个异种', true); return; }
  const errEl = document.getElementById('vpPartErr');
  const mode = (S.ui && S.ui.addVpMode) === 'bind' ? 'bind' : 'decor';
  if (mode === 'decor') {
    const nameEl = document.getElementById('vpDecorName');
    const nm = String((nameEl && nameEl.value) || '').trim() || '异种装饰';
    const vk = (S.ui && (S.ui.addVpKind === 'organ' || S.ui.addVpKind === 'bone')) ? S.ui.addVpKind : 'body';
    const dm = (S.ui && S.ui.addVpDecorMode) === 'named' ? 'named' : 'sticker';
    const b = canvasBounds(c);
    const uid = 'vd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const rec = {
      uid, id: '', name: nm, nameEn: '',
      img: '', gray: '',
      x: round(b.x + b.w / 2, 1),
      y: round(b.y + b.h / 2, 1),
      sx: 1, sy: 1, rot: 0, flip: false,
      layer: 20, bid: -1, group: vk, kind: vk,
      hb: [0.9, 0.9], armor: false, vis: true, state: 'ok',
      isNewDecor: true, decor: true, decorMode: dm, decorFollowDmg: false,
      source: 'variant-extra',
    };
    if (vk === 'organ' || vk === 'bone') S.kinds[vk] = true;
    pushHistory();
    variantExtraMap(v)[uid] = rec;
    closeModal();
    persist();
    try { saveAllCanvasFiles(true); } catch (e) { }
    openVariantPartEdit(uid, true);
    toast('已创建异种专属装饰「' + nm + '」，请在右侧选贴图并调整参数');
    return;
  }
  const dn = String((S.ui && S.ui.addVpSel) || '').trim();
  const pool = partDefNamePool(c);
  if (!dn) { if (errEl) errEl.textContent = '先在列表里选一个部位'; return; }
  if (!pool.has(dn)) { if (errEl) errEl.textContent = '这个部位不在模组自带的部位列表里'; return; }
  const nameEl = document.getElementById('vpPartName');
  const nm = String((nameEl && nameEl.value) || '').trim() || String(dn).split('_').pop();
  const nameMap = exportPartNameMap(c).nameMap;
  const baseUid = nameMap.get(dn);
  const base = ((c.parts || []).concat(c.detached || [])).find(p => p && p.uid === baseUid) || null;
  const uid = 've' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const rec = {
    uid, id: '', name: nm, nameEn: '', defName: dn,
    img: (base && base.img) || '',
    gray: '',
    x: base && Number.isFinite(base.x) ? base.x : 0,
    y: base && Number.isFinite(base.y) ? base.y : 0,
    sx: base && Number.isFinite(base.sx) ? base.sx : 1,
    sy: base && Number.isFinite(base.sy) ? base.sy : 1,
    rot: (base && base.rot) || 0,
    flip: !!(base && base.flip),
    layer: Number.isFinite(base && base.layer) ? base.layer : 15,
    hb: base && Array.isArray(base.hb) ? base.hb.slice() : [0.9, 0.9],
    armor: !!(base && base.armor),
    group: (base && base.group) || '',
    bid: (base && base.bid) != null ? base.bid : 0,
    vis: base && base.vis != null ? base.vis : true,
    source: 'variant-extra',
    kind: 'custom',
  };
  pushHistory();
  variantExtraMap(v)[uid] = rec;
  closeModal();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  openVariantPartEdit(uid, true);
  toast('已添加「' + nm + '」→ ' + dn + '，可在右侧完整部位页替换贴图与调坐标');
}

export function variantPickModal(uid, isNew) {
  variantPickUid = uid;
  // t52：从「+ 添加部位」进来时，选完图要新建一条异种专属记录（而不是覆盖基础部位）
  RT.variantPickNew = !!isNew;
  RT.variantPickQ = '';
  RT.variantPickCat = 'all';
  RT.variantPickCrop = !!(S.settings && S.settings.autoCrop);
  const c = activeCanvas();
  const basePart = (!isNew && c) ? (c.parts || []).find(x => x.uid === uid) : null;
  const inheritBar = (basePart && basePart.img)
    ? `<div class="varrow" style="margin:0 0 8px;background:rgba(255,255,255,.03)">
        <span class="varrow__img" style="background-image:url('${imgURL(basePart.img)}')"></span>
        <span class="varrow__t"><b>${esc(partDisplayName(basePart) || basePart.name || basePart.id)}</b><i>沿用原部位贴图与原有数据（不替换贴图，直接覆盖调整）</i></span>
        <span class="varrow__acts"><button class="btn btn--sm btn--primary" data-act="variant-inherit-pick">继承原数据</button></span>
      </div>`
    : '';
  openModal(`<div style="width:min(760px,94vw)">
    <div class="modal__head"><span class="idx">PICK</span><h3>选择异种贴图</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      ${inheritBar}
      <div class="vpbar">
        <div class="libsearch">${icon('search')}<input class="inp inp--txt" id="vpQ" data-vp-q="1" placeholder="搜索贴图：耳朵 / tail / wing …" spellcheck="false"></div>
        <select class="inp vpcat" id="vpCat" title="分类">${VP_CATS.map(([k, l]) => `<option value="${k}"${RT.variantPickCat === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <label class="vpcrop" title="开启后选中的贴图会先裁掉透明边，再保存到这个异种的文件夹"><input type="checkbox" id="vpCrop" ${RT.variantPickCrop ? 'checked' : ''}>自动裁剪</label>
      </div>
      <div id="varPickBody" class="vppickbody">${variantPickBodyHTML()}</div>
    </div></div>`);
}
