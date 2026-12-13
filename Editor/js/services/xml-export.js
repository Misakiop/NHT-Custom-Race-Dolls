/* ==========================================================================
   services/xml-export.js
   ========================================================================== */

import { D, MOD, RJW_MOD, RJW_PARTS } from '../core/data.js';
import { EYE_HB_ENABLED, applyEyeHitbox, ensureHitbox, isEyePart, overLevelOf, partsExtent, sortParts } from '../core/geometry.js';
import { isPartPanelAdjustable, panelHiddenPart, partDisplayName, partNameEn } from '../core/i18n.js';
import { RT, S } from '../core/state.js';
import { imgDim } from '../core/texture-cache.js';
import { esc, round } from '../core/utils.js';
import { exportBid, safeDefName } from '../domain/body-map.js';
import { NHT_BODY_SCOPES, normalizeBodyScopes, outlineTransformOf } from '../domain/canvas-scope.js';
import { hairColorModeOn, hairOffsetShift, hairSetsOf, harHairOf } from '../domain/hair.js';
import { activeCanvas } from '../domain/model.js';
import { applyRaceBodyPartValidity, decorFollowBidOf, decorModeOf, isDecorPart, missingHideBidOf } from '../domain/part-actions.js';
import { grayKeyUsable, variantExtraPart, variantPartRec } from '../domain/variant.js';
import { grayKeyFor } from './custom-textures.js';
import { canvasIsPristineDefault } from './exporter.js';
import { isCommonCanvas } from '../ui/canvas-list.js';
import { winBaseParts } from '../ui/detail-windows.js';
import { toast } from '../ui/modal-toast.js';
import { stageScaleOf } from '../ui/stage.js';

/* ==========================================================================
   XML patch export
   ========================================================================== */
export const xesc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const nf = v => {
  const n = round(v, 2);
  return Number.isInteger(n) ? String(n) : String(n);
};

function tagOf(kind) {
  return kind === 'organ' ? 'NiceHealthTab.DollOrgan'
    : kind === 'bone' ? 'NiceHealthTab.DollBone'
      : kind === 'eye' ? 'NiceHealthTab.DollEye'
        : 'NiceHealthTab.DollBodyPart';
}

/* a hand / foot window part as a DollBodyPart def (same fields NHT's HandDoll/FeetDoll use) */
export function detailPartXML(now, base, doll, indent) {
  const i2 = indent || '';
  const [iw, ih] = imgDim(now.img);
  const sx = (now.w || 10) / (iw || 1);
  const sy = sx * ((base.sx && base.sy) ? (base.sy / base.sx) : 1);
  const lines = [];
  lines.push(`${i2}<NiceHealthTab.DollBodyPart>`);
  lines.push(`${i2}  <defName>${xesc(base.id)}</defName>`);
  const winLabelOut = String((now && now.name) || '').trim();
  if (winLabelOut) lines.push(`${i2}  <label>${xesc(winLabelOut)}</label>`);
  lines.push(`${i2}  <dollName>${xesc(doll)}</dollName>`);
  lines.push(`${i2}  <imagePath>${xesc(now.img)}</imagePath>`);
  if (now.bid != null && now.bid >= 0) lines.push(`${i2}  <bodyPartId>${now.bid}</bodyPartId>`);
  lines.push(`${i2}  <position><x>${nf(now.x)}</x><y>${nf(now.y)}</y></position>`);
  // t123：HandDoll/FeetDoll 里有 width/height 为负（= 水平/垂直镜像）的 Def，
  // 旧代码把 height 一律写成正数，导出后镜像丢失 → 手指/脚趾错位。
  const sgnW = (base.w < 0 ? -1 : 1) * (now.flip ? -1 : 1);
  const sgnH = (base.h < 0 ? -1 : 1);
  lines.push(`${i2}  <width>${nf(sgnW * sx)}</width>`);
  lines.push(`${i2}  <height>${nf(sgnH * sy)}</height>`);
  const winLay = (now && now.layer != null) ? now.layer : (base.l != null ? base.l : 0);
  lines.push(`${i2}  <layer>${winLay}</layer>`);
  lines.push(`${i2}  <visibleByDefault>true</visibleByDefault>`);
  lines.push(`${i2}  <showArmorCover>${(now && now.armor != null) ? now.armor : (base.armor !== false)}</showArmorCover>`);
  lines.push(`${i2}  <bondageScale>1.00</bondageScale>`);
  // 仅当用户显式调整过 hbox 时按新框导出；否则优先沿用原版紧缩 hitboxScale，防止换图后手掌吞掉手指点击
  let hbD = null;
  if (now && now.hbox && now.hbox.w > 0 && now.hbox.h > 0) hbD = exportHitbox(now);
  if (!hbD) hbD = originalHitbox(base.id) || HB_FALLBACK[base.id] || null;
  if (!hbD && now && Array.isArray(now.hb)) hbD = now.hb;
  lines.push(`${i2}  <hitboxScale><x>${nf(hbD ? hbD[0] : 1)}</x><y>${nf(hbD ? hbD[1] : 1)}</y></hitboxScale>`);
  const hbOff = hitboxExportXML(now, i2 + '  ');
  if (hbOff) lines.push(hbOff);
  if (now.rot) lines.push(`${i2}  <!-- 编辑器里额外旋转 ${round(now.rot, 1)}°，Defs 没有对应字段 -->`);
  lines.push(`${i2}</NiceHealthTab.DollBodyPart>`);
  return lines.join('\n');
}

/* the hit box a def ships with (0.87x0.70 for the hand base, ...). Replacing a def must not
   silently blow it up to 1x1 — that is what made the hand window swallow every finger. */
const NHT_HITBOX = new Map();

export function originalHitbox(id) {
  if (!NHT_HITBOX.size) {
    D.bodytypes.forEach(b => (b.parts || []).forEach(p => {
      if (p.id && Array.isArray(p.hb)) NHT_HITBOX.set(p.id, p.hb);
    }));
    (D.details ? Object.values(D.details) : []).forEach(d => (d.parts || []).forEach(p => {
      if (p.id && Array.isArray(p.hb)) NHT_HITBOX.set(p.id, p.hb);
    }));
  }
  return NHT_HITBOX.get(id) || null;
}

export const HB_FALLBACK = {
  HandBaseRight: [0.87, 0.70], HandBaseLeft: [0.87, 0.70],
  MiddleLeft: [0.76, 0.87], MiddleRight: [0.76, 0.87],
  FeetBaseRight: [0.80, 0.80], FeetBaseLeft: [0.80, 0.80],
};

const HB_EXPORT_CAP = 1.5;

const HB_WARNED = new Set();

export function exportHitbox(p) {
  // t163：NHT 的命中框 = 绘制矩形 × (2·hitboxScale − 1)。
  // 编辑器里的 hb 是“框占可见宽高的比例”，导出必须反变换成 (hb+1)/2；
  // 直接写 hb 会让游戏框只剩 hb 的一半左右，hb≤0.5 时变成负宽/负高 → 命中框消失。
  // 偏移不用改：hitboxOffsetXML 写 dx/hbox.w，游戏按 __result.width 施加，
  // 修好比例后 __result.width = hbox.w，位移正好等于 dx。
  if (p.hbPx && p.hbox && p.hbox.w > 0 && p.hbox.h > 0) {
    return [(p.hbox.w / 512 + 1) / 2, (p.hbox.h / 512 + 1) / 2];
  }
  let hb = [p.hb[0], p.hb[1]];
  // t30：导出守卫——比例异常（>1.5）且用户没勾「允许判定框大于贴图」时夹到 1.0，
  // 避免再把 2.32 这种「框比贴图大 2 倍」的值写进 Patches。每部位只提示一次。
  if (!p.hbBig && (hb[0] > HB_EXPORT_CAP || hb[1] > HB_EXPORT_CAP)) {
    console.warn('[hitbox] 比例异常已夹紧：', p.id || p.name, hb, '→ 1.0');
    if (!HB_WARNED.has(p.uid)) {
      HB_WARNED.add(p.uid);
      try { toast('命中框比例异常（' + hb.join(' / ') + '）已按 1.0 导出：' + (p.name || p.id), true); } catch (e) { }
    }
    hb = [Math.min(hb[0], 1.0), Math.min(hb[1], 1.0)];
  }
  return [(hb[0] + 1) / 2, (hb[1] + 1) / 2];
}

/* 命中框偏移：写成“可见宽/高的比例”，测试模组的 HitboxOffsetExtension 直接按这个比例挪判定框 */
function hitboxOffsetXML(p, indent) {
  if (!p || !p.hbox) return '';
  const dx = Number(p.hbox.dx) || 0, dy = Number(p.hbox.dy) || 0;
  const w = Math.max(1, Number(p.hbox.w) || 1), h = Math.max(1, Number(p.hbox.h) || 1);
  const fx = dx / w, fy = dy / h;
  if (Math.abs(fx) < 0.0005 && Math.abs(fy) < 0.0005) return '';
  return `${indent}<modExtensions>\n`
    + `${indent}  <li Class="NHT_CustomDolls.HitboxOffsetExtension">\n`
    + `${indent}    <x>${nf(fx)}</x>\n`
    + `${indent}    <y>${nf(fy)}</y>\n`
    + `${indent}  </li>\n`
    + `${indent}</modExtensions>`;
}

/* t114：自动变换部位的判定框直接写“画布单位”的矩形。
   hitboxScale 的语义是 2s-1（0.55 只剩 10%），而且它的换算要乘贴图像素尺寸，
   编辑器拿不到 addon 贴图的真实尺寸时会按 64 兜底，导出的比例和游戏差好几倍。
   这里直接写 w/h/dx/dy（512 画布单位），运行时按 k = 屏上框宽/画布框宽 换算。 */
