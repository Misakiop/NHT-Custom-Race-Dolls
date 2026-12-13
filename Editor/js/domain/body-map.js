/* ==========================================================================
   domain/body-map.js
   ========================================================================== */

import { D } from '../core/data.js';
import { persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { activeCanvas, isRjwBodyPartDef } from './model.js';
import { isDecorPart } from './part-actions.js';
import { CANVAS_SIG_VER, canvasDirty, canvasSig } from '../services/exporter.js';
import { LOCAL_HTTP } from '../services/host-api.js';
import { autoAlignRaceBids, parseRaceMod } from '../services/race-import.js';
import { officialBidMap, originalDefs, xesc } from '../services/xml-export.js';
import { renderInspector } from '../ui/inspector.js';
import { toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderAll } from '../ui/render-root.js';
import { renderStage } from '../ui/stage.js';

/* NHT doll parts address the pawn's body by index: 0..63 is the vanilla human body
   (same order NHT bakes into its own dolls). Races with their own BodyDef inject their
   own list; anything without a body part is decoration (-1). */
const HUMAN_PARTS = [
  [0, '躯干 Torso'], [1, '胸腔 Ribcage'], [2, '胸骨 Sternum'], [3, '骨盆 Pelvis'], [4, '脊柱 Spine'],
  [5, '胃 Stomach'], [6, '心脏 Heart'],
  // 成对内脏：按 RimWorld 原版 Human BodyDef（与 HUMAN_SLOTS 一致，左小右大）
  [7, '左肺 Left lung'], [8, '右肺 Right lung'],
  [9, '左肾 Left kidney'], [10, '右肾 Right kidney'], [11, '肝 Liver'],
  [12, '颈部 Neck'], [13, '头部 Head'], [14, '颅骨 Skull'], [15, '脑 Brain'],
  [16, '左眼 Left eye'], [17, '右眼 Right eye'], [18, '左耳 Left ear'], [19, '右耳 Right ear'],
  [20, '鼻 Nose'], [21, '下颌 Jaw'], [22, '舌 Tongue'],
  // 四肢：按 RimWorld 原版 Human BodyDef（左小右大）
  [23, '左肩 Left shoulder'], [24, '左锁骨 Left clavicle'], [25, '左臂 Left arm'],
  [26, '左肱骨 Left humerus'], [27, '左桡骨 Left radius'], [28, '左手 Left hand'],
  [29, '左小指 Left pinky'], [30, '左无名指 Left ring finger'], [31, '左中指 Left middle finger'],
  [32, '左食指 Left index finger'], [33, '左拇指 Left thumb'],
  [34, '右肩 Right shoulder'], [35, '右锁骨 Right clavicle'], [36, '右臂 Right arm'],
  [37, '右肱骨 Right humerus'], [38, '右桡骨 Right radius'], [39, '右手 Right hand'],
  [40, '右小指 Right pinky'], [41, '右无名指 Right ring finger'], [42, '右中指 Right middle finger'],
  [43, '右食指 Right index finger'], [44, '右拇指 Right thumb'],
  [45, '装备槽 Utility slot'], [46, '左腿 Left leg'], [47, '左股骨 Left femur'], [48, '左胫骨 Left tibia'],
  [49, '左脚 Left foot'], [50, '左小趾 Left little toe'], [51, '左第四趾 Left fourth toe'],
  [52, '左中趾 Left middle toe'], [53, '左第二趾 Left second toe'], [54, '左大趾 Left big toe'],
  [55, '右腿 Right leg'], [56, '右股骨 Right femur'], [57, '右胫骨 Right tibia'],
  [58, '右脚 Right foot'], [59, '右小趾 Right little toe'], [60, '右第四趾 Right fourth toe'],
  [61, '右中趾 Right middle toe'], [62, '右第二趾 Right second toe'], [63, '右大趾 Right big toe'],
];

export const HUMAN_SLOTS = [
  ["Torso",""], ["Ribcage",""], ["Sternum",""], ["Pelvis",""], ["Spine",""], ["Stomach",""], ["Heart",""], ["Lung","left lung"], ["Lung","right lung"], ["Kidney","left kidney"], ["Kidney","right kidney"], ["Liver",""], ["Neck",""], ["Head",""], ["Skull",""], ["Brain",""], ["Eye","left eye"], ["Eye","right eye"], ["Ear","left ear"], ["Ear","right ear"], ["Nose",""], ["Jaw",""], ["Tongue",""], ["Shoulder","left shoulder"], ["Clavicle","left clavicle"], ["Arm","left arm"], ["Humerus","left humerus"], ["Radius","left radius"], ["Hand","left hand"], ["Finger","left pinky"], ["Finger","left ring finger"], ["Finger","left middle finger"], ["Finger","left index finger"], ["Finger","left thumb"], ["Shoulder","right shoulder"], ["Clavicle","right clavicle"], ["Arm","right arm"], ["Humerus","right humerus"], ["Radius","right radius"], ["Hand","right hand"], ["Finger","right pinky"], ["Finger","right ring finger"], ["Finger","right middle finger"], ["Finger","right index finger"], ["Finger","right thumb"], ["Waist",""], ["Leg","left leg"], ["Femur","left femur"], ["Tibia","left tibia"], ["Foot","left foot"], ["Toe","left little toe"], ["Toe","left fourth toe"], ["Toe","left middle toe"], ["Toe","left second toe"], ["Toe","left big toe"], ["Leg","right leg"], ["Femur","right femur"], ["Tibia","right tibia"], ["Foot","right foot"], ["Toe","right little toe"], ["Toe","right fourth toe"], ["Toe","right middle toe"], ["Toe","right second toe"], ["Toe","right big toe"]
];

/* a race body has parts the human body lacks (wings, halo, tail). Those get spare slots
   starting at 64; the injector mod maps 64+ back onto the race's own BodyPartRecord. */
export function humanSlotIndex(def, label) {
  const d = String(def || ''), l = String(label || '');
  for (let i = 0; i < HUMAN_SLOTS.length; i++) {
    if (HUMAN_SLOTS[i][0] === d && HUMAN_SLOTS[i][1].toLowerCase() === l.toLowerCase()) return i;
  }
  return -1;
}

/* 种族身体下标 → NHT 槽位下标：人类布局里的部位按顺序对齐，剩余的自定义部位从 64 起 */
export function nhtSlotMap(c) {
  const race = (c && c.race) || {};
  const parts = Array.isArray(race.bodyParts) ? race.bodyParts : null;
  if (!parts || !parts.length) return null;
  const pairs = (typeof remapFromBodyParts === 'function') ? remapFromBodyParts(parts) : null;
  if (pairs && pairs.length) {
    const map = new Map();
    pairs.forEach(([nht, body]) => {
      const b = Number(body), n = Number(nht);
      if (!map.has(b)) map.set(b, n);
    });
    return map;
  }
  const used = new Set();
  const map = new Map();
  // HUMAN_SLOTS 是 [def, label]（下标就是 NHT 槽位）
  const slots = HUMAN_SLOTS.map(([def, label], idx) => ({ i: idx, def: String(def).toLowerCase(), label: String(label || '').toLowerCase() }));
  let extra = 64;
  parts.slice().sort((a, b) => Number(a.i) - Number(b.i)).forEach(pt => {
    const def = String(pt.def || '').toLowerCase();
    const lab = String(pt.label || '').toLowerCase();
    const hit = slots.find(sl => !used.has(sl.i) && sl.def === def && (!sl.label || sl.label === lab))
             || slots.find(sl => !used.has(sl.i) && sl.def === def);
    if (hit) { used.add(hit.i); map.set(Number(pt.i), hit.i); }
    else map.set(Number(pt.i), extra++);
  });
  return map;
}

/* 一次性把画布迁到 NHT 槽位（幂等：迁过就不再动；若部位本身已是 NHT 槽位则只迁 race.bodyParts） */
export function migrateRaceBids(c) {
  const race = (c && c.race) || {};
  if (race.nhtIndexed) return 0;
  const map = nhtSlotMap(c);
  if (!map) return 0;
  let alreadyNht = 0, looksRaw = 0;
  (c.parts || []).forEach(p => {
    if (!p || isDecorPart(p)) return;
    const bid = Number(p.bid);
    if (!Number.isFinite(bid) || bid < 0) return;
    const off = (typeof officialBidFor === 'function') ? officialBidFor(p.id) : null;
    if (off == null) return;
    const mapped = map.get(bid);
    if (bid === off && mapped !== undefined && mapped !== off) alreadyNht++;
    else if (bid !== off && mapped === off) looksRaw++;
  });
  let n = 0;
  if (looksRaw > alreadyNht) {
    (c.parts || []).forEach(p => {
      if (!p || isDecorPart(p)) return;
      const bid = Number(p.bid);
      if (!Number.isFinite(bid) || bid < 0) return;
      if (map.has(bid)) {
        const next = map.get(bid);
        if (bid >= 64 && next < 64) return;
        if (next !== bid) { p.bid = next; n++; }
      }
    });
  }
  // 部位表也换成槽位下标
  if (Array.isArray(race.bodyParts)) {
    race.bodyParts = race.bodyParts.map(x => ({ ...x, i: map.has(Number(x.i)) ? map.get(Number(x.i)) : x.i }))
      .sort((a, b) => Number(a.i) - Number(b.i));
  }
  race.nhtIndexed = true;
  return n;
}

export async function loadBodyMap(force, bodyDef) {
  if (RT.BODY_MAP && !force) return RT.BODY_MAP;
  const c = activeCanvas();
  const want = bodyDef || (c && c.race && c.race.bodyDef) || '';
  const tries = [];
  // meta/ 是现在的正式位置（游戏仍会写到根目录，编辑器启动时自动归位）
  if (want) tries.push('meta/body-map-' + want + '.json');
  tries.push('meta/body-map.json');
  if (want) tries.push('body-map-' + want + '.json');
  tries.push('body-map.json');
  RT.BODY_MAP = null;
  for (const url of tries) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) continue;
      const j = await r.json();
      if (!j || !Array.isArray(j.pairs)) continue;
      if (want && j.body && j.body !== want) continue;   // 不是这个身体的表
      RT.BODY_MAP = j; break;
    } catch (e) { }
  }
  return RT.BODY_MAP;
}

