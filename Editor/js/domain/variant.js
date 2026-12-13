/* ==========================================================================
   domain/variant.js
   ========================================================================== */

import { persist, scheduleHarBadgeRefresh } from '../core/history.js';
import { EXT, RT, S } from '../core/state.js';
import { imgDim, imgURL } from '../core/texture-cache.js';
import { icon } from '../core/utils.js';
import { buildGeneLooks, geneShortName, pickGeneVariant, saveBakedTexture } from './gene-bake.js';
import { activeCanvas } from './model.js';
import { TEX_ON_DISK, texOnDisk } from './validation.js';
import { artLoadIndex, artSaveIndex, fileToDataURL } from '../services/art-store.js';
import { saveAllCanvasFiles } from '../services/canvas-store.js';
import { cropAssetKey, cropDataOfKey, customCatFor, grayPngDataURL, textureDataURL, textureLooksValid } from '../services/custom-textures.js';
import { LOCAL_HTTP, apiSave } from '../services/host-api.js';
import { upperFirst } from '../ui/canvas-list.js';
import { variantPreviewOn } from '../ui/detail-windows.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { variantSetRec } from '../ui/variant-pane.js';

export function variantPartRec(v, uid) {
  if (!v || !v.parts) return null;
  const r = v.parts[uid];
  if (!r) return null;
  return (typeof r === 'string') ? { img: r } : r;
}

export function variantRecHasGeom(r) {
  return !!(r && (Number.isFinite(r.x) || Number.isFinite(r.y)
    || Number.isFinite(r.sx) || Number.isFinite(r.sy)
    || Number.isFinite(r.rot) || r.flip != null));
}

export function variantRecActive(r) {
  return !!(r && (r.img || r.inheritImg || r.hide || variantRecHasGeom(r)));
}

export function variantEffImg(p, r) {
  return (r && r.img) ? r.img : ((p && p.img) ? p.img : '');
}

/* ---- t52：异种专属部位 ----
   只属于某一个异种、不覆盖基础画布的部位。数据存 v.extraParts[uid]，与
   v.parts[uid]（覆盖基础部位）语义分开：老工程没有 extraParts 字段 = 空，零迁移。
   uid 一定不是 c.parts / c.detached 里的 uid，所以两边不会互相覆盖。 */
export function variantExtraMap(v) {
  if (!v) return {};
  if (!v.extraParts || typeof v.extraParts !== 'object' || Array.isArray(v.extraParts)) v.extraParts = {};
  return v.extraParts;
}

export function variantExtraRec(v, uid) {
  const m = v && v.extraParts;
  return (m && typeof m === 'object' && m[uid]) ? m[uid] : null;
}

/* 统一取记录：先看覆盖基础部位的 parts，再看异种专属的 extraParts */
export function variantRecAny(v, uid) {
  return variantPartRec(v, uid) || variantExtraRec(v, uid);
}

export function variantIsExtraUid(v, uid) {
  if (!variantExtraRec(v, uid)) return false;
  const c = activeCanvas();
  return !((c && c.parts) || []).some(p => p && p.uid === uid);
}

/* t58：异种专属部位改成「完整部位形状」的记录（与 c.parts 的元素同构）。
   这里把旧记录就地升级成完整形状并返回**存储对象本身** —— 检查器的 data-f 直接写它，
   就等于写工程数据，不需要再回写一层包装。 */
export function variantExtraPart(v, uid) {
  const m = v && v.extraParts;
  const r = (m && typeof m === 'object') ? m[uid] : null;
  if (!r) return null;
  if (r.uid == null) r.uid = uid;
  // t55 及更早：选中的游戏部位 defName 存在 name 里；升级时拆成 defName + 显示名
  if (r.defName == null) r.defName = String(r.name || '').trim();
  if (r.name == null || r.name === '') r.name = '';
  if (r.nameEn == null) r.nameEn = '';
  if (r.id == null) r.id = '';
  if (!Number.isFinite(r.layer)) r.layer = 15;
  if (!Number.isFinite(r.x)) r.x = 0;
  if (!Number.isFinite(r.y)) r.y = 0;
  if (!Number.isFinite(r.sx)) r.sx = 1;
  if (!Number.isFinite(r.sy)) r.sy = 1;
  if (!Number.isFinite(r.rot)) r.rot = 0;
  if (r.flip == null) r.flip = false;
  if (!Array.isArray(r.hb)) r.hb = Array.isArray(r.hbScale) ? r.hbScale : [0.9, 0.9];
  if (r.vis == null) r.vis = true;
  if (r.state == null) r.state = 'ok';
  if (r.armor == null) r.armor = !r.isNewDecor;
  if (r.isNewDecor) {
    r.decor = true;
    if (!r.decorMode) r.decorMode = 'sticker';
    if (r.bid == null) r.bid = -1;
    r.kind = (r.kind === 'organ' || r.kind === 'bone') ? r.kind : 'body';
    if (!r.group) r.group = r.kind;
  } else {
    r.kind = r.kind || 'custom';
  }
  r.source = 'variant-extra';
  return r;
}

/* 把异种专属记录包装成「部位」对象，供 partEl / 调整面板 / 列表复用 */
export function variantExtraAsPart(v, uid) {
  const live = variantExtraPart(v, uid);
  if (live) return live;   // t58：完整形状的记录就是部位对象，编辑直接落到工程数据
  const r = variantExtraRec(v, uid) || {};
  const hb = Array.isArray(r.hb) ? r.hb : null;
  return {
    uid,
    img: r.img || '',
    grayImg: r.gray || '',
    name: r.name || r.label || uid,
    nameEn: r.nameEn || r.name || '',
    id: r.name || uid,
    kind: r.isNewDecor ? ((r.kind === 'organ' || r.kind === 'bone') ? r.kind : 'body') : 'custom',
    source: 'variant-extra',
    layer: Number.isFinite(r.layer) ? r.layer : 20,
    x: Number.isFinite(r.x) ? r.x : 0,
    y: Number.isFinite(r.y) ? r.y : 0,
    sx: Number.isFinite(r.sx) ? r.sx : 1,
    sy: Number.isFinite(r.sy) ? r.sy : 1,
    rot: Number.isFinite(r.rot) ? r.rot : 0,
    flip: !!r.flip,
    hb: hb || (Array.isArray(r.hbScale) ? r.hbScale : null),
    hbox: r.hbox || null,
    vis: r.vis !== false,
  };
}

export function variantExtraParts(v) {
  if (!v) return [];
  return Object.keys(variantExtraMap(v)).map(uid => variantExtraAsPart(v, uid)).filter(p => p.img || p.isNewDecor);
}

/* 覆盖计数：基础部位覆盖 + 异种专属部位（后者也属于「覆盖」，只是没有基础部位） */
export function variantOverCount(v) {
  return Object.keys((v && v.parts) || {}).length + Object.keys((v && v.extraParts) || {}).length;
}

/* 从「异种」页的调整点进「部位」页时：把当前异种的 rec 当成可编辑几何 */
export function variantPreviewImage(p) {
  try {
    const c = activeCanvas();
    if (!p || !c || !variantPreviewOn(c)) return '';
    const r = variantPartRec(variantState(c), p.uid);
    return (r && r.img) ? r.img : '';
  } catch (e) { return ''; }
}