function hitboxRectXML(p, indent, fit) {
  if (!p || !p.hbox) return '';
  const k = fit && Number.isFinite(fit.k) && fit.k > 0 ? fit.k : 1;   // t145：整体缩放后判定框同步
  const w = (Number(p.hbox.w) || 0) * k, h = (Number(p.hbox.h) || 0) * k;
  if (!(w > 0) || !(h > 0)) return '';
  const dx = (Number(p.hbox.dx) || 0) * k, dy = (Number(p.hbox.dy) || 0) * k;
  return `${indent}<modExtensions>\n`
    + `${indent}  <li Class="NHT_CustomDolls.HitboxRectExtension">\n`
    + `${indent}    <w>${nf(w)}</w>\n`
    + `${indent}    <h>${nf(h)}</h>\n`
    + `${indent}    <dx>${nf(dx)}</dx>\n`
    + `${indent}    <dy>${nf(dy)}</dy>\n`
    + `${indent}  </li>\n`
    + `${indent}</modExtensions>`;
}

/* 自动变换部位的判定框走 hitboxRectXML，其余部位保持原来的偏移比例导出 */
function hitboxExportXML(p, indent, fit) {
  if (p && p.autoFollow) return hitboxRectXML(p, indent, fit);
  return hitboxOffsetXML(p, indent);
}

export function partXML(p, doll, indent, fit, idOverride, extraExtXml) {  const tag = tagOf(p.kind);
  const f = fit || { k: 1, cx: 0, cy: 0 };
  const i2 = indent || '';
  const lines = [];
  lines.push(`${i2}<!-- ${p.custom ? '自定义部位 · ' : ''}${p.name}${p.state !== 'ok' ? ' · 状态: ' + stateLabel(p.state) : ''} -->`);
  lines.push(`${i2}<${tag}>`);
  lines.push(`${i2}  <defName>${xesc(safeDefName(idOverride || p.id, 'Part'))}</defName>`);
  // t170：把编辑器里起的部位名写进 Def.label，游戏内健康面板的下拉框直接读它
  const labelOut = String(p.name || p.nameEn || '').trim();
  if (labelOut) lines.push(`${i2}  <label>${xesc(labelOut)}</label>`);
  lines.push(`${i2}  <imagePath>${xesc(p.img)}</imagePath>`);
  if (p.kind === 'eye' && p.img) {
    lines.push(`${i2}  <imagePathVanilla>${xesc(p.img)}</imagePathVanilla>`);
    lines.push(`${i2}  <imageFemalePath>${xesc(p.img)}</imageFemalePath>`);
    lines.push(`${i2}  <imageFemalePathVanilla>${xesc(p.img)}</imageFemalePathVanilla>`);
  }
  if (p.kind === 'bone' && p.atlas) {
    lines.push(`${i2}  <atlasPath>${xesc(p.atlas)}</atlasPath>`);
    if (p.uv) {
      lines.push(`${i2}  <uvRect>`);
      ['m_XMin', 'm_YMin', 'm_Width', 'm_Height'].forEach(k => lines.push(`${i2}    <${k}>${nf(p.uv[k] || 0)}</${k}>`));
      lines.push(`${i2}  </uvRect>`);
    }
  }
  lines.push(`${i2}  <position>`);
  lines.push(`${i2}    <x>${nf((p.x - f.cx) * f.k + (f.ox || 0) + (f.ax || 0))}</x>`);
  lines.push(`${i2}    <y>${nf((p.y - f.cy) * f.k + (f.oy || 0) + (f.ay || 0))}</y>`);
  lines.push(`${i2}  </position>`);
  // NHT's dolls only use layers 0..29 and anything above is not drawn
  const layerOut = Math.max(0, Math.min(29, Math.round(p.layer || 0)));
  lines.push(`${i2}  <layer>${layerOut}</layer>`);
  lines.push(`${i2}  <dollName>${xesc(doll)}</dollName>`);
  const decor = isDecorPart(p);
  const dMode = decor ? decorModeOf(p) : '';
  const dFollow = !!(decor && p.decorFollowDmg);
  const dFollowBid = dFollow ? decorFollowBidOf(p) : -1;
  const bidOut = decor ? (dFollow ? dFollowBid : 0) : exportBid(activeCanvas(), p);
  if (bidOut >= 0) lines.push(`${i2}  <bodyPartId>${bidOut}</bodyPartId>`);
  lines.push(`${i2}  <notifyPosition><x>${nf((p.nx || 0) * f.k)}</x><y>${nf((p.ny || 0) * f.k)}</y></notifyPosition>`);
  const showArmorOut = (decor && !dFollow) ? false : (p.armor !== false);
  lines.push(`${i2}  <showArmorCover>${showArmorOut ? 'true' : 'false'}</showArmorCover>`);
  // organs and bones are an x-ray layer in NHT: hidden until the toolbar buttons are used,
  // so they always export as visibleByDefault=false (matches the mod's own defs)
  const visibleByDefault = (p.kind === 'organ' || p.kind === 'bone') ? false : p.vis;
  lines.push(`${i2}  <visibleByDefault>${visibleByDefault ? 'true' : 'false'}</visibleByDefault>`);
  lines.push(`${i2}  <bondageScale>1.00</bondageScale>`);
  // NHT 的 width/height 是缩放比例（1 = 原始贴图大小），不是像素尺寸；
  // 乘图片尺寸会把所有部位放大成几百倍。画布预览已经按真实图片尺寸显示，导出只写比例。
  lines.push(`${i2}  <width>${nf((p.flip ? -p.sx : p.sx) * f.k)}</width>`);
  lines.push(`${i2}  <height>${nf(Math.abs(p.sy) * f.k)}</height>`);   // 镜像只写 width，height 永远为正
  const hbOut = (decor && dMode === 'sticker') ? [0, 0] : exportHitbox(p);
  lines.push(`${i2}  <hitboxScale><x>${nf(hbOut[0])}</x><y>${nf(hbOut[1])}</y></hitboxScale>`);
  const hbOff = (decor && dMode === 'sticker') ? '' : hitboxExportXML(p, i2 + '  ', f);
  // t172：部位中/英文名一起导出；面板可控支持双向显式覆盖
  const nameCn = String(p.name || '').trim();
  const nameEn = partNameEn(p);
  const isGrayCopy = /_nhtcd_gray/i.test(String(p.img || '')) || /（灰）/.test(String(p.name || ''));
  const panelOn = !isGrayCopy && isPartPanelAdjustable(p);
  const defaultOn = !isGrayCopy && !panelHiddenPart(p);
  const selectable = panelOn;
  const keyName = 'NHTCD_Part_' + String(safeDefName(idOverride || p.id, 'Part')).replace(/[^A-Za-z0-9_]/g, '_');
  const extLis = [];
  if (nameCn || nameEn) {
    const li = [`${i2}    <li Class="NHT_CustomDolls.PartNameExtension">`];
    if (selectable) li.push(`${i2}      <key>${xesc(keyName)}</key>`);
    li.push(`${i2}      <labelCn>${xesc(nameCn)}</labelCn>`);
    li.push(`${i2}      <labelEn>${xesc(nameEn)}</labelEn>`);
    li.push(`${i2}    </li>`);
    extLis.push(li.join('\n'));
  }
  if (!isGrayCopy && (panelOn || defaultOn)) {
    extLis.push([
      `${i2}    <li Class="NHT_CustomDolls.PanelAdjustExtension">`,
      `${i2}      <enabled>${panelOn ? 'true' : 'false'}</enabled>`,
      `${i2}    </li>`
    ].join('\n'));
  }
  if (decor) {
    const dLabel = String(p.decorLabel || p.name || '').trim();
    const dLabelEn = String(p.nameEn || '').trim();
    const dLi = [
      `${i2}    <li Class="NHT_CustomDolls.DecorPartExtension">`,
      `${i2}      <isDecor>true</isDecor>`,
      `${i2}      <showTooltip>${dMode === 'named' ? 'true' : 'false'}</showTooltip>`,
    ];
    if (dLabel) dLi.push(`${i2}      <decorLabel>${xesc(dLabel)}</decorLabel>`);
    if (dLabelEn) dLi.push(`${i2}      <decorLabelEn>${xesc(dLabelEn)}</decorLabelEn>`);
    dLi.push(`${i2}      <followDamage>${dFollow ? 'true' : 'false'}</followDamage>`);
    if (dFollow && dFollowBid >= 0) dLi.push(`${i2}      <followPartId>${dFollowBid}</followPartId>`);
    dLi.push(`${i2}    </li>`);
    extLis.push(dLi.join('\n'));
  }
  const fhm = p.followHeadMissing === 'on' ? 1 : (p.followHeadMissing === 'off' ? -1 : 0);
  const hideMiss = !!p.hideOnMissing;
  const hideMissBid = hideMiss ? missingHideBidOf(p) : -1;
  if (fhm !== 0 || hideMiss) {
    const mLi = [`${i2}    <li Class="NHT_CustomDolls.PartMissingExtension">`];
    if (fhm !== 0) mLi.push(`${i2}      <followHeadMissing>${fhm}</followHeadMissing>`);
    if (hideMiss) {
      mLi.push(`${i2}      <hideWhenTargetMissing>true</hideWhenTargetMissing>`);
      if (hideMissBid >= 0) mLi.push(`${i2}      <hideTargetPartId>${hideMissBid}</hideTargetPartId>`);
    }
    mLi.push(`${i2}    </li>`);
    extLis.push(mLi.join('\n'));
  }
  if (extraExtXml) {
    extLis.push(String(extraExtXml).split('\n').map(line => line ? (i2 + '    ' + line.trim()) : '').filter(Boolean).join('\n'));
  }
  let nameExt = '';
  if (extLis.length) {
    const li = extLis.join('\n');
    if (hbOff && hbOff.indexOf('</modExtensions>') >= 0) {
      nameExt = hbOff.replace('</modExtensions>', li + '\n' + i2 + '  </modExtensions>');
    } else {
      nameExt = `${i2}  <modExtensions>\n${li}\n${i2}  </modExtensions>`;
    }
  }
  if (nameExt) lines.push(nameExt);
  else if (hbOff) lines.push(hbOff);
  if (p.kind === 'organ' || p.kind === 'bone') lines.push(`${i2}  <extraLayer>${p.extra || 0}</extraLayer>`);
  lines.push(`${i2}</${tag}>`);
  if (p.desat && p.img) {
    const gkey = grayKeyFor(doll, p);
    const gc = Object.assign({}, p, { img: gkey, desat: false, grayImg: null, panelAdjust: false, name: String(p.name || '') + '（灰）' });
    const gid = String(idOverride || p.id || 'Part') + '_NHTCD_Gray';
    lines.push('');
    lines.push(partXML(gc, doll, indent, fit, gid, extraExtXml));
  }
  return lines.join('\n');
}