/* 中文标签里取英文部位名：'左耳 Left ear' -> 'ear' */
export function defFromLabel(label) {
  const m = String(label || '').match(/[A-Za-z][A-Za-z _]*$/);
  if (!m) return '';
  return m[0].trim().toLowerCase().replace(/^(left|right)\s+/, '').replace(/\s+/g, '_');
}

/* 按对照表把“身体下标”改成“NHT 槽位”，已经是槽位的保持不动 */
export function fixBidsWithMap(c, map) {
  if (!c || !map || !Array.isArray(map.pairs)) return { changed: 0, fixed: [] };
  const pairs = map.pairs;
  const bodyToNht = new Map(pairs.map(p => [Number(p.body), p]));
  const nhtSet = new Set(pairs.map(p => Number(p.nht)));
  const defAtBody = b => String((bodyToNht.get(b) || {}).def || '').toLowerCase();
  let changed = 0; const fixed = [];
  (c.parts || []).forEach(p => {
    const bid = Number(p.bid);
    if (!Number.isFinite(bid) || bid < 0) return;
    if (nhtSet.has(bid)) return;                        // 已经是 NHT 槽位 → 不再二次映射
    const pair = bodyToNht.get(bid);
    if (!pair) return;                                  // 不是身体下标 → 当作已是槽位
    const want = defFromLabel(p.name) || String(p.id || '').toLowerCase();
    const hit = String(pair.def || '').toLowerCase();
    if (!want || !hit) return;                                          // 名字里没有英文部位名 → 不敢改
    if (want !== hit && !hit.startsWith(want) && !want.startsWith(hit)) return;   // 名字对不上 → 别动
    if (Number(pair.nht) === bid) return;
    p.bid = Number(pair.nht);
    changed++; fixed.push(`${p.name}→${pair.nht}`);
  });
  return { changed, fixed };
}

