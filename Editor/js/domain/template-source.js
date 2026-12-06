/* ==========================================================================
   domain/template-source.js
   ========================================================================== */

import { persist, pushHistory } from '../core/history.js';
import { RT, S, uid } from '../core/state.js';
import { esc, icon, round } from '../core/utils.js';
import { HUMAN_SLOTS, migrateRaceBids, nhtSlotMap } from './body-map.js';
import { outlineTransformOf } from './canvas-scope.js';
import { groupOf, raceBodyPartSet } from './part-actions.js';
import { clearSkel2 } from './skeleton2.js';
import { RACE_PART_KEYWORDS, canonicalPartKeyFor, scoreBodyPartKeyword, sideOfPartText } from '../services/race-import.js';
import { nhtDefNames, uniqueNewId } from '../services/xml-export.js';
import { renderInspector } from '../ui/inspector.js';
import { openModal, toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

/* ==========================================================================
   来源画布系统 TEMPLATE SOURCE（体型 / 器官 / 骨骼分类设为来源 & 选择应用）
   - 任意画布可独立开启「体型 / 器官 / 骨骼」三个来源开关，并自定义来源名称；
   - 其他画布选择应用某个分类的来源画布时，只应用该分类的贴图和位置/缩放/旋转/层级/判定框参数，
     绝不改动目标画布的部位分配（bid）以及其他分类（体型/器官/骨骼/眼睛/RJW 等）；
   - 骨骼来源若包含目标画布尚无的额外骨骼（如第二套骨骼的头骨/锁骨/长骨/手脚骨/下颚），
     自动按目标画布的部位表解析槽位（左 ID < 右 ID）并补入骨骼组，未匹配到的标红关闭。
   ========================================================================== */
export const TPL_CATS = [
  { k: 'body',  label: '体型', en: 'BODY',  desc: '仅同步身体部件的贴图与位置/缩放/旋转/判定框参数，不改变部位分配及器官/骨骼' },
  { k: 'organ', label: '器官', en: 'ORGAN', desc: '仅同步器官部件的贴图与位置/缩放/旋转/判定框参数，不改变部位分配及体型/骨骼' },
  { k: 'bone',  label: '骨骼', en: 'BONE',  desc: '同步已有骨骼的贴图与位置参数，并按目标部位表自动匹配补齐来源中的额外骨骼（左编号 < 右编号）' },
];

const TPL_ZH_KEY_RULES = [
  [/头骨|颅骨/, 'skull'],
  [/锁骨/, 'clavicle'],
  [/肱骨/, 'humerus'],
  [/桡骨|尺骨/, 'radius'],
  [/股骨/, 'femur'],
  [/胫骨/, 'tibia'],
  [/骨盆/, 'pelvis'],
  [/脊柱/, 'spine'],
  [/胸腔|肋骨/, 'ribcage'],
  [/胸骨/, 'sternum'],
  [/下颚|下颌|下额/, 'jaw'],
  [/脚骨|脚|足/, 'foot'],
  [/手骨|手/, 'hand'],
  [/躯干/, 'torso'],
  [/头部|头/, 'head'],
  [/颈/, 'neck'],
  [/肩/, 'shoulder'],
  [/臂/, 'arm'],
  [/腿/, 'leg'],
  [/眼/, 'eye'],
  [/耳/, 'ear'],
  [/鼻/, 'nose'],
  [/大脑|脑/, 'brain'],
  [/心/, 'heart'],
  [/肺/, 'lung'],
  [/肾/, 'kidney'],
  [/肝/, 'liver'],
  [/胃/, 'stomach'],
];

const TPL_BONE_ANCHOR = {
  skull: 'head', jaw: 'head',
  clavicle: 'shoulder',
  humerus: 'arm',
  radius: 'hand', hand: 'hand',
  femur: 'leg',
  tibia: 'foot', foot: 'foot',
  pelvis: 'torso', spine: 'torso', ribcage: 'torso', sternum: 'torso',
};

const TPL_ORGAN_ANCHOR = {
  brain: 'head', nose: 'head',
  heart: 'torso', lung: 'torso', kidney: 'torso', liver: 'torso', stomach: 'torso',
};

export function ensureCanvasTplMeta(c) {
  if (!c) return;
  if (!c.tplSrc || typeof c.tplSrc !== 'object') c.tplSrc = {};
  ['body', 'organ', 'bone'].forEach(k => {
    const cur = c.tplSrc[k];
    if (!cur || typeof cur !== 'object') {
      c.tplSrc[k] = { on: (k === 'bone' && c.skel2Src === true), name: (k === 'bone' && c.skel2Src === true) ? String(c.title || '第二套骨骼') : '' };
    } else {
      c.tplSrc[k].on = !!cur.on;
      c.tplSrc[k].name = String(cur.name || '');
    }
  });
  if (!c.tplApplied || typeof c.tplApplied !== 'object') c.tplApplied = {};
  ['body', 'organ', 'bone'].forEach(k => {
    const v = c.tplApplied[k];
    if (!v || typeof v !== 'object' || !v.id) c.tplApplied[k] = null;
  });
}

export function tplSourceName(src, cat) {
  if (!src) return '';
  ensureCanvasTplMeta(src);
  const custom = String((src.tplSrc[cat] && src.tplSrc[cat].name) || '').trim();
  return custom || String(src.title || src.doll || src.id || '未命名来源');
}

function tplPartsOf(c, cat) {
  return ((c && c.parts) || []).filter(p => p && p.source !== 'rjw' && groupOf(p) === cat);
}

export function tplCandidatesFor(cat, excludeCanvas) {
  return (S.canvases || []).filter(cv => {
    if (!cv || cv === excludeCanvas) return false;
    ensureCanvasTplMeta(cv);
    return !!(cv.tplSrc[cat] && cv.tplSrc[cat].on);
  });
}

export function tplAppliedLabel(c, cat) {
  ensureCanvasTplMeta(c);
  const rec = c && c.tplApplied && c.tplApplied[cat];
  if (!rec || !rec.id) return '';
  const live = (S.canvases || []).find(x => x && x.id === rec.id);
  return live ? tplSourceName(live, cat) : (rec.name || rec.id);
}

/* 解析单个部位的解剖学键与左右（兼容中英文名、缩写 LClavicle/LHA/LFE、标准槽位、机械体/合成体 BodyDef） */
function tplPartAnatomy(canvas, p) {
  if (!p) return { key: '', side: 0 };
  const bid = Number(p.bid);
  const bps = (canvas && canvas.race && Array.isArray(canvas.race.bodyParts)) ? canvas.race.bodyParts : null;
  const bp = (bps && Number.isFinite(bid) && bid >= 0) ? bps.find(x => x && Number(x.i) === bid) : null;
  const hSlot = (!bp && Number.isFinite(bid) && bid >= 0 && bid < HUMAN_SLOTS.length) ? HUMAN_SLOTS[bid] : null;

  const enRaw = String(p.nameEn || '').trim();
  const zhRaw = String(p.name || '').trim();
  let side = sideOfPartText(enRaw, zhRaw);
  if (!side && /^L(?:Clavicle|Humerus|Radius|Femur|Tibia|HA|FE|Hand|Foot|Arm|Leg|Shoulder|Eye|Ear|Lung|Kidney)\b/.test(enRaw)) side = -1;
  if (!side && /^R(?:Clavicle|Humerus|Radius|Femur|Tibia|HA|FE|Hand|Foot|Arm|Leg|Shoulder|Eye|Ear|Lung|Kidney)\b/.test(enRaw)) side = 1;
  if (!side && bp) side = sideOfPartText(String(bp.def || '') + ' ' + String(bp.label || ''), bp.label);
  if (!side && hSlot && hSlot[1]) side = sideOfPartText(hSlot[1], '');

  let key = '';
  // 1) 优先用明确缩写 / 英文名（LHA / LFE / LClavicle / Left arm / JawSpine 等）
  if (/^[LR]HA$/i.test(enRaw)) key = 'hand';
  else if (/^[LR]FE$/i.test(enRaw)) key = 'foot';
  else if (/^[LR](Clavicle|Humerus|Radius|Femur|Tibia|Hand|Foot|Arm|Leg|Shoulder|Eye|Ear|Lung|Kidney)$/i.test(enRaw)) {
    key = enRaw.slice(1).toLowerCase();
  } else if (/jaw/i.test(enRaw)) {
    key = 'jaw';
  }
  // 2) 用 canonicalPartKeyFor（覆盖 p.nameEn 与 HUMAN_SLOTS）
  if (!key) {
    const ck = canonicalPartKeyFor(p);
    if (ck.key) key = ck.key;
  }
  // 3) 用种族 BodyPartDef 英文关键词匹配
  if (!key && bp) {
    let bestK = '', bestS = 0;
    for (const k of Object.keys(RACE_PART_KEYWORDS)) {
      const sc = scoreBodyPartKeyword(k, bp, side !== 0);
      if (sc > bestS) { bestS = sc; bestK = k; }
    }
    if (bestS >= 75) key = bestK;
  }
  // 4) 中文部位名兜底
  if (!key && zhRaw) {
    for (const [re, k] of TPL_ZH_KEY_RULES) {
      if (re.test(zhRaw)) { key = k; break; }
    }
  }
  return { key, side };
}

/* 对同一画布同一分类里的部位列表补齐左右信息（同一部位无显式左右时，左编号 < 右编号） */
function tplAnnotatedParts(canvas, cat) {
  const list = tplPartsOf(canvas, cat).map((p, idx) => {
    const an = tplPartAnatomy(canvas, p);
    return { p, idx, key: an.key, side: an.side, bid: Number(p.bid) };
  });
  const byKey = new Map();
  list.forEach(it => {
    if (!it.key) return;
    if (!byKey.has(it.key)) byKey.set(it.key, []);
    byKey.get(it.key).push(it);
  });
  byKey.forEach(arr => {
    const neutral = arr.filter(it => it.side === 0 && Number.isFinite(it.bid) && it.bid >= 0);
    if (neutral.length === 2 && neutral[0].bid !== neutral[1].bid) {
      neutral.sort((a, b) => a.bid - b.bid);
      neutral[0].side = -1;
      neutral[1].side = 1;
    }
  });
  return list;
}

function tplBodyAnchorPos(canvas, anchorKey, side) {
  if (!canvas || !anchorKey) return null;
  const list = tplAnnotatedParts(canvas, 'body');
  const hit = list.find(it => it.key === anchorKey && it.side === side)
    || (side !== 0 ? null : list.find(it => it.key === anchorKey));
  return hit ? { x: Number(hit.p.x) || 0, y: Number(hit.p.y) || 0 } : null;
}

/* 在目标画布的部位表里解析某根骨骼应绑定的 bid（遵循左编号 < 右编号，过滤翅膀/尾巴等附肢骨骼） */
function tplResolveTargetBoneBid(target, key, side) {
  if (!target || !key) return -1;
  const bps = (target.race && Array.isArray(target.race.bodyParts) && target.race.bodyParts.length)
    ? target.race.bodyParts.filter(x => x && Number.isFinite(Number(x.i)))
    : null;
  if (bps) {
    const rawToNht = (target.race && target.race.nhtIndexed) ? null : nhtSlotMap(target);
    const scored = [];
    bps.forEach(bp => {
      const def = String(bp.def || '');
      if (['skull', 'clavicle', 'humerus', 'radius', 'femur', 'tibia', 'pelvis', 'spine', 'ribcage'].includes(key)
        && /wing|fin|web|tail|ear|horn|feather/i.test(def)) return;
      const sc = scoreBodyPartKeyword(key, bp, side !== 0);
      if (sc <= 0) return;
      const bpSide = sideOfPartText(def + ' ' + String(bp.label || ''), bp.label);
      const rawIdx = Number(bp.i);
      const nhtSlot = bp.nht != null ? Number(bp.nht) : (rawToNht && rawToNht.has(rawIdx) ? rawToNht.get(rawIdx) : rawIdx);
      scored.push({ slot: nhtSlot, score: sc, side: bpSide });
    });
    if (!scored.length) return -1;
    const top = Math.max(...scored.map(x => x.score));
    const pool = scored.filter(x => x.score >= top - 10).sort((a, b) => a.slot - b.slot);
    if (side === -1) {
      const ex = pool.find(x => x.side === -1);
      return ex ? ex.slot : pool[0].slot;
    }
    if (side === 1) {
      const ex = pool.find(x => x.side === 1);
      return ex ? ex.slot : pool[pool.length - 1].slot;
    }
    pool.sort((a, b) => (b.score - a.score) || (a.slot - b.slot));
    return pool[0].slot;
  }
  // 默认人类体型画布：直接查 HUMAN_SLOTS
  const slots = [];
  for (let i = 0; i < HUMAN_SLOTS.length; i++) {
    const [d, lab] = HUMAN_SLOTS[i];
    const sc = scoreBodyPartKeyword(key, { def: d, label: lab }, side !== 0);
    if (sc >= 90) slots.push({ slot: i, side: sideOfPartText(lab, '') });
  }
  if (!slots.length) return -1;
  slots.sort((a, b) => a.slot - b.slot);
  if (side === -1) return (slots.find(x => x.side === -1) || slots[0]).slot;
  if (side === 1) return (slots.find(x => x.side === 1) || slots[slots.length - 1]).slot;
  return slots[0].slot;
}

function tplSnapshotPart(p) {
  return {
    img: p.img,
    grayImg: p.grayImg,
    x: p.x, y: p.y,
    sx: p.sx, sy: p.sy,
    flip: !!p.flip,
    rot: p.rot,
    layer: p.layer,
    extra: p.extra,
    hb: Array.isArray(p.hb) ? p.hb.slice() : null,
    hbox: (p.hbox && typeof p.hbox === 'object') ? { ...p.hbox } : null,
    hbPx: p.hbPx,
    nx: p.nx, ny: p.ny,
  };
}

function tplRestorePart(p, snap) {
  if (!p || !snap) return;
  if (snap.img !== undefined) p.img = snap.img;
  if (snap.grayImg !== undefined) p.grayImg = snap.grayImg;
  if (Number.isFinite(snap.x)) p.x = snap.x;
  if (Number.isFinite(snap.y)) p.y = snap.y;
  if (Number.isFinite(snap.sx)) p.sx = snap.sx;
  if (Number.isFinite(snap.sy)) p.sy = snap.sy;
  p.flip = !!snap.flip;
  if (Number.isFinite(snap.rot)) p.rot = snap.rot;
  if (Number.isFinite(snap.layer)) p.layer = snap.layer;
  if (Number.isFinite(snap.extra)) p.extra = snap.extra;
  if (Array.isArray(snap.hb)) p.hb = snap.hb.slice();
  if (snap.hbox && typeof snap.hbox === 'object') p.hbox = { ...snap.hbox };
  else if ('hbox' in p) delete p.hbox;
  if (snap.hbPx !== undefined) p.hbPx = snap.hbPx;
  if (snap.nx !== undefined) p.nx = snap.nx;
  if (snap.ny !== undefined) p.ny = snap.ny;
}

function tplCopyVisuals(dst, tpl, dx, dy, cat) {
  if (tpl.img) dst.img = tpl.img;
  if (tpl.grayImg) dst.grayImg = tpl.grayImg;
  dst.x = round((Number(tpl.x) || 0) + (dx || 0), 2);
  dst.y = round((Number(tpl.y) || 0) + (dy || 0), 2);
  dst.sx = (Number.isFinite(Number(tpl.sx)) && Number(tpl.sx) > 0) ? Number(tpl.sx) : 1;
  dst.sy = (Number.isFinite(Number(tpl.sy)) && Number(tpl.sy) > 0) ? Number(tpl.sy) : 1;
  dst.flip = !!tpl.flip;
  dst.rot = Number.isFinite(Number(tpl.rot)) ? Number(tpl.rot) : 0;
  if (Number.isFinite(Number(tpl.layer))) dst.layer = Number(tpl.layer);
  if (Number.isFinite(Number(tpl.extra))) dst.extra = Number(tpl.extra);
  if (Array.isArray(tpl.hb)) dst.hb = tpl.hb.slice();
  if (tpl.hbox && typeof tpl.hbox === 'object') dst.hbox = { ...tpl.hbox };
  else if ('hbox' in dst) delete dst.hbox;
  if (tpl.hbPx !== undefined) dst.hbPx = !!tpl.hbPx;
  if (cat === 'body') {
    if (Number.isFinite(Number(tpl.nx))) dst.nx = Number(tpl.nx);
    if (Number.isFinite(Number(tpl.ny))) dst.ny = Number(tpl.ny);
  }
}

/* 应用来源画布到目标画布的指定分类（body / organ / bone） */
export function applyTemplateSource(target, src, cat, quiet) {
  if (!target || !src || target === src) return { updated: 0, added: 0, unmatched: 0 };
  if (!['body', 'organ', 'bone'].includes(cat)) return { updated: 0, added: 0, unmatched: 0 };
  ensureCanvasTplMeta(target);
  ensureCanvasTplMeta(src);

  const srcName = tplSourceName(src, cat);
  const srcItems = tplAnnotatedParts(src, cat);
  if (!srcItems.length) {
    if (!quiet) toast(`来源画布「${srcName}」里没有${cat === 'body' ? '体型' : cat === 'organ' ? '器官' : '骨骼'}部位`, true);
    return { updated: 0, added: 0, unmatched: 0 };
  }

  // 骨骼分类：先保留旧基准骨骼的还原快照，并清理之前由来源画布自动新增的骨骼（避免切源/重复应用产生重影）
  let prevMap = {};
  if (cat === 'bone') {
    migrateRaceBids(target);
    if (target.tplApplied.bone && target.tplApplied.bone.prev) {
      prevMap = { ...target.tplApplied.bone.prev };
    } else if (target.skel2 && target.skel2.tex) {
      (target.parts || []).forEach(p => {
        if (p && p.kind === 'bone' && target.skel2.tex[p.uid] != null) {
          prevMap[p.uid] = Object.assign(tplSnapshotPart(p), { img: target.skel2.tex[p.uid] });
        }
      });
    }
    target.parts = (target.parts || []).filter(p => !(p && (p.skel2 || p.tplSrcCat === 'bone')));
  }

  const dstItems = tplAnnotatedParts(target, cat);
  const usedDst = new Set();
  const usedNames = nhtDefNames();
  const info = raceBodyPartSet(target);
  let updated = 0, added = 0, unmatched = 0;

  const findAnchorDelta = (it) => {
    const map = cat === 'bone' ? TPL_BONE_ANCHOR : (cat === 'organ' ? TPL_ORGAN_ANCHOR : null);
    if (!map || !it.key || !map[it.key]) return [0, 0];
    const ak = map[it.key];
    const sA = tplBodyAnchorPos(src, ak, it.side) || tplBodyAnchorPos(src, ak, 0);
    const tA = tplBodyAnchorPos(target, ak, it.side) || tplBodyAnchorPos(target, ak, 0);
    if (!sA || !tA) return [0, 0];
    return [tA.x - sA.x, tA.y - sA.y];
  };

  srcItems.forEach(sIt => {
    const tpl = sIt.p;
    // 在目标画布的同分类部位中找匹配：优先 key+side，其次同英文名/同中文名
    let hit = null;
    if (sIt.key) {
      const cands = dstItems.filter(d => !usedDst.has(d.p.uid) && d.key === sIt.key && d.side === sIt.side);
      if (cands.length === 1) {
        hit = cands[0];
      } else if (cands.length > 1) {
        const sEn = String(tpl.nameEn || '').toLowerCase();
        const sZh = String(tpl.name || '');
        hit = cands.find(d => (sEn && String(d.p.nameEn || '').toLowerCase() === sEn) || (sZh && String(d.p.name || '') === sZh)) || cands[0];
      }
    }
    if (!hit) {
      const sEn = String(tpl.nameEn || '').trim().toLowerCase();
      const sZh = String(tpl.name || '').trim();
      hit = dstItems.find(d => !usedDst.has(d.p.uid)
        && ((sEn && String(d.p.nameEn || '').trim().toLowerCase() === sEn)
          || (sZh && String(d.p.name || '').trim() === sZh))) || null;
    }

    const [dx, dy] = findAnchorDelta(sIt);

    if (hit) {
      usedDst.add(hit.p.uid);
      if (cat === 'bone' && !prevMap[hit.p.uid]) prevMap[hit.p.uid] = tplSnapshotPart(hit.p);
      // 只应用贴图及位置/缩放/旋转/层级/判定框参数，不改变目标部位的 bid（部位分配）和名称
      tplCopyVisuals(hit.p, tpl, dx, dy, cat);
      updated++;
      return;
    }

    // 体型 / 器官分类：只更新目标画布已有对应部位，不擅自增删部位、不改动部位分配
    if (cat !== 'bone') return;

    // 骨骼分类：目标画布缺少的额外骨骼（如头骨/锁骨/长骨/手脚骨/下颚），按目标部位表解析 bid 后补入
    const slot = tplResolveTargetBoneBid(target, sIt.key, sIt.side);
    const hasRaceBp = !!(info && info.set && info.set.size);
    const ok = slot >= 0 && (!hasRaceBp || info.set.has(slot));
    const part = JSON.parse(JSON.stringify(tpl));
    part.uid = uid();
    part.id = uniqueNewId(target, { id: 'Bone_' + (sIt.key || 'Part') + (sIt.side === -1 ? '_L' : sIt.side === 1 ? '_R' : '') }, usedNames);
    part.kind = 'bone';
    part.group = 'bone';
    part.custom = true;
    part.source = 'library';
    part.x = round((Number(tpl.x) || 0) + dx, 2);
    part.y = round((Number(tpl.y) || 0) + dy, 2);
    part.vis = true;
    part.locked = true;
    part.panelAdjust = false;
    part.raceForced = false;
    part.tplSrcCat = 'bone';
    part.tplSrcId = src.id;
    part.tplSrcUid = tpl.uid || '';
    part.bid = ok ? slot : -1;
    part.raceMissing = !ok;
    part.skel2Missing = !ok;
    part.raceOff = !ok;
    part.raceOffAuto = !ok;
    if (!ok) unmatched++;
    target.parts.push(part);
    added++;
  });

  if (cat === 'body') {
    if (src.outline) target.outline = src.outline;
    const sot = outlineTransformOf(src);
    target.outlineTransform = { x: sot.x, y: sot.y, sx: sot.sx, sy: sot.sy };
  }
  if (cat === 'bone') target.skel2 = null;
  target.tplApplied[cat] = {
    id: src.id,
    name: srcName,
    at: new Date().toISOString(),
    count: updated + added,
    added,
    unmatched,
    prev: cat === 'bone' ? prevMap : undefined,
  };
  return { updated, added, unmatched };
}

export function clearTemplateSource(target, cat) {
  if (!target || !['body', 'organ', 'bone'].includes(cat)) return;
  ensureCanvasTplMeta(target);
  const rec = target.tplApplied[cat];
  if (cat === 'bone') {
    const prev = (rec && rec.prev) || null;
    if (prev) {
      (target.parts || []).forEach(p => {
        if (p && prev[p.uid]) tplRestorePart(p, prev[p.uid]);
      });
    } else if (target.skel2 && target.skel2.tex) {
      clearSkel2(target, false);
    }
    const before = (target.parts || []).length;
    target.parts = (target.parts || []).filter(p => !(p && (p.skel2 || p.tplSrcCat === 'bone')));
    target.skel2 = null;
    target.tplApplied.bone = null;
    const removed = before - target.parts.length;
    renderAll(); fitView(); pushHistory(); persist();
    toast(removed ? `已移除骨骼来源（清除 ${removed} 根新增骨骼并还原默认骨骼）` : '已清除骨骼来源标签');
    return;
  }
  target.tplApplied[cat] = null;
  renderInspector(); pushHistory(); persist();
  toast(`已清除${cat === 'body' ? '体型' : '器官'}来源标签`);
}

export function modalTplPick(c) {
  if (!c) return;
  ensureCanvasTplMeta(c);
  RT.TPL_PICK_SEL = {
    body:  (c.tplApplied.body && c.tplApplied.body.id) || '',
    organ: (c.tplApplied.organ && c.tplApplied.organ.id) || '',
    bone:  (c.tplApplied.bone && c.tplApplied.bone.id) || '',
  };
  const renderBody = () => TPL_CATS.map(cat => {
    const list = tplCandidatesFor(cat.k, c);
    const curId = (c.tplApplied[cat.k] && c.tplApplied[cat.k].id) || '';
    const selId = RT.TPL_PICK_SEL[cat.k] || '';
    return `<div class="tpl-pick-sec">
      <div class="tpl-pick-sec__h">
        <b>${cat.label}来源画布</b>
        <span>${cat.en} · ${list.length} 个可选</span>
      </div>
      ${list.length ? `<div class="tpl-pick-list">${list.map(src => {
        const sname = tplSourceName(src, cat.k);
        const cnt = tplPartsOf(src, cat.k).length;
        const isSel = selId === src.id;
        const isCur = curId === src.id;
        return `<div class="tpl-pick-item${isSel ? ' is-sel' : ''}" data-act="tpl-pick-sel" data-cat="${cat.k}" data-id="${esc(src.id)}">
          <div class="tpl-pick-item__info">
            <b>${esc(sname)}${isCur ? '<span class="pill pill--a" style="height:15px">当前已应用</span>' : ''}</b>
            <span>画布：${esc(src.title || src.doll || src.id)} · ${cnt} 个${cat.label}部位</span>
          </div>
          <button type="button" class="btn btn--xs btn--primary" data-act="tpl-pick-apply-one" data-cat="${cat.k}" data-id="${esc(src.id)}" title="立即将此${cat.label}来源应用到当前画布">应用</button>
        </div>`;
      }).join('')}</div>`
      : `<div class="tpl-pick-empty">暂无可选的${cat.label}来源画布（在任意画布的全局属性 →「设为可选来源画布」中打开「${cat.label}」开关即可出现）</div>`}
    </div>`;
  }).join('');

  openModal(`<div style="width:min(560px,95vw)">
    <div class="modal__head"><span class="idx">SRC</span><h3>选择来源画布并应用</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body" id="tplPickBody" style="max-height:66vh;overflow:auto">
      <p class="mini-note" style="margin:0 0 10px">按<b>体型 / 器官 / 骨骼</b>分别选择来源画布。应用时只同步对应分类的贴图与位置参数，<b>不改变部位分配和其他分类</b>。</p>
      ${renderBody()}
    </div>
    <div class="modal__foot">
      <button class="btn" data-act="close-modal">关闭</button>
      <button class="btn btn--primary" data-act="tpl-pick-apply-all">应用所选</button>
    </div>
  </div>`);
}