/* the game draws a doll scaled to its <BoundingBox>, so a race doll authored in its own
   pixel space would come out tiny. Everything gets mapped into the stock canvas
   (512 x 1024, centred) on export, parts and box together. */
const EXPORT_CANVAS = { w: 512, h: 1024 };

export function exportFit(c) {
  // ox/oy: the author's manual nudge, added on top of the automatic centring below
  const off = (c && c.exportOffset) || { x: 0, y: 0 };
  const ox = Number(off.x) || 0, oy = Number(off.y) || 0;
  const gs = stageScaleOf(c);                  // t145：画布整体缩放（1 = 不变）
  const e = partsExtent(c);
  if (!e) return { k: gs, cx: 0, cy: 0, ox, oy, ax: 0, ay: 0 };
  let k = Math.min(EXPORT_CANVAS.w / e.w, EXPORT_CANVAS.h / e.h, 1);
  // 画布已有合理参考框时，只有内容真的远超它才缩放；装饰大件不应把整只娃娃缩小
  if (c && c.bounds && c.bounds.w > 100) {
    const lim = Math.max(EXPORT_CANVAS.w / Math.max(1, e.w), EXPORT_CANVAS.h / Math.max(1, e.h), 1);
    const need = (e.w > c.bounds.w * 2.5 || e.h > c.bounds.h * 2.5);
    if (!need) k = Math.max(k, Math.min(1, lim));
  }
  // t145：先按原来的 k 映射，再围绕「当前内容中心」乘整体缩放；
  // noExportCenter 下导出后的内容中心在 (cx*k, cy*k)，用 ax/ay 抵消缩放造成的漂移。
  const s = gs;
  const kOut = k * s;
  if (c && c.noExportCenter) {
    // 缩放中心是导出后的内容中心 (center*k + ox)：ox 已在 P0 里乘过 s，这里只需补 center*k 的漂移
    const ax = (e.x + e.w / 2) * k * (1 - s);
    const ay = (e.y + e.h / 2) * k * (1 - s);
    return { k: kOut, cx: 0, cy: 0, ox, oy, ax: ax || 0, ay: ay || 0 };
  }
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  // 自动居中时导出中心本来就是 0，围绕它缩放不会漂移
  return { k: kOut, cx, cy, ox, oy, ax: 0, ay: 0 };
}

export function dollXML(c, indent, nameOf) {
  const i2 = indent || '';
  const lines = [];
  lines.push(`${i2}<NiceHealthTab.HumanlikeDoll>`);
  lines.push(`${i2}  <defName>${xesc(c.doll)}</defName>`);
  lines.push(`${i2}  <gender>${xesc(c.gender || '*')}</gender>`);
  lines.push(`${i2}  <xenotype>${xesc(c.xenotype || '*')}</xenotype>`);
  lines.push(`${i2}  <bodytype>${xesc(c.bodytype || '*')}</bodytype>`);
  lines.push(`${i2}  <outlinePath>${xesc(c.outline || '')}</outlinePath>`);
  // NHT places the hair overlay relative to this part; without it no hair is drawn
  // t116：异种画布会把底座部位隐藏（img 为空），只留整图立绘；头部位要取「真正有图」的那条，
  // 否则 <headPart> 会指到被隐藏的空部位，游戏里头发叠层会找不到锚点。
  const headCands = (c.parts || []).filter(p => !p.raceOff && Number(p.bid) === 13);
  const headP = headCands.find(p => p.img)
    || (c.parts || []).find(p => !p.raceOff && Number(p.bid) === 13)
    || (c.parts || []).find(p => !p.raceOff && /head/i.test(p.id || ''))
    || (c.parts || []).find(p => /头/.test(p.name || ''));
  if (headP && headP.id) {
    const finalId = nameOf ? (nameOf(headP) || headP.id) : headP.id;
    lines.push(`${i2}  <headPart>${xesc(finalId)}</headPart>`);
  }
  const ft = exportFit(c);
  // an imported race canvas sometimes carries a wildly inflated <BoundingBox> (art from
  // elsewhere pulls the auto bounds out); the game scales the doll to that box, so the
  // doll comes out tiny. Use the real part extent whenever the box is far bigger.
  const ext = partsExtent(c);
  let box = c.bounds;
  const inflated = ext && ext.w > 1 && ext.h > 1 && (box.w > ext.w * 1.6 || box.h > ext.h * 1.6);
  if (inflated) {
    const pad = 1.06;
    box = { x: ext.x - (ext.w * (pad - 1)) / 2, y: ext.y - (ext.h * (pad - 1)) / 2, w: ext.w * pad, h: ext.h * pad };
  }
  const baseK = ft.k / stageScaleOf(c);       // t145：整体缩放不应改变 BoundingBox（否则游戏会把缩小抵消）
  if (baseK < 0.999) box = { x: -EXPORT_CANVAS.w / 2, y: -EXPORT_CANVAS.h / 2, w: EXPORT_CANVAS.w, h: EXPORT_CANVAS.h };
  lines.push(`${i2}  <BoundingBox>`);
  lines.push(`${i2}    <m_XMin>${nf(box.x)}</m_XMin>`);
  lines.push(`${i2}    <m_YMin>${nf(box.y)}</m_YMin>`);
  lines.push(`${i2}    <m_Width>${nf(box.w)}</m_Width>`);
  lines.push(`${i2}    <m_Height>${nf(box.h)}</m_Height>`);
  lines.push(`${i2}  </BoundingBox>`);
  // NHT draws the pawn's hair as a head overlay sized by these two fields; the stock doll uses
  // scale 310 / offset -2 for a 320 wide box, so keep them proportional to ours
  const ovScale = Math.round((box.w * 310 / 320) * 100) / 100;
  const ovOff = Math.round((-2 * box.w / 320) * 100) / 100;
  lines.push(`${i2}  <headOverlayOffset><x>${ovOff}</x><y>${ovOff}</y></headOverlayOffset>`);
  lines.push(`${i2}  <headOverlayScale><x>${ovScale}</x><y>${ovScale}</y></headOverlayScale>`);
  const ot = outlineTransformOf(c);
  const outOx = (ot.x - ft.cx) * ft.k + (ft.ox || 0) + (ft.ax || 0);
  const outOy = (ot.y - ft.cy) * ft.k + (ft.oy || 0) + (ft.ay || 0);
  const outSx = ft.k * (ot.sx || 1);
  const outSy = ft.k * (ot.sy || 1);
  const outScale = (outSx + outSy) / 2;
  const needOutlineExt = Math.abs(outOx) > 0.01 || Math.abs(outOy) > 0.01 || Math.abs(outSx - 1) > 0.001 || Math.abs(outSy - 1) > 0.001;
  const scopes = normalizeBodyScopes(c.bodyScopes);
  const needScopeExt = !!(c.isDefault || c.alwaysShowEyes || (c.kind === 'race' && scopes.length < NHT_BODY_SCOPES.length));
  if (needOutlineExt || needScopeExt) {
    lines.push(`${i2}  <modExtensions>`);
    if (needOutlineExt) {
      lines.push(`${i2}    <li Class="NHT_CustomDolls.DollOutlineExtension">`);
      lines.push(`${i2}      <offsetX>${nf(outOx)}</offsetX>`);
      lines.push(`${i2}      <offsetY>${nf(outOy)}</offsetY>`);
      lines.push(`${i2}      <scale>${round(outScale, 4)}</scale>`);
      lines.push(`${i2}      <scaleX>${round(outSx, 4)}</scaleX>`);
      lines.push(`${i2}      <scaleY>${round(outSy, 4)}</scaleY>`);
      lines.push(`${i2}    </li>`);
    }
    if (needScopeExt) {
      lines.push(`${i2}    <li Class="NHT_CustomDolls.DollScopeExtension">`);
      lines.push(`${i2}      <isDefault>${c.isDefault ? 'true' : 'false'}</isDefault>`);
      if (c.alwaysShowEyes) lines.push(`${i2}      <alwaysShowEyes>true</alwaysShowEyes>`);
      lines.push(`${i2}      <bodyScopes>`);
      scopes.forEach(sc => lines.push(`${i2}        <li>${xesc(sc)}</li>`));
      lines.push(`${i2}      </bodyScopes>`);
      lines.push(`${i2}    </li>`);
    }
    lines.push(`${i2}  </modExtensions>`);
  }
  lines.push(`${i2}</NiceHealthTab.HumanlikeDoll>`);
  return lines.join('\n');
}

export function originalDefs(doll) {
  const map = new Map();   // defName -> kind
  D.bodytypes.filter(b => b.doll === doll).forEach(b => {
    b.parts.forEach(p => map.set(p.id, p.k));
  });
  return map;
}

function originalRjwDefs(doll) {
  const map = new Map();
  RJW_PARTS.filter(p => p.doll === doll).forEach(p => map.set(p.id, p.k));
  return map;
}

const RJW_MAYREQUIRE = `
    <MayRequire>rim.job.world</MayRequire>`;

function xpathDef(tag, id) {
  return `Defs/${tag}[defName="${String(id).replace(/"/g, '&quot;')}"]`;
}

/* every defName NHT already ships: a new part must not reuse one, or the stock doll whose
   part has that name gets hijacked (that is how the female body disappeared) */
export function nhtDefNames() {
  const set = new Set();
  D.bodytypes.forEach(b => (b.parts || []).forEach(p => { if (p.id) set.add(p.id); }));
  return set;
}

/* prefix for new defs: the race's own English defName, minus the trailing "_Race"
   (Milira_Race -> Milira), falling back to the doll name */
function isFormCanvas(c) {
  return !!(c && c.kind === 'race' && !(D.bodytypes || []).some(b => b.doll === c.doll));
}

function formPartId(c, p) {
  return safeDefName(String((c && c.doll) || 'Form') + '_' + String((p && p.id) || 'Part'), 'Part');
}

export function defPrefix(c) {
  const raw = (c && c.race && (c.race.defName || c.race.name)) || (c && c.doll) || 'Part';
  let p = String(raw).replace(/[^A-Za-z0-9_]+/g, '_');
  p = p.replace(/_?Race$/i, '').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!p) p = 'Part';
  return p;
}