/* 自动修正：body-map 一旦加载成功，就把所有同 BodyDef 的种族画布按它校正一次 */
function autoFixBodyMap() {
  if (!RT.BODY_MAP || !Array.isArray(RT.BODY_MAP.pairs) || !RT.BODY_MAP.pairs.length) return;
  let total = 0;
  try {
    (S.canvases || []).forEach(c => {
      if (!c || c.kind !== 'race' || !c.race) return;
      const bd = String(c.race.bodyDef || '');
      if (RT.BODY_MAP.body && bd && RT.BODY_MAP.body !== bd) return;
      const r = fixBidsWithMap(c, RT.BODY_MAP);
      if (r && r.changed) total += r.changed;
    });
  } catch (e) { }
  if (total > 0) {
    try { renderAll(); } catch (e) { }
    try { persist(); } catch (e) { }
    toast(`已按 body-map 自动修正 ${total} 个部位编号`);
  }
}

/* 手动选择 body-map.json（file:// 打开时的兜底） */
function pickBodyMapFile() {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      inp.remove();
      if (!f) { resolve(null); return; }
      const fr = new FileReader();
      fr.onload = () => {
        try { const j = JSON.parse(String(fr.result)); resolve(j && Array.isArray(j.pairs) ? j : null); }
        catch (e) { resolve(null); }
      };
      fr.onerror = () => resolve(null);
      fr.readAsText(f);
    });
    inp.click();
  });
}

/* 把游戏写出的对照表同步成画布的部位表（新增的 64+ 部位也能选到） */
/* 重新选择种族模组文件夹，重新解析并保存部位表 */
function pickRaceModFolder() {
  return new Promise(resolve => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.webkitdirectory = true;
    inp.multiple = true;
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
      const files = inp.files;
      inp.remove();
      resolve(files && files.length ? files : null);
    });
    inp.click();
  });
}