export function variantState(c) {
  if (!Array.isArray(c.colorVariants)) c.colorVariants = [];
  if (!S.ui.variantSel) S.ui.variantSel = {};
  if (S.varSel && S.varSel.cid === c.id && c.colorVariants.some(v => v && v.id === S.varSel.vid)) {
    S.ui.variantSel[c.id] = S.varSel.vid;
    return c.colorVariants.find(v => v.id === S.varSel.vid) || null;
  }
  const has = Object.prototype.hasOwnProperty.call(S.ui.variantSel, c.id);
  let id = has ? S.ui.variantSel[c.id]
    : (Array.isArray(c.geneGroups) && c.geneGroups.length
      ? (((pickGeneVariant(c) || {}).id) || null)
      : (c.colorVariants[0] ? c.colorVariants[0].id : null));
  if (id && !c.colorVariants.some(v => v.id === id)) id = c.colorVariants[0] ? c.colorVariants[0].id : null;
  S.ui.variantSel[c.id] = id;
  return c.colorVariants.find(v => v.id === id) || null;
}

export function sameGeneSet(a, b) {
  const A = (a || []).filter(Boolean).slice().sort().join('|');
  const B = (b || []).filter(Boolean).slice().sort().join('|');
  return A === B;
}

export function geneCellVariant(c, genes) {
  const want = (genes || []).filter(Boolean);
  if (!want.length) return null;
  return ((c && c.colorVariants) || []).find(v => v && v.gen && sameGeneSet(v.genes, want)) || null;
}

/* 基因组合：第一个是皮肤组（默认/Chemskin），第二个是发光组（无/蓝/紫/罗兰） */
export function geneMatrixData(c) {
  const groups = (c && Array.isArray(c.geneGroups)) ? c.geneGroups : [];
  if (groups.length < 2) return null;
  const skin = groups.find(g => /skin|chemskin/i.test((g.genes || []).join(' '))) || groups[0];
  const glow = groups.find(g => g !== skin && /glow/i.test((g.genes || []).join(' '))) || groups.find(g => g !== skin);
  if (!skin || !glow) return null;
  const rows = [{ gene: '', label: '默认' }].concat((skin.genes || []).map(g => ({ gene: g, label: geneShortName(g) })));
  const cols = [{ gene: '', label: '无' }].concat((glow.genes || []).map(g => ({ gene: g, label: geneShortName(g) })));
  return { skin, glow, rows, cols };
}

export function presetGenes(v) {
  const out = Array.isArray(v && v.xenoGenes) ? v.xenoGenes.filter(Boolean).slice() : [];
  if (!out.length) {
    const lb = String((v && v.label) || '');
    if (/chemskin/i.test(lb)) out.push('Moyo2_Skin_Chemskin');
    if (/chemskin|depthborn|glow/i.test(lb)) out.push('Moyo2_Glow_Blue');
  }
  return out;
}

export function geneDotColor(gene) {
  const g = String(gene || '');
  if (/blue/i.test(g)) return '#57b6ff';
  if (/violet/i.test(g)) return '#c47bff';
  if (/purple/i.test(g)) return '#a06cff';
  if (/skin|chemskin/i.test(g)) return '#9fe0b6';
  return '#8b949a';
}

export function glowTint(gene) {
  const g = String(gene || '');
  if (/blue/i.test(g)) return '#57b6ff';
  if (/purple/i.test(g)) return '#a06cff';
  if (/violet/i.test(g)) return '#c47bff';
  return '';
}

/* XML 里直接子节点的文字（避免把子 Def 的 defName 认成父级的） */
export function directChildText(el, tag) {
  if (!el) return '';
  const n = el.querySelector(':scope > ' + tag);
  return n ? String(n.textContent || '').trim() : '';
}