export function uniqueNewId(c, p, taken) {
  const used = taken || nhtDefNames();
  const prefix = defPrefix(c);
  // already carries the race prefix: keep the author's name as it is
  if (String(p.id).toLowerCase().indexOf(prefix.toLowerCase()) === 0 && !used.has(p.id)) {
    used.add(p.id);
    return p.id;
  }
  let id = prefix + '_' + p.id;
  let n = 2;
  while (used.has(id)) id = prefix + '_' + p.id + '_' + (n++);
  used.add(id);
  return id;
}

/* official defName -> bodyPartId, taken straight from the mod's own dolls. A canvas that was
   authored with the old hand-written table still holds wrong (mirrored) ids; this maps each
   part back onto the id NHT uses for the def it replaces. */
export function officialBidMap() {
  const map = new Map();
  D.bodytypes.forEach(b => (b.parts || []).forEach(p => { if (p.id && p.bid != null) map.set(p.id, p.bid); }));
  return map;
}

const HAIRFIT_DEF = new Map();

const DESAT_DEFS = new Set();

// 每个种族只导一条 DesatPartsDef
  const HAIR_TINT_DEFS = new Set();

// 每个种族只导一条 HairTintDef
  const SKIN_TINT_DEFS = new Set();

// 每个种族只导一条 SkinTintDef
  const ADDON_FOLLOW_DEFS = new Set();

// t58：本次导出中被跳过的专属部位（defName 为空 / 不在模组自带部位列表里）
const BAD_VARIANT_NAMES = [];

// t56-R3：导出收尾时汇总提示一次（同一批内容不重复弹）
let badNamesLastSig = '';

/* t58-E(R3-1)：清空移到调用方 —— 每个导出入口在构建 XML **之前**调用一次 */
export function beginExportBadScan() { try { BAD_VARIANT_NAMES.length = 0; } catch (e) { } }

export function reportBadVariantNames() {
  try {
    if (!BAD_VARIANT_NAMES.length) return;
    const head = BAD_VARIANT_NAMES.slice(0, 5).map(x =>
      (x.race || '?') + ' · ' + (x.title || '?') + ' · ' + (x.name ? x.name : '(' + x.uid + ')'));
    const total = BAD_VARIANT_NAMES.length;
    const msg = '有 ' + total + ' 个异种专属部位缺少合法 defName，跳过 ' + total + ' 行：' + head.join('；')
      + (total > head.length ? ' 等' : '');
    const sig = String(total) + '#' + head.join('|');
    console.warn('[NHT 编辑器] ' + msg);
    if (sig !== badNamesLastSig) { badNamesLastSig = sig; toast(msg, true); }
    BAD_VARIANT_NAMES.length = 0;   // 消费掉，避免下次误报
  } catch (e) { }
}

/* t58：导出时每个部位最终写进 XML 的 defName —— 这是「游戏里真实存在的部位」的唯一权威来源。
   「+ 添加部位」的候选列表与导出校验都调它，避免 UI 和导出各算一套命名而漂移。 */
export function exportPartNameMap(c) {
  const orig = originalDefs(c.doll);
  const rjwOrig = originalRjwDefs(c.doll);
  const nameSeed = nhtDefNames();
  const nameMap = new Map();
  sortParts((c && c.parts) || []).forEach(p => {
    if (p.raceOff) return;
    if (!p.img) return;
    if (c.rjw === false && p.source === 'rjw') return;      // RJW 关闭：不导出
    const isRjw = p.source === 'rjw' && rjwOrig.has(p.id);
    if (isFormCanvas(c)) nameMap.set(p.uid, formPartId(c, p));
    else if (orig.has(p.id) || isRjw) nameMap.set(p.uid, p.id);
    // 只修 Moyo：它的尾巴/触角 id 已经带 Alien_Moyo_ 前缀，不能再加一次。
    else if (p.id && p.id.startsWith('Alien_Moyo_')) nameMap.set(p.uid, p.id);
    else nameMap.set(p.uid, uniqueNewId(c, p, nameSeed));
  });
  return { nameMap, nameOf: p => nameMap.get(p.uid) };
}

/* t58：模组自带部位的 defName 全集（defName → 人类可读名），供「+ 添加部位」弹窗列出可选部位 */
export function partDefNamePool(c) {
  const pool = new Map();
  if (!c) return pool;
  const map = exportPartNameMap(c);
  // t59-A6：只列「模组自带的真实部位」——detached 里的 Empty_* / Race_1_copy 之类是画布占位，
  // bid<0 且没有真正 defName，放进池子会让导出写出游戏匹配不到的 <part>。
  (c.parts || []).forEach(p => {
    if (!p || !p.uid) return;
    if (Number(p.bid) < 0 && !isDecorPart(p)) return;
    const dn = map.nameMap.get(p.uid) || String(p.defName || p.id || '').trim();
    if (!dn || /^Empty_/i.test(dn) || pool.has(dn)) return;
    pool.set(dn, (isDecorPart(p) ? '[装饰] ' : '') + (partDisplayName(p) || p.nameEn || p.name || p.id || ''));
  });
  return pool;
}

/* 收集画布中「新增异种专属装饰部位」导出项：带唯一 defName 与 VariantOnlyExtension 条件 XML */
export function variantExtraDecorExports(c) {
  const out = [];
  if (!c || !c.doll) return out;
  const variants = Array.isArray(c.colorVariants) ? c.colorVariants : [];
  const used = new Set();
  try {
    const { nameOf } = exportPartNameMap(c);
    (c.parts || []).forEach(p => { const dn = p && nameOf(p); if (dn) used.add(dn); });
  } catch (e) { }
  const raceCond = (c.race && c.race.defName) || '*';
  variants.forEach((v, vi) => {
    if (!v || !v.extraParts) return;
    const genes = (v.genes || []).map(String).filter(Boolean);
    const notGenes = (v.notGenes || []).map(String).filter(Boolean);
    const vRaces = (v.races || []).map(String).filter(Boolean);
    const headType = String(v.headType || '').trim();
    if (!v.hediff && !v.xenotype && !genes.length && !notGenes.length && !vRaces.length && !headType) return;
    const extLines = [
      `<li Class="NHT_CustomDolls.VariantOnlyExtension">`,
      `  <race>${xesc(raceCond)}</race>`,
      `  <bodyType>*</bodyType>`,
    ];
    if (headType) extLines.push(`  <headType>${xesc(headType)}</headType>`);
    if (vRaces.length) extLines.push(`  <races>\n${vRaces.map(x => `    <li>${xesc(x)}</li>`).join('\n')}\n  </races>`);
    if (v.hediff) extLines.push(`  <hediff>${xesc(v.hediff)}</hediff>`);
    if (v.xenotype) extLines.push(`  <xenotype>${xesc(v.xenotype)}</xenotype>`);
    if (genes.length) extLines.push(`  <genes>\n${genes.map(g => `    <li>${xesc(g)}</li>`).join('\n')}\n  </genes>`);
    if (notGenes.length) extLines.push(`  <notGenes>\n${notGenes.map(g => `    <li>${xesc(g)}</li>`).join('\n')}\n  </notGenes>`);
    extLines.push(`</li>`);
    const varExtXml = extLines.join('\n');
    Object.keys(v.extraParts).forEach(euid => {
      const r = variantExtraPart(v, euid);
      if (!r || !r.isNewDecor || !r.img) return;
      const baseDn = safeDefName((c.doll || 'Doll') + '_' + (v.label || ('V' + vi)) + '_' + (r.name || 'Decor'), 'Decor');
      let dn = baseDn;
      for (let k = 2; used.has(dn); k++) dn = baseDn + '_' + k;
      used.add(dn);
      const part = Object.assign({}, r, { id: dn });
      out.push({ v, uid: euid, r, dn, part, varExtXml });
    });
  });
  return out;
}