export async function reimportRaceBodyParts(c) {
  if (!c || !c.race) return;
  const files = await pickRaceModFolder();
  if (!files) return;
  let res = null;
  try { res = await parseRaceMod(files); } catch (e) { toast('解析种族模组失败：' + e.message, true); return; }
  if (!res || !res.race) { toast('没有解析到种族定义', true); return; }
  const race = c.race;
  const old = (race.bodyParts || []).length;
  const src = res.race;
  if (Array.isArray(src.bodyDefs) && src.bodyDefs.length) race.bodyDefs = src.bodyDefs;
  if (Array.isArray(src.bodyTypes) && src.bodyTypes.length) race.bodyTypes = src.bodyTypes;
  if (src.bodyDef) race.bodyDef = src.bodyDef;
  race.bodyParts = [];
  race.remap = null;
  race.remapSrc = '';
  const defs = Array.isArray(race.bodyDefs) ? race.bodyDefs : [];
  const bd = String(race.bodyDef || '');
  const cur = defs.find(d => d && d.defName === bd) || defs[0];
  if (cur && Array.isArray(cur.parts) && cur.parts.length) {
    race.bodyParts = cur.parts.map(p => ({
      i: Number(p.i),
      def: String(p.def || ''),
      label: String(p.label || p.def || ''),
      src: 'race-mod'
    })).sort((a, b) => a.i - b.i);
  }
  try { persist(); } catch (e) { }
  try { renderAll(); } catch (e) { }
  toast(race.bodyParts.length
    ? `已从模组文件夹重新导入部位表 ${race.bodyParts.length} 项（旧表 ${old} 项）`
    : '模组里没有找到当前 BodyDef 的部位', !race.bodyParts.length);
}

/* 清空旧表，从种族 BodyDef 的 parts 重新生成（最初有效的版本） */
export async function rebuildBodyParts(c) {
  if (!c || !c.race) return;
  const race = c.race;
  const old = (race.bodyParts || []).length;
  race.bodyParts = [];
  race.remap = null;
  race.remapSrc = '';
  const defs = Array.isArray(race.bodyDefs) ? race.bodyDefs : [];
  const bd = String(race.bodyDef || '');
  const cur = defs.find(d => d && d.defName === bd) || defs[0];
  if (cur && Array.isArray(cur.parts) && cur.parts.length) {
    race.bodyParts = cur.parts.map(p => ({
      i: Number(p.i),
      def: String(p.def || ''),
      label: String(p.label || p.def || ''),
      src: 'race-def'
    })).sort((a, b) => a.i - b.i);
  }
  try { persist(); } catch (e) { }
  try { renderAll(); } catch (e) { }
  toast(race.bodyParts.length
    ? `已按种族 BodyDef 重建部位表 ${race.bodyParts.length} 项（旧表 ${old} 项）`
    : '当前画布没有可用的种族 BodyDef 部位', !race.bodyParts.length);
}

export async function syncBodyPartsFromGame() {
  const c = activeCanvas();
  if (!c || !c.race) { toast('先切到种族画布', true); return; }
  let map = await loadBodyMap(true, c.race.bodyDef);
  if (!map && !LOCAL_HTTP) map = await pickBodyMapFile();
  if (!map || !Array.isArray(map.pairs) || !map.pairs.length) {
    toast('没找到对照表：先在游戏里打开一次这个种族的小人（会生成 body-map 文件）', true);
    return;
  }
  if (map.body && c.race.bodyDef && map.body !== c.race.bodyDef) {
    toast('对照表是 ' + map.body + ' 的，当前画布是 ' + c.race.bodyDef, true);
    return;
  }
  const src = map.pairs
    .map(pr => ({ i: Number(pr.body), nht: Number(pr.nht), def: String(pr.def || '?'), label: String(pr.def || '?') }))
    .filter(x => Number.isFinite(x.i) && !(c.rjw !== true && isRjwBodyPartDef(x.def)))
    .sort((a, b) => a.i - b.i);
  if (!src.length) { toast('对照表是空的', true); return; }
  const oldByIndex = new Map((c.race.bodyParts || []).map(x => [Number(x.i), x]));
  const added = src.filter(x => !oldByIndex.has(x.i)).map(x => '#' + x.i + ' ' + x.def);
  c.race.bodyParts = src.map(x => ({ ...x, src: c.race.modName || '模组' }));
  c.race.nhtIndexed = true;
  renderInspector(); renderStage();
  toast(added.length
    ? `已同步 ${src.length} 个部位，新增：${added.slice(0, 5).join('、')}${added.length > 5 ? ' …' : ''}`
    : `已同步 ${src.length} 个部位（没有新增）`);
}

export async function applyBodyMapFix() {
  const c = activeCanvas();
  if (!c) return;
  let map = await loadBodyMap(true);
  if (!map && !LOCAL_HTTP) {
    // 直接双击 html 打开时 fetch 读不到同目录文件 → 让用户选一次
    map = await pickBodyMapFile();
  }
  if (!map) {
    // 没有游戏写出的精确对照表时，退回“人类布局对齐”规则尝试修正
    const n0 = autoAlignRaceBids(c);
    renderStage(); renderInspector(); renderTree(); pushHistory();
    toast(n0 ? ('没有对照表，已按布局规则修正 ' + n0 + ' 个部位')
             : '没有对照表，布局规则也没发现需要修正的部位', !n0);
    return;
  }
  if (map.body && c.race && c.race.bodyDef && map.body !== c.race.bodyDef) {
    toast(`对照表是 ${map.body} 的，当前画布是 ${c.race.bodyDef}，先打开对应种族`, true);
    return;
  }
  const r = fixBidsWithMap(c, map);
  renderStage(); renderInspector(); renderTree(); pushHistory();
  toast(r.changed ? `已按对照表修正 ${r.changed} 个部位：${r.fixed.slice(0, 4).join('、')}`
                  : '对照表检查完毕，没有需要修正的部位');
}