/* 从一批文件里收集异种来源：HAR <body> 里的 Hediff 引用 + Biotech 的 XenotypeDef + 隐藏外观转化 GeneDef + 同身体多子型号分叉 + 形态/外观 HediffDef */
async function collectVariantSources(files, canvas) {
  const xmls = (files || []).filter(f => /\.xml$/i.test(f.name || ''));
  const labels = new Map();     // HediffDef defName -> label
  const refs = [];              // <body><Hediff For="..."> 引用 + 外观/形态 HediffDef
  const xenos = new Map();      // XenotypeDef defName -> label
  const appearances = new Map();// 纯外观 HediffDef：defName -> { label, group, priority }
  const thingDefs = [];         // ThingDef / AlienRace.ThingDef_AlienRace（供方案 1 子型号分叉识别）
  const pawnKindDefs = [];      // PawnKindDef（供永久形态 Hediff 与种族/子职业关联）
  const hediffRawList = [];     // 跨文件汇总 HediffDef 后统一做继承解析
  const geneRawList = [];       // 跨文件汇总 GeneDef，识别带独立外观渲染的隐藏转化基因（如鬼龙身）
  const verOf = (f) => {
    const p = String((f && (f.webkitRelativePath || f.__relPath || f.name)) || '').replace(/\\/g, '/');
    const m = /(?:^|\/)v?(\d+)\.(\d+)\//i.exec(p);
    return m ? (Number(m[1]) * 100 + Number(m[2])) : 0;
  };
  for (const f of xmls) {
    let text = '';
    try { text = await f.text(); } catch (e) { continue; }
    if (!/Hediff|Xenotype|BodyType|ThingDef|PawnKindDef|GeneDef/i.test(text)) continue;
    let doc;
    try { doc = new DOMParser().parseFromString(text, 'text/xml'); } catch (e) { continue; }
    if (!doc || doc.querySelector('parsererror')) continue;
    const fver = verOf(f);
    Array.from(doc.documentElement.children).forEach(node => {
      const tag = node.tagName || '';
      if (!(/ThingDef$/.test(tag) || (/AlienRace/.test(tag) && /ThingDef/.test(tag)))) return;
      const defName = directChildText(node, 'defName');
      const nameAttr = String(node.getAttribute('Name') || '').trim();
      const parentName = String(node.getAttribute('ParentName') || '').trim();
      const isAbstract = String(node.getAttribute('Abstract') || '').toLowerCase() === 'true';
      const raceNode = node.querySelector(':scope > race');
      const body = raceNode ? directChildText(raceNode, 'body') : '';
      const headTypes = Array.from(node.querySelectorAll('headTypes > li'))
        .map(li => String(li.textContent || '').trim()).filter(Boolean);
      const hints = [];
      Array.from(node.querySelectorAll('frontHairPaths > li, behindHairPaths > li, bodyGraphicData > texPath, graphicData > texPath'))
        .forEach(el => { const s = String(el.textContent || '').trim(); if (s) hints.push(s); });
      if (!defName && !nameAttr) return;
      thingDefs.push({ defName, nameAttr, parentName, isAbstract, body, headTypes, hints, ver: fver });
    });
    Array.from(doc.querySelectorAll('PawnKindDef')).forEach(pk => {
      const defName = directChildText(pk, 'defName');
      const nameAttr = String(pk.getAttribute('Name') || '').trim();
      const parentName = String(pk.getAttribute('ParentName') || '').trim();
      const isAbstract = String(pk.getAttribute('Abstract') || '').toLowerCase() === 'true';
      const race = directChildText(pk, 'race');
      const label = directChildText(pk, 'label');
      if (!defName && !nameAttr) return;
      pawnKindDefs.push({ defName, nameAttr, parentName, isAbstract, race, label, ver: fver });
    });
    Array.from(doc.querySelectorAll('HediffDef')).forEach(hd => {
      const defName = directChildText(hd, 'defName');
      const name = String(hd.getAttribute('Name') || '').trim();
      const parent = String(hd.getAttribute('ParentName') || '').trim();
      const isAbstract = String(hd.getAttribute('Abstract') || '').toLowerCase() === 'true';
      if (!defName && !name) return;
      const stageLis = Array.from(hd.querySelectorAll(':scope > stages > li'));
      const hidden = stageLis.some(li => String(directChildText(li, 'becomeVisible')).toLowerCase() === 'false');
      const notCurable = String(directChildText(hd, 'everCurableByItem')).toLowerCase() === 'false';
      const notDup = String(directChildText(hd, 'duplicationAllowed')).toLowerCase() === 'false';
      const isBadFalse = String(directChildText(hd, 'isBad')).toLowerCase() === 'false';
      const noScen = String(directChildText(hd, 'scenarioCanAdd')).toLowerCase() === 'false';
      const hasDisappear = Array.from(hd.querySelectorAll(':scope > comps > li')).some(li =>
        /Disappears|SeverityPerDay|KillAfterDays/i.test(String(li.getAttribute('Class') || ''))
        || !!li.querySelector(':scope > severityPerDay'));
      const isImplant = /(Implant|AddedBodyPart)/i.test(parent)
        || !!directChildText(hd, 'spawnThingOnRemoved')
        || !!hd.querySelector(':scope > addedPartProps');
      let commentLabel = '';
      try {
        let sib = hd.previousSibling;
        while (sib) {
          if (sib.nodeType === 8) {
            const m = /\/\/\/\s*([^\n\r<]+)/.exec(String(sib.nodeValue || ''));
            if (m) { commentLabel = m[1].trim(); break; }
          }
          if (sib.nodeType === 1) break;
          sib = sib.previousSibling;
        }
      } catch (e) { }
      hediffRawList.push({
        defName, name, parent, isAbstract,
        hidden, notCurable, notDup, isBadFalse, noScen, hasDisappear, isImplant,
        label: directChildText(hd, 'label'), commentLabel, ver: fver
      });
    });
    Array.from(doc.querySelectorAll('XenotypeDef')).forEach(xd => {
      const dn = directChildText(xd, 'defName');
      if (!dn || xenos.has(dn)) return;
      const genes = Array.from(xd.querySelectorAll(':scope > genes > li'))
        .map(li => String(li.textContent || '').trim()).filter(Boolean);
      xenos.set(dn, {
        label: directChildText(xd, 'label') || directChildText(xd, 'labelShort') || dn,
        genes,
      });
    });
    Array.from(doc.querySelectorAll('GeneDef')).forEach(gd => {
      const defName = directChildText(gd, 'defName');
      const name = String(gd.getAttribute('Name') || '').trim();
      const parent = String(gd.getAttribute('ParentName') || '').trim();
      const isAbstract = String(gd.getAttribute('Abstract') || '').toLowerCase() === 'true';
      if (!defName && !name) return;
      const canGenFalse = String(directChildText(gd, 'canGenerateInGeneSet')).toLowerCase() === 'false';
      const passFalse = String(directChildText(gd, 'passOnDirectly')).toLowerCase() === 'false';
      const selWeightTxt = directChildText(gd, 'selectionWeight');
      const zeroWeight = selWeightTxt !== '' && Number(selWeightTxt) === 0;
      const hasRenderArt = Array.from(gd.querySelectorAll(':scope > renderNodeProperties > li')).some(li =>
        !!(directChildText(li, 'texPath') || li.querySelector(':scope > texPaths > li') || li.querySelector(':scope > graphicData > texPath')));
      const hasForcedAppearance = !!(gd.querySelector(':scope > forcedHeadTypes > li') || gd.querySelector('forcedBodyType'));
      geneRawList.push({
        defName, name, parent, isAbstract,
        label: directChildText(gd, 'label') || directChildText(gd, 'labelShortAdj'),
        canGenFalse, passFalse, zeroWeight,
        hasVisual: hasRenderArt || hasForcedAppearance,
        ver: fver,
      });
    });
    Array.from(doc.querySelectorAll('body')).forEach(body => {
      Array.from(body.querySelectorAll('Hediff[For]')).forEach(hd => {
        const dn = String(hd.getAttribute('For') || '').trim();
        if (dn && refs.indexOf(dn) < 0) refs.push(dn);
      });
    });
  }

  // 跨文件整合 HediffDef（同 defName/Name 在多个版本目录出现时取高版本）并沿 ParentName 解析继承属性
  if (hediffRawList.length) {
    const hdByKey = new Map();
    const concreteHediffs = new Map();
    const putHd = (map, k, item) => {
      if (!k) return;
      const prev = map.get(k);
      if (!prev || item.ver >= prev.ver) map.set(k, item);
    };
    hediffRawList.forEach(info => {
      if (info.defName) {
        putHd(hdByKey, info.defName, info);
        if (!info.isAbstract) putHd(concreteHediffs, info.defName, info);
      }
      if (info.name) putHd(hdByKey, info.name, info);
      if (info.defName && info.label) labels.set(info.defName, info.label);
      else if (info.defName && !labels.has(info.defName)) labels.set(info.defName, info.label || '');
    });

    // 从 PawnKindDef 提取与当前种族相关的子形态 defName / label（例如 Royal Vivi -> VV_RoyalVivi / royal vivi）
    const raceKindDefs = new Set();
    const raceKindLabels = new Set();
    const ownRaceLow = String((canvas && canvas.race && (canvas.race.defName || canvas.race.name)) || (canvas && canvas.doll) || '').trim().toLowerCase();
    const aliasLowSet = new Set([
      ownRaceLow,
      ...((canvas && Array.isArray(canvas.raceAliases) ? canvas.raceAliases : []).map(x => String(x || '').trim().toLowerCase()))
    ].filter(Boolean));
    if (pawnKindDefs.length && aliasLowSet.size) {
      const pkByKey = new Map();
      const pkConcrete = new Map();
      const putPk = (map, k, item) => {
        if (!k) return;
        const prev = map.get(k);
        if (!prev || item.ver >= prev.ver) map.set(k, item);
      };
      pawnKindDefs.forEach(pk => {
        if (pk.nameAttr) putPk(pkByKey, pk.nameAttr, pk);
        if (pk.defName) {
          putPk(pkByKey, pk.defName, pk);
          if (!pk.isAbstract) putPk(pkConcrete, pk.defName, pk);
        }
      });
      const pkRaceOf = (pk) => {
        let cur = pk;
        const seen = new Set();
        for (let d = 0; d < 12 && cur && !seen.has(cur); d++) {
          seen.add(cur);
          if (cur.race) return String(cur.race).trim().toLowerCase();
          cur = cur.parentName ? pkByKey.get(String(cur.parentName).trim()) : null;
        }
        return '';
      };
      pkConcrete.forEach(pk => {
        const r = pkRaceOf(pk);
        if (!r || !aliasLowSet.has(r)) return;
        if (pk.defName) raceKindDefs.add(pk.defName.toLowerCase());
        if (pk.label) raceKindLabels.add(String(pk.label).trim().toLowerCase());
      });
    }
    const raceCore = (ownRaceLow.split('_').filter(Boolean).pop() || ownRaceLow);

    concreteHediffs.forEach(info => {
      let eff = info;
      let guard = 0;
      // 外观开关常常定义在 Abstract 父级（Axolotl_LotlQiChangeStyleHediffBase），子级只写 defName；
      // 所以沿 ParentName 继承父级的 becomeVisible/everCurableByItem/duplicationAllowed 等标记。
      while (eff && eff.parent && hdByKey.has(eff.parent) && guard++ < 8) {
        const par = hdByKey.get(eff.parent);
        eff = {
          defName: eff.defName, name: eff.name, label: eff.label || par.label,
          parent: par.parent || eff.parent,
          hidden: eff.hidden || par.hidden,
          notCurable: eff.notCurable || par.notCurable,
          notDup: eff.notDup || par.notDup,
          isBadFalse: eff.isBadFalse || par.isBadFalse,
          noScen: eff.noScen || par.noScen,
          hasDisappear: eff.hasDisappear || par.hasDisappear,
          isImplant: eff.isImplant || par.isImplant,
        };
      }
      const dn = info.defName;
      if (!dn) return;
      const dnLow = dn.toLowerCase();
      const labLow = String(eff.label || '').trim().toLowerCase();
      if (eff.label && !labels.get(dn)) labels.set(dn, eff.label);

      // 规则 0：隐藏外观开关 HediffDef（becomeVisible=false + everCurableByItem=false + duplicationAllowed=false）
      if (eff.hidden && eff.notCurable && eff.notDup) {
        const suffix = dn.split('_').filter(Boolean).pop() || dn;
        const label = eff.label || info.commentLabel || upperFirst(suffix.replace(/([a-z])([A-Z])/g, '$1 $2'));
        const group = info.parent || eff.parent || 'appearance';
        if (!appearances.has(dn)) appearances.set(dn, { label, group, priority: 1000 + appearances.size });
        if (refs.indexOf(dn) < 0) refs.push(dn);
        return;
      }

      // 规则 1：永久非负面种族形态 HediffDef（如 Royal Vivi 的 VV_RoyalVivi；排除手术植入物）
      const isPermForm = eff.isBadFalse && eff.notCurable && !eff.hasDisappear && !eff.isImplant;
      const matchesKind = raceKindDefs.has(dnLow) || (!!labLow && raceKindLabels.has(labLow));
      const matchesSingleXml = pawnKindDefs.length === 0 && eff.noScen && raceCore.length >= 3
        && (dnLow.endsWith(raceCore) || (!!labLow && labLow.endsWith(raceCore)));
      if (isPermForm && (matchesKind || matchesSingleXml)) {
        if (refs.indexOf(dn) < 0) refs.push(dn);
      }
    });
  }

  // 方案 1：仅在「同 BodyDef / 已映射的多个子型号（如机械体 WalkerA/B）存在继承链外观分叉」时自动识别，
  // 绝不把普通类人种族自己的多个表情/方向 HeadTypeDef（如 MiliraHead0~5）误导成异种。
  const subtypeGroups = [];
  if (canvas && thingDefs.length) {
    // 同一 defName / Name 在 1.5 和 1.6 目录里各有一份时，保留高版本那条
    const byKey = new Map();
    const concreteByDef = new Map();
    const putBetter = (map, k, item) => {
      if (!k) return;
      const prev = map.get(k);
      if (!prev || item.ver >= prev.ver) map.set(k, item);
    };
    thingDefs.forEach(t => {
      if (t.nameAttr) putBetter(byKey, t.nameAttr, t);
      if (t.defName) {
        putBetter(byKey, t.defName, t);
        if (!t.isAbstract) putBetter(concreteByDef, t.defName, t);
      }
    });
    const chainOf = (t) => {
      const out = [];
      let cur = t;
      const seen = new Set();
      for (let d = 0; d < 12 && cur && !seen.has(cur); d++) {
        seen.add(cur);
        out.push(cur);
        cur = cur.parentName ? byKey.get(cur.parentName) : null;
      }
      return out;
    };
    const bodyOf = (t) => {
      const ch = chainOf(t);
      for (const n of ch) if (n.body) return n.body;
      return '';
    };
    const ownRace = String((canvas.race && (canvas.race.defName || canvas.race.name)) || canvas.doll || '').trim();
    const ownBody = String((canvas.race && canvas.race.bodyDef) || '').trim();
    const aliasSet = new Set(Array.isArray(canvas.raceAliases) ? canvas.raceAliases.filter(Boolean) : []);
    const siblings = [...concreteByDef.values()].filter(t => {
      if (!t.defName || t.defName === ownRace) return false;
      if (aliasSet.has(t.defName)) return true;
      if (ownBody && !/^human$/i.test(ownBody) && bodyOf(t) === ownBody) return true;
      return false;
    });
    if (siblings.length >= 2) {
      const chains = siblings.map(t => ({ t, ch: chainOf(t) }));
      // 找出所有子型号共同的最近祖先（如 Milira_BaseMilian），分叉点在其下方
      const ancCounts = new Map();
      chains.forEach(({ ch }) => {
        const seenK = new Set();
        ch.slice(1).forEach(n => {
          const k = n.nameAttr || n.defName;
          if (k && !seenK.has(k)) { seenK.add(k); ancCounts.set(k, (ancCounts.get(k) || 0) + 1); }
        });
      });
      const commonKeys = new Set([...ancCounts.entries()].filter(([, cnt]) => cnt === chains.length).map(([k]) => k));
      const groups = new Map(); // forkKey -> { key, node, races: [], hints: [] }
      chains.forEach(({ t, ch }) => {
        // 取位于共同祖先下方、带有独立外观线索（发路径/贴图）的最高抽象祖先；没有线索则取共同祖先的直接子基类
        const below = [];
        for (let i = 1; i < ch.length; i++) {
          const k = ch[i].nameAttr || ch[i].defName;
          if (commonKeys.has(k)) break;
          below.push(ch[i]);
        }
        let fork = null;
        for (let i = below.length - 1; i >= 0; i--) {
          if (below[i].hints && below[i].hints.length) { fork = below[i]; break; }
        }
        if (!fork && below.length) fork = below[below.length - 1];
        if (!fork) return;
        const fk = fork.nameAttr || fork.defName;
        if (!groups.has(fk)) groups.set(fk, { key: fk, node: fork, races: [], hints: (fork.hints || []).slice() });
        const g = groups.get(fk);
        if (g.races.indexOf(t.defName) < 0) g.races.push(t.defName);
      });
      if (groups.size >= 2) {
        // 若主种族自身声明了多个 headTypes（如 MilianHeadN1 / MilianHeadN2），按差异尾标与分叉组的贴图线索做 1 对 1 关联
        const ownNode = ownRace ? concreteByDef.get(ownRace) : null;
        const ownHeads = ownNode ? [...new Set(ownNode.headTypes || [])] : [];
        const groupList = [...groups.values()];
        const headMatch = new Map(); // forkKey -> headTypeDefName
        if (ownHeads.length >= 2) {
          let pref = ownHeads[0];
          for (let i = 1; i < ownHeads.length; i++) {
            while (pref && !ownHeads[i].startsWith(pref)) pref = pref.slice(0, -1);
          }
          // 公共前缀不能把 "N1 / N2"、"V1 / V2" 这类字母+数字编号从中间切开（否则余下只有 "1"/"2"）
          if (pref && ownHeads.every(ht => /^\d/.test(ht.slice(pref.length)))) {
            pref = pref.replace(/([a-z_])[A-Z][a-z]{0,3}$/, '$1');
          }
          const tokens = ownHeads.map(ht => ({ ht, tok: ht.slice(pref.length).replace(/^[_-]+/, '') })).filter(x => x.tok.length >= 2);
          const tokInHints = (hints, tok) => {
            const escTok = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const re = new RegExp('(^|[^a-z0-9]|hair|head|body|type|class|model)' + escTok + '($|[^a-z0-9])', 'i');
            return (hints || []).some(h => re.test(String(h || '')));
          };
          tokens.forEach(({ ht, tok }) => {
            const hits = groupList.filter(g => tokInHints(g.hints, tok));
            if (hits.length === 1 && !headMatch.has(hits[0].key)) headMatch.set(hits[0].key, ht);
          });
        }
        groupList.forEach(g => {
          g.races.sort();
          const ht = headMatch.get(g.key) || '';
          const label = ht || g.key.replace(/^.*?_?Base/i, '').replace(/_/g, ' ').trim() || g.key;
          subtypeGroups.push({ label, headType: ht, races: g.races, groupKey: g.key });
        });
      }
    }
  }
  // 隐藏转化基因（如鬼龙身 NY_gene_SmeltedLoongGhoul）：不属于任何 XenotypeDef、不可随机生成、且自带外观渲染节点/强制体头型
  const hiddenGenes = new Map(); // defName -> { label, priority }
  if (geneRawList.length) {
    const xenoGeneSet = new Set();
    xenos.forEach(info => {
      ((info && info.genes) || []).forEach(g => { const s = String(g || '').trim().toLowerCase(); if (s) xenoGeneSet.add(s); });
    });
    const gdByKey = new Map();
    const concreteGenes = new Map();
    const putGd = (map, k, item) => {
      if (!k) return;
      const prev = map.get(k);
      if (!prev || item.ver >= prev.ver) map.set(k, item);
    };
    geneRawList.forEach(info => {
      if (info.defName) {
        putGd(gdByKey, info.defName, info);
        if (!info.isAbstract) putGd(concreteGenes, info.defName, info);
      }
      if (info.name) putGd(gdByKey, info.name, info);
    });
    concreteGenes.forEach(info => {
      let eff = info;
      let guard = 0;
      while (eff && eff.parent && gdByKey.has(eff.parent) && guard++ < 8) {
        const par = gdByKey.get(eff.parent);
        eff = {
          defName: eff.defName, name: eff.name, label: eff.label || par.label,
          parent: par.parent || '',
          canGenFalse: eff.canGenFalse || par.canGenFalse,
          passFalse: eff.passFalse || par.passFalse,
          zeroWeight: eff.zeroWeight || par.zeroWeight,
          hasVisual: eff.hasVisual || par.hasVisual,
        };
      }
      const dn = info.defName;
      if (!dn || xenoGeneSet.has(dn.toLowerCase())) return;
      const isHiddenTransform = eff.canGenFalse || (eff.passFalse && eff.zeroWeight);
      if (isHiddenTransform && eff.hasVisual && !hiddenGenes.has(dn)) {
        hiddenGenes.set(dn, { label: eff.label || dn, priority: 10 });
      }
    });
  }
  return { refs, labels, xenos, appearances, subtypeGroups, hiddenGenes };
}