export function buildPatchXML(scope) {
  const list = (scope === 'one' ? [activeCanvas()] : S.canvases)
    .filter(Boolean)
    .filter(c => !isCommonCanvas(c))             // Common 来源画布：仅用于引用，不参与注入模组
    .filter(c => c.kind !== 'default')           // 默认体型画布：只当模板，不导出
    .filter(c => !canvasIsPristineDefault(c));   // 默认坐标没动过 → 不导出
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const ops = [];
  const adds = [];
  const opCount = () => ops.filter(s => s.startsWith('  <Operation')).length;
  // 每次生成补丁前清掉上一轮记录的 HairFitDef，否则会留下指向不存在的 Def 的 aboveParts
  list.forEach(cv => { try { HAIRFIT_DEF.delete(cv.id); } catch (e) { } });
  try { DESAT_DEFS.clear(); } catch (e) { }   // 每次生成都重算，别被上一次预览占掉
  try { HAIR_TINT_DEFS.clear(); } catch (e) { }
  try { SKIN_TINT_DEFS.clear(); } catch (e) { }
  try { ADDON_FOLLOW_DEFS.clear(); } catch (e) { }
  // 导出前重新校验种族 BodyDef：种族没有的部位不写进补丁
  list.forEach(cv => { try { applyRaceBodyPartValidity(cv); } catch (e) { } });

  // 导出前把过小的命中框自动放大到可用尺寸（太小的框在游戏里点不到）
  list.forEach(cv => [].concat(cv.parts || [], cv.detached || []).forEach(pp => { try { (EYE_HB_ENABLED && isEyePart(pp)) ? applyEyeHitbox(pp, true) : ensureHitbox(pp); } catch (e) { } }));

  const usedColorDefs = new Set();
  // t58-E：BAD_VARIANT_NAMES 的清空移到调用方（导出入口统一 beginExportBadScan → report），
  // 这里不再清空，否则 renderPatch / 批量导出中途会互相抹掉对方的扫描结果。
  list.forEach(c => {
    const varDecors = variantExtraDecorExports(c);
    // 只要有人开了「置顶重画」，就必须导出 HairFitDef（aboveParts 存在里面），否则补丁里会出现悬空的 xpath
    const anyAbove = (c.parts || []).some(p => p.overHair && p.img) || varDecors.some(x => x.r.overHair);
    const hasFixedHair = hairSetsOf(c).some(h => h && h.of === 'fixed' && (h.layers || []).some(l => l && l.p));
    const vanillaHairRace = c.kind === 'race' && !!c.race && !harHairOf(c);
    const safeHairRaceKeys = (cv) => {
      const own = new Set([
        cv && cv.race && (cv.race.defName || cv.race.name),
        cv && cv.race && cv.race.name,
        cv && cv.xenotype,
        cv && cv.doll,
        cv && cv.title
      ].map(v => String(v || '').trim()).filter(v => v && v !== '*'));
      const foreign = new Set();
      (typeof S !== 'undefined' && S && Array.isArray(S.canvases) ? S.canvases : []).forEach(x => {
        if (!x || x === cv || x.kind !== 'race') return;
        [x.race && (x.race.defName || x.race.name), x.race && x.race.name, x.doll, x.title].forEach(v => {
          const s = String(v || '').trim();
          if (s && s !== '*' && !own.has(s)) foreign.add(s);
        });
      });
      const prev = Array.isArray(cv && cv.hairRaceKeys) ? cv.hairRaceKeys.filter(v => {
        const s = String(v || '').trim();
        return s && s !== '*' && !foreign.has(s);
      }) : [];
      const raw = prev.concat([
        cv && cv.race && (cv.race.defName || cv.race.name),
        cv && cv.race && cv.race.name,
        cv && cv.xenotype,
        cv && cv.doll
      ]).filter(v => v && String(v).trim() && String(v).trim() !== '*');
      return [...new Set(raw.map(v => String(v).trim()))];
    };
    if ((c.hairFitEnabled || c.hairFitUseWhenOff || anyAbove || hasFixedHair || vanillaHairRace) && c.doll) {
      const f = c.hairFit || { scale: 0.78, offsetX: 0, offsetY: -0.21 };
      // NHT 用 pawn.def.defName 查表：可能是 doll 名，也可能是异种/种族名，两个都写一份
      const raceKeys = safeHairRaceKeys(c);
      const gs = stageScaleOf(c);
      const hs = c.scaleHair === false ? 1 : gs;   // t145：发型是否跟着整体缩放
      const sx = ((+f.scale || 0.78) * hs).toFixed(3);
      const sh = hairOffsetShift(c);
      const followOff = (c.hairFollowOffset !== false) || vanillaHairRace;
      const ox = (((+f.offsetX || 0) * hs) + sh.autoDx + (followOff ? sh.dx : 0)).toFixed(3);
      const oy = (((+f.offsetY || 0) * hs) + sh.autoDy + (followOff ? sh.dy : 0)).toFixed(3);
      const lay = (Number.isFinite(c.hairPreviewLayer) ? c.hairPreviewLayer
        : (Number.isFinite(c.hairLayer) ? c.hairLayer : 29)).toFixed(0);
      const backLay = (Number.isFinite(c.hairBackLayer) ? c.hairBackLayer : 0).toFixed(0);
      const defs = [];
      raceKeys.forEach(raceKey => {
        const fitDef = (c.doll && String(c.doll) !== String(raceKey))
          ? ('NHTCD_HairFit_' + safeDefName(c.doll, 'Doll') + '_' + safeDefName(raceKey, 'Race'))
          : ('NHTCD_HairFit_' + safeDefName(raceKey, 'Race'));
        defs.push(fitDef);
        ops.push(`  <!-- ${c.title} · HAR 头发参数（种族 ${raceKey}） -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.HairFitDef>
        <defName>${fitDef}</defName>
        <race>${xesc(raceKey)}</race>
        <scale>${sx}</scale>
        <offsetX>${ox}</offsetX>
        <offsetY>${oy}</offsetY>
        <front>true</front>
        <layer>${lay}</layer>
        <showInXray>${c.hairShowInXray ? 'true' : 'false'}</showInXray>
        <vanillaScale>1.000</vanillaScale>
        <vanillaOffsetX>0.000</vanillaOffsetX>
        <vanillaOffsetY>0.000</vanillaOffsetY>
        <aboveParts>
        </aboveParts>
        <topParts>
        </topParts>
      </NHT_CustomDolls.HairFitDef>
    </value>
  </Operation>`);
      });
      HAIRFIT_DEF.set(c.id, defs);
    }
    // t147：默认开色彩（发型单独关色）
    if (hairColorModeOn(c) && c.doll) {
      safeHairRaceKeys(c).forEach(rk => {
        const dn = (c.doll && String(c.doll) !== String(rk))
          ? ('NHTCD_HairColorMode_' + safeDefName(c.doll, 'Doll') + '_' + safeDefName(rk, 'HairColorMode'))
          : ('NHTCD_HairColorMode_' + safeDefName(rk, 'HairColorMode'));
        adds.push(`      <!-- ${c.title} · 默认开色彩（发型单独关色）：${rk} -->
      <NHT_CustomDolls.HairColorModeDef>
        <defName>${xesc(dn)}</defName>
        <race>${xesc(rk)}</race>
        <defaultColorOn>true</defaultColorOn>
        <tintOff>true</tintOff>
      </NHT_CustomDolls.HairColorModeDef>`);
      });
    }
    // t150：每张组合卡一条 HairLayerDef，支持按 HairDef / addon 匹配或固定绑定到当前画布（fixedForDoll）
    {
      const setsRaw = hairSetsOf(c).filter(h => h && (h.layers || []).some(l => l && l.p));
      if (setsRaw.length && c.doll) {
        // 若存在多张卡片，让当前预览激活的卡片排在最前，确保游戏内优先命中它
        const sets = setsRaw.slice().sort((a, b) => (b.id === c.hairSetActive ? 1 : 0) - (a.id === c.hairSetActive ? 1 : 0));
        const rowsOf = (h, role) => (h.layers || []).filter(l => l && l.p && (l.role || 'front') === role)
          .map(l => `          <li>${xesc(String(l.p || '').replace(/^assets\/[^/]+\//i, '').replace(/^Textures\//i, '').replace(/\.png$/i, ''))}</li>`).join('\n');
        const hsLayer = c.scaleHair === false ? 1 : stageScaleOf(c);
        const layerFitXml = h => {
          const useCF = !!h.customFit;
          const sc = (useCF && Number.isFinite(+h.scale) && +h.scale > 0 ? +h.scale : 1).toFixed(3);
          const ox = (useCF && Number.isFinite(+h.offsetX) ? (+h.offsetX * hsLayer) : 0).toFixed(3);
          const oy = (useCF && Number.isFinite(+h.offsetY) ? (+h.offsetY * hsLayer) : 0).toFixed(3);
          return `<scale>${sc}</scale>\n        <offsetX>${ox}</offsetX>\n        <offsetY>${oy}</offsetY>`;
        };
        const fixedSets = sets.filter(h => h.of === 'fixed');
        fixedSets.forEach((h, fi) => {
          const dn = 'NHTCD_HairLayers_' + safeDefName(c.doll, 'Doll') + '_Fixed'
            + (fixedSets.length > 1 ? '_' + (fi + 1) : '');
          adds.push(`      <!-- ${c.title} · 固定发型（跟随画布）：${c.doll} · ${h.name || ('固定发型 ' + (fi + 1))} -->
      <NHT_CustomDolls.HairLayerDef>
        <defName>${xesc(dn)}</defName>
        <race>*</race>
        <doll>${xesc(c.doll)}</doll>
        <fixedForDoll>true</fixedForDoll>
        <nativeFront>${h.nativeFront ? 'true' : 'false'}</nativeFront>
        ${layerFitXml(h)}
        <front>
${rowsOf(h, 'front')}
        </front>
        <back>
${rowsOf(h, 'back')}
        </back>
      </NHT_CustomDolls.HairLayerDef>`);
        });
        const matchSets = sets.filter(h => h.of !== 'fixed');
        if (matchSets.length) {
          safeHairRaceKeys(c).forEach(rk => {
            matchSets.forEach((h, hi) => {
              const key = String(h.key || '').trim();
              const tag = h.of === 'addon' ? 'addon' : 'hairDef';
              const dollPrefix = (c.doll && String(c.doll) !== String(rk)) ? (safeDefName(c.doll, 'Doll') + '_') : '';
              const dn = 'NHTCD_HairLayers_' + dollPrefix + safeDefName(rk, 'HairLayers')
                + (key ? '_' + safeDefName(key, 'Hair') : '')
                + (matchSets.length > 1 ? '_' + (hi + 1) : '');
              adds.push(`      <!-- ${c.title} · 发型组合：${rk} · ${h.name || ('组合 ' + (hi + 1))} -->
      <NHT_CustomDolls.HairLayerDef>
        <defName>${xesc(dn)}</defName>
        <race>${xesc(rk)}</race>
        ${key ? `<${tag}>${xesc(key)}</${tag}>` : ''}
        <nativeFront>${h.nativeFront ? 'true' : 'false'}</nativeFront>
        ${layerFitXml(h)}
        <front>
${rowsOf(h, 'front')}
        </front>
        <back>
${rowsOf(h, 'back')}
        </back>
      </NHT_CustomDolls.HairLayerDef>`);
            });
          });
        }
      }
    }
    // t148：整体缩放导出给运行时（RJW 等外部部位据此对齐）
    if (Math.abs((+c.globalScale || 1) - 1) > 0.001 && c.doll) {
      safeHairRaceKeys(c).forEach(rk => {
        const dn = (c.doll && String(c.doll) !== String(rk))
          ? ('NHTCD_DollScale_' + safeDefName(c.doll, 'Doll') + '_' + safeDefName(rk, 'DollScale'))
          : ('NHTCD_DollScale_' + safeDefName(rk, 'DollScale'));
        adds.push(`      <!-- ${c.title} · 整体缩放：${rk} -->
      <NHT_CustomDolls.DollScaleDef>
        <defName>${xesc(dn)}</defName>
        <race>${xesc(rk)}</race>
        <scale>${(+c.globalScale || 1).toFixed(4)}</scale>
      </NHT_CustomDolls.DollScaleDef>`);
      });
    }
    // t70：映射到同模组的其他种族/异种（共享本画布的娃娃）
    const isXenoCanvas = !!(c.race && c.race.kind === 'xeno');
    const aliasTarget = (isXenoCanvas && c.xenotype && c.xenotype !== '*') ? c.xenotype : c.doll;
    const raceAliases = [];
    const seenAlias = new Set();
    const pushAlias = (from) => {
      const s = String(from || '').trim();
      if (!s || s === '*' || /^baseliner$/i.test(s) || s === aliasTarget || seenAlias.has(s)) return;
      seenAlias.add(s);
      raceAliases.push(s);
    };
    (Array.isArray(c.raceAliases) ? c.raceAliases : []).forEach(pushAlias);
    // 异种画布里的颜色异种（ColorVariantDef 带 xenotype）自动关联到当前主异种娃娃
    if (isXenoCanvas && aliasTarget) {
      (Array.isArray(c.colorVariants) ? c.colorVariants : []).forEach(v => {
        if (v && v.xenotype) pushAlias(v.xenotype);
      });
    }
    if (raceAliases.length && aliasTarget) {
      raceAliases.forEach((from) => {
        const rn = safeDefName('NHTCD_RaceAlias_' + from + '_to_' + aliasTarget, 'RaceAlias');
        adds.push(`      <!-- ${c.title} · 种族映射 ${from} → ${aliasTarget} -->
      <NHT_CustomDolls.RaceAliasDef>
        <defName>${xesc(rn)}</defName>
        <from>${xesc(from)}</from>
        <to>${xesc(aliasTarget)}</to>
      </NHT_CustomDolls.RaceAliasDef>`);
      });
    }
    const aliases = Array.isArray(c.bodyAliases) ? c.bodyAliases.filter(Boolean) : [];
    if (aliases.length && c.bodytype && c.bodytype !== '*') {
      aliases.forEach((from, ai) => {
        const an = safeDefName('NHTCD_Alias_' + (c.doll || 'Doll') + '_' + ai, 'Alias');
        adds.push(`      <!-- ${c.title} · 形态映射 ${from} → ${c.bodytype} -->
      <NHT_CustomDolls.BodyAliasDef>
        <defName>${xesc(an)}</defName>
        <race>${xesc((c.race && c.race.defName) || '*')}</race>
        <fromBody>${xesc(from)}</fromBody>
        <toBody>${xesc(c.bodytype)}</toBody>
      </NHT_CustomDolls.BodyAliasDef>`);
      });
    }


    const orig = originalDefs(c.doll);
    const rjwOrig = originalRjwDefs(c.doll);
    const present = new Set();
    // t58：导出名映射抽成 exportPartNameMap()，「+ 添加部位」的候选列表用同一个来源
    const { nameMap, nameOf } = exportPartNameMap(c);

    // 部位颜色：编辑器里标记过的部位（关闭模组设置的总开关后变黑白）
    // 这里必须写导出后的 defName（nameOf），不能写画布 id，否则 Desat.Controlled 匹配不到部位。
    {
      const desatParts = sortParts(c.parts || []).map(p => ({ p, dn: nameOf(p), bid: p.bid })).filter(x =>
        x.dn && !x.p.raceOff && x.p.desat && x.p.img &&
        (isDecorPart(x.p) || (Number.isFinite(Number(x.bid)) && Number(x.bid) >= 0)));
      varDecors.forEach(x => {
        if (!x.r.desat) return;
        const b = (isDecorPart(x.r) && x.r.decorFollowDmg) ? decorFollowBidOf(x.r) : 0;
        desatParts.push({ p: x.r, dn: x.dn, bid: b });
      });
      const raceKey = (c.race && c.race.defName) ? String(c.race.defName) : '';
      const dollKey = String(c.doll || '');
      const key = dollKey || raceKey;
      if (desatParts.length && key && !DESAT_DEFS.has(key)) {
        DESAT_DEFS.add(key);
        const defName = 'NHTCD_Desat_' + safeDefName(key, 'Parts');
        const rows = desatParts.map(({ p, dn, bid }) => {
          const bidNum = Number.isFinite(Number(bid)) ? Math.trunc(Number(bid)) : -1;
          return `          <li><part>${xesc(dn)}</part><id>${bidNum}</id><label>${xesc(p.name || ('#' + bidNum))}</label>${p.desatDefaultOff ? '<defaultOff>true</defaultOff>' : ''}</li>`;
        }).join('\n');
        ops.push(`  <!-- ${c.title} · 部位颜色开关：关闭后这些部位显示为黑白 -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.DesatPartsDef>
        <defName>${defName}</defName>
        <label>${xesc(c.title || key)}</label>
        <race>${xesc(raceKey || '*')}</race>
        <doll>${xesc(dollKey || '*')}</doll>
        <parts>
${rows}
        </parts>
      </NHT_CustomDolls.DesatPartsDef>
    </value>
  </Operation>`);
      }
    }

    {
      // 跟随发色：编辑器自动标记的 bodyAddon colorChannel=hair 部位（含异种专属装饰）
      const hairPartNames = (c.parts || [])
        .filter(p => p && p.hairTint && !p.raceOff && (p.id || p.name))
        .map(p => nameOf(p));
      varDecors.forEach(x => { if (x.r.hairTint) hairPartNames.push(x.dn); });
      const raceKey = (c.race && c.race.defName) ? String(c.race.defName) : '';
      const dollKey = String(c.doll || '');
      const key = dollKey || raceKey;
      if (hairPartNames.length && key && !HAIR_TINT_DEFS.has(key)) {
        HAIR_TINT_DEFS.add(key);
        const defName = 'NHTCD_HairTint_' + safeDefName(key, 'Parts');
        const rows = hairPartNames.map(nm => `          <li>${xesc(nm)}</li>`).join('\n');
        ops.push(`  <!-- ${c.title} · 跟随发色部位（耳朵/尾巴等） -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.HairTintDef>
        <defName>${defName}</defName>
        <label>${xesc(c.title || key)} HairTint</label>
        <race>${xesc(raceKey || '*')}</race>
        <doll>${xesc(dollKey || '*')}</doll>
        <parts>
${rows}
        </parts>
      </NHT_CustomDolls.HairTintDef>
    </value>
  </Operation>`);
      }
    }

    {
      // 跟随肤色：跟随小人当前肤色（pawn.story.SkinColor，自动兼容 Biotech skinColorOverride / VEF 毛皮随肤色 / HAR 肤色）
      const skinPartNames = (c.parts || [])
        .filter(p => p && p.skinTint && !p.raceOff && (p.id || p.name))
        .map(p => nameOf(p));
      varDecors.forEach(x => { if (x.r.skinTint) skinPartNames.push(x.dn); });
      const raceKey = (c.race && c.race.defName)
        ? String(c.race.defName)
        : ((c.xenotype || (c.race && c.race.xenotype)) ? String(c.xenotype || c.race.xenotype) : '');
      const dollKey = String(c.doll || '');
      const key = dollKey || raceKey;
      if (skinPartNames.length && key && !SKIN_TINT_DEFS.has(key)) {
        SKIN_TINT_DEFS.add(key);
        const defName = 'NHTCD_SkinTint_' + safeDefName(key, 'Parts');
        const rows = skinPartNames.map(nm => `          <li>${xesc(nm)}</li>`).join('\n');
        ops.push(`  <!-- ${c.title} · 跟随肤色部位 -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.SkinTintDef>
        <defName>${defName}</defName>
        <label>${xesc(c.title || key)} SkinTint</label>
        <race>${xesc(raceKey || '*')}</race>
        <doll>${xesc(dollKey || '*')}</doll>
        <parts>
${rows}
        </parts>
      </NHT_CustomDolls.SkinTintDef>
    </value>
  </Operation>`);
      }
    }

    {
      // 自动变换：编辑器标记的自定义 colorChannel bodyAddon 部位
      const followParts = (c.parts || []).filter(p => p && p.autoFollow && p.followAddon && (p.id || p.name));
      const raceKey2 = (c.race && c.race.defName) ? String(c.race.defName) : '';
      const dollKey2 = String(c.doll || '');
      const key2 = dollKey2 || raceKey2;
      if (followParts.length && key2 && !ADDON_FOLLOW_DEFS.has(key2)) {
        ADDON_FOLLOW_DEFS.add(key2);
        const defName = 'NHTCD_AddonFollow_' + safeDefName(key2, 'Parts');
        const rows = followParts.map(p => `          <li><part>${xesc(nameOf(p))}</part><addon>${xesc(p.followAddon || '')}</addon><path>${xesc(p.followPath || '')}</path><rot>${round(Number(p.followRot) || 0, 1)}</rot></li>`).join('\n');
        ops.push(`  <!-- ${c.title} · 自动变换 bodyAddon 部位 -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.AddonFollowDef>
        <defName>${defName}</defName>
        <label>${xesc(c.title || key2)} AddonFollow</label>
        <race>${xesc(raceKey2 || '*')}</race>
        <doll>${xesc(dollKey2 || '*')}</doll>
        <parts>
${rows}
        </parts>
      </NHT_CustomDolls.AddonFollowDef>
    </value>
  </Operation>`);
      }
    }

    const vfit = exportFit(c);
    const variants = Array.isArray(c.colorVariants) ? c.colorVariants : [];
    // t58：专属部位的 <part> 必须是模组自带部位的 defName，导出前先算出允许集合
    const pool = partDefNamePool(c);
    variants.forEach((v, vi) => {
      if (!v) return;
      const genes = (v.genes || []).map(String).filter(Boolean);
      const notGenes = (v.notGenes || []).map(String).filter(Boolean);
      const vRaces = (v.races || []).map(String).filter(Boolean);
      const headType = String(v.headType || '').trim();
      if (!v.hediff && !v.xenotype && !genes.length && !notGenes.length && !vRaces.length && !headType) return;
      const rows = Object.keys(v.parts || {}).map(uid => {
        const p = (c.parts || []).find(x => x.uid === uid);
        if (!p || p.raceOff || !p.img) return '';
        const dn = nameOf(p);
        if (!dn) return '';
        const r = variantPartRec(v, uid);
        if (!r) return '';
        if (r.hide) return `        <li><part>${xesc(dn)}</part><hide>true</hide></li>`;
        const hasGeom = Number.isFinite(r.x) || Number.isFinite(r.y) || Number.isFinite(r.sx) || Number.isFinite(r.sy) || r.flip != null;
        if (!r.img && !hasGeom) return '';
        const outImg = r.img || p.img;
        if (!outImg) return '';
        // 优先用异种文件夹里的灰度（迁移后的 r.gray）；继承原贴图或未单独设灰时退回部位基础灰度。
        const gray = r.img
          ? ((r.gray && String(r.gray).startsWith('Custom/NHTCD_Gray/'))
            ? r.gray
            : ((p && p.grayImg) || r.gray))
          : (p.grayImg || '');
        let out = `        <li><part>${xesc(dn)}</part><imagePath>${xesc(outImg)}</imagePath>`;
        // t20：只写磁盘上确实存在的灰图，避免重新生成/迁移后 <grayPath> 指向消失的文件
        if (gray && grayKeyUsable(gray)) out += `<grayPath>${xesc(gray)}</grayPath>`;
        if (Number.isFinite(r.x)) out += `<x>${nf((r.x - vfit.cx) * vfit.k + (vfit.ox || 0) + (vfit.ax || 0))}</x>`;
        if (Number.isFinite(r.y)) out += `<y>${nf((r.y - vfit.cy) * vfit.k + (vfit.oy || 0) + (vfit.ay || 0))}</y>`;
        if (Number.isFinite(r.sx) || r.flip != null) {
          const effSx = Number.isFinite(r.sx) ? r.sx : p.sx;
          const effFlip = r.flip != null ? !!r.flip : !!p.flip;
          out += `<width>${nf((effFlip ? -Math.abs(effSx) : Math.abs(effSx)) * vfit.k)}</width>`;
        }
        if (Number.isFinite(r.sy)) out += `<height>${nf(r.sy * vfit.k)}</height>`;
        return out + '</li>';
      }).filter(Boolean);
      // t58：异种专属部位（没有基础部位）也导出。<part> 写**选中的游戏部位 defName**（不是显示名），
      // 且必须真的在模组自带的部位列表里，否则游戏侧匹配不到、这条永远不会画出来。
      Object.keys(v.extraParts || {}).forEach(euid => {
        const r = variantExtraPart(v, euid);
        if (!r || !r.img || r.isNewDecor) return;
        const dnX = String(r.defName || '').trim();
        if (!dnX || (pool && !pool.has(dnX))) {
          if (!BAD_VARIANT_NAMES.some(x => x.race === ((c.race && c.race.defName) || '') && x.uid === euid)) {
            BAD_VARIANT_NAMES.push({ race: (c.race && c.race.defName) || '', title: c.title || '', uid: euid, name: dnX || String(r.name || '(空)') });
          }
          return;
        }
        const grayX = (r.gray && String(r.gray).startsWith('Custom/NHTCD_Gray/')) ? r.gray : '';
        let out = `        <li><part>${xesc(dnX)}</part><imagePath>${xesc(r.img)}</imagePath>`;
        if (grayX && grayKeyUsable(grayX)) out += `<grayPath>${xesc(grayX)}</grayPath>`;
        if (Number.isFinite(r.x)) out += `<x>${nf((r.x - vfit.cx) * vfit.k + (vfit.ox || 0) + (vfit.ax || 0))}</x>`;
        if (Number.isFinite(r.y)) out += `<y>${nf((r.y - vfit.cy) * vfit.k + (vfit.oy || 0) + (vfit.ay || 0))}</y>`;
        if (Number.isFinite(r.sx)) out += `<width>${nf(r.sx * vfit.k)}</width>`;
        if (Number.isFinite(r.sy)) out += `<height>${nf(r.sy * vfit.k)}</height>`;
        rows.push(out + '</li>');
      });
      if (!rows.length) return;
      const dnBase = safeDefName('NHTCD_Color_' + (c.doll || 'Doll') + '_' + (v.label || vi), 'ColorVariant');
      let dn = dnBase;
      for (let n = 2; usedColorDefs.has(dn); n++) dn = dnBase + '_' + n;
      usedColorDefs.add(dn);
      const conds = [];
      if (headType) conds.push(`<headType>${xesc(headType)}</headType>`);
      if (vRaces.length) conds.push(`<races>\n${vRaces.map(r => `          <li>${xesc(r)}</li>`).join('\n')}\n        </races>`);
      if (v.hediff) conds.push(`<hediff>${xesc(v.hediff)}</hediff>`);
      if (v.xenotype) conds.push(`<xenotype>${xesc(v.xenotype)}</xenotype>`);
      if (genes.length) conds.push(`<genes>\n${genes.map(g => `          <li>${xesc(g)}</li>`).join('\n')}\n        </genes>`);
      if (notGenes.length) conds.push(`<notGenes>\n${notGenes.map(g => `          <li>${xesc(g)}</li>`).join('\n')}\n        </notGenes>`);
      if (Number(v.priority)) conds.push(`<priority>${Math.round(Number(v.priority))}</priority>`);
      adds.push(`      <!-- ${c.title} · 异种 ${v.label || headType || vRaces[0] || v.hediff || v.xenotype || genes.join('+')} -->
      <NHT_CustomDolls.ColorVariantDef>
        <defName>${xesc(dn)}</defName>
        <race>${xesc((c.race && c.race.defName) || '*')}</race>
        <bodyType>*</bodyType>
        ${conds.join('\n        ')}
        <parts>
${rows.join('\n')}
        </parts>
      </NHT_CustomDolls.ColorVariantDef>`);
    });

    varDecors.forEach(x => {
      adds.push(partXML(x.part, c.doll, '      ', vfit, x.dn, x.varExtXml));
    });

    {
      // 手动指定：哪些部位画在头发之上（列表为空 = 不重画任何部位）
      const above = sortParts(c.parts).filter(p => p.overHair && p.img).map(p => nameOf(p))
        .concat(varDecors.filter(x => x.r.overHair).map(x => x.dn));
      const topParts = sortParts(c.parts)
        .filter(p => !p.raceOff && p.img && (p.overHair || p.linkTop))
        .map(p => ({ id: nameOf(p), lv: Math.round(overLevelOf(p)), vanilla: !!p.linkTop && !p.overHair }))
        .concat(varDecors.filter(x => x.r.overHair || x.r.linkTop).map(x => ({
          id: x.dn, lv: Math.round(overLevelOf(x.r)), vanilla: !!x.r.linkTop && !x.r.overHair,
        })));
      const topXml = topParts.map(t => `\n        <li><part>${t.id}</part><level>${t.lv}</level><vanilla>${t.vanilla ? 'true' : 'false'}</vanilla></li>`).join('');
      // 只有本次真的写了 HairFitDef 才去改它的 aboveParts；
      // 没写的话 xpath 会指向不存在的 Def，游戏加载时会报 Patch operation failed
      const fitDefs2 = HAIRFIT_DEF.get(c.id);
      if (!fitDefs2) { /* 没有 HairFitDef：跳过 aboveParts，避免悬空 xpath */ } else (Array.isArray(fitDefs2) ? fitDefs2 : [fitDefs2]).forEach(fitDef2 => {
        ops.push(`  <!-- ${c.title} · 画在头发之上的部位（${fitDef2}） -->`);
        ops.push(`  <Operation Class="PatchOperationReplace">
    <xpath>Defs/NHT_CustomDolls.HairFitDef[defName="${fitDef2}"]/aboveParts</xpath>
    <value>
      <aboveParts>${above.map(n => `\n        <li>${n}</li>`).join('')}\n      </aboveParts>
    </value>
  </Operation>`);
        ops.push(`  <Operation Class="PatchOperationReplace">
    <xpath>Defs/NHT_CustomDolls.HairFitDef[defName="${fitDef2}"]/topParts</xpath>
    <value>
      <topParts>${topXml}\n      </topParts>
    </value>
  </Operation>`);
      });
    }
    if (orig.size) {
      ops.push(`  <!-- ${c.title} · 覆盖 HumanlikeDoll ${c.doll} -->`);
      ops.push(`  <Operation Class="PatchOperationReplace">
    <xpath>${xpathDef('NiceHealthTab.HumanlikeDoll', c.doll)}</xpath>
    <value>
${dollXML(c, '      ', nameOf)}
    </value>
  </Operation>`);
    } else {
      adds.push(`      <!-- ${c.title} · 新建 HumanlikeDoll ${c.doll} -->`);
      adds.push(dollXML(c, '      ', nameOf));
    }

    const newIds = nhtDefNames();
    sortParts(c.parts).forEach(p => {
      if (p.raceOff) return;              // 种族 BodyDef 没有这个部位：不写进补丁
      if (!p.img) return;                 // empty part: no texture chosen yet, nothing to export
      if (c.rjw === false && p.source === 'rjw') return;   // RJW 关闭：数据保留但不导出
      present.add(p.id);
      const isRjw = p.source === 'rjw' && rjwOrig.has(p.id);
      const form = isFormCanvas(c);
      const pid = form ? formPartId(c, p) : p.id;
      if (!form && (orig.has(p.id) || isRjw)) {
        const tag = tagOf(orig.has(p.id) ? orig.get(p.id) : rjwOrig.get(p.id));
        ops.push(`  <!-- ${c.title} · ${p.name}${p.source === 'rjw' ? ' · RJW' : ''} -->`);
        ops.push(`  <Operation Class="PatchOperationReplace"${isRjw ? ' MayRequire="rim.job.world"' : ''}>
    <xpath>${xpathDef(tag, p.id)}</xpath>
    <value>
${partXML(p, c.doll, '      ', exportFit(c), pid)}
    </value>
  </Operation>`);
      } else {
        adds.push(partXML(p, c.doll, '      ', exportFit(c), form ? pid : uniqueNewId(c, p, newIds)));
      }
    });

    orig.forEach((kind, id) => {
      if (present.has(id)) return;
      ops.push(`  <!-- ${c.title} · 已拆卸，移除原部位 ${id} -->`);
      ops.push(`  <Operation Class="PatchOperationRemove">
    <xpath>${xpathDef(tagOf(kind), id)}</xpath>
  </Operation>`);
    });

    // t66：关闭 RJW 时**不再**从这里 remove RJW 自己的 DollBodyPart Def。
    // 这些 def 属于 RJW 补丁模组（它只定义、不挂到娃娃上），删掉它们等于修改 RJW，
    // 且会影响所有引用这些 defName 的娃娃。关闭 RJW 的正确语义 = 导出的补丁里
    // 完全不出现 RJW 相关的 Add / Replace / Remove（上面的 skip + 这里不写即可）。
    // t123：手/脚窗口的部位是**全局共享**的 HandDoll / FeetDoll Def（所有种族共用一张手），
    // 以前按画布导出成 PatchOperationReplace，等于让每个种族补丁都去改写这张共享 Def，
    // 最后一次导出的坐标会覆盖 Nice Health Tab 原值 → 所有种族的手指/脚趾整体错位。
    // 现在不再从种族补丁里导出这些改动（需要的全局校准将来单独写一条专用补丁）。
    ['hand', 'feet'].forEach(id => {
      // t127：手/脚窗口的部位改成**按种族画布导出** NhtHandPartOverride Def，
      // 运行时（Source/NHT_CustomDolls.cs 的 ApplyHandOverride）只在画 HandDoll/FeetDoll 时套用、画完立刻还原，
      // 不再改写全局共享 Def。导出用户修改的贴图、坐标、缩放/镜像字段，其余保持 Def 原值。
      const ov = c && c.winOv && c.winOv[id] && c.winOv[id].parts;
      if (!ov) return;
      const doll = id === 'hand' ? 'HandDoll' : 'FeetDoll';
      const base = winBaseParts(id, c);
      const byKey = new Map(base.map(p => [p.key, p]));
      const raceName = (c.race && c.race.defName) || c.xenotype || null;
      if (!raceName) return;
      Object.keys(ov).forEach(key => {
        const o = ov[key], b = byKey.get(key);
        if (!o || !b || !b.def) return;
        const imgChanged = !!(o.img && o.img !== b.img);
        const baseSx = b.sx != null ? Math.abs(Number(b.sx)) : 1;
        const baseSy = b.sy != null ? Math.abs(Number(b.sy)) : 1;
        const baseW = b.flip ? -baseSx : baseSx;
        const curSx = o.sx != null ? Math.abs(Number(o.sx)) : baseSx;
        const curSy = o.sy != null ? Math.abs(Number(o.sy)) : baseSy;
        const curFlip = o.flip != null ? !!o.flip : !!b.flip;
        const curW = curFlip ? -curSx : curSx;
        const wChanged = Math.abs(curW - baseW) > 1e-3;
        const hChanged = Math.abs(curSy - baseSy) > 1e-3;
        const decorOn = o.decor === true;
        const hideOn = !!o.hideOnMissing;
        const bidChanged = !decorOn && o.bid != null && Number(o.bid) >= 0 && Number(o.bid) !== Number(b.bid);
        if (!imgChanged && o.x == null && o.y == null && !wChanged && !hChanged && !bidChanged && !decorOn && !hideOn) return;
        const dFollow = !!o.decorFollowDmg;
        const dFollowBid = decorFollowBidOf(o);
        const dNamed = o.decorMode === 'named';
        const dLabel = String(o.decorLabel || o.name || b.name || b.label || '').trim();
        const dLabelEn = String(o.nameEn || '').trim();
        const hideBid = missingHideBidOf(o);
        ops.push(`  <!-- ${doll} · ${raceName} · ${b.def} -->`);
        ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.NhtHandPartOverride>
        <defName>NHTCD_HandOv_${safeDefName(c.doll || raceName, 'Doll')}_${doll}_${b.def}</defName>
        <race>${raceName}</race>
        <doll>${doll}</doll>
        <part>${b.def}</part>` +
            (imgChanged ? `\n    <imagePath>${xesc(o.img)}</imagePath>` : '') +
            (o.x != null ? `\n    <x>${nf(o.x)}</x>` : '') +
            (o.y != null ? `\n    <y>${nf(o.y)}</y>` : '') +
            (wChanged ? `\n    <width>${nf(curW)}</width>` : '') +
            (hChanged ? `\n    <height>${nf(curSy)}</height>` : '') +
            (bidChanged ? `\n    <bodyPartId>${Math.round(Number(o.bid))}</bodyPartId>` : '') +
            (decorOn ? `\n    <isDecor>true</isDecor>\n    <showTooltip>${dNamed ? 'true' : 'false'}</showTooltip>`
              + (dNamed && dLabel ? `\n    <decorLabel>${xesc(dLabel)}</decorLabel>` : '')
              + (dNamed && dLabelEn ? `\n    <decorLabelEn>${xesc(dLabelEn)}</decorLabelEn>` : '')
              + `\n    <followDamage>${dFollow ? 'true' : 'false'}</followDamage>`
              + (dFollow && dFollowBid >= 0 ? `\n    <followPartId>${dFollowBid}</followPartId>` : '') : '') +
            (hideOn ? `\n    <hideWhenTargetMissing>true</hideWhenTargetMissing>`
              + (hideBid >= 0 ? `\n    <hideTargetPartId>${hideBid}</hideTargetPartId>` : '') : '') +
            `\n  </NHT_CustomDolls.NhtHandPartOverride>
    </value>
  </Operation>`);
      });
    });

  });
  // 每个种族身体各写一份对照表（同 bodyDef 只写一次）
  // t110：任何种族都不再导出身体对照表。运行时 SolvePostfix 会按当前 BodyDef 现场补 0..N 与 64+ 槽位；
  // 静态表在其他模组（RJW 等）增删身体部位后会过期，把腮/尾巴等槽位指到肛门、性腺等错误部位。
  try { list.forEach(c => { if (!c || c.kind !== 'race') return; }); } catch (e) { }

  if (adds.length) {
    ops.push(`  <!-- 新增定义 -->`);
    ops.push(`  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
${adds.join('\n')}
    </value>
  </Operation>`);
  }

  const head = `<?xml version="1.0" encoding="utf-8"?>
<!--
  ${xesc(S.project.name)}${S.project.author ? ' · ' + xesc(S.project.author) : ''}
  由 NHT Anatomy Editor 生成 · ${stamp}
  基准模组：Nice Health Tab (${MOD.packageId}) v${MOD.version} · 创意工坊 ${MOD.workshop}
${RJW_PARTS.length ? `  RJW 层：${xesc(RJW_MOD.name)} (${RJW_MOD.packageId}) · 相关操作带 MayRequire rim.job.world
` : ''}  画布：${list.length} 个 · 部位：${list.reduce((n, c) => n + c.parts.length, 0)} 个 · 补丁操作：${opCount()} 段
  贴图路径指向 Nice Health Tab（以及 RJW 补丁）的 Textures/ 目录。直接点「保存到注入模组」写进 ${esc(RT.SELF.name)}/Patches/ 即可，也可以手动放进任意模组的 Patches/。
  ${S.project.note ? '备注：' + xesc(S.project.note).replace(/\n/g, ' ') : ''}
-->`;
  // 给每段 Operation 加 <success>Always</success>：别的模组换了 Def / 少了某个部位时，
  // 补丁不会在日志里刷红色错误，也不会中断后续操作
  const seenOps = new Set();
  const uniqOps = ops.filter(op => { if (seenOps.has(op)) return false; seenOps.add(op); return true; });
  const body = uniqOps.join('\n').replace(/<Operation Class="([^"]+)">/g,
    '<Operation Class="$1">\n    <success>Always</success>');
  // t94：种族补丁按「种族 ThingDef 是否存在」加守卫 ——
  // 该种族模组缺失时整档不注入，避免补丁引用的别家贴图在加载期报 Could not load Texture2D。
  // 仅匹配 ThingDef 与 AlienRace.ThingDef_AlienRace（不使用通配 *），
  // 避免 SizedApparel.BodyDef / SkeletonDef / HumanlikeDoll 等非种族同名 Def 误触发补丁加载。
  const guardRace = (() => {
    if (!list.length) return '';
    if (list.some(c => c.kind !== 'race')) return '';
    // t99: NHT 用 doll 的 <xenotype> 做种族索引；画布的 race.defName 可能只是娃娃名
    // （如 Miho 的 Alien_Miho_Mech_Bulgasal vs 真实种族 Alien_Miho），守卫必须以 xenotype 优先。
    const guardOf = c => String(c.xenotype || (c.race && c.race.defName) || c.doll || '').trim();
    const races = [...new Set(list.map(guardOf).filter(Boolean))];
    return races.length === 1 ? races[0] : '';
  })();
  // t96: race markers live OUTSIDE the guard, so the settings page can still list
  // races whose mod is missing and show them as not loaded.
  const markerRaces = [...new Set(list.map(c => String((c.race && c.race.defName) || c.xenotype || (c.race && c.race.xenotype) || '').trim()).filter(Boolean))];
  const markerDollSuf = (list.length === 1 && list[0] && list[0].doll) ? String(list[0].doll) : '';
  const markerXml = markerRaces.map(r => {
    const mDef = (markerDollSuf && markerDollSuf !== r)
      ? ('NHTCD_RaceMarker_' + safeDefName(r, 'Race') + '_' + safeDefName(markerDollSuf, 'Doll'))
      : ('NHTCD_RaceMarker_' + safeDefName(r, 'Race'));
    return `  <!-- race marker: ${xesc(r)} -->
  <Operation Class="PatchOperationAdd">
    <xpath>Defs</xpath>
    <value>
      <NHT_CustomDolls.RaceMarkerDef>
        <defName>${mDef}</defName>
        <race>${xesc(r)}</race>
      </NHT_CustomDolls.RaceMarkerDef>
    </value>
  </Operation>`;
  }).join('\n');

  let patchBody = guardRace
    ? `  <Operation Class="PatchOperationConditional">
    <xpath>Defs/ThingDef[defName='${xesc(guardRace)}'] | Defs/AlienRace.ThingDef_AlienRace[defName='${xesc(guardRace)}'] | Defs/XenotypeDef[defName='${xesc(guardRace)}']</xpath>
    <match Class="PatchOperationSequence">
      <operations>
${body.split('\n').map(l => {
        const t = l.trim();
        if (!t) return l;
        return '        ' + t.replace(/^<Operation Class=/, '<li Class=').replace(/<\/Operation>$/, '</li>');
      }).join('\n')}
      </operations>
    </match>
  </Operation>`
    : body;
  if (markerXml) patchBody = markerXml + '\n' + patchBody;
  return `${head}
<Patch>
${patchBody}
</Patch>
`;
}

export function stateLabel(s) {
  return { ok: '完好', hurt: '受伤', missing: '缺失', prosthetic: '假体' }[s] || s;
}
