/* ==========================================================================
   services/race-import.js
   ========================================================================== */

import { D } from '../core/data.js';
import { canvasBounds } from '../core/geometry.js';
import { persist, pushHistory } from '../core/history.js';
import { EXT, RT, S, uid } from '../core/state.js';
import { imgDim, prettyAsset } from '../core/texture-cache.js';
import { esc, icon, norm, num } from '../core/utils.js';
import { HUMAN_SLOTS, defFromLabel, ensureRaceRemap, fixBidsWithMap, loadBodyMap, nhtSlotMap } from '../domain/body-map.js';
import { addonArtForPart, markFollowParts } from '../domain/gene-bake.js';
import { HAIR_BACK_DIRS, detectHarHair, hairIsBackName, hairIsSideDirName, hairPathIsBackDir, isAddonHairPath, setHairs } from '../domain/hair.js';
import { canvasFromBodytype, removeRJW } from '../domain/model.js';
import { revealKindLayers } from '../domain/part-actions.js';
import { directChildText } from '../domain/variant.js';
import { saveAllCanvasFiles } from './canvas-store.js';
import { customCatFor } from './custom-textures.js';
import { LOCAL_HTTP } from './host-api.js';
import { renderInspector } from '../ui/inspector.js';
import { addRaceAssets } from '../ui/library-pane.js';
import { openModal, toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { renderAll } from '../ui/render-root.js';
import { fitView, renderStage } from '../ui/stage.js';

/* ==========================================================================
   race mod import
   ========================================================================== */
const RACE_SAFE = /torso|head|neck|arm|hand|finger|thumb|pinky|ring|middle|index|leg|foot|feet|toe|eye|ear|nose|jaw|tongue|brain|heart|lung|kidney|liver|stomach|spine|rib|chest|pelvis|hip|shoulder|clavicle|skull|sternum|utility|teeth/i;

/* ---- HAR bodyAddons：部位挂件、条件与扩展贴图（基因 / 体型 / Hediff） ----
   一条 addon = 画在某个 BodyPart 上的一层；extendedGraphics 是“条件 → 换图”。
   这里把它拍平成：base path + [{path, conds:{genes,bodyTypes,hediffs}}]。 */
function collectAddonGraphicRules(eg, conds, out) {
  if (!eg) return;
  Array.from(eg.children || []).forEach(ch => {
    const tag = String(ch.tagName || '');
    const forAttr = String(ch.getAttribute('For') || '').trim();
    if (!forAttr) return;
    const c2 = {
      genes: (conds.genes || []).slice(),
      bodyTypes: (conds.bodyTypes || []).slice(),
      hediffs: (conds.hediffs || []).slice(),
    };
    if (/Gene$/i.test(tag)) c2.genes.push(forAttr);
    else if (/BodyType$/i.test(tag)) c2.bodyTypes.push(forAttr);
    else if (/^Body$/i.test(tag)) c2.bodyTypes.push(forAttr);
    else if (/Hediff$/i.test(tag)) c2.hediffs.push(forAttr);
    else return;
    const sub = ch.querySelector(':scope > extendedGraphics');
    const pathEl = ch.querySelector(':scope > path');
    let p = pathEl ? String(pathEl.textContent || '').trim() : '';
    if (!p && !sub) {
      const t = String(ch.textContent || '').trim();
      if (t && t.indexOf('<') < 0) p = t.split('\n')[0].trim();
    }
    if (p) out.push({ path: p, conds: c2, order: out.length });
    if (sub) collectAddonGraphicRules(sub, c2, out);
  });
}

export function parseAddonNode(li, order) {
  if (!li) return null;
  const path = directChildText(li, 'path');
  if (!path) return null;
  const bp = li.querySelector(':scope > conditions > BodyPart');
  const bodyPartLabel = bp ? (directChildText(bp, 'bodyPartLabel') || '') : '';
  const bodyPartDef = bp ? (directChildText(bp, 'bodyPart') || directChildText(bp, 'bodyPartDef') || '') : '';
  const rules = [];
  collectAddonGraphicRules(li.querySelector(':scope > extendedGraphics'), {}, rules);
  const south = li.querySelector(':scope > offsets > south');
  const layerOffset = south ? num(directChildText(south, 'layerOffset'), NaN) : NaN;
  return {
    name: directChildText(li, 'name'),
    path,
    shaderType: directChildText(li, 'shaderType'),
    colorChannel: directChildText(li, 'colorChannel'),
    inFrontOfBody: /true/i.test(directChildText(li, 'inFrontOfBody')),
    alignWithHead: /true/i.test(directChildText(li, 'alignWithHead')),
    bodyPartLabel, bodyPartDef,
    layerOffset: Number.isFinite(layerOffset) ? layerOffset : NaN,
    rules,
    order: order == null ? 0 : order,
  };
}

/* t55-B6：BodyDef 选择用的小工具（只读 XML 节点，不改数据） */
function bodyDefCoreName(node) {
  try { return String(node.querySelector(':scope > corePart')?.textContent || '').trim(); } catch (e) { return ''; }
}

function bodyDefPartNames(node) {
  const set = new Set();
  try {
    Array.from(node.querySelectorAll('parts li')).forEach(li => {
      const n = String(li.querySelector(':scope > def')?.textContent || li.textContent || '').trim();
      if (n) set.add(n);
    });
  } catch (e) { }
  return set;
}

function countBodyParts(node) {
  let n = 0;
  try {
    const walk = (el, d) => {
      if (!el || d > 6) return;
      n++;
      const l = el.querySelector(':scope > parts');
      if (l) Array.from(l.children).forEach(li => walk(li.querySelector(':scope > part') || li, d + 1));
    };
    walk(node.querySelector(':scope > corePart'), 0);
  } catch (e) { }
  return n;
}

// t55-B6：没有 race.body 可依据时的挑选顺序（cand: {dn,n,core,parts}）
// ② defName 与种族 defName 同名 ③ corePart 真在自己的 parts 里（自洽，排除机械体等残缺定义）④ parts 最多
function pickManualBodyDef(cand, raceDefName) {
  if (!Array.isArray(cand) || !cand.length) return null;
  const rd = norm(String(raceDefName || ''));
  const selfOk = (c) => !!c.core && !!c.parts && c.parts.has(c.core);
  return (rd && cand.find(c => norm(c.dn) === rd))
    || cand.filter(selfOk).sort((a, b) => b.n - a.n)[0]
    || cand.slice().sort((a, b) => b.n - a.n)[0]
    || null;
}

// t144：种族只写 ParentName="Human"、模组内没有 BodyDef 时，用编辑器自带的 body-map 合成部位表。
// 只读 meta/body-map-<body>.json；文件不存在/内容不匹配就返回 null，绝不拿别的身体硬套。
async function fetchBodyMapFor(bodyName) {
  const want = String(bodyName || '').trim();
  if (!want) return null;
  const urls = [
    'meta/body-map-' + encodeURIComponent(want) + '.json',
    'meta/body-map.json',
  ];
  for (const u of urls) {
    try {
      const r = await fetch(u, { cache: 'no-store' });
      if (!r.ok) continue;
      const j = await r.json();
      if (!j || !Array.isArray(j.pairs) || !j.pairs.length) continue;
      if (String(j.body || '').trim().toLowerCase() !== want.toLowerCase()) continue;
      return j;
    } catch (e) { }
  }
  return null;
}

export async function parseRaceMod(files, extraBodyFiles, forcedBodyDef) {
  const list = Array.from(files);
  if (!list.length) throw new Error('文件夹为空');
  const paths = list.map(f => String(f.__relPath || f.webkitRelativePath || f.name || '').replace(/\\/g, '/'));
  const first = new Set(paths.map(p => p.split('/')[0]));
  const KNOWN_DIRS = ['About', 'Defs', 'Textures', 'Languages', 'Patches', 'Assemblies', 'Sounds', 'Preview', 'Source'];
  let rootPrefix = '';
  if (first.size === 1) {
    const seg = [...first][0];
    if (!KNOWN_DIRS.includes(seg)) rootPrefix = seg + '/';
  }
  const root = rootPrefix ? rootPrefix.slice(0, -1) : (paths[0].split('/')[0] || 'mod');
  const map = new Map();
  list.forEach((f, i) => map.set(paths[i].replace(rootPrefix, ''), f));

  let modName = root, packageId = '', author = '';
  const aboutFile = [...map.entries()].find(([k]) => /^About\/About\.xml$/i.test(k));
  if (aboutFile) {
    try {
      const doc = new DOMParser().parseFromString(await aboutFile[1].text(), 'text/xml');
      const rootEl = doc && doc.documentElement;
      modName = directChildText(rootEl, 'name') || (doc.querySelector('name') || {}).textContent?.trim() || modName;
      packageId = directChildText(rootEl, 'packageId') || (doc.querySelector('packageId') || {}).textContent?.trim() || '';
      author = directChildText(rootEl, 'author') || (doc.querySelector('author') || {}).textContent?.trim() || '';
    } catch (e) { /* ignore */ }
  }

  // t101：按 LoadFolders.xml 只扫描实际会加载的目录（例如 Miho 的 Experimental/ 未加载）
  let allowedFolders = null;
  try {
    const lfEntry = [...map.entries()].find(([k]) => /^LoadFolders\.xml$/i.test(k));
    if (lfEntry) {
      const lfDoc = new DOMParser().parseFromString(await lfEntry[1].text(), 'text/xml');
      const vkeys = Array.from(lfDoc.querySelectorAll('loadFolders > *'))
        .map(n => String(n.tagName || '').toLowerCase()).filter(k => /^v\d+(\.\d+)*$/.test(k));
      vkeys.sort((a, b) => {
        const pa = a.slice(1).split('.').map(Number), pb = b.slice(1).split('.').map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
        return 0;
      });
      const pick = vkeys[vkeys.length - 1];
      if (pick) {
        const box = lfDoc.querySelector('loadFolders > ' + pick);
        const set = new Set(['about', 'defs', 'textures', 'languages', 'patches', 'assemblies', 'sounds', 'preview', 'source']);
        Array.from(box ? box.children : []).forEach(li => {
          if (li.attributes && li.attributes.length) return;   // 条件目录（IfModActive 等）无法判定，保守跳过
          const v = String(li.textContent || '').trim().replace(/^\.?\//, '').replace(/\/+$/, '');
          if (v) set.add(v.split('/')[0].toLowerCase());
        });
        allowedFolders = set;
      }
    }
  } catch (e) { allowedFolders = null; }
  const inAllowed = (k) => {
    if (!allowedFolders) return true;
    return allowedFolders.has(String(k).split('/')[0].toLowerCase());
  };
  const allXml = [...map.entries()].filter(([k]) => /(^|\/)Defs\/.*\.xml$/i.test(k) && inAllowed(k));
  const verDirs = [...new Set(allXml.map(([k]) => k.split('/')[0]).filter(s => /^\d+\.\d+$/.test(s)))].sort();
  const preferredVer = verDirs[verDirs.length - 1];
  const xmls = (preferredVer
    ? allXml.filter(([k]) => k.startsWith(preferredVer + '/') || !/^\d+\.\d+\//.test(k))
    : allXml).slice(0, 900);
  const hairDefXmls = [];          // <HairDef> 定义（原版发型）
  const hairDefList = [];          // HairDef 的 defName / texPath / label（导入后能直接列出发型）
  const geneLabels = new Map();    // GeneDef defName -> label（基因外观命名用）
  const raceCandidates = [];
  let modHasHairAddon = false;     // 模组里是否有 hair bodyAddon（可能在父级 def 上）
  let bodyDef = null;
  const bodyDefs = new Map();
  const bodyTypeDefs = new Map();
  const thingDefNodes = [];        // 所有 ThingDef 节点（按 defName / Name 建索引，供 ParentName 继承解析）
  const xenoDefs = new Map();      // XenotypeDef：只定义异种、不改种族的模组（如 Expie）靠它导入
  // 种族候选的字段解析：「自带 <race>」与「从父级继承 <race>」两种来源共用
  const buildRaceCandidate = (node, tag, raceNode, defName, baseNode) => {
    const hosts = [raceNode, node, baseNode].filter(Boolean);
    const addonHost = hosts.find(n => n.querySelector('bodyAddons')) || null;
    let addonPaths = [];
    let addonList = [];
    try {
      const ba = addonHost ? addonHost.querySelector('bodyAddons') : null;
      if (ba) {
        Array.from(ba.querySelectorAll('li')).forEach(li => {
          const pn = li.querySelector('path');
          if (!pn) return;
          const v = (pn.textContent || '').trim();
          if (!v) return;
          addonPaths.push(v);
          const lo = li.querySelector('offsets > south > layerOffset') || li.querySelector('layerOffset');
          const inf = li.querySelector('inFrontOfBody');
          addonList.push({
            path: v,
            layer: lo ? parseFloat(lo.textContent) : NaN,
            front: inf ? /true/i.test(inf.textContent) : null
          });
        });
      }
    } catch (e) { }
    const parentName = node.getAttribute('ParentName') || '';
    const hairAddon = addonPaths.some(v => /hair/i.test(v))
      || (!!parentName && modHasHairAddon);   // 继承自父级 def 的 bodyAddons
    const addons = [];
    try {
      const ba = addonHost ? addonHost.querySelector('bodyAddons') : null;
      if (ba) {
        Array.from(ba.querySelectorAll(':scope > li')).forEach((li, i) => {
          const a = parseAddonNode(li, i);
          if (a) addons.push(a);
        });
      }
    } catch (e) { }
    const labelOf = (n) => n ? (n.querySelector(':scope > label')?.textContent?.trim() || '') : '';
    return {
      defName,
      label: labelOf(node) || labelOf(baseNode) || defName,
      body: raceNode.querySelector(':scope > body')?.textContent?.trim() || '',
      kind: tag,
      parentName,
      addonPaths,
      addonList,
      addons,
      hairAddon,
      bodyTypes: (() => {
        try {
          const bt = raceNode.querySelector('bodyTypes');
          return bt ? Array.from(bt.querySelectorAll(':scope > li')).map(x => String(x.textContent || '').trim()).filter(Boolean) : [];
        } catch (e) { return []; }
      })(),
      bodyTypeRefs: (() => {
        try {
          return Array.from(node.querySelectorAll('BodyType'))
            .map(x => String(x.getAttribute('For') || '').trim())
            .filter(Boolean);
        } catch (e) { return []; }
      })(),
      inheritedFrom: baseNode ? (baseNode.getAttribute('Name') || '') : ''
    };
  };
  for (const [k, f] of xmls) {
    if (f.size > 2.5 * 1024 * 1024) continue;
    let text;
    try { text = await f.text(); } catch (e) { continue; }
    if (!/ThingDef|BodyDef|BodyTypeDef|HairDef|GeneDef|XenotypeDef|bodyAddons/.test(text)) continue;
    if (!modHasHairAddon && /bodyAddons[\s\S]{0,6000}?<path>[^<]*Hair/i.test(text)) modHasHairAddon = true;
    let doc;
    try { doc = new DOMParser().parseFromString(text, 'text/xml'); } catch (e) { continue; }
    if (!doc || doc.querySelector('parsererror')) continue;
    Array.from(doc.documentElement.children).forEach(node => {
      const tag = node.tagName || '';
      if (/ThingDef$/.test(tag) || /AlienRace/.test(tag) && /ThingDef/.test(tag)) {
        const raceNode = node.querySelector(':scope > race');
        const defName = node.querySelector(':scope > defName')?.textContent?.trim();
        thingDefNodes.push({
          node, tag,
          defName: defName || '',
          nameAttr: node.getAttribute('Name') || '',
          parentName: node.getAttribute('ParentName') || '',
          hasRace: !!raceNode,
          abstract: String(node.getAttribute('Abstract') || '').toLowerCase() === 'true'
        });
        if (raceNode && defName) raceCandidates.push(buildRaceCandidate(node, tag, raceNode, defName, null));
      }
      if (/(^|\.)HairDef$/.test(tag)) {
        hairDefXmls.push(node);
        const dn = node.querySelector(':scope > defName')?.textContent?.trim() || '';
        const tp = node.querySelector(':scope > texPath')?.textContent?.trim() || '';
        const lb = node.querySelector(':scope > label')?.textContent?.trim() || '';
        if (dn && !hairDefList.some(h => h.defName === dn)) hairDefList.push({ defName: dn, texPath: tp, label: lb });
      }
      if (/(^|\.)GeneDef$/.test(tag)) {
        const dn = node.querySelector(':scope > defName')?.textContent?.trim();
        if (dn && !geneLabels.has(dn)) {
          geneLabels.set(dn, node.querySelector(':scope > label')?.textContent?.trim()
            || node.querySelector(':scope > labelShortAdj')?.textContent?.trim() || '');
        }
      }
      if (/(^|\.)BodyTypeDef$/.test(tag)) {
        const dn = node.querySelector(':scope > defName')?.textContent?.trim();
        if (dn) {
          bodyTypeDefs.set(dn, {
            defName: dn,
            label: node.querySelector(':scope > label')?.textContent?.trim() || '',
            graphic: node.querySelector(':scope > bodyNakedGraphicPath')?.textContent?.trim() || '',
            parentName: node.getAttribute('ParentName') || '',
          });
        }
      }
      if (/(^|\.)BodyDef$/.test(tag)) {
        const defName = node.querySelector(':scope > defName')?.textContent?.trim();
        if (defName) bodyDefs.set(defName, node);
      }
      // 只做异种（xenotype）的模组没有自己的种族 ThingDef：Expie 这种挂原版 Human 身体，
      // 换的是 FurDef / HeadTypeDef / 基因 renderNode 的贴图。旧逻辑只找种族，整档识别不到。
      if (/(^|\.)XenotypeDef$/.test(tag) && !/XenotypeIconDef$/.test(tag)) {
        const defName = node.querySelector(':scope > defName')?.textContent?.trim();
        if (defName && !xenoDefs.has(defName)) {
          xenoDefs.set(defName, {
            defName,
            label: node.querySelector(':scope > label')?.textContent?.trim() || defName,
            iconPath: node.querySelector(':scope > iconPath')?.textContent?.trim() || '',
            genes: Array.from(node.querySelectorAll(':scope > genes > li'))
              .map(li => String(li.textContent || '').trim()).filter(Boolean),
          });
        }
      }
    });
  }
  // —— XML 继承（ParentName）：很多 HAR 种族把 <race>/<body> 写在 Abstract 基类里，
  //    具体种族只写 defName + ParentName（Nivarian 的 NivarianRace_Pawn 就是这样）。
  //    旧逻辑只认「自己身上有 <race>」的 def，这类种族会整条消失，
  //    最后被同模组里的机械体 / 载具 BodyDef 顶替 —— 表现就是「识别不到身体」。
  if (thingDefNodes.length) {
    const byName = new Map();
    for (const t of thingDefNodes) {
      if (t.defName && !byName.has(t.defName)) byName.set(t.defName, t);
      if (t.nameAttr && !byName.has(t.nameAttr)) byName.set(t.nameAttr, t);
    }
    const raceOfChain = (t) => {
      let cur = t;
      const seen = new Set([t]);
      for (let d = 0; d < 12 && cur && cur.parentName; d++) {
        const p = byName.get(String(cur.parentName).trim());
        if (!p || seen.has(p)) return null;
        seen.add(p);
        if (p.hasRace) return p;
        cur = p;
      }
      return null;
    };
    for (const t of thingDefNodes) {
      if (!t.defName || t.hasRace || t.abstract) continue;
      const base = raceOfChain(t);
      if (!base) continue;
      const raceNode = base.node.querySelector(':scope > race');
      if (!raceNode) continue;
      raceCandidates.push(buildRaceCandidate(t.node, t.tag, raceNode, t.defName, base.node));
    }
  }
  // t144：种族没写 <race><body>、只靠 ParentName 继承（Seraphim Viska 的 AG_Race_Angel
  // 就是 ParentName="Human"）时，沿继承链把祖先的 body 拿过来。链断在模组外且父级是
  // Human/Humanlike 的，按原版 Human 身体处理；模组内没有任何 BodyDef 也不会硬套别的身体。
  if (raceCandidates.length && thingDefNodes.length) {
    const byName2 = new Map();
    for (const t of thingDefNodes) {
      if (t.defName && !byName2.has(t.defName)) byName2.set(t.defName, t);
      if (t.nameAttr && !byName2.has(t.nameAttr)) byName2.set(t.nameAttr, t);
    }
    const bodyOf = (t) => {
      const b = t && t.node && t.node.querySelector(':scope > race > body');
      return b ? String(b.textContent || '').trim() : '';
    };
    const inheritedBody = (rc) => {
      let cur = byName2.get(rc.defName) || null;
      let pn = rc.parentName || '';
      const seen = new Set();
      for (let d = 0; d < 12 && cur; d++) {
        if (seen.has(cur)) break;
        seen.add(cur);
        const parent = byName2.get(String(cur.parentName || '').trim()) || null;
        if (!parent) { pn = String(cur.parentName || '').trim(); break; }
        const b = bodyOf(parent);
        if (b) return b;
        cur = parent;
      }
      if (/^(human|humanlike)$/i.test(pn)) return 'Human';
      return '';
    };
    raceCandidates.forEach(rc => { if (!rc.body) rc.body = inheritedBody(rc); });
    const isNonHumanlikeRace = (rc) => {
      if (!rc) return false;
      if (/AlienRace/i.test(rc.kind || '')) return false;
      let cur = byName2.get(rc.defName) || null;
      const seen = new Set();
      let extParent = String(rc.parentName || '').trim();
      for (let d = 0; d < 12 && cur; d++) {
        if (seen.has(cur)) break;
        seen.add(cur);
        const rn = cur.node && cur.node.querySelector(':scope > race');
        if (rn) {
          const intel = String(rn.querySelector(':scope > intelligence')?.textContent || '').trim();
          const think = String(rn.querySelector(':scope > thinkTreeMain')?.textContent || '').trim();
          if (/^humanlike$/i.test(intel) || /^humanlike$/i.test(think)) return false;
          if (/^(animal|tooluser)$/i.test(intel)) return true;
          const flesh = String(rn.querySelector(':scope > fleshType')?.textContent || '').trim();
          if (/^(mechanoid|insectoid|entitymechanical)$/i.test(flesh)) return true;
          if (rn.querySelector(':scope > trainability, :scope > packAnimal, :scope > herdAnimal, :scope > predator, :scope > maxMechEnergy, :scope > mechWeightClass')) {
            return true;
          }
          const ls = String(rn.querySelector(':scope > lifeStageAges')?.textContent || '');
          if (/(Mechanoid|AnimalBaby|AnimalJuvenile|AnimalAdult)/i.test(ls)) return true;
        }
        const pn = String(cur.parentName || '').trim();
        if (pn && /(Animal|Mechanoid|MechBase|BaseMech|Insect|Dryad|Vehicle)/i.test(pn) && !/humanlike/i.test(pn)) {
          return true;
        }
        const parent = pn ? (byName2.get(pn) || null) : null;
        if (!parent) { extParent = pn; break; }
        cur = parent;
      }
      if (extParent && /(Animal|Mechanoid|MechBase|BaseMech|Insect|Dryad|Vehicle)/i.test(extParent) && !/humanlike/i.test(extParent)) {
        return true;
      }
      if (/^(Quadruped|Bird|Snake|BeetleLike|Monkey|Mechanical|Mech_|Lancer|Scyther|Pikeman|Centipede|Termite|Mantis)/i.test(String(rc.body || ''))) {
        return true;
      }
      if (/(animal|mechanoid|mech_|_mech|insect)/i.test(String(rc.defName || '')) && !/humanlike/i.test(String(rc.defName || ''))) {
        return true;
      }
      return false;
    };
    raceCandidates.forEach(rc => { rc.nonHumanlike = isNonHumanlikeRace(rc); });
  }

  // t52：手动指定的 BodyDef 文件夹（用户单独选的那个目录）优先并入 bodyDefs，同名覆盖
  const manualBodyDefs = new Set();
  if (extraBodyFiles && extraBodyFiles.length) {
    for (const f of extraBodyFiles) {
      let doc;
      try { doc = new DOMParser().parseFromString(await f.text(), 'text/xml'); } catch (e) { continue; }
      if (!doc || doc.querySelector('parsererror')) continue;
      let nodes = Array.from(doc.querySelectorAll('BodyDef'));
      if (!nodes.length) nodes = Array.from(doc.getElementsByTagName('BodyDef'));
      nodes.forEach(node => {
        const defName = node.querySelector(':scope > defName')?.textContent?.trim();
        if (!defName) return;
        bodyDefs.set(defName, node);
        manualBodyDefs.add(defName);
      });
    }
  }
  // prefer an alien-race def whose body is defined by this mod and actually has parts
  // 同一个 defName 可能在 Cont/ 和 1.7/ 里各写一份（搬运/版本目录）→ 只保留一份
  const seenRace = new Map();
  for (const rc of raceCandidates) {
    const prev = seenRace.get(rc.defName);
    if (!prev) { seenRace.set(rc.defName, rc); continue; }
    if (!prev.body && rc.body) seenRace.set(rc.defName, rc);   // 优先留有 body 的那条
  }
  const uniqRaces = [...seenRace.values()];

  const scored = uniqRaces.map(r => {
    let s = 0;
    let n = 0;
    if (/AlienRace/.test(r.kind)) s += 10;
    if (r.body && bodyDefs.has(r.body)) {
      s += 8;
      const partsNode = bodyDefs.get(r.body).querySelector(':scope > corePart');
      const sel = partsNode ? partsNode.querySelectorAll('parts li').length : 0;
      s += Math.min(sel, 40) * 0.5;
      // 真实部位数（countBodyParts 走部位树）：只用于同分时判断“身体是否明显更大”。
      // 旧选择器会把嵌套 li 重复计数（Nivarian_Body 67 个部位被算成 164），
      // 所有种族都顶到 40 的上限、分数打平，最后只能按扫描顺序随便挑一个。
      n = countBodyParts(bodyDefs.get(r.body));
    }
    if (/human/i.test(r.defName)) s -= 20;
    if (r.nonHumanlike) s -= 12;
    else if (/animal|mechanoid|insect/i.test(r.defName)) s -= 6;
    return { r, s, n };
  }).sort((a, b) => {
    if (b.s !== a.s) return b.s - a.s;
    // 同分时：只有身体部位数差到 1.5 倍以上才改选（Nivarian 67 vs 机械体 33），
    // 差别不大的同族变体（Epona 81/80/64）保留原有扫描顺序，避免导入默认值漂移。
    const big = Math.max(a.n, b.n), small = Math.min(a.n, b.n);
    if (small > 0 && big >= small * 1.5) return b.n - a.n;
    return 0;
  });
  const race = scored.length ? scored[0].r : null;
  if (race && race.body && bodyDefs.has(race.body)) bodyDef = bodyDefs.get(race.body);
  // t55-B6：用户在弹窗里显式指定的身体定义优先于任何启发式
  if (forcedBodyDef && bodyDefs.has(forcedBodyDef)) {
    bodyDef = bodyDefs.get(forcedBodyDef);
    try { console.warn('[NHT 编辑器] bodyDef forced by user:', forcedBodyDef, countBodyParts(bodyDef)); } catch (e) { }
  }
  if (!bodyDef && bodyDefs.size) {
    // 种族写了 body 但本模组没有这个 BodyDef（Monolyn 用 Human 就是这样）：
    // 绝对不能拿模组里别的 BodyDef（机械体 / 载具）硬套 —— 只按名字猜，猜不到就留空
    const nameOf = r => norm(((r && r.defName) || '') + ((r && r.label) || ''));
    const rk = nameOf(race) || '';
    for (const [dn, node] of bodyDefs) {
      const n = norm(dn);
      if (!n) continue;
      if (rk && (rk.includes(n) || n.includes(norm(race && race.defName)) || n.includes(norm(race && race.label)))) {
        bodyDef = node;
        break;
      }
    }
    // 只有“种族根本没写 body”才允许唯一 BodyDef 兜底；写了别的 body 就宁可不导部位
    if (!bodyDef && (!race || !race.body) && bodyDefs.size === 1) bodyDef = bodyDefs.values().next().value;
  }
  // t52：race.body 匹配不到、而用户给了 BodyDef 文件夹 —— 从其中挑一个并说明
  // t55-B6：挑选顺序改为 ②defName 与种族同名 ③corePart 确实在自己的 parts 里（自洽）
  //          ④parts 最多；并在 toast/console 里写清用了哪个 defName 与部位数。
  if (!bodyDef && manualBodyDefs.size) {
    const cand = [];
    manualBodyDefs.forEach(dn => {
      const node = bodyDefs.get(dn);
      if (!node) return;
      cand.push({ dn, node, n: countBodyParts(node), core: bodyDefCoreName(node), parts: bodyDefPartNames(node) });
    });
    if (cand.length) {
      const pick = pickManualBodyDef(cand, (race && race.defName) || '');
      if (pick) {
        bodyDef = pick.node;
        try { toast(`没匹配到种族写的 BodyDef，已用手动文件夹里的「${pick.dn}」（${pick.n} 个部位）`); } catch (e) { }
        try { console.warn('[NHT 编辑器] bodyDef fallback to manual folder:', pick.dn, pick.n, 'core=', pick.core); } catch (e) { }
      }
    }
  }

  // 有些模组只在 Languages/*/DefInjected/BodyPartDef 里给部位起名（本体 label 是英文甚至缺失）
  const injLabels = new Map();
  {
    const order = ['ChineseSimplified (简体中文)', 'ChineseSimplified', 'ChineseTraditional (繁體中文)', 'ChineseTraditional'];
    const files = [...map.entries()]
      .filter(([k]) => /(^|\/)(\d+\.\d+\/)?Languages\/[^/]+\/DefInjected\/BodyPartDef\/.*\.xml$/i.test(k));
    const rank = (k) => {
      const m = k.match(/Languages\/([^/]+)\//i);
      const lang = m ? m[1] : '';
      const i = order.indexOf(lang);
      if (i >= 0) return i;
      return /(^|\/)English/i.test(k) ? 50 : 20;
    };
    files.sort((a, b) => rank(a[0]) - rank(b[0]));
    for (const [, f] of files) {
      let doc;
      try { doc = new DOMParser().parseFromString(await f.text(), 'text/xml'); } catch (e) { continue; }
      if (!doc || doc.querySelector('parsererror')) continue;
      Array.from(doc.documentElement.children).forEach(node => {
        const m = (node.tagName || '').match(/^(.+)\.label$/);
        if (!m) return;
        const dn = m[1].trim();
        const val = (node.textContent || '').trim();
        if (dn && val && !injLabels.has(dn)) injLabels.set(dn, val);
      });
    }
  }

  // t144：没有一个可用的 BodyDef，但种族确实声明了 body（例如 Human）→ 用 body-map 合成
  // 一张只读部位表。这样导入弹窗能显示 BodyDef=Human / 64 个槽位，画布也能按 Human 建表。
  let synthBodyName = '', synthBodyLabel = '', synthParts = [];
  if (!bodyDef && race && race.body) {
    const bm = await fetchBodyMapFor(race.body);
    if (bm) {
      synthBodyName = String(bm.body || race.body).trim();
      synthBodyLabel = /^human$/i.test(synthBodyName) ? '原版人类（Human）' : synthBodyName;
      synthParts = bm.pairs.map((p, idx) => {
        const def = String((p && p.def) || '').trim();
        const bi = Number(p && p.body);
        return {
          defName: def, label: injLabels.get(def) || def, depth: 0, parent: '',
          index: Number.isFinite(bi) && bi >= 0 ? bi : idx,
        };
      }).filter(x => x.defName);
    }
  }

  const parts = [];
  if (bodyDef) {
    const readNode = (node, depth, parentName) => {
      const defName = node.querySelector(':scope > defName')?.textContent?.trim()
        || node.querySelector(':scope > def')?.textContent?.trim()
        || node.querySelector(':scope > customLabel')?.textContent?.trim() || '';
      const label = injLabels.get(defName)
        || node.querySelector(':scope > customLabel')?.textContent?.trim()
        || node.querySelector(':scope > label')?.textContent?.trim() || defName;
      if (!defName && !label) return;
      parts.push({ defName, label, depth, parent: parentName });
      const listNode = node.querySelector(':scope > parts');
      if (!listNode || depth > 6) return;
      Array.from(listNode.children).forEach(li => {
        readNode(li.querySelector(':scope > part') || li, depth + 1, label || defName);
      });
    };
    const core = bodyDef.querySelector(':scope > corePart');
    if (core) readNode(core, 0, '');
  } else if (synthParts.length) {
    synthParts.forEach(p => parts.push({ defName: p.defName, label: p.label, depth: 0, parent: '', index: p.index }));
  }

  // texture index: any /Textures/*.png, keyed by file basename
  // 同一个贴图可能在 Cont/ 与 1.7/ 各有一份 → 按“版本目录优先级”去重
  const allTex = [...map.keys()].filter(k => /(^|\/)Textures\/.*\.png$/i.test(k));
  const texSeen = new Map();
  for (const k of allTex) {
    // 只按“去掉版本目录后的完整路径”去重：Content/ 与 1.6/ 视为同一张，
    // 但 Hair/ 与 Hair/PureBlood/ 下的同名文件必须都保留
    const norm2 = k.replace(/^\d+\.\d+\//, '').toLowerCase();
    const prev = texSeen.get(norm2);
    if (!prev) { texSeen.set(norm2, k); continue; }
    const pref = v => (preferredVer && v.startsWith(preferredVer + '/') ? 0 : 1);
    if (pref(k) < pref(prev)) texSeen.set(norm2, k);
  }
  const tex = [...texSeen.values()];
  // t115：按“文件名 token 边界”匹配，别再让 headgearnorth 里的 ear 命中耳朵。
  // 以前用 base.includes(key)，Ear 的 key 是 "ear"，"headgearnorth" 含 ear 且 endsWith("earnorth")
  // 直接拿 6 分 → Yuran 的左右耳被配成头盔贴图，整个导入结果看着就是“乱的”。
  const texIndex = tex.map(k => {
    const file = k.split('/').pop().replace(/\.png$/i, '');
    return { path: k, raw: String(file).toLowerCase(), base: norm(file) };
  });
  const SIDE_TAIL = /^(l|r|c)?\d*$/;
  const tokenHit = (raw, key) => {
    const toks = String(raw).split(/[^a-z0-9]+/).filter(Boolean);
    let best = 0;
    for (const tk of toks) {
      if (tk === key) return 2;
      if (tk.startsWith(key) && SIDE_TAIL.test(tk.slice(key.length))) best = Math.max(best, 1);
    }
    return best;
  };
  const isApparelTex = k => /(^|\/)apparel\//i.test(k);
  const findTex = key => {
    if (!key) return null;
    let exact = null, best = null, bestScore = 0;
    for (const t of texIndex) {
      if (isApparelTex(t.path)) continue;
      if (t.base === key) { exact = t; break; }
      const hit = tokenHit(t.raw, key);
      if (!hit) continue;
      let score = hit === 2 ? 5 : 2;
      if (hit === 2 && /[^a-z0-9]/.test(t.raw) === false) score += 0;
      if (/(^|[^a-z])(north|south|east|west)([^a-z]|$)/.test(t.raw)) score += 1;
      if (/_?body/.test(t.base)) score += 1;
      if (score > bestScore) { bestScore = score; best = t; }
    }
    return exact || best;
  };
  const matchParts = list => {
    const matched = [];
    list.forEach(p => {
      const keys = [norm(p.label), norm(p.defName)].filter(Boolean);
      for (const key of keys) {
        const hit = findTex(key);
        if (hit) {
          const idx = hit.path.lastIndexOf('/Textures/');
          const after = idx >= 0 ? hit.path.slice(idx + '/Textures/'.length) : hit.path.replace(/^.*?Textures\//, '');
          p.texture = after.replace(/\.png$/i, '');
          p.textureFile = map.get(hit.path);
          matched.push(p);
          return;
        }
      }
    });
    return matched;
  };
  const matched = matchParts(parts);

  // every race this mod defines, so the caller can offer a choice
  const readParts = node => {
    const out = [];
    if (!node) return out;
    const walk = (n, depth, parentName) => {
      const defName = n.querySelector(':scope > defName')?.textContent?.trim()
        || n.querySelector(':scope > def')?.textContent?.trim()
        || n.querySelector(':scope > customLabel')?.textContent?.trim() || '';
      const label = injLabels.get(defName)
        || n.querySelector(':scope > customLabel')?.textContent?.trim()
        || n.querySelector(':scope > label')?.textContent?.trim() || defName;
      if (!defName && !label) return;
      out.push({ defName, label, depth, parent: parentName, index: out.length });
      const listNode = n.querySelector(':scope > parts');
      if (!listNode || depth > 6) return;
      Array.from(listNode.children).forEach(li => walk(li.querySelector(':scope > part') || li, depth + 1, label || defName));
    };
    const core = node.querySelector(':scope > corePart');
    if (core) walk(core, 0, '');
    return out;
  };
  const races = scored.map(({ r, s }) => {
    const bd = r.body && bodyDefs.has(r.body) ? bodyDefs.get(r.body) : null;
    // t144：没有 BodyDef、但 body 命中 body-map（Human）时，给这个种族一份合成表
    const useSynth = !bd && !!r.body && !!synthBodyName && String(r.body).toLowerCase() === synthBodyName.toLowerCase();
    const list = bd ? readParts(bd) : (useSynth ? synthParts.map(p => ({
      defName: p.defName, label: p.label, depth: 0, parent: '', index: p.index,
    })) : []);
    const m = matchParts(list);
    return {
      defName: r.defName, label: r.label, body: r.body, score: s,
      nonHumanlike: !!r.nonHumanlike,
      bodyDefName: bd ? (bd.querySelector(':scope > defName')?.textContent?.trim() || r.body)
        : (useSynth ? synthBodyName : ''),
      bodyDefLabel: bd ? (bd.querySelector(':scope > label')?.textContent?.trim() || '')
        : (useSynth ? synthBodyLabel : ''),
      parts: list, matched: m.length, texCount: tex.length,
      addons: Array.isArray(r.addons) ? r.addons : [],
    };
  });

  // t116：模组没有自定义人形种族 ThingDef（例如纯异种模组，或只附带动物/机械体 ThingDef 的 Biotech 异种模组，如冶龍）时，
  // 把全部 XenotypeDef 作为可导入异种排在最前（挂原版 Human 身体部位表，画布 BodyType 保持 Female）。
  const hasHumanlikeRace = races.some(r => !r.nonHumanlike);
  let xenoPrimary = null;
  if (!hasHumanlikeRace && xenoDefs.size) {
    let xenoBodyName = 'Human';
    let xenoBodyLabel = '原版人类（Human）';
    let xenoParts = [];
    if (synthBodyName && /^human$/i.test(synthBodyName) && synthParts.length) {
      xenoBodyName = synthBodyName;
      xenoBodyLabel = synthBodyLabel;
      xenoParts = synthParts;
    } else {
      const bm = await fetchBodyMapFor('Human');
      if (bm && Array.isArray(bm.pairs) && bm.pairs.length) {
        xenoBodyName = String(bm.body || 'Human').trim();
        xenoBodyLabel = /^human$/i.test(xenoBodyName) ? '原版人类（Human）' : xenoBodyName;
        xenoParts = bm.pairs.map((p, idx) => {
          const def = String((p && p.def) || '').trim();
          const bi = Number(p && p.body);
          return {
            defName: def, label: injLabels.get(def) || def, depth: 0, parent: '',
            index: Number.isFinite(bi) && bi >= 0 ? bi : idx,
          };
        }).filter(x => x.defName);
      }
    }
    const xenoEntries = [...xenoDefs.values()].slice(0, 48).map(x => ({
      defName: x.defName, label: x.label, body: 'Human', score: 100,
      bodyDefName: xenoBodyName, bodyDefLabel: xenoBodyLabel,
      parts: xenoParts.map(p => ({ defName: p.defName, label: p.label, depth: 0, parent: '', index: p.index })),
      matched: 0, texCount: tex.length,
      addons: [], xenotype: true, genes: x.genes || [],
    }));
    races.unshift(...xenoEntries);
    xenoPrimary = xenoEntries[0] || null;
    if (!synthParts.length && xenoParts.length) {
      synthBodyName = xenoBodyName;
      synthBodyLabel = xenoBodyLabel;
      synthParts = xenoParts;
    }
  }

  // 自动识别后层：按同一批头发附加件的 layerOffset 排序，最大的算前层，其余算后层
  try {
    (raceCandidates || []).forEach(r => {
      const hair = (r.addonList || []).filter(a => a && /hair/i.test(a.path) && !/ahoge/i.test(a.path));
      const dirOf = p => {
        const d = String(p || '').split('/').slice(0, -1).join('/') + '/';
        return d.length > 1 ? d.toLowerCase() : '';
      };
      const pool = hair.filter(a => a.front !== false);
      const nums = pool.map(a => a.layer).filter(v => Number.isFinite(v) && Math.abs(v) > 0.001);
      const maxLayer = nums.length ? Math.max.apply(null, nums) : NaN;
      // 同一目录同时放了前层与后层（如 Raven/Hair/Standard/）时，不把整个目录标为后层，避免前层与侧视图被误判
      const frontDirs = new Set();
      pool.forEach(a => {
        if (Number.isFinite(maxLayer) && Number.isFinite(a.layer) && a.layer < maxLayer - 0.001) return;
        if (hairIsBackName(String(a.path || '').split('/').pop())) return;
        const dir = dirOf(a.path);
        if (dir) frontDirs.add(dir);
      });
      // t117：先认 inFrontOfBody=false —— 那是明确的「在身体后面」= 后层。
      // Yuran 的 InHair 就是这种，但它的 layerOffset 是 +0.451（比前层还大），
      // 旧规则「取最大算前层、其余算后层」会把它判反，把真正的前层头发当成后层。
      hair.filter(a => a.front === false).forEach(a => {
        const dir = dirOf(a.path);
        if (dir && !frontDirs.has(dir)) HAIR_BACK_DIRS.add(dir);
      });
      if (!nums.length) return;
      pool.forEach(a => {
        if (!Number.isFinite(a.layer)) return;
        if (!(a.layer < maxLayer - 0.001)) return;
        const dir = dirOf(a.path);
        if (dir && !frontDirs.has(dir)) HAIR_BACK_DIRS.add(dir);
      });
    });
  } catch (e) { }

  // every png in the mod that looks like body art, plus the hairstyles we can apply
  const assetList = [], hairList = [], maskList = [];
  const ART_RE = /(body|torso|tail|ear|wing|horn|head|pawn|tusk|fin|claw|skin|fur|face|eye|leg|arm|hand|foot|toe|finger)/i;
  tex.forEach(k => {
    const key = textureKey(k);
    const isAhoge = /ahoge/i.test(k);
    // Koelime 这类：后层目录/文件名是 BackHair / BackHairs（Hair 前面不是分隔符）
    const isHair = /(^|[\\/_-])hair/i.test(k) || isAhoge || /backhair/i.test(k);
    const isBack = !hairIsSideDirName(k) && (hairPathIsBackDir(k) || hairIsBackName(k.split('/').pop()));
    if (isHair) {
      // *(_southm / _eastm …) 是发光/发色调色遮罩，不是第二种发型：
      // 收进 maskList，配对到去掉 m 的同一张发型，不能当普通发型丢掉。
      const mm = String(k).match(/_(north|south|east|west)m\.png$/i);
      if (mm) {
        const mk = key.replace(/_(north|south|east|west)m$/i, '').replace(/_(north|south|east|west)$/i, '');
        maskList.push({ key, path: k, file: map.get(k), base: mk });
        return;
      }
      // t148：保留全部方向，前后层组合可以精确指定 _north / _south / _east / _west
      // the mod's hair folder also holds UI buttons (Change / Style / Null …)
      const base = k.split('/').pop().replace(/\.png$/i, '');
      if (/^(change|style|null|add|remove|delete|button|btn|icon|bg|background|none|edit|random|reset)$/i.test(base)) return;
      if (hairList.length < 400) {
        hairList.push({
          key, path: k, file: map.get(k), ahoge: isAhoge, back: isBack,
        });
      }
      return;
    }
    if (/\/icon/i.test(k)) return;
    if (ART_RE.test(k) && assetList.length < 900) assetList.push({ key, path: k, file: map.get(k) });
  });

  {
    const maskByBase = new Map();
    const maskFileByBase = new Map();
    maskList.forEach(m => {
      if (!m.base) return;
      maskByBase.set(m.base, m.key);
      maskFileByBase.set(m.base, m.file || null);
    });
    hairList.forEach(h => {
      h.mask = maskByBase.get(h.key) || '';
      h.maskFile = maskFileByBase.get(h.key) || null;
    });
  }

  const raceBodyTypes = (() => {
    const base = String((race && (race.defName || race.label)) || modName || '').replace(/_?Race$/i, '');
    const key = norm(base);
    let list = [...bodyTypeDefs.values()].filter(bt => {
      const n = norm(bt.defName);
      return !key || n.includes(key) || (bt.graphic && norm(bt.graphic).includes(key));
    });
    if (!list.length) list = [...bodyTypeDefs.values()];
    const defaults = (race && Array.isArray(race.bodyTypes)) ? race.bodyTypes : [];
    const seen = new Set(list.map(x => x.defName));
    defaults.forEach(dn => {
      if (!seen.has(dn)) { list.push({ defName: dn, label: '', graphic: '', parentName: '' }); seen.add(dn); }
    });
    ((race && race.bodyTypeRefs) || []).forEach(dn => {
      if (!seen.has(dn)) { list.push({ defName: dn, label: '', graphic: '', parentName: '' }); seen.add(dn); }
    });
    return list.map(bt => ({
      defName: bt.defName,
      label: bt.label || (() => { const rp = String((race && (race.defName || race.label)) || '').replace(/_?Race$/i, ''); let x = String(bt.defName); if (rp) x = x.replace(new RegExp('^' + rp.replace(/[^A-Za-z0-9]/g, '.?') + '[_]?', 'i'), ''); return x.replace(/^Body_/i, '').replace(/_/g, ' ').trim() || bt.defName; })(),
      graphic: bt.graphic || '',
      isDefault: defaults.includes(bt.defName),
      referenced: !bodyTypeDefs.has(bt.defName),
    }));
  })();

  const effectiveRace = xenoPrimary
    ? {
      defName: '', label: xenoPrimary.label, body: xenoPrimary.body,
      kind: 'xeno', xenotype: xenoPrimary.defName,
      genes: Array.isArray(xenoPrimary.genes) ? xenoPrimary.genes : [],
    }
    : race;
  const effectiveBodyDefName = xenoPrimary
    ? xenoPrimary.bodyDefName
    : (bodyDef ? (bodyDef.querySelector(':scope > defName')?.textContent?.trim() || '') : synthBodyName);
  const effectiveBodyDefLabel = xenoPrimary
    ? xenoPrimary.bodyDefLabel
    : (bodyDef ? (bodyDef.querySelector(':scope > label')?.textContent?.trim() || '') : synthBodyLabel);
  const effectiveParts = xenoPrimary ? xenoPrimary.parts : parts;
  const effectiveMatched = xenoPrimary ? [] : matched;

  return {
    root, modName, packageId, author, race: effectiveRace,
    bodyTypes: raceBodyTypes,
    geneLabels: [...geneLabels.entries()].map(([defName, label]) => ({ defName, label })),
    races: (() => {
      const m = new Map();
      (races || []).forEach(r => { if (!m.has(r.defName)) m.set(r.defName, r); });
      return [...m.values()];
    })(),
    assets: assetList, hairs: hairList, masks: maskList,
    bodyDefName: effectiveBodyDefName,
    bodyDefLabel: effectiveBodyDefLabel,
    bodyDefNames: [...bodyDefs.keys()],
    hairDefCount: hairDefXmls.length,
    hairDefs: hairDefList,
    harHair: (() => {
      // HAR 的头发是 bodyAddon：贴图在 .../Addon/Hair.../ 下面
      const paths = tex.filter(k => isAddonHairPath(k));
      const hairAddons = ((race && race.addons) || []).filter(a => /hair/i.test(String(a.path || '') + ' ' + String(a.name || '')));
      if (!paths.length && !hairAddons.length) return null;
      const back = paths.filter(k => !hairIsSideDirName(k) && /hair_?back|hairback/i.test(k)).length;
      const names = paths.map(k => k.split('/').pop().replace(/\.png$/i, '').replace(/_(north|south|east|west)$/i, ''));
      return {
        mod: modName, count: paths.length || hairAddons.length, back,
        samples: [...new Set(names)].slice(0, 6), addon: true,
      };
    })(),
    bodyDefList: (() => {
      const out = [...bodyDefs.entries()].map(([defName, node]) => ({
        defName,
        label: node.querySelector(':scope > label')?.textContent?.trim() || defName,
        parts: readParts(node),
      })).filter(x => x.parts && x.parts.length);
      if (synthParts.length && !out.some(x => x.defName.toLowerCase() === synthBodyName.toLowerCase())) {
        out.unshift({
          defName: synthBodyName,
          label: synthBodyLabel,
          parts: synthParts.map(p => ({ defName: p.defName, label: p.label, depth: 0, parent: '', index: p.index })),
        });
      }
      return out;
    })(),
    raceBody: effectiveRace ? effectiveRace.body : '',
    parts: effectiveParts, matched: effectiveMatched, texCount: tex.length, fileCount: list.length
  };
}

/* pick one of the races the mod defines and make it the active result */
export function pickRace(res, defName) {
  const r = (res.races || []).find(x => x.defName === defName);
  if (!r) return res;
  // t70：按模组（packageId）记住导入到的全部种族，供「映射到同模组种族」使用
  try {
    if (res.packageId && Array.isArray(res.races) && res.races.length) {
      if (!S.project.modRaces) S.project.modRaces = {};
      const prev = Array.isArray(S.project.modRaces[res.packageId]) ? S.project.modRaces[res.packageId] : [];
      const m = new Map(prev.map(x => [x.defName, x]));
      res.races.forEach(x => { if (x && x.defName) m.set(x.defName, { defName: x.defName, label: x.label || x.defName }); });
      S.project.modRaces[res.packageId] = Array.from(m.values());
    }
  } catch (e) { }
  res.race = {
    defName: r.xenotype ? '' : r.defName,
    label: r.label, body: r.body,
    kind: r.xenotype ? 'xeno' : 'race',
    xenotype: r.xenotype ? r.defName : '',
    genes: Array.isArray(r.genes) ? r.genes : [],
  };
  res.bodyDefName = r.bodyDefName;
  res.bodyDefLabel = r.bodyDefLabel;
  res.parts = r.parts;
  res.matched = r.parts.filter(p => p.texture);
  return res;
}

export async function registerRaceTextures(res) {
  const seen = new Set();
  const reg = async (p, wantBox) => {
    if (!p || !p.file || !p.key || seen.has(p.key)) return;
    seen.add(p.key);
    const url = URL.createObjectURL(p.file);
    const dim = await new Promise(r => {
      const im = new Image();
      im.onload = () => r([im.naturalWidth, im.naturalHeight]);
      im.onerror = () => r([64, 64]);
      im.src = url;
    });
    const rec = { url, w: dim[0], h: dim[1] };
    // blob urls are same-origin, so the alpha box can be measured here (file:// art later
    // would taint the canvas); hair fitting needs it
    if (wantBox) {
      const box = await measureAlpha(url);
      if (box) rec.ab = box;
    }
    EXT.set(p.key, rec);
  };
  // body parts first so the canvas can draw right away, then the rest of the mod's art
  const list = [];
  if (res.races && res.races.length) res.races.forEach(r => r.parts.forEach(p => { if (p.texture) list.push({ key: p.texture, file: p.textureFile }); }));
  (res.assets || []).forEach(a => list.push(a));
  (res.hairs || []).forEach(a => list.push(Object.assign({}, a, { box: true })));
  (res.masks || []).forEach(a => list.push(Object.assign({}, a, { box: false })));
  for (const it of list) await reg(it, !!it.box);
}

/* alpha bounding box straight from an image url, null when the canvas is tainted */
export function measureAlpha(url) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = im.naturalWidth; c.height = im.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(im, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
        for (let y = 0; y < c.height; y++) {
          const row = y * c.width;
          for (let x = 0; x < c.width; x++) {
            if (d[(row + x) * 4 + 3] > 8) {
              if (x < x0) x0 = x; if (x > x1) x1 = x;
              if (y < y0) y0 = y; if (y > y1) y1 = y;
            }
          }
        }
        resolve(x1 >= x0 && y1 >= y0 ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null);
      } catch (e) { resolve(null); }
    };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

/* "Things/Miho/Body/Tail.png" -> "Things/Miho/Body/Tail" (the path form imagePath uses) */
export function textureKey(path) {
  const idx = String(path).lastIndexOf('/Textures/');
  const after = idx >= 0 ? path.slice(idx + '/Textures/'.length) : path.replace(/^.*?Textures\//, '');
  return after.replace(/\.png$/i, '');
}

/* a race mod often ships several races: let the author pick the one with the doll */
export function promptRacePick(res) {
  const rows = (res.races || []).slice(0, 48).map(r => `
    <button class="racepick" data-act="race-pick" data-race="${esc(r.defName)}">
      <b>${r.xenotype ? '异种 · ' : ''}${esc(r.label || r.defName)}</b>
      <em>${esc(r.defName)}</em>
      <span>${r.xenotype
        ? `身体 Female（${esc(r.bodyDefName || r.body || 'Human')}）· ${r.parts.length} 个部位`
        : `身体 ${esc(r.bodyDefName || r.body || '—')} · ${r.parts.length} 个部位 · 贴图命中 ${r.matched}`}</span>
    </button>`).join('');
  openModal(`
    <div style="width:min(560px,88vw)">
    <div class="modal__head"><span class="idx">RACE</span><h3>选择要导入的种族</h3><button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 10px">这个模组里有 ${res.races.length} 个种族，选一个来建画布（默认高亮的是自动判断的那个）。</p>
      <div class="racepick__list">${rows}</div>
    </div>
    <div class="modal__foot"><button class="btn" data-act="close-modal">取消</button></div>
    </div>`);
  RT.pendingRace = res;
}

export function createFromRace(res) {
  const title = cleanTitle((res.race && res.race.label) || res.modName);
  const raceDef = res.race && res.race.defName;
  const xenoDef = res.race && res.race.kind === 'xeno' ? String(res.race.xenotype || '') : '';
  const matchCanvas = x => x && x.kind === 'race' && (xenoDef ? (x.race && x.race.xenotype === xenoDef) : (x.race && x.race.defName === raceDef));
  const existing = (xenoDef || raceDef) ? ((S.canvases || []).find(x => matchCanvas(x) && !x.parentId) || (S.canvases || []).find(matchCanvas)) : null;
  if (existing) {
    // t144：不再用 hasStoredArt 跳过 —— 旧版本导入失败过、或本地只存了部分素材时，
    // hasStoredArt 会让后续导入永远补不齐。addRaceAssets/setHairs 都按 key 去重，重复调用安全。
    const added = addRaceAssets(res, title);
    const hairAdded = setHairs(res, title);
    if (Array.isArray(res.bodyTypes) && res.bodyTypes.length) existing.race.bodyTypes = res.bodyTypes;
    if (Array.isArray(res.bodyTypes) && res.bodyTypes.length) {
      (S.canvases || []).forEach(x => {
        if (matchCanvas(x) && x.race) x.race.bodyTypes = res.bodyTypes;
      });
    }
    try {
      const addonList = ((res.race && res.race.addons) || []).filter(a => !/hair/i.test(String(a.path || '') + ' ' + String(a.name || '')));
      markFollowParts(existing, res.race, addonList);
    } catch (e) { }
    S.active = existing.id;
    renderAll();
    persist();
    try { saveAllCanvasFiles(true); } catch (e) { }
    toast(`已更新「${title}」：${added ? `补收 ${added} 张素材` : '素材已存在'}，${hairAdded ? `补收 ${hairAdded} 组发型` : '发型已存在'}`);
    return existing;
  }
  const c = createRaceCanvas(res, 'female', title);
  try {
    const addonList = ((res.race && res.race.addons) || []).filter(a => !/hair/i.test(String(a.path || '') + ' ' + String(a.name || '')));
    markFollowParts(c, res.race, addonList);
  } catch (e) { }
  try {
    if (LOCAL_HTTP) fetch('/__custommkdir?name=' + encodeURIComponent(customCatFor(c)), { cache: 'no-store' });
  } catch (e) { }
  // t144：不再依赖 hasStoredArt 跳过，保证每次导入都能补齐素材/发型（按 key 去重）
  const added = addRaceAssets(res, title);
  const hairAdded = setHairs(res, title);
  // 只有种族 bodyAddons 里真的有 Hair 附加件，才算 HAR 头发；
  // 原版 HairDef 的 Textures/.../Hairs/*.png 是普通发型，不能当成 HAR
  try {
    // 后层目录已在 parseRaceMod 里按 layerOffset 相对顺序登记
    const isHarHair = !!(res.race && res.race.hairAddon);
    const addonHairs = (res.hairs || []).filter(h => /\/Addon\/[^/]*Hair/i.test(String(h.path || h.key || '')));
    c.harHair = isHarHair ? (detectHarHair({ hairs: addonHairs, modName: res.modName || title }, title)
      || { mod: res.modName || title, count: addonHairs.length, back: 0, samples: [], addon: true }) : null;
    c.harHairChecked = true;
    if (c.harHair) c.harHair.addon = true;
    if (isHarHair && c.race) c.race.hairAddon = true;
  } catch (e) { }
  S.canvases.push(c);
  S.active = c.id;
  S.sel = null;
  revealKindLayers(c);
  renderAll();
  fitView();
  pushHistory();
  try { saveAllCanvasFiles(true); } catch (e) { }
  const skipped = c.race.skipped || 0;
  const noParts = !c.race.partCount;
  toast(`已导入种族「${title}」：${noParts ? '这个种族没有自带身体部位，套用「标准女性」' : '默认体型「标准女性」'}${c.race.added ? `，补了 ${c.race.added} 个新部位` : ''}${added ? `，收进 ${added} 张素材` : ''}${hairAdded ? `、${hairAdded} 组发型` : ''}${skipped ? `（${skipped} 个部位没找到贴图，已跳过）` : ''}`);
  return c;
}

/* 自动对齐：新建的种族画布把 bid 从“身体下标”换成“NHT 槽位” */
export function autoAlignRaceBids(c) {
  if (!c || !c.race) return 0;
  const race = c.race;
  const bodyParts = Array.isArray(race.bodyParts) ? race.bodyParts : null;
  if (!bodyParts || !bodyParts.length) return 0;
  const slot = nhtSlotMap(c);                 // 身体下标 -> NHT 槽位
  if (!slot) return 0;
  const byBody = new Map(bodyParts.map(x => [Number(x.i), String(x.def || '').toLowerCase()]));
  let changed = 0;

  // 1) 部位：只有“名字与那一格 def 匹配”才换算
  (c.parts || []).forEach(p => {
    const bid = Number(p.bid);
    if (!Number.isFinite(bid) || bid < 0) return;
    if (!slot.has(bid)) return;               // 已经是槽位/没有对应格
    const def = byBody.get(bid) || '';
    const want = defFromLabel(p.name);
    if (!want || !def || (want !== def && !def.startsWith(want) && !want.startsWith(def))) return;
    const to = slot.get(bid);
    if (to !== bid) { p.bid = to; changed++; }
  });

  // 2) 身体表本身也换成槽位，这样“部位”下拉里列出来的就是游戏用的编号
  race.bodyParts = bodyParts
    .map(x => ({ ...x, i: slot.has(Number(x.i)) ? slot.get(Number(x.i)) : x.i }))
    .sort((a, b) => Number(a.i) - Number(b.i));
  race.nhtIndexed = true;

  // 3) 有游戏写出的精确对照表时再校正一遍
  loadBodyMap(true, race.bodyDef).then(map => {
    if (!map || !Array.isArray(map.pairs)) return;
    const r2 = fixBidsWithMap(c, map);
    if (r2.changed) {
      try { renderStage(); renderTree(); renderInspector(); } catch (e) { }
    }
  }).catch(() => { });
  return changed;
}

/* 英文部位名关键词表：用于种族导入后匹配带自定义前缀/机械体名称的 BodyPartDef */
export const RACE_PART_KEYWORDS = {
  torso: ['torso', 'thorax', 'chassis', 'body', 'hull', 'trunk'],
  head: ['head', 'cranium'],
  neck: ['neck'],
  shoulder: ['shoulder'],
  arm: ['arm'],
  hand: ['hand', 'palm', 'manipulator', 'claw', 'paw'],
  leg: ['leg'],
  foot: ['foot', 'feet', 'hoof', 'paw'],
  eye: ['eye', 'sight', 'sightsensor', 'optic', 'opticsensor', 'ocular', 'visualsensor'],
  ear: ['ear', 'hearing', 'hearingsensor', 'auditory', 'audiosensor'],
  nose: ['nose', 'smell', 'smellsensor', 'olfactory', 'snout'],
  jaw: ['jaw', 'mandible'],
  tongue: ['tongue'],
  brain: ['brain', 'processor', 'cpu', 'positronic', 'neuralcore', 'aicore'],
  skull: ['skull'],
  heart: ['heart', 'reactor', 'bioreactor', 'powercore', 'powerplant', 'generator'],
  lung: ['lung', 'respirator', 'gasfilter', 'airfilter', 'ventilator'],
  kidney: ['kidney', 'fluidreprocessor', 'reprocessor', 'liquidfilter', 'coolantfilter'],
  liver: ['liver'],
  stomach: ['stomach', 'digester'],
  spine: ['spine', 'backbone', 'keel'],
  pelvis: ['pelvis', 'hip'],
  ribcage: ['ribcage', 'ribs'],
  sternum: ['sternum'],
  clavicle: ['clavicle'],
  humerus: ['humerus'],
  radius: ['radius'],
  femur: ['femur'],
  tibia: ['tibia'],
  waist: ['waist'],
  finger: ['finger', 'thumb', 'pinky'],
  toe: ['toe'],
};

const RACE_PART_NOISE_TAIL = new Set([
  'plate', 'armor', 'armour', 'shield', 'blade', 'radar', 'turret', 'gun', 'weapon',
  'cannon', 'launcher', 'mount', 'rotor', 'battery', 'pack', 'wing', 'tail', 'horn',
  'halo', 'antenna', 'tentacle', 'gear', 'helmet', 'ring', 'guard',
]);

const RACE_PART_GENERIC_TAIL = new Set([
  'sensor', 'unit', 'module', 'limb', 'organ', 'part', 'joint', 'core', 'system',
]);

function englishTokensOf(str) {
  return String(str || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

export function sideOfPartText(enText, zhText) {
  const low = String(enText || '').toLowerCase();
  if (/\bleft\b/.test(low)) return -1;
  if (/\bright\b/.test(low)) return 1;
  const raw = String(zhText || enText || '');
  if (/左/.test(raw)) return -1;
  if (/右/.test(raw)) return 1;
  return 0;
}

export function canonicalPartKeyFor(p) {
  const bid = Number(p && p.bid);
  const slot = (Number.isFinite(bid) && bid >= 0 && bid < HUMAN_SLOTS.length) ? HUMAN_SLOTS[bid] : null;
  const enSrc = String((p && p.nameEn) || (slot && (slot[1] || slot[0])) || '').trim();
  const side = sideOfPartText(enSrc || (slot && slot[1]) || '', p && p.name);
  let base = enSrc.toLowerCase().replace(/\b(left|right)\b/g, ' ').replace(/[^a-z]+/g, ' ').trim();
  if (base === 'feet') base = 'foot';
  else if (base === 'eyes') base = 'eye';
  else if (base === 'ears') base = 'ear';
  else if (base === 'hands') base = 'hand';
  else if (base === 'arms') base = 'arm';
  else if (base === 'legs') base = 'leg';
  else if (base === 'shoulders') base = 'shoulder';
  else if (base === 'lungs') base = 'lung';
  else if (base === 'kidneys') base = 'kidney';
  if (!RACE_PART_KEYWORDS[base] && slot && slot[0]) {
    const sk = String(slot[0]).toLowerCase();
    if (RACE_PART_KEYWORDS[sk]) base = sk;
  }
  return { key: RACE_PART_KEYWORDS[base] ? base : '', side };
}

export function scoreBodyPartKeyword(key, bp, wantPaired) {
  const kws = RACE_PART_KEYWORDS[key];
  if (!kws || !bp) return 0;
  const defStr = String(bp.def || '');
  const labStr = String(bp.label || '');
  const defToks = englishTokensOf(defStr);
  const defLast = defToks.length ? defToks[defToks.length - 1] : '';
  if (defLast && RACE_PART_NOISE_TAIL.has(defLast)) return 0;

  const defTail = defStr.toLowerCase().replace(/^.*_/, '').replace(/[^a-z]/g, '');
  const defStem = defTail.replace(/^(?:synthetic|synthic|mechanical|artificial|prosthetic|bionic|cybernetic|cyber|android|robotic|robot|synth|mech|bio)+/, '');
  const labToks = englishTokensOf(labStr);
  const labLast = labToks.length ? labToks[labToks.length - 1] : '';

  let score = 0;
  if (defLast === kws[0] || defStem === kws[0]) {
    score = 100;
  } else if (kws.includes(defLast) || kws.includes(defStem) || kws.includes(defTail)) {
    score = 90;
  } else if (defToks.some(t => kws.includes(t)) && (!defLast || RACE_PART_GENERIC_TAIL.has(defLast) || kws.includes(defLast))) {
    score = 75;
  } else if (labToks.length && !RACE_PART_NOISE_TAIL.has(labLast) && (kws.includes(labLast) || labToks.some(t => kws.includes(t)))) {
    score = 55;
  }
  if (!score) return 0;
  if (wantPaired && labToks.some(t => t === 'central' || t === 'infrared' || t === 'top' || t === 'main')) {
    score -= 15;
  }
  return Math.max(1, score);
}

/* 导入种族后：对未精确命中标准槽位的模板部位，按英文部位名关键词在 race.bodyParts 中自动匹配。
   规则：
   1) 按英文部位名关键词匹配（忽略机械/合成等前缀）；
   2) 相同部位左右配对时，左边编号永远小于右边编号；
   3) 匹配到的种族部位若自带中文名，直接使用该中文名作为部位名。 */
function matchRaceBodyPartsByKeyword(c) {
  if (!c || !c.race || !Array.isArray(c.race.bodyParts) || !c.race.bodyParts.length) return 0;
  const bps = c.race.bodyParts
    .filter(x => x && Number.isFinite(Number(x.i)))
    .slice()
    .sort((a, b) => Number(a.i) - Number(b.i));
  if (!bps.length) return 0;

  const bpBySlot = new Map(bps.map(x => [Number(x.i), x]));
  const usedSlots = new Set();
  const unmatchedByKey = new Map();

  (c.parts || []).forEach(p => {
    if (!p || p.source === 'rjw' || p.custom) return;
    const bid = Number(p.bid);
    if (!Number.isFinite(bid) || bid < 0) return;
    if (bpBySlot.has(bid)) {
      usedSlots.add(bid);
      return;
    }
    const info = canonicalPartKeyFor(p);
    if (!info.key) return;
    if (!unmatchedByKey.has(info.key)) unmatchedByKey.set(info.key, []);
    unmatchedByKey.get(info.key).push({ p, side: info.side });
  });

  const hasCJK = s => /[\u4e00-\u9fa5]/.test(String(s || ''));
  const bindPart = (p, bp) => {
    const slot = Number(bp.i);
    p.bid = slot;
    p.raceMissing = false;
    if (p.raceOffAuto) { p.raceOff = false; p.raceOffAuto = false; }
    const lab = String(bp.label || '').trim();
    if (lab && hasCJK(lab)) p.name = lab;
    usedSlots.add(slot);
  };

  let matched = 0;
  for (const [key, items] of unmatchedByKey.entries()) {
    const hasPaired = items.some(it => it.side === -1 || it.side === 1);
    const scored = [];
    bps.forEach(bp => {
      const slot = Number(bp.i);
      if (usedSlots.has(slot)) return;
      const sc = scoreBodyPartKeyword(key, bp, hasPaired);
      if (sc <= 0) return;
      const bpSide = sideOfPartText(String(bp.def || '') + ' ' + String(bp.label || ''), bp.label);
      scored.push({ bp, slot, score: sc, side: bpSide });
    });
    if (!scored.length) continue;

    if (hasPaired) {
      const leftItems = items.filter(it => it.side === -1);
      const rightItems = items.filter(it => it.side === 1);
      const centerItems = items.filter(it => it.side === 0);

      // 先取最高分档候选，按部位编号升序排列（保证同类部位左边编号永远小于右边）
      const topScore = Math.max(...scored.map(x => x.score));
      const pool = scored
        .filter(x => x.score >= topScore - 15)
        .sort((a, b) => (a.slot - b.slot));

      const takeBestForSide = (wantSide, forbidSlot) => {
        const avail = pool.filter(x => !usedSlots.has(x.slot) && x.slot !== forbidSlot);
        if (!avail.length) return null;
        // 优先匹配显式左右标记；无标记时按编号顺序（左取最小、右取较大）
        const exactSide = avail.filter(x => x.side === wantSide);
        if (exactSide.length) {
          exactSide.sort((a, b) => (b.score - a.score) || (a.slot - b.slot));
          return exactSide[0];
        }
        const neutral = avail.filter(x => x.side === 0);
        if (neutral.length) {
          const bestNeutralScore = Math.max(...neutral.map(x => x.score));
          const sameTier = neutral.filter(x => x.score === bestNeutralScore).sort((a, b) => a.slot - b.slot);
          if (wantSide === -1) return sameTier[0];
          if (forbidSlot >= 0) return sameTier.find(x => x.slot > forbidSlot) || sameTier[0];
          return sameTier[sameTier.length - 1];
        }
        return null;
      };

      // 成对匹配：同时存在左右部位时，确保相同部位左边编号 < 右边编号
      const pairCount = Math.max(leftItems.length, rightItems.length);
      for (let k = 0; k < pairCount; k++) {
        const itL = leftItems[k] || null;
        const itR = rightItems[k] || null;
        if (itL && itR) {
          let hitL = takeBestForSide(-1, -1);
          let hitR = takeBestForSide(1, hitL ? hitL.slot : -1);
          if (hitL && hitR && hitL.side === 0 && hitR.side === 0 && hitL.slot > hitR.slot) {
            const tmp = hitL; hitL = hitR; hitR = tmp;
          }
          if (hitL) { bindPart(itL.p, hitL.bp); matched++; }
          if (hitR && !usedSlots.has(hitR.slot)) { bindPart(itR.p, hitR.bp); matched++; }
        } else if (itL) {
          const hitL = takeBestForSide(-1, -1);
          if (hitL) { bindPart(itL.p, hitL.bp); matched++; }
        } else if (itR) {
          const hitR = takeBestForSide(1, -1);
          if (hitR) { bindPart(itR.p, hitR.bp); matched++; }
        }
      }
      centerItems.forEach(it => {
        const avail = scored.filter(x => !usedSlots.has(x.slot)).sort((a, b) => (b.score - a.score) || (a.slot - b.slot));
        if (avail.length) { bindPart(it.p, avail[0].bp); matched++; }
      });
    } else {
      scored.sort((a, b) => (b.score - a.score) || (a.slot - b.slot));
      items.forEach(it => {
        const hit = scored.find(x => !usedSlots.has(x.slot));
        if (hit) { bindPart(it.p, hit.bp); matched++; }
      });
    }
  }
  return matched;
}

export function cleanTitle(t) {
  return String(t || '').replace(/\s*race\s*$/i, '').trim();
}

export function createRaceCanvas(res, baseId, title) {
  // 记录这个画布对应的种族 key（游戏里用 pawn.def.defName 查 HAR 头发参数）
  // 放在画布上，导出时直接用，不再靠猜

  // a race without body parts of its own (body = Human, or no BodyDef in the mod) has no
  // geometry to copy, so the canvas always starts from the standard female doll
  const noParts = !res.parts || !res.parts.length;
  const xenoName = res.race && res.race.kind === 'xeno' ? String(res.race.xenotype || res.race.defName || '') : '';
  const wantId = (noParts || xenoName) ? 'female' : (baseId || 'female');
  const bt = D.bodytypes.find(b => b.id === wantId) || D.bodytypes.find(b => b.id === 'female') || D.bodytypes[0];
  const c = canvasFromBodytype(bt);
  c.id = 'race-' + Date.now().toString(36);
  c.kind = 'race';
  c.title = cleanTitle(title || (res.race && res.race.label) || res.modName);
  c.hairFitEnabled = false;   // HAR 画布默认关闭「发型重绘」
  c.sub = res.race ? res.race.label : res.modName;
  c.base = bt.id;
  c.doll = res.race ? res.race.defName : bt.doll;
  // t116：Biotech 异种（没有独立人形种族 ThingDef）——doll 名唯一，<xenotype> 写异种 defName，
  // 关联身体保持 Female，避免被模组内多个自定义 BodyTypeDef 错绑或锁死到单一亚种体型。
  if (xenoName) {
    c.doll = 'NHTCD_X_' + xenoName.replace(/[^A-Za-z0-9_]/g, '_');
    c.sub = '异种 · ' + (res.race.label || xenoName);
    c.bodytype = 'Female';
    c.gender = 'Female';
    c.form = '';
  }
  const forms = Array.isArray(res.bodyTypes) ? res.bodyTypes : [];
  if (!xenoName && forms.length) {
    const def = forms.find(f => f.isDefault) || forms[0];
    c.bodytype = def.defName;
    c.form = def.label || def.defName;
  }
  // NHT keys the doll on the xenotype: the race defName works for every Miho xenotype
  // when the NHTRaceDolls hook is present; without it the gene xenotype name is needed.
  c.xenotype = xenoName || (res.race ? res.race.defName : bt.xenotype);
  // the RJW markers are doll-name specific: start disabled, regenerate on demand
  c.rjw = false;
  removeRJW(c);
  c.race = {
    modName: res.modName, packageId: res.packageId, author: res.author,
    defName: res.race ? res.race.defName : '', label: res.race ? res.race.label : '',
    kind: xenoName ? 'xeno' : 'race', xenotype: xenoName,
    bodyDef: res.bodyDefName, partCount: res.parts.length, added: 0,
    harHair: res.harHair || null,
    harHairChecked: true,
    hairDefCount: res.hairDefCount || 0,
    bodyTypes: forms,
    bodyParts: res.parts.map(p => ({ i: p.index, def: p.defName, label: p.label, src: res.modName || '模组' })).slice(0, 200),
    bodyDefs: (() => {                      // t101：保存全部部位表；没有 BodyDef 时补一张 Humanlike
      const list = (res.bodyDefList || []).map(b => ({
        defName: b.defName, label: b.label,
        parts: b.parts.map(p => ({ i: p.index, def: p.defName, label: p.label })).slice(0, 300),
      }));
      const want = res.bodyDefName || 'Human';
      if (!list.some(d => d.defName === want)) {
        const synth = (c.parts || [])
          .map(p => ({ i: Number(p.bid), def: String(p.id || p.name || ''), label: String(p.name || '') }))
          .filter(x => x.def && Number.isFinite(x.i) && x.i >= 0);
        if (synth.length) list.unshift({ defName: want, label: want === 'Human' ? '原版人类（Human）' : want, parts: synth });
      }
      return list.slice(0, 40);
    })()
  };
  // 自动把部位编号对齐到 NHT 槽位（避免“左耳变鼻、右耳变下颚”）
  try { autoAlignRaceBids(c); } catch (e) { }
  // 同时生成 NHT 部位对照表（尾巴/腮这类多出来的部位会被排到 64+）
  try { ensureRaceRemap(c); } catch (e) { }
  // 关键词匹配：对未精确命中标准槽位的部位，用英文部位名关键词自动绑定（左 ID < 右 ID，自带中文名则沿用）
  try { matchRaceBodyPartsByKeyword(c); } catch (e) { }
  c.parts.forEach(p => { p.name = p.name; });
  c.notes = (res.race
    ? `从模组「${res.modName}」读取的种族画布：${res.race.defName || res.race.xenotype || ''} / ${res.bodyDefName || 'Human'}。基础几何来自「${bt.title}」${noParts ? '（这个种族没有自带身体部位，默认套用标准女性）' : ''}，请按种族贴图重新摆位。`
    : `从模组「${res.modName}」导入，未检测到种族定义，使用「${bt.title}」作为几何底稿。`)
    + ' 种族自带贴图以外部文件形式引用，刷新页面后需重新导入模组文件夹。';

  // what the base bodytype already has (ids like FemaleTorso -> torso)
  const dollKeys = new Set();
  bt.parts.forEach(p => {
    const raw = String(p.id || '').replace(new RegExp('^' + String(bt.doll || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '');
    const key = norm(raw.replace(/Left|Right/g, ''));
    if (key) dollKeys.add(key);
  });
  // 记录 BodyDef 原始下标 -> NHT 槽位映射，以及已经被基础模板绑定的槽位（避免重复生成同名部件）
  const rawToSlot = new Map();
  (c.race.remap || []).forEach(([nht, body]) => {
    const bIdx = Number(body), nIdx = Number(nht);
    if (Number.isFinite(bIdx) && Number.isFinite(nIdx) && !rawToSlot.has(bIdx)) rawToSlot.set(bIdx, nIdx);
  });
  const boundSlots = new Set(
    (c.parts || []).map(p => Number(p && p.bid)).filter(n => Number.isFinite(n) && n >= 0)
  );

  let added = 0, skipped = 0;
  const b = canvasBounds(c);
  res.parts.forEach(rp => {
    const label = String(rp.label || rp.defName || '').trim();
    if (!label) return;
    const slot = rawToSlot.has(Number(rp.index)) ? rawToSlot.get(Number(rp.index)) : Number(rp.index);
    const k1 = norm(rp.defName || ''), k2 = norm(label);
    // t115：先看有没有 bodyAddon（尾巴这种 def 叫 Spine、customLabel 叫 Tail 的，
    // 光按 def 会和躯干撞名被当成“底座已有”直接跳过）
    const artAddon = addonArtForPart(res, rp);
    if (!artAddon && (boundSlots.has(slot) || (k1 && dollKeys.has(k1)) || (k2 && dollKeys.has(k2)))) return;   // already on the base doll
    let tex = rp.texture;
    if (!tex && artAddon) tex = artAddon.path;                        // bodyAddon 用自己的正面图
    if (!tex) { skipped++; return; }                                  // no art in this mod
    const col = added % 3, row = Math.floor(added / 3);
    const p = addPartTo(c, {
      img: tex,
      name: label.slice(0, 18),
      x: Math.round((col - 1) * 86 + b.x + b.w / 2),
      y: Math.round(b.y + b.h * 0.52 + row * 90),
      sx: 1, sy: 1,
      layer: 44 + added,
      kind: 'body',
      custom: false,
      source: 'race',
      bid: Number.isFinite(slot) ? slot : rp.index,          // 使用对齐后的 NHT 槽位编号
    });
    if (p && artAddon) {      // bodyAddon 生成的部位默认就打开「自动变换」，省得再手动扫一遍
      p.autoFollow = true;
      p.followDetected = true;
      p.followAddon = String(artAddon.addon.name || artAddon.addon.path || '');
      p.followPath = String(artAddon.addon.path || '');
      p.followChannel = artAddon.addon.colorChannel || 'hair';
      p.followRot = 0;
    }
    if (p) added++;
  });
  // Biotech 异种画布保持标准 Female 底座部位完整（不再清空底座贴图并覆盖成 RimWorld 俯视立绘），
  // 模组自带的身体/头部/龙角/尾巴等贴图已统一收入右侧素材库供按需替换或注入。
  c.race.added = added;
  c.race.skipped = skipped;
  try {
    const keys = [res && res.race && res.race.defName, res && res.race && res.race.label, c.xenotype, c.doll]
      .filter(v => v && String(v).trim() && String(v).trim() !== '*')
      .map(v => String(v).trim());
    c.hairRaceKeys = [...new Set(keys)];
  } catch (e) { }

  return c;
}

function addPartTo(c, opts) {
  const [w, h] = imgDim(opts.img);
  const p = {
    uid: uid(),
    id: opts.id || ('Race_' + (c.parts.filter(x => x.custom).length + 1)),
    name: opts.name || prettyAsset(opts.img),
    nameEn: opts.name || prettyAsset(opts.img),
    kind: opts.kind || 'custom', bid: opts.bid == null ? -1 : opts.bid, img: opts.img,
    x: opts.x, y: opts.y, sx: opts.sx, sy: opts.sy, flip: !!opts.flip, rot: 0,
    layer: opts.layer, extra: 0, hb: [0.9, 0.9], armor: true, vis: true, locked: false,
    state: 'ok', sev: 0, wound: 'cut', prosth: null, overHair: false, atlas: null, uv: null,
    custom: opts.custom == null ? true : !!opts.custom, source: opts.source || 'race'
  };
  c.parts.push(p);
  return p;
}