export function exportBid(c, p) {
  if (isDecorPart(p)) return -1;
  if (c && c.race && c.race.nhtIndexed) return p.bid;   // 已迁到 NHT 槽位，直接用
  const off = officialBidFor(p.id);
  if (off != null) return off;
  const slot = raceSlotFor(c, p.bid);
  if (slot != null) return slot;
  return p.bid;
}

export function bodyPartList(c) {
  const race = (c && c.race) || {};
  const tag = race.modName || '模组';
  const hideRjw = !(c && c.rjw === true);
  const rp = Array.isArray(race.bodyParts) ? race.bodyParts : null;
  if (rp && rp.length) {
    // bodyParts 的 i 是种族 BodyDef 下标；下拉框/部位标签要的是 NHT 槽位。
    // 有 nht 就直接用，没有就按 raceBodyRemap 反查（NHT 槽位 ← 种族下标）。
    const inv = new Map();
    try {
      (raceBodyRemap(c) || []).forEach(([nht, body]) => {
        const b = Number(body), n = Number(nht);
        if (!inv.has(b)) inv.set(b, n);
      });
    } catch (e) { }
    return rp.filter(x => !(hideRjw && x && isRjwBodyPartDef(x.def))).map(x => {
      const body = Number(x.i);
      const nht = (x.nht != null) ? Number(x.nht) : (inv.has(body) ? inv.get(body) : body);
      return [nht, `${x.label || x.def} ${x.def}`, x.src || tag];
    }).sort((a, b) => a[0] - b[0]);
  }
  // 没有存过部位表：用导入时记下的 BodyDef（优先当前身体）
  const defs = Array.isArray(race.bodyDefs) ? race.bodyDefs : null;
  const bdName = String(race.bodyDef || '');
  // 只有“本画布真的用自己的 BodyDef”时才列它的部位：
  // 否则（body=Human / 空）会错误地列出模组里机械体那套 17 个部位
  if (defs && defs.length && bdName && !/^human$/i.test(bdName)) {
    const cur = defs.find(d => d.defName === bdName);
    if (cur && cur.parts && cur.parts.length) {
      return cur.parts.filter(x => !(hideRjw && x && isRjwBodyPartDef(x.def))).map(x => [x.i, `${x.label || x.def} ${x.def}`, tag]);
    }
  }
  return HUMAN_PARTS.map(([i, t]) => [i, t, '默认']);
}

/* what the 部位 button shows for a given id */
export function bidLabel(c, bid) {
  if (bid == null || bid < 0) return '— 装饰贴纸 / 虚拟部位（不绑定 BodyDef）';
  const hit = bodyPartList(c).find(([i]) => i === bid);
  if (hit) return `#${bid} ${hit[1]}`;
  // 画布上有些部位存的是种族 BodyDef 下标而不是 NHT 槽位（Moyo 的尾巴 id=63）
  const bp = (c && c.race && Array.isArray(c.race.bodyParts)) ? c.race.bodyParts : [];
  const bodyHit = bp.find(x => Number(x.i) === Number(bid));
  if (bodyHit) return `#${bid} ${bodyHit.label || bodyHit.def} ${bodyHit.def || ''}`.trim();
  return `#${bid}（无此部位）`;
}

/* bodyPartId -> the defName this doll already ships for that part (export becomes Replace) */
export function origDefsByBid(c) {
  const m = new Map();
  if (!c || !c.doll) return m;
  D.bodytypes.filter(b => b.doll === c.doll).forEach(b => (b.parts || []).forEach(p => {
    if (p.bid != null && p.bid >= 0 && !m.has(p.bid)) m.set(p.bid, p.id);
  }));
  return m;
}

/* ASCII part name out of a label like "左耳 Left ear" -> "LeftEar" */
function asciiWords(label) {
  const ascii = String(label || '').replace(/[^\x20-\x7E]+/g, ' ').trim();
  return ascii.split(/\s+/).filter(Boolean)
    .map(w => w.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
}

/* a valid, unique defName for this part: the mod's own name when it has one, else Doll+Part */

/* RimWorld 要求 defName 只能是字母/数字/下划线/短横线：统一净化 */
export function safeDefName(str, fallback) {
  let out = String(str == null ? '' : str).trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!out) out = String(fallback || 'Part');
  if (!/^[A-Za-z_]/.test(out)) out = 'P_' + out;
  return out;
}

/* 名字转 ASCII：拉丁字母/数字保留，中文等转成 uXXXX，保证稳定且唯一 */
export function defNameSlug(name) {
  return String(name == null ? '' : name).replace(/[^\x00-\x7F]/g, ch => {
    const cp = ch.codePointAt(0);
    return 'u' + cp.toString(16);
  });
}