/* 外观 Hediff 自动猜图：只在该异种名称/defName 后缀唯一匹配到一张模组贴图时自动挂到身体部位，
   不唯一就留空，交给用户手动调整。 */
async function autoGuessAppearanceTextures(c, files, variants) {
  if (!c || !LOCAL_HTTP) return 0;
  const list = (variants || []).filter(v => v && v.appearance);
  if (!list.length) return 0;
  const raceDir = variantTextureFolder(c);
  const imgs = [];
  (files || []).forEach(f => {
    const fp = String((f && (f.webkitRelativePath || f.__relPath || f.name)) || '').replace(/\\/g, '/');
    if (!/Textures\/.*\.(png|webp)$/i.test(fp)) return;
    imgs.push({ file: f, path: fp, name: String(f.name || fp.split('/').pop() || '') });
  });
  if (!imgs.length) return 0;
  const bodyPart = (c.parts || []).find(p => p && !p.glowLayer && !p.raceOff && /body|torso|躯干|身体/i.test(String(p.name || '') + ' ' + String(p.nameEn || '') + ' ' + String(p.id || '')))
    || (c.parts || []).find(p => p && !p.glowLayer && !p.raceOff && p.kind === 'body');
  if (!bodyPart) return 0;
  let n = 0;
  for (const v of list) {
    const suffix = String(v.hediff || '').split('_').filter(Boolean).pop() || '';
    const keys = [suffix, v.label].map(x => String(x || '').toLowerCase()).filter(Boolean);
    const cands = imgs.filter(im => keys.some(k => k && (im.path.toLowerCase().includes(k) || im.name.toLowerCase().includes(k))));
    if (cands.length !== 1) continue;
    const im = cands[0];
    const fname = String(im.name || 'texture').replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').replace(/\.(png|webp)$/i, '');
    const key = 'Custom/' + raceDir + '/' + variantNameFolder(v) + '/' + fname;
    let data = '';
    try { data = await fileToDataURL(im.file); } catch (e) { continue; }
    if (!data) continue;
    try {
      const ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data);
      if (!ok) continue;
      let w = 64, h = 64;
      try {
        await new Promise(res => { const image = new Image(); image.onload = () => { w = image.naturalWidth || 64; h = image.naturalHeight || 64; res(); }; image.onerror = res; image.src = data; });
      } catch (e) { }
      EXT.set(key, { url: data, w, h });
      if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
      if (!S.customAssets) S.customAssets = [];
      if (!S.customAssets.some(a => a && a.p === key)) {
        S.customAssets.push({ p: key, n: fname, w, h, cat: customCatFor(c), data });
      }
      v.parts = v.parts || {};
      v.parts[bodyPart.uid] = { img: key, auto: true, note: '自动猜图' };
      n++;
    } catch (e) { }
  }
  return n;
}

