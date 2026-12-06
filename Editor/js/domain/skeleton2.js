/* ==========================================================================
   domain/skeleton2.js
   ========================================================================== */

import { persist, pushHistory } from '../core/history.js';
import { S, uid } from '../core/state.js';
import { round } from '../core/utils.js';
import { HUMAN_SLOTS, migrateRaceBids } from './body-map.js';
import { raceBodyPartSet } from './part-actions.js';
import { nhtDefNames, uniqueNewId } from '../services/xml-export.js';
import { isCommonCanvas } from '../ui/canvas-list.js';
import { renderInspector } from '../ui/inspector.js';
import { toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

/* ==========================================================================
   第二套骨骼 SKELETON 2（来源：Milian 画布的 14 根骨骼）
   默认只有 3 根：骨盆 / 脊柱 / 胸腔。第二套补上 11 根 —— 头骨、锁骨、肱骨、
   桡骨、股骨、胫骨，各左右一根（共 14 根）。
   1) 模板从 Milian 画布实时读取（按 bodyPartId，不按名字，避开改名/互换的坑）；
   2) bodyPartId 必须落在目标种族自己的部位表里，所以每次按 BodyDef 重新解析，
      绝照抄 Milian 的 65–118（它是自有下标体系）；
   3) 左右按「数字小的在左、大的在右」——同一解剖键的两个槽位排序后前左后右；
   4) 位置逐根对齐：目标画布里所属身体部位 − 来源画布里同一部位，只做平移；
   5) 解析不到槽位的骨骼：关掉 + 标红 + 单独一句「第二套骨骼未匹配」。
   只用于女性画布；Milian 自己是来源，开关禁用。
   ========================================================================== */
const SKEL2_SRC_DOLL = 'Milian_Race';

// 旧来源：Milian 画布（只有在找不到源头画布时兜底）
/* k=解剖键 side=左右 cn/en=名称 anchor=标准身体里所属部位的槽位
   mAnchor=Milian 自有下标（头 75、肩 85/96、臂 87/98、手 90/101、腿 107/116、脚 110/119），
   Milian 从源头同步时用它折算；srcBid 只给旧兜底路径（直接读 Milian 的骨骼）用来取模板 */
export const SKEL2_BONES = [
  { k: 'Skull',    side: '',  cn: '头骨',     en: 'Skull',     srcBid: 76,  anchor: 13, mAnchor: 75 },
  { k: 'Clavicle', side: 'L', cn: '左锁骨',   en: 'LClavicle', srcBid: 86,  anchor: 23, mAnchor: 85 },
  { k: 'Clavicle', side: 'R', cn: '右锁骨',   en: 'RClavicle', srcBid: 97,  anchor: 34, mAnchor: 96 },
  { k: 'Humerus',  side: 'L', cn: '左肱骨',   en: 'LHumerus',  srcBid: 88,  anchor: 25, mAnchor: 87 },
  { k: 'Humerus',  side: 'R', cn: '右肱骨',   en: 'RHumerus',  srcBid: 99,  anchor: 36, mAnchor: 98 },
  { k: 'Radius',   side: 'L', cn: '左桡骨尺骨', en: 'LRadius',  srcBid: 89,  anchor: 28, mAnchor: 90 },
  { k: 'Radius',   side: 'R', cn: '右桡骨尺骨', en: 'RRadius',  srcBid: 100, anchor: 39, mAnchor: 101 },
  { k: 'Femur',    side: 'L', cn: '左股骨',   en: 'LFemur',    srcBid: 108, anchor: 46, mAnchor: 107 },
  { k: 'Femur',    side: 'R', cn: '右股骨',   en: 'RFemur',    srcBid: 117, anchor: 55, mAnchor: 116 },
  { k: 'Tibia',    side: 'L', cn: '左胫骨',   en: 'LTibia',    srcBid: 109, anchor: 49, mAnchor: 110 },
  { k: 'Tibia',    side: 'R', cn: '右胫骨',   en: 'RTibia',    srcBid: 118, anchor: 58, mAnchor: 119 }
];

const SKEL2_KEYS = ['Skull', 'Clavicle', 'Humerus', 'Radius', 'Femur', 'Tibia'];

/* 源头画布：Common 分组里那张「骨骼源头」（c.skel2Src = true）；
   找不到才回落到旧的 Milian 画布读取方式。 */
export function skel2Source() {
  const list = S.canvases || [];
  const own = list.find(c => c && c.skel2Src === true);
  if (own) return own;
  return list.find(c => c && (String(c.doll) === SKEL2_SRC_DOLL
    || (c.race && String(c.race.defName) === SKEL2_SRC_DOLL))) || null;
}

export function skel2IsMilian(c) {
  return !!c && (String(c.doll) === SKEL2_SRC_DOLL
    || (c.race && String(c.race.defName) === SKEL2_SRC_DOLL));
}

/* 模板画布不导出：返回原因；空字符串表示可导出 */
export function skel2NoExport(c) {
  if (!c) return '';
  if (isCommonCanvas(c)) return '「' + (c.title || 'Common 画布') + '」在 Common 来源分类下，仅用于引用模板，不参与注入模组';
  if (c.kind === 'default') return '默认体型画布只当模板（其它画布靠它做几何基准），不导出补丁';
  return '';
}

/* 槽位 → 这个画布里的 anatomy 键；没有部位表（默认体型画布）时回落到人类槽位表 */
function skel2SlotDef(c, bid) {
  const n = Number(bid);
  const bp = (c && c.race && Array.isArray(c.race.bodyParts))
    ? c.race.bodyParts.find(x => x && Number(x.i) === n) : null;
  if (bp && bp.def) return String(bp.def);
  const h = HUMAN_SLOTS[n];
  return h ? String(h[0] || '') : '';
}

/* 这根骨头在画布里的全部槽位（升序）：有部位表按部位表，没有就按人类槽位表 */
export function skel2SlotsOf(c, k) {
  const list = [];
  const bp = (c && c.race && Array.isArray(c.race.bodyParts)) ? c.race.bodyParts : null;
  if (bp && bp.length) bp.forEach(x => { if (x && skel2KeyOf(x.def) === k) list.push(Number(x.i)); });
  if (!list.length) {
    for (let i = 0; i < HUMAN_SLOTS.length; i++) {
      if (skel2KeyOf(HUMAN_SLOTS[i] && HUMAN_SLOTS[i][0]) === k) list.push(i);
    }
  }
  return Array.from(new Set(list.filter(i => Number.isFinite(i) && i >= 0))).sort((a, b) => a - b);
}

/* 按槽位找骨骼部位 */
export function skel2BoneAt(c, k, side) {
  const slot = skel2ResolveSlot(c, k, side);
  if (slot < 0) return null;
  return ((c && c.parts) || []).find(p => p && p.kind === 'bone' && Number(p.bid) === slot) || null;
}

/* 源头画布里的 14 根是否齐（齐就返回那张画布） */
export function skel2SourceBones() {
  const src = skel2Source();
  if (!src) return null;
  const got = SKEL2_BONES.filter(b => !!skel2BoneAt(src, b.k, b.side));
  return got.length === SKEL2_BONES.length ? src : null;
}

/* 这段 def 属于哪根骨头；翅膀/鳍/蹼/尾巴/耳/角不参与（Milira 的 WingHumerus 之类） */
export function skel2KeyOf(def) {
  const s = String(def || '');
  if (!s) return '';
  if (/wing|fin|web|tail|ear|horn|feather/i.test(s)) return '';
  for (let i = 0; i < SKEL2_KEYS.length; i++) {
    const k = SKEL2_KEYS[i];
    if (new RegExp('(^|_)' + k + '$', 'i').test(s)) return k;
  }
  return '';
}

/* 这根骨头的槽位：数字小的在左、大的在右；只有一个就两边共用 */
export function skel2ResolveSlot(c, k, side) {
  const uniq = skel2SlotsOf(c, k);
  if (!uniq.length) return -1;
  if (uniq.length === 1) return uniq[0];
  return side === 'R' ? uniq[uniq.length - 1] : uniq[0];
}

function skel2AnchorPos(c, bid) {
  const p = ((c && c.parts) || []).find(x => x && Number(x.bid) === Number(bid));
  return p ? { x: Number(p.x) || 0, y: Number(p.y) || 0 } : null;
}

/* 目标画布能不能用第二套骨骼 */
export function skel2State(c) {
  if (!c) return { ok: false, why: '没有画布' };
  if (c.skel2Src === true) return { ok: false, why: '这张画布就是第二套骨骼的源头，不参与套用', src: true };
  if (skel2IsMilian(c)) return { ok: false, why: 'Milian 从源头同步：用下面的「从源头同步」按钮', milian: true };
  if (String(c.gender) !== 'Female') return { ok: false, why: '第二套骨骼只用于女性画布（当前 gender = ' + (c.gender || '空') + '）' };
  if (!skel2SourceBones()) return { ok: false, why: '源头画布（Common · 骨骼源头）缺少 14 根骨骼' };
  return { ok: true, why: '' };
}

/* 3 根默认骨骼的贴图也对齐第二套（脊柱是换过贴图的那根），记下原贴图以便还原 */
function skel2AlignTextures(c, texPrev) {
  const src = skel2Source();
  if (!src) return;
  const keysOf = img => {
    const n = String(img || '').split('/').pop().toLowerCase();
    const out = [];
    ['pelvis', 'spine', 'ribcage'].forEach(k => { if (n.indexOf(k) >= 0) out.push(k); });
    return out;
  };
  const srcBy = new Map();
  (src.parts || []).forEach(p => {
    if (!p || p.kind !== 'bone') return;
    keysOf(p.img).forEach(k => { if (!srcBy.has(k) && p.img) srcBy.set(k, p.img); });
  });
  (c.parts || []).forEach(p => {
    if (!p || p.kind !== 'bone' || p.skel2) return;
    keysOf(p.img).forEach(k => {
      const want = srcBy.get(k);
      if (!want || want === p.img) return;
      texPrev[p.uid] = p.img;
      p.img = want;
    });
  });
}

/* 套用：先清掉旧的，再按模板 materialize 11 根 */
export function applySkel2(c, quiet) {
  if (!c) return 0;
  const st = skel2State(c);
  if (!st.ok) { if (!quiet) toast(st.why, true); return 0; }
  const byBid = skel2SourceBones();
  if (!byBid) { if (!quiet) toast('找不到源头画布（Common · 骨骼源头）里的 14 根骨骼', true); return 0; }
  const src = byBid;
  migrateRaceBids(c);
  clearSkel2(c, true);
  const texPrev = {};
  skel2AlignTextures(c, texPrev);
  const info = raceBodyPartSet(c);
  const used = nhtDefNames();
  let added = 0, unmatched = 0;
  SKEL2_BONES.forEach(b => {
    const tpl = skel2BoneAt(src, b.k, b.side);
    if (!tpl) return;
    const slot = skel2ResolveSlot(c, b.k, b.side);
    const ok = slot >= 0 && !!info && info.set.has(slot);
    const mA = skel2AnchorPos(src, b.anchor);
    const tA = skel2AnchorPos(c, b.anchor);
    const dx = (mA && tA) ? (tA.x - mA.x) : 0;
    const dy = (mA && tA) ? (tA.y - mA.y) : 0;
    const part = JSON.parse(JSON.stringify(tpl));
    part.uid = uid();
    part.id = uniqueNewId(c, { id: 'Skel2' + b.k + (b.side ? '_' + b.side : '') }, used);
    part.name = b.cn;
    part.nameEn = b.en;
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
    part.skel2 = true;
    part.bid = ok ? slot : -1;
    part.raceMissing = !ok;
    part.skel2Missing = !ok;
    part.raceOff = !ok;
    part.raceOffAuto = !ok;
    if (!ok) unmatched++;
    c.parts.push(part);
    added++;
  });
  c.skel2 = { on: true, from: (src && src.id) || SKEL2_SRC_DOLL, at: new Date().toISOString(), unmatched, tex: texPrev, bones: added };
  return added;
}

/* Milian 专用：从源头画布同步这 11 根 —— 就地改写已有骨骼的坐标/缩放/贴图/槽位，
   保留它自己的 id、名称、层级，所以同步完还能单独调；缺哪根才补一根。 */
export function syncSkel2FromSource(c, quiet) {
  if (!c || !skel2IsMilian(c) || c.skel2Src === true) return 0;
  const src = skel2SourceBones();
  if (!src || src === c) { if (!quiet) toast('找不到源头画布（Common · 骨骼源头）里的 14 根骨骼', true); return 0; }
  migrateRaceBids(c);
  const used = nhtDefNames();
  let n = 0, added = 0;
  SKEL2_BONES.forEach(b => {
    const tpl = skel2BoneAt(src, b.k, b.side);
    if (!tpl) return;
    let mine = skel2BoneAt(c, b.k, b.side);
    const sA = skel2AnchorPos(src, b.anchor);
    const tA = skel2AnchorPos(c, b.mAnchor);
    const dx = (sA && tA) ? (tA.x - sA.x) : 0;
    const dy = (sA && tA) ? (tA.y - sA.y) : 0;
    if (!mine) {
      mine = JSON.parse(JSON.stringify(tpl));
      mine.uid = uid();
      mine.id = uniqueNewId(c, { id: 'Skel2' + b.k + (b.side ? '_' + b.side : '') }, used);
      mine.name = b.cn;
      mine.nameEn = b.en;
      mine.kind = 'bone';
      mine.group = 'bone';
      mine.custom = true;
      mine.source = 'library';
      mine.skel2 = true;
      mine.panelAdjust = false;
      mine.vis = true;
      mine.locked = true;
      mine.bid = skel2ResolveSlot(c, b.k, b.side);
      mine.raceMissing = mine.bid < 0;
      mine.raceOff = mine.bid < 0;
      mine.raceOffAuto = mine.bid < 0;
      mine.skel2Missing = mine.bid < 0;
      c.parts.push(mine);
      added++;
    }
    mine.x = round((Number(tpl.x) || 0) + dx, 2);
    mine.y = round((Number(tpl.y) || 0) + dy, 2);
    mine.sx = Number(tpl.sx) || 1;
    mine.sy = Number(tpl.sy) || 1;
    if (tpl.img) mine.img = tpl.img;
    if (Number.isFinite(Number(tpl.layer))) mine.layer = Number(tpl.layer);
    if (Number.isFinite(Number(tpl.extra))) mine.extra = Number(tpl.extra);
    if (Array.isArray(tpl.hb)) mine.hb = tpl.hb.slice();
    if (Number.isFinite(Number(tpl.rot))) mine.rot = Number(tpl.rot);
    n++;
  });
  c.skel2Sync = { from: (src && src.id) || '', at: new Date().toISOString(), bones: n, added };
  return n;
}

/* 关掉：删掉第二套的 11 根，并还原 3 根被换过的贴图 */
export function clearSkel2(c, keepFlag) {
  if (!c) return 0;
  const prev = (c.skel2 && c.skel2.tex) || null;
  if (prev) {
    (c.parts || []).forEach(p => {
      if (p && p.kind === 'bone' && prev[p.uid] != null) p.img = prev[p.uid];
    });
  }
  const before = (c.parts || []).length;
  c.parts = (c.parts || []).filter(p => !(p && p.skel2));
  if (!keepFlag) c.skel2 = null;
  return before - c.parts.length;
}

export function setCanvasSkel2(c, on) {
  if (!c) return;
  if (on) {
    const st = skel2State(c);
    if (!st.ok) { toast(st.why, true); return; }
    const n = applySkel2(c);
    if (!n) { renderInspector(); return; }
    const miss = (c.skel2 && c.skel2.unmatched) || 0;
    try { renderAll(); fitView(); } catch (e) { }
    pushHistory();
    persist();
    toast(`已套用第二套骨骼：新增 ${n} 根${miss ? `，${miss} 根未匹配（已关闭并标红）` : ''}`);
  } else {
    const n = clearSkel2(c);
    try { renderAll(); fitView(); } catch (e) { }
    pushHistory();
    persist();
    toast(n ? `已恢复默认骨骼（移除 ${n} 根）` : '已恢复默认骨骼');
  }
}