/* 部位 defName：官方部位沿用模组的名字，其余自动=种族名+部位名（只读展示） */
export function partDefName(c, p) {
  if (!c || !p) return '';
  try {
    const orig = origDefsByBid(c).get(p.bid);
    if (orig) return orig;
    if (p.id && originalDefs(c.doll).has(p.id)) return p.id;
  } catch (e) { }
  const head = String(c.doll || c.title || 'Doll');
  const body = defNameSlug(p.name || 'Part');
  let base = safeDefName(head + '_' + body, 'Part');
  // 同一张画布里重名 → 加序号（按部件顺序稳定）
  try {
    const taken = new Set(
      (c.parts || []).filter(x => x !== p).map(x => safeDefName(head + '_' + defNameSlug(x.name || 'Part'), 'Part'))
    );
    try { (c.detached || []).forEach(x => taken.add(safeDefName(head + '_' + defNameSlug(x.name || x.id || 'Part'), 'Part'))); } catch (e) { }
    if (taken.has(base)) {
      let n = 2;
      while (taken.has(base + '_' + n)) n++;
      base = base + '_' + n;
    }
  } catch (e) { }
  return base;
}

export function applyAutoPartId(c, p) {
  if (!c || !p) return;
  try {
    if (origDefsByBid(c).get(p.bid)) return;                 // 官方部位保留
    if (p.id && originalDefs(c.doll).has(p.id)) return;      // 模组已有的 defName 保留
  } catch (e) { }
  p.id = partDefName(c, p);
}

export function defNameFor(c, bid, self) {
  const orig = origDefsByBid(c).get(bid);
  if (orig) return orig;
  if (bid == null || bid < 0) return null;
  const hit = bodyPartList(c).find(([i]) => i === bid);
  const head = String(c.doll || 'Doll').replace(/[^A-Za-z0-9]/g, '') || 'Doll';
  const tail = (hit && asciiWords(hit[1])) || 'Part';
  const base = safeDefName(head + tail, 'Part');
  let name = base, n = 2;
  while (c.parts.some(x => x !== self && x.id === name)) name = base + '_' + (n++);
  return name;
}

/* parts NHT has no def for, but whose index is fixed by the human body order */
const BID_BY_NAME = [
  [/LeftEar$/i, 18], [/RightEar$/i, 19],
  [/LeftEye$/i, 16], [/RightEye$/i, 17],
  [/Nose$/i, 20], [/Jaw$/i, 21], [/Tongue$/i, 22],
];

function bidByName(id) {
  const s0 = String(id || '');
  for (let i = 0; i < BID_BY_NAME.length; i++) if (BID_BY_NAME[i][0].test(s0)) return BID_BY_NAME[i][1];
  return null;
}

export function officialBidFor(id) {
  const map = officialBidMap();
  const s0 = String(id || '');
  const cands = [s0];
  if (s0.indexOf('Milira_') === 0) cands.push(s0.slice(7));
  if (s0.indexOf('Female') !== 0) cands.push('Female' + s0);
  for (let i = 0; i < cands.length; i++) if (map.has(cands[i])) return map.get(cands[i]);
  for (let i = 0; i < cands.length; i++) { const byName = bidByName(cands[i]); if (byName != null) return byName; }
  return null;
}

export function fixCanvasBids(c) {
  if (!c || !Array.isArray(c.parts)) return 0;
  let n = 0;
  c.parts.forEach(p => {
    const want = officialBidFor(p.id) != null ? officialBidFor(p.id) : raceSlotFor(c, p.bid);
    if (want != null && want !== p.bid) { p.bid = want; n++; }
  });
  return n;
}

/* the injector mod hands the race-only parts slots starting at 64, in the race body's own
   order. Keep the editor in sync so nothing has to be typed by hand. */
export function raceSlotFor(c, bid) {
  if (!c || !c.race || !Array.isArray(c.race.bodyParts) || !c.race.bodyParts.length) return null;
  if (bid == null || bid < 0) return null;
  if (bid >= 64) return bid;                 // already a slot
  const human = new Set(HUMAN_SLOTS.map(x => x[0]));
  const list = c.race.bodyParts.slice().sort((a, b) => Number(a.i) - Number(b.i));
  let pos = 0;
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (human.has(String(r.def || ''))) continue;
    if (Number(r.i) === Number(bid)) return 64 + pos;
    pos++;
  }
  return null;
}

// 每个种族只导一条 AddonFollowDef