export async function importVariantFolder(files, opts) {
  const c = activeCanvas();
  if (!c) { toast('先选一张画布再导入异种', true); return 0; }
  const src = await collectVariantSources(files, c);
  const uniq = [...new Set(src.refs)];
  const xenos = [...src.xenos.entries()];
  const subGroups = Array.isArray(src.subtypeGroups) ? src.subtypeGroups : [];
  const hiddenGenes = src.hiddenGenes ? [...src.hiddenGenes.entries()] : [];
  if (!uniq.length && !xenos.length && !subGroups.length && !hiddenGenes.length) {
    toast(opts && opts.xml
      ? '没有识别到异种：选中的 XML 里没有 XenotypeDef、隐藏转化基因、子型号分叉、形态/外观 Hediff 或 body 的 Hediff 引用'
      : '没有识别到异种：这个模组里没有 XenotypeDef、隐藏转化基因、子型号分叉、形态/外观 Hediff 或 body 的 Hediff 引用', true);
    return 0;
  }
  if (!Array.isArray(c.colorVariants)) c.colorVariants = [];
  c.colorVariants = c.colorVariants.filter(Boolean);
  const normKey = (s) => String(s || '').trim().toLowerCase();
  const haveHediff = new Set(c.colorVariants.map(v => normKey(v && v.hediff)).filter(Boolean));
  const haveXeno = new Set(c.colorVariants.map(v => normKey(v && v.xenotype)).filter(Boolean));
  const haveHead = new Set(c.colorVariants.map(v => normKey(v && v.headType)).filter(Boolean));
  const raceSig = (arr) => (Array.isArray(arr) ? arr.map(normKey).filter(Boolean).slice().sort().join('|') : '');
  const haveRaceSig = new Set(c.colorVariants.map(v => raceSig(v && v.races)).filter(Boolean));
  const haveGeneSig = new Set(c.colorVariants.map(v => raceSig(v && v.genes)).filter(Boolean));
  const stamp = Date.now().toString(36);
  const added = [];
  let skipped = 0;
  const push = (rec) => {
    rec.id = 'v' + stamp + added.length;
    rec.parts = {};
    added.push(rec);
  };
  const appearances = src.appearances || new Map();
  let subAdded = 0;
  subGroups.forEach(sg => {
    if (!sg || !sg.races || !sg.races.length) return;
    const hKey = normKey(sg.headType);
    const sig = raceSig(sg.races);
    if ((hKey && haveHead.has(hKey)) || (sig && haveRaceSig.has(sig))) { skipped++; return; }
    push({
      label: sg.label || sg.headType || sg.groupKey || '子型号',
      hediff: '',
      xenotype: '',
      headType: sg.headType || '',
      races: sg.races.slice(),
      priority: 10,
    });
    if (hKey) haveHead.add(hKey);
    if (sig) haveRaceSig.add(sig);
    subAdded++;
  });
  uniq.forEach(h => {
    const k = normKey(h);
    if (!k) return;
    if (haveHediff.has(k)) { skipped++; return; }
    const info = appearances.get(h) || null;
    let label = (info && info.label) || src.labels.get(h) || h.replace(/_Hediff$/i, '').replace(/_/g, ' ');
    label = upperFirst(String(label).replace(/^mincho\s*/i, '').replace(/\s*Hediff\s*$/i, '').trim() || h);
    push({
      label, hediff: h, xenotype: '',
      group: (info && info.group) || '',
      priority: info ? (Number(info.priority) || 0) : 0,
      appearance: !!info,
    });
    haveHediff.add(k);
  });
  xenos.forEach(([dn, info]) => {
    const k = normKey(dn);
    if (!k) return;
    if (haveXeno.has(k)) { skipped++; return; }
    const lb = (info && info.label) || String(info || '');
    const xg = (info && Array.isArray(info.genes)) ? info.genes.slice() : [];
    const label = upperFirst(String(lb || dn).trim() || dn);
    push({ label, hediff: '', xenotype: dn, xenoGenes: xg });
    haveXeno.add(k);
  });
  let hiddenGeneAdded = 0;
  hiddenGenes.forEach(([dn, info]) => {
    const k = normKey(dn);
    if (!k) return;
    if (haveGeneSig.has(k)) { skipped++; return; }
    const label = upperFirst(String((info && info.label) || dn).trim() || dn);
    push({
      label,
      hediff: '',
      xenotype: '',
      genes: [dn],
      priority: (info && Number(info.priority)) || 10,
    });
    haveGeneSig.add(k);
    hiddenGeneAdded++;
  });
  added.forEach(v => c.colorVariants.push(v));
  if (!S.ui.variantSel) S.ui.variantSel = {};
  if (added.length) S.ui.variantSel[c.id] = added[0].id;
  // 外观 Hediff 自动猜图（仅对本次新增的异种）；不唯一就留空，之后手动调整
  let autoTex = 0;
  if (added.length) {
    try { autoTex = await autoGuessAppearanceTextures(c, files, added); } catch (e) { }
  }
  // 同一轮里自动补缺生成基因外观（已有基因异种直接跳过，不覆盖）
  let geneAdded = 0;
  let geneSkipped = 0;
  try {
    const geneRes = await buildGeneLooks(files, { autoParts: true, quiet: true });
    if (geneRes) {
      geneAdded = Number(geneRes.variants) || 0;
      geneSkipped = Number(geneRes.skipped) || 0;
    }
  } catch (e) { }
  if (added.length) {
    if (!(c.colorVariants || []).some(v => v && v.id === S.ui.variantSel[c.id])) S.ui.variantSel[c.id] = added[0].id;
  }
  renderAll();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
  const totalSkipped = skipped + geneSkipped;
  const bits = [];
  if (subAdded) bits.push(`${subAdded} 个型号/头型异种`);
  if (added.length - subAdded - hiddenGeneAdded > 0) bits.push(`${added.length - subAdded - hiddenGeneAdded} 个外观/Xenotype 异种`);
  if (hiddenGeneAdded) bits.push(`${hiddenGeneAdded} 个隐藏转化基因异种`);
  if (geneAdded) bits.push(`${geneAdded} 个基因异种`);
  if (autoTex) bits.push(`${autoTex} 个自动贴图`);
  if (bits.length) {
    toast('已自动导入：' + bits.join('，') + (totalSkipped ? `（跳过已有 ${totalSkipped} 个）` : ''));
  } else if (totalSkipped) {
    toast(`识别到的 ${totalSkipped} 个异种均已存在，已全部跳过（未覆盖原有内容）`);
  } else {
    toast('没有新增内容');
  }
  return added.length + geneAdded;
}

export function modalVariantImport() {
  openModal(`<div style="width:min(560px,92vw)">
    <div class="modal__head"><span class="idx">VARIANT</span><h3>导入异种</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 10px">选一种来源。会自动识别 <b>XenotypeDef</b>、带外观渲染的<b>隐藏转化基因</b>、同身体<b>子型号分叉</b>、HAR <b>&lt;body&gt;</b> 里的 <b>Hediff</b> 引用，以及隐藏的<b>外观 Hediff</b>；已有异种直接跳过，仅补缺新增。</p>
      <div class="cards" style="grid-template-columns:1fr">
        <button class="card" data-act="variant-import-mod">
          <span class="ico">${icon('folder')}</span><b>导入模组（自动补缺）</b>
          <p>扫描外观 Hediff / Xenotype / 隐藏转化基因 / 子型号分叉 / HAR Hediff 并补全缺失的基因外观；原本已有的异种直接跳过不覆盖，仅补缺新增。</p>
        </button>
      </div>
    </div>
    <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button></div></div>`);
}

function variantAddModal() {
  const c = activeCanvas(); if (!c) return;
  openModal(`<div style="width:min(460px,92vw)">
    <div class="modal__head"><span class="idx">VARIANT</span><h3>新建颜色异种</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <div class="field"><label>名称</label><div class="ctl"><input class="inp" id="vName" placeholder="BluePolarBear"></div></div>
      <div class="field"><label>Hediff</label><div class="ctl"><input class="inp" id="vHediff" placeholder="Mincho_BluePolarBear_Hediff"></div></div>
      <p class="mini-note" id="vErr" style="color:#e2483c;margin:4px 0 0"></p>
    </div>
    <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button>
      <button class="btn btn--primary" data-act="variant-do">创建</button></div></div>`);
}

function variantAddDo() {
  const c = activeCanvas(); if (!c) return;
  const name = (document.getElementById('vName') || {}).value || '';
  const hediff = (document.getElementById('vHediff') || {}).value || '';
  if (!name.trim()) { const e = document.getElementById('vErr'); if (e) e.textContent = '名称不能为空'; return; }
  if (!Array.isArray(c.colorVariants)) c.colorVariants = [];
  const v = { id: 'v' + Date.now().toString(36), label: name.trim(), hediff: hediff.trim(), parts: {} };
  c.colorVariants.push(v);
  S.ui.variantSel[c.id] = v.id;
  closeModal();
  renderAll();
  persist();
  try { saveAllCanvasFiles(true); } catch (e) { }
}