/* ---------------- NHT 种族部位对照表 ---------------- */
/* NHT 的 64 个标准槽位（顺序 = bodyPartId），和 DLL 里的 NHT_SLOT_DEFS 一致 */
const NHT_SLOT_DEFS = ['Torso','Ribcage','Sternum','Pelvis','Spine','Stomach','Heart','Lung','Lung',
  'Kidney','Kidney','Liver','Neck','Head','Skull','Brain','Eye','Eye','Ear','Ear','Nose','Jaw','Tongue',
  'Shoulder','Clavicle','Arm','Humerus','Radius','Hand','Finger','Finger','Finger','Finger','Finger',
  'Shoulder','Clavicle','Arm','Humerus','Radius','Hand','Finger','Finger','Finger','Finger','Finger',
  'Waist','Leg','Femur','Tibia','Foot','Toe','Toe','Toe','Toe','Toe','Leg','Femur','Tibia','Foot',
  'Toe','Toe','Toe','Toe','Toe'];

/* 用 BodyDef 的原始部位表算对照：[[nhtSlot, bodyIndex], ...]
   注意：导入后 race.bodyParts 已被改写成「NHT 槽位下标」，真正的身体下标只留在 race.bodyDefs 里，
   所以这里优先读 bodyDefs，否则会算成恒等表（Yuran 这种在 Spine 后插了一条尾巴的身体会整体错位）。 */
/* 左/右这类标签归一化：小写、去标点、词序无关（"Left ear" == "ear left"） */
function normBodyLabel(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .trim().split(/\s+/).filter(Boolean).sort().join(' ');
}

function bodyLabelSide(lab) {
  if (!lab) return 0;
  const w = lab.split(' ');
  if (w.includes('left') || lab.includes('左')) return -1;
  if (w.includes('right') || lab.includes('右')) return 1;
  return 0;
}

function bodyLabelOrdinal(lab) {
  if (!lab) return 0;
  if (/pinky|little|小指|小趾/.test(lab)) return 1;
  if (/ring|fourth|无名指|第四趾|四趾/.test(lab)) return 2;
  if (/middle|中指|中趾/.test(lab)) return 3;
  if (/index|second|食指|第二趾|二趾/.test(lab)) return 4;
  if (/thumb|big|拇指|大趾|大脚趾/.test(lab)) return 5;
  return 0;
}

function remapFromBodyParts(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const defs = list.map(x => String((x && x.def) || '').toLowerCase());
  const labs = list.map(x => normBodyLabel(x && x.label));
  const idx = list.map((x, i) => Number.isFinite(Number(x && x.i)) ? Number(x.i) : i);
  const sides = labs.map(bodyLabelSide);
  const ords = labs.map(bodyLabelOrdinal);
  const used = new Array(defs.length).fill(false);
  const slotIdx = new Array(HUMAN_SLOTS.length).fill(-1);
  const take = (slot, hit) => { used[hit] = true; slotIdx[slot] = idx[hit]; };

  // 第一轮：带左右标签的槽位按 def + 标签精确匹配。
  // 人手指/脚趾比种族多一节时（Yuran 是 4 指 3 趾），旧的“退回任意同名部位”会把后面每一格都顶偏一格。
  HUMAN_SLOTS.forEach(([def, label], slot) => {
    const dn = String(def).toLowerCase();
    const ln = normBodyLabel(label);
    if (!ln) return;
    for (let i = 0; i < defs.length; i++) {
      if (used[i] || defs[i] !== dn || labs[i] !== ln) continue;
      take(slot, i); return;
    }
  });
  // Pass 1b-i：按精确 def + 左右侧 + 指/趾序数匹配（如 Anty 的 Left Compound eyes / Left Feeler）
  HUMAN_SLOTS.forEach(([def, label], slot) => {
    if (slotIdx[slot] >= 0) return;
    const dn = String(def).toLowerCase();
    const ln = normBodyLabel(label);
    if (!ln) return;
    const ws = bodyLabelSide(ln);
    const wo = bodyLabelOrdinal(ln);
    for (let i = 0; i < defs.length; i++) {
      if (used[i] || defs[i] !== dn) continue;
      if (ws !== 0 && sides[i] !== ws) continue;
      if (wo !== 0 && ords[i] !== wo) continue;
      take(slot, i); return;
    }
  });
  // Pass 1b-ii：无可识别序数时按精确 def + 同侧出现顺序兜底
  HUMAN_SLOTS.forEach(([def, label], slot) => {
    if (slotIdx[slot] >= 0) return;
    const dn = String(def).toLowerCase();
    const ln = normBodyLabel(label);
    if (!ln) return;
    const ws = bodyLabelSide(ln);
    if (ws === 0) return;
    for (let i = 0; i < defs.length; i++) {
      if (used[i] || defs[i] !== dn || sides[i] !== ws) continue;
      take(slot, i); return;
    }
  });
  // 第二轮：标签缺失（label 就是 defName）的部位按出现顺序补上，只认“没有左右信息”的那些
  HUMAN_SLOTS.forEach(([def, label], slot) => {
    if (slotIdx[slot] >= 0) return;
    const dn = String(def).toLowerCase();
    if (!normBodyLabel(label)) return;
    for (let i = 0; i < defs.length; i++) {
      if (used[i] || defs[i] !== dn) continue;
      if (labs[i] && labs[i] !== dn) continue;
      take(slot, i); return;
    }
  });
  // 第三轮：没有标签的槽位（Torso / Waist 这类）只按 def 取第一个没用过的
  HUMAN_SLOTS.forEach(([def, label], slot) => {
    if (slotIdx[slot] >= 0 || normBodyLabel(label)) return;
    const dn = String(def).toLowerCase();
    for (let i = 0; i < defs.length; i++) {
      if (!used[i] && defs[i] === dn) { take(slot, i); return; }
    }
  });

  const pairs = [];
  slotIdx.forEach((v, slot) => { if (v >= 0) pairs.push([slot, v]); });
  // 种族多出来的部位（尾巴/腮/翅……）排到 64+
  let extra = 64;
  for (let i = 0; i < defs.length; i++) { if (!used[i]) pairs.push([extra++, idx[i]]); }
  return pairs.sort((a, b) => a[0] - b[0]);
}