export function variantTextureFolder(c) {
  const raw = (c && c.race && (c.race.label || c.race.defName)) || (c && c.title) || '未分类';
  return String(raw).replace(/^mod\s*·\s*/i, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').replace(/^_+|_+$/g, '') || '未分类';
}

export function variantNameFolder(v) {
  if (!v) return 'Variant';
  // 1) 优先用实际图片所在文件夹（磁盘上已经是英文，和补丁路径一致）
  try {
    const parts = v.parts || {};
    for (const uid of Object.keys(parts)) {
      const img = parts[uid] && parts[uid].img;
      if (!img || !/^Custom\//.test(String(img))) continue;
      const m = /^Custom\/[^/]+\/([^/]+)\//.exec(String(img));
      if (m && m[1]) return m[1];
    }
  } catch (e) { }
  // 2) Hediff 后缀（..._Thunder）
  const hm = /_([A-Za-z0-9]+)$/.exec(String(v.hediff || ''));
  if (hm && hm[1]) return hm[1];
  // 3) label / defName
  const raw = (v.defName || v.label || v.hediff) || 'Variant';
  return String(raw).replace(/[^\w\u4e00-\u9fa5-]+/g, '_').replace(/^_+|_+$/g, '') || 'Variant';
}

/* t20：异种灰图的唯一 key 规则。
   必须与 saveVariantTexture（:10916-10928）实际落盘的表达式逐字一致，否则「重新生成」写出的
   文件和「保存异种贴图」写出的文件对不上，导出又会引用到不存在的那张。 */
function variantPartSlug(c, uid) {
  const p = (c && c.parts || []).find(x => x.uid === uid);
  if (p) return String((p.id || p.name) || 'Part').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  // t55-B3：异种专属部位不在 c.parts，由调用方（variantGrayKey）用记录里的 defName 覆盖；这里兜底
  return 'Part';
}

// t55-B3：异种记录的 uid 列表 = 覆盖 v.parts + 专属 v.extraParts（去重）
function variantAllUids(v) {
  if (!v) return [];
  return Array.from(new Set(Object.keys(v.parts || {}).concat(Object.keys(v.extraParts || {}))));
}

function variantRecOf(v, uid) {
  const rec = variantPartRec(v, uid);
  if (rec) return rec;
  return variantExtraRec(v, uid);
}

/* t58：专属部位在游戏里对应哪个部位 —— 取记录上的 defName（旧记录回退 name） */
export function variantExtraDefName(rec) {
  return String((rec && (rec.defName || rec.name)) || '').trim();
}

export function variantGrayKey(c, v, uid) {
  const vname = variantNameFolder(v);
  const rec = variantRecOf(v, uid) || {};
  const isExtra = !!(v && variantIsExtraUid(v, uid));
  // t58：专属部位的部位名用记录里的 defName（同导出），没有就退回 slug
  const extraName = isExtra ? variantExtraDefName(rec) : '';
  const slug = /^[A-Za-z0-9_]+$/.test(extraName) ? extraName : variantPartSlug(c, uid);
  let base = String(rec.img || '').split('/').pop().replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  // t27：保存侧 saveVariantTexture 的 fname 恒为「部位名_素材名」（写完 img basename 就等于 fname），
  // 因此灰图名按「缺则补、有则不动」补一次部位前缀：22 条已带前缀的记录保持原样，
  // 18 条早期直传（basename 只有素材名）补上部位前缀，才能与保存侧逐字一致，
  // 同时仍然不会出现 部位名_部位名_… 的双前缀。
  if (!base) base = slug;                                  // img 缺失时用部位名兜底，保证 key 非空
  else if (base.indexOf(slug + '_') !== 0) base = slug + '_' + base;
  return 'Custom/NHTCD_Gray/' + customCatFor(c) + '/' + vname + '/' + base + '_Gray';
}

/* t20：按 r.img（异种的实际贴图）重新生成灰图，写到 variantGrayKey 并回写 r.gray。
   force=true 时无视磁盘已有文件重写（「重新生成灰度图」按钮用）。
   同一个 r.img 只解码一次，多个部位/异种共用结果。 */
export async function regenVariantGrays(c, opts) {
  const force = !!(opts && opts.force);
  if (!c || !Array.isArray(c.colorVariants)) return 0;
  let n = 0;
  const byUid = new Map((c.parts || []).map(p => [p.uid, p]));
  const memo = new Map();                       // src -> {data,w,h} | null
  for (const v of c.colorVariants) {
    if (!v) continue;
    // t55-B3：专属部位（extraParts）也要生成灰图，否则「重新生成灰度图」后它们仍是彩色
    for (const uid of variantAllUids(v)) {
      let r = variantRecOf(v, uid);
      if (!r) continue;
      if (typeof r === 'string') { r = { img: r }; variantSetRec(v, uid, r, variantIsExtraUid(v, uid)); }
      if (!r.img) continue;                     // 没有贴图就不凭空造
      const p = byUid.get(uid);
      if (p && p.raceOff) continue;             // 与导出/渲染一致：关闭颜色的部位不需要灰图
      const src = String(r.img);
      if (!/^Custom\//.test(src)) continue;     // 只处理已经落进模组 Textures 的异种贴图
      const reused = !!(r.texRef && r.texRef.img && src === String(r.texRef.img) && r.texRef.gray);
      const key = reused ? String(r.texRef.gray) : variantGrayKey(c, v, uid);
      if (!force && (r.gray === key || reused) && (texOnDisk(key) || await textureLooksValid(key))) {
        r.gray = key;
        continue;
      }
      let g;
      if (memo.has(src)) g = memo.get(src);
      else { g = await grayPngDataURL(src); memo.set(src, g); }
      if (!g || !g.data) continue;
      const ok = await saveBakedTexture(key, g.data, g.w | 0, g.h | 0);   // 同步 EXT/DISK_TEX_KEYS/TEX_ON_DISK
      if (!ok) continue;
      r.gray = key;                             // 写成功才改，失败保留旧值
      n++;
    }
  }
  return n;
}

/* 导出侧守卫：知道磁盘索引的时候，只有确实存在的 Custom/ 灰图才写进 <grayPath>，
   避免导出指向「被重新生成删掉 / 迁移命名对不上」的悬空文件。 */
export function grayKeyUsable(k) {
  if (!k) return false;
  if (!/^Custom\//.test(String(k))) return true;       // 非本模组贴图（原版/别的 mod）不判断
  if (!RT.TEX_INDEX_LOADED || !TEX_ON_DISK.size) return true;   // 索引没加载成功时保持旧行为
  return texOnDisk(k);
}

export async function migrateVariantGrays(c) {
  if (!c || !Array.isArray(c.colorVariants) || (!LOCAL_HTTP && !RT.HOST)) return 0;
  let n = 0;
  const byUid = new Map((c.parts || []).map(p => [p.uid, p]));
  for (const v of c.colorVariants) {
    if (!v) continue;
    // t55-B3：迁移同样覆盖专属部位
    for (const uid of variantAllUids(v)) {
      const rec0 = variantRecOf(v, uid);
      if (!rec0) continue;
      let r = rec0;
      if (typeof rec0 === 'string') { r = { img: rec0 }; variantSetRec(v, uid, r, variantIsExtraUid(v, uid)); }   // 老项目里裸字符串形态
      if (!r.img) continue;                       // 没有异种贴图就不凭空造灰图
      const p = byUid.get(uid);
      if (p && p.raceOff) continue;               // 与渲染/导出保持同一口径
      const src = String(r.img);
      if (!/^Custom\//.test(src)) continue;
      const reused = !!(r.texRef && r.texRef.img && src === String(r.texRef.img) && r.texRef.gray);
      const key = reused ? String(r.texRef.gray) : variantGrayKey(c, v, uid);      // t20：沿用复制源灰图路径，未改贴图时不重复落盘
      if (await textureLooksValid(key)) {         // 已在磁盘上：只补索引，重复调用不重写（幂等）
        if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(key);
        try { TEX_ON_DISK.add(key); } catch (e) { }
        if (r.gray !== key) { r.gray = key; n++; }
        continue;
      }
      // 旧版迁移的 <部位>_Gray / 共享 Variant_Gray 命名语义错误（丢图片基名、多部位共用一张）：
      // 不再产生也不沿用，按 r.img 重新生成这个部位自己的灰图。
      const g = await grayPngDataURL(src);
      if (g && g.data) {
        const ok = await saveBakedTexture(key, g.data, g.w | 0, g.h | 0);
        if (ok) { r.gray = key; n++; continue; }
      }
      // 生成失败：保留原 r.gray（可能仍是旧 key），交由导出侧 grayKeyUsable 拦掉悬空路径
    }
  }
  return n;
}

export async function migrateAllVariantGrays() {
  let n = 0;
  for (const c of (S.canvases || [])) {
    try { n += await migrateVariantGrays(c); } catch (e) { }
  }
  return n;
}

/* 旧版发光层图片在共享 Custom/<race>/Glow/ 下：迁移到每个异种自己的文件夹 */
export function migrateGlowVariantPathsSync(c) {
  if (!c || !Array.isArray(c.colorVariants)) return 0;
  const raceDir = variantTextureFolder(c);
  let n = 0;
  for (const v of c.colorVariants) {
    if (!v || !v.gen || !v.parts) continue;
    const folder = variantNameFolder(v);
    for (const uid of Object.keys(v.parts)) {
      const r = v.parts[uid];
      if (!r || !r.img) continue;
      const m = /^Custom\/[^/]+\/Glow\/(left|right)_antennae_([A-Za-z0-9_-]+)$/.exec(String(r.img));
      if (!m) continue;
      r.img = 'Custom/' + raceDir + '/' + folder + '/' + m[1] + '_antennae_Glow';
      n++;
    }
  }
  return n;
}

export async function migrateVariantPaths(c) {
  if (!c || !Array.isArray(c.colorVariants) || (!LOCAL_HTTP && !RT.HOST)) return 0;
  const raceDir = variantTextureFolder(c);
  const byUid = new Map((c.parts || []).map(p => [p.uid, p]));
  let n = 0;
  for (const v of c.colorVariants) {
    if (!v) continue;
    const folder = variantNameFolder(v);
    const prefix = 'Custom/' + raceDir + '/' + folder + '/';
    for (const uid of variantAllUids(v)) {
      const rec0 = variantRecOf(v, uid);
      if (!rec0) continue;
      let r = rec0;
      const isExtra = variantIsExtraUid(v, uid);
      if (typeof rec0 === 'string') {
        r = { img: rec0 };
        variantSetRec(v, uid, r, isExtra);
      }
      if (!r.img) continue;
      const src = String(r.img);
      if (!/^Custom\//i.test(src)) continue;
      // 图片已经在磁盘上时先把索引补上，否则检查会一直报“不在磁盘”
      if (await textureLooksValid(src)) {
        if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(src);
        try { TEX_ON_DISK.add(src); } catch (e) { }
      }
      // 从源画布复制 / 注入而来且未手动改贴图：沿用源路径，绝不搬运复制新 PNG
      if (r.texRef && r.texRef.img && src === String(r.texRef.img)) continue;
      if (src.indexOf(prefix) === 0) continue;
      const p = byUid.get(uid);
      const extraName = isExtra ? variantExtraDefName(r) : '';
      const pname = (p && (p.id || p.name))
        ? String(p.id || p.name).replace(/[^\w\u4e00-\u9fa5-]+/g, '_')
        : (/^[A-Za-z0-9_]+$/.test(extraName) ? extraName : 'Part');
      const bname = String(src.split('/').pop() || 'tex').replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
      const fname = bname.indexOf(pname + '_') === 0 ? bname : (pname + '_' + bname);
      const newKey = prefix + fname;
      try {
        let ready = await textureLooksValid(newKey);
        if (!ready) {
          const data = (await textureDataURL(src)) || (await cropDataOfKey(src));
          if (data) {
            const d = imgDim(src);
            const ok = await saveBakedTexture(newKey, data, d[0] || 64, d[1] || 64);
            if (ok || await textureLooksValid(newKey)) ready = true;
          }
        }
        if (ready) {
          if (RT.DISK_TEX_KEYS) RT.DISK_TEX_KEYS.add(newKey);
          try { TEX_ON_DISK.add(newKey); } catch (e) { }
          r.img = newKey;
          n++;
        }
      } catch (e) { }
    }
  }
  return n;
}

export async function saveVariantTexture(c, v, uid, src, autoCrop) {
  if (!c || !v || !src) return { img: src, gray: '' };
  const race = variantTextureFolder(c);
  const vname = variantNameFolder(v);
  const prefix = 'Custom/' + race + '/' + vname + '/';
  if (String(src).indexOf(prefix) === 0) {
    const old = variantPartRec(v, uid);
    return { img: src, gray: (old && old.gray) || '' };
  }
  let data = '';
  let cw = 0, chh = 0;
  if (autoCrop) {
    try {
      const cr = await cropAssetKey(src);
      if (cr && cr.data) { data = cr.data; cw = cr.w | 0; chh = cr.h | 0; }
    } catch (e) { }
  }
  try {
    const idx = artLoadIndex();
    if (!data && idx[src] && idx[src].d) data = idx[src].d;
  } catch (e) { }
  if (!data) {
    try {
      const u = imgURL(src);
      if (u) {
        const r = await fetch(u);
        const b = await r.blob();
        data = await fileToDataURL(b);
      }
    } catch (e) { }
  }
  if (!data) return { img: src, gray: '' };
  const part = (c.parts || []).find(p => p.uid === uid);
  const pname = String((part && (part.id || part.name)) || 'Part').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  const base = String(src).split('/').pop().replace(/\.[^.]+$/, '');
  const fname = pname + '_' + base.replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  const key = prefix + fname;
  try {
    const ok = await apiSave('to=texture&key=' + encodeURIComponent(key), data);
    if (!ok) { toast('异种贴图保存失败：写入 Textures/Custom 失败', true); return { img: src, gray: '' }; }
    const dim = imgDim(src);
    const ow = cw || dim[0] || 64, oh = chh || dim[1] || 64;
    EXT.set(key, { url: data, w: ow, h: oh });
    try { const idx2 = artLoadIndex(); idx2[key] = { d: data, w: ow, h: oh, n: fname, cat: 'asset', group: '模组 · ' + race + ' · ' + vname, modKey: (c.race && c.race.defName) || race }; artSaveIndex(); } catch (e) { }

    // 同规则再保存一张灰度：同种族 / 同异种文件夹 / 文件名 + _Gray
    let grayKey = '';
    try {
      const g = await grayPngDataURL(key);
      if (g && g.data) {
        grayKey = 'Custom/NHTCD_Gray/' + customCatFor(c) + '/' + vname + '/' + fname + '_Gray';
        const gok = await apiSave('to=texture&key=' + encodeURIComponent(grayKey), g.data);
        if (gok) {
          EXT.set(grayKey, { url: g.data, w: g.w | 0, h: g.h | 0 });
          try { const idx3 = artLoadIndex(); idx3[grayKey] = { d: g.data, w: g.w | 0, h: g.h | 0, n: fname + '_Gray', cat: 'asset', group: '模组 · ' + race + ' · ' + vname, modKey: (c.race && c.race.defName) || race }; artSaveIndex(); } catch (e) { }
        } else grayKey = '';
      }
    } catch (e) { grayKey = ''; }

    if (RT.DISK_TEX_KEYS) {
      RT.DISK_TEX_KEYS.add(key);
      if (grayKey) RT.DISK_TEX_KEYS.add(grayKey);
    }
    try { scheduleHarBadgeRefresh(); } catch (e) { }
    toast('异种贴图已保存：' + key + (grayKey ? '（含灰度）' : ''));
    return { img: key, gray: grayKey };
  } catch (e) {
    toast('异种贴图保存失败：' + e.message, true);
    return { img: src, gray: '' };
  }
}