/* 从画布里记录的种族身体部位表算对照（bodyDefs 缺失时的兜底） */
function raceBodyRemap(c) {
  const rp = (c && c.race && Array.isArray(c.race.bodyParts)) ? c.race.bodyParts : null;
  if (!rp || !rp.length) return null;
  return remapFromBodyParts(rp);
}

/* 确保画布上存着对照表（导入时 / 导出时都会补） */
export function ensureRaceRemap(c) {
  if (!c || c.kind !== 'race' || !c.race) return null;
  const body = c.race.bodyDef;
  if (!body || /^Human$/i.test(body)) return null;
  // 游戏写回来的对照表最准（下标就是 AllParts 顺序），有就优先用
  if (c.race.remapSrc === 'game' && Array.isArray(c.race.remap) && c.race.remap.length) return c.race.remap;
  const bd = (c.race.bodyDefs || []).find(d => d && d.defName === body);
  const pairs = remapFromBodyParts(bd && bd.parts) || raceBodyRemap(c);
  if (!pairs || !pairs.length) return null;
  c.race.remap = pairs;
  c.race.remapBody = body;
  c.race.remapSrc = 'guess';
  return pairs;
}

/* 从 Editor/body-map-<body>.json 读游戏给的对照表（多个画布共用同一个身体时只读一次） */
export async function loadRaceRemaps() {
  if (!LOCAL_HTTP) return 0;
  const cache = new Map();
  let n = 0;
  const list = (S.canvases || []).filter(c => c && c.kind === 'race' && c.race && c.race.bodyDef && !/^Human$/i.test(c.race.bodyDef));
  for (const c of list) {
    const body = c.race.bodyDef;
    let j = cache.get(body);
    if (j === undefined) {
      j = null;
      const urls = ['meta/body-map-' + encodeURIComponent(body) + '.json', 'body-map-' + encodeURIComponent(body) + '.json'];
      for (const u of urls) {
        try {
          const r = await fetch(u, { cache: 'no-store' });
          if (!r.ok) continue;
          const t = await r.json();
          if (t && Array.isArray(t.pairs) && t.pairs.length) { j = t; break; }
        } catch (e) { }
      }
      cache.set(body, j);
    }
    if (!j) continue;
    const pairs = j.pairs.map(p => [Number(p.nht), Number(p.body)]);
    const wasClean = !canvasDirty(c);
    const sameRemap = JSON.stringify(c.race.remap || []) === JSON.stringify(pairs);
    c.race.remap = pairs;
    c.race.remapBody = j.body || body;
    c.race.remapSrc = 'game';
    // 后台同步游戏端 body-map 仅更新参考映射（不再写入补丁 XML），原本干净的画布保持干净
    if (wasClean) { c.savedSig = canvasSig(c); c.sigVer = CANVAS_SIG_VER; }
    if (!sameRemap) n++;
  }
  // 没有游戏对照表的画布，按 BodyDef 原始部位表重算一次（修掉以前算成恒等表的错表）
  let fixed = 0;
  for (const c of list) {
    if (c.race.remapSrc === 'game') continue;
    try { if (ensureRaceRemap(c)) fixed++; } catch (e) { }
  }
  if (n || fixed) persist();
  return n + fixed;
}

function bodyRemapXML(bodyDef, pairs, indent) {
  const pad = indent || '      ';
  const defName = 'NHTCD_BodyRemap_' + String(bodyDef).replace(/[^\w.-]+/g, '_');
  const rows = pairs.map(([a, b]) => pad + '      <li>' + a + ', ' + b + '</li>').join('\n');
  return pad + '<!-- ' + bodyDef + ' · 种族部位对照表（NHT 槽位 → 身体部位下标） -->\n'
    + pad + '<NiceHealthTab.BodyPartIndexesRemap>\n'
    + pad + '  <defName>' + xesc(defName) + '</defName>\n'
    + pad + '  <bodyDefName>' + xesc(bodyDef) + '</bodyDefName>\n'
    + pad + '  <parts>\n' + rows + '\n' + pad + '  </parts>\n'
    + pad + '</NiceHealthTab.BodyPartIndexesRemap>';
}
