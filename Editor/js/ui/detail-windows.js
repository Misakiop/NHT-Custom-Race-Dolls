/* ==========================================================================
   ui/detail-windows.js
   ========================================================================== */

import { ASSETMAP, DETAILS, RJW_BY_DOLL, RJW_BY_ID } from '../core/data.js';
import { persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { ALPHA_BOX, alphaBoxAsync, imgDim, imgURL, syncMeasuredDim } from '../core/texture-cache.js';
import { $, clamp, round } from '../core/utils.js';
import { bodyPartList } from '../domain/body-map.js';
import { activeCanvas, rjwSourceDoll, selPart } from '../domain/model.js';
import { select } from '../domain/part-actions.js';
import { variantExtraPart, variantIsExtraUid, variantPartRec, variantState } from '../domain/variant.js';
import { scheduleVariantCanvasSave } from '../services/canvas-store.js';
import { HB_FALLBACK, originalHitbox } from '../services/xml-export.js';
import { ALPHA_DATA, alphaDataFor } from './hit-test.js';
import { renderInspector } from './inspector.js';
import { toast } from './modal-toast.js';
import { renderTree } from './part-tree.js';
import { renderTabs } from './render-root.js';
import { renderOverlay, renderSelInfo, renderStage } from './stage.js';
import { closeVariantGeomFloat, variantSetRec } from './variant-pane.js';

/* ==========================================================================
   detail windows: movable / resizable panels with their own draggable parts
   ========================================================================== */
export const WIN_IDS = ['anus', 'crotch', 'hand', 'feet'];

const WIN_BAR = 22;

/* ---- the RJW panel, copied from the mod (PanelRenderer.cs) ----------------
   PanelBox   (-160,-190,320,380)  the panel's own coordinate system
   ReproBox   (-152,-183,304,278)  the genitals box: background + clipped parts
   AnusBox    (  96, 111, 56, 71)  the anus window inside the panel
   A part's place in the panel is its form's panelPosition + (glyph - position)
   times panelScale / scale, so the editor shows exactly the in-game layout.  */
const PANEL = {
  repro: { x: -152, y: -183, w: 304, h: 278 },
  anus: { x: 96, y: 111, w: 56, h: 71 },
  slots: ['Belly', 'Ovaries', 'Gonads', 'Genitals', 'OuterGenitals', 'Womb', 'WombFluid', 'Anus', 'OuterAnus'],
};

export const WIN_DEF = {
  anus: { title: '肛门', base: { x: -28, y: -35.5, w: 56, h: 71 }, w: 112 },
  crotch: { title: 'RJW 下体', base: { x: -152, y: -139, w: 304, h: 278 }, w: 232 },
  hand: { title: '手掌 · 手指', base: { x: -180, y: -100, w: 360, h: 200 }, w: 84 },
  feet: { title: '脚掌 · 脚趾', base: { x: -150, y: -100, w: 300, h: 200 }, w: 80 },
};

/* the hand / foot window keeps both sides together: the mod draws them as one doll */
export function limbParts(id) {
  const d = id === 'hand' ? DETAILS.hand : DETAILS.feet;
  return d ? d.parts : [];
}

export const winEl = id => $('.dollwin[data-win="' + id + '"]');

export function migrateWinSizes() {
  try {
    if (!S.wins) return;
    if (S.wins.__half2) return;
    ['hand', 'feet'].forEach(id => {
      const st = S.wins[id];
      if (st && st.w > 0) st.w = Math.max(40, Math.round(st.w / 2));
    });
    S.wins.__half2 = true;
  } catch (e) { }
}

export function winState(id) {
  if (!S.wins) S.wins = {};
  if (!S.wins[id]) S.wins[id] = { x: null, y: null, w: WIN_DEF[id].w, pin: true, hidden: false, parts: {} };
  const st = S.wins[id];
  if (!st.parts) st.parts = {};
  if (!(st.w > 0)) st.w = WIN_DEF[id].w;
  // t127：手/脚窗口的**部位布局按种族画布分开存**（窗口几何仍是全局一份）。
  // 种族画布上做的手/脚调整只落在该画布（c.winOv[id].parts），不会污染别的种族。
  let c = null;
  try { c = activeCanvas(); } catch (e) { c = null; }
  if (c && c.kind === 'race') {
    if (!c.winOv) c.winOv = {};
    if (!c.winOv[id]) c.winOv[id] = {};
    const bucket = c.winOv[id];
    if (!bucket.parts) bucket.parts = {};
    return new Proxy(st, {
      get(t, k) { return k === 'parts' ? bucket.parts : t[k]; },
      set(t, k, v) { if (k === 'parts') bucket.parts = v; else t[k] = v; return true; },
      has(t, k) { return k === 'parts' || (k in t); },
    });
  }
  return st;
}

/* the actual painted rectangle of a part image, in that image's own coordinate space */
function partGlyphRect(p) {
  const a = ASSETMAP.get(p.img);
  if (!a) return null;
  const ab = a.ab || [0, 0, a.w, a.h];
  const sx = p.sx || 1, sy = p.sy || 1;
  let x0 = (ab[0] - a.w / 2) * sx, x1 = (ab[2] - a.w / 2) * sx;
  if (p.flip) { const t = -x0; x0 = -x1; x1 = t; }
  const y0 = (ab[1] - a.h / 2) * sy, y1 = (ab[3] - a.h / 2) * sy;
  return { x: p.x + Math.min(x0, x1), y: p.y + y0, w: Math.max(1, Math.abs(x1 - x0)), h: Math.max(1, y1 - y0) };
}

function unionRect(rects) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  rects.forEach(r => {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  });
  if (!Number.isFinite(x0)) return null;
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/* full texture width that makes its opaque glyph `glyphW` wide */
function widthForGlyph(img, glyphW) {
  const a = ASSETMAP.get(img);
  if (!a) return glyphW;
  const ab = a.ab || [0, 0, a.w, a.h];
  const gw = Math.max(1, ab[2] - ab[0]);
  return glyphW * a.w / gw;
}

/* the window's coordinate box: the hand / foot window hugs both hands / both feet */
function winBase(id) {
  if (id === 'hand' || id === 'feet') {
    const rects = limbParts(id)
      .map(p => partGlyphRect({ img: p.img, x: p.x, y: p.y, sx: p.sx, sy: p.sy, flip: p.flip }))
      .filter(Boolean);
    const u = unionRect(rects);
    if (!u) return WIN_DEF[id].base;
    const pad = Math.max(3, Math.max(u.w, u.h) * 0.06);
    return { x: u.x - pad, y: u.y - pad, w: u.w + pad * 2, h: u.h + pad * 2 };
  }
  return WIN_DEF[id].base;
}

function pickRjw(c, bases) {
  if (!c) return null;
  const list = c.parts.filter(p => p.source === 'rjw' && p.rjw && bases.includes(p.rjw.base));
  return list.find(p => p.vis !== false) || list[0] || null;
}

/* the patch's own panel artwork used as the window backdrop (not a draggable part) */
export function winBg(id, c) {
  if (id === 'anus') return 'HediffTab/RJW_Panel/Anus/Anus_BG';
  if (id === 'crotch') return 'HediffTab/RJW_Panel/Background/' + rjwSourceDoll(c);
  return null;
}

/* the form a canvas part currently uses (its panel placement lives there) */
function partForm(p) {
  const def = (p.rjw && p.rjw.defId) ? RJW_BY_ID.get(p.rjw.defId) : null;
  const forms = (def && def.forms) || (p.rjw && p.rjw.forms) || [];
  if (!forms.length) return null;
  const form = (p.rjw && p.rjw.form) || p.form;
  return forms.find(f => f.f === form)
    || forms.find(f => p.img && f.p && p.img.indexOf(f.p + '_') === 0)
    || forms[0];
}

/* where a part sits inside a panel box, in panel pixels.
   NHT draws a doll part with its texture centred on the part position, scaled by the
   def's width/height; the panel does the same with panelPosition / panelScale, so the
   painted pixels land at panelPosition + (alpha bbox centre - texture centre) * scale. */
function panelRect(p, box) {
  const f = partForm(p);
  if (!f || !(f.ps > 0) || !f.pp) return null;
  const a = ASSETMAP.get(p.img);
  const texW = a ? a.w : 256, texH = a ? a.h : 256;
  const ab = a && a.ab ? a.ab : [0, 0, texW, texH];
  const gcx = (ab[0] + ab[2]) / 2, gcy = (ab[1] + ab[3]) / 2;
  const x = f.pp[0] + (gcx - texW / 2) * f.ps - (box.x + box.w / 2);
  const y = f.pp[1] + (gcy - texH / 2) * f.ps - (box.y + box.h / 2);
  const w = Math.max(1, (ab[2] - ab[0]) * f.ps);
  return { x: x, y: y, w: w };
}

/* surface copies (OuterAnus / OuterGonads) are drawn in their organ's slot, so they
   borrow that part's panel placement (they carry panelScale = 0 themselves) */
const PANEL_ORGAN_OF = { OuterAnus: 'Anus', OuterGonads: 'Gonads' };

function panelRectOf(p, box, c) {
  const own = panelRect(p, box);
  if (own) return own;
  const alt = PANEL_ORGAN_OF[p.rjw && p.rjw.base];
  if (!alt || !c) return null;
  const q = c.parts.find(x => x.source === 'rjw' && x.rjw && x.rjw.base === alt);
  return q ? panelRect(q, box) : null;
}

/* ---- which sex the crotch panel shows ------------------------------------
   male: gonads + genitals (they always come together - a missing part is drawn
   from the patch's default), female: womb + vagina + ovaries, anything else:
   background only. The canvas' 性别 field wins; '*' follows the doll's anatomy. */
const DOLL_SEX = { Male: 'male', Fat: 'male', Hulk: 'male', Female: 'female', Kid: 'none' };

const SEX_SLOTS = {
  male: ['Belly', 'Gonads', 'OuterGenitals'],
  female: ['Belly', 'Ovaries', 'Genitals', 'OuterGenitals', 'Womb'],
  none: [],
};

function panelSex(c) {
  const g = String((c && c.gender) || '').trim().toLowerCase();
  if (g === 'male' || g === 'm' || g === '男') return 'male';
  if (g === 'female' || g === 'f' || g === '女') return 'female';
  if (g === 'none' || g === '无' || g === '-' || g === '0') return 'none';
  return DOLL_SEX[c && c.doll] || 'none';
}

/* a stand-in part built from the patch's own def, for "always together" */
function panelGhost(c, slot) {
  const def = (RJW_BY_DOLL.get(rjwSourceDoll(c)) || []).find(d => d.base === slot);
  if (!def) return null;
  return {
    source: 'rjw', state: 'ok', vis: true, img: def.img,
    rjw: { base: def.base, defId: def.id, form: def.form, size: def.size, has: def.has },
  };
}

/* the parts that belong in a panel box, in the patch's own draw order */
function panelParts(c, box, slots, allowGhost) {
  if (!c) return [];
  const out = [];
  slots.forEach(slot => {
    let p = c.parts.find(x => x.source === 'rjw' && x.rjw && x.rjw.base === slot
      && x.state !== 'missing' && x.rjw.has !== false);
    if (!p && allowGhost) p = panelGhost(c, slot);
    if (!p) return;
    // belly and womb fluid only exist when RJW reports some (size 0 = empty)
    if ((slot === 'Belly' || slot === 'WombFluid') && !(p.rjw.size > 0)) return;
    const r = panelRectOf(p, box, c);
    if (!r) return;
    out.push({
      key: 'rjw:' + slot,
      label: p.rjw.zh || slot,
      img: p.img,
      x: r.x, y: r.y,
      w: widthForGlyph(p.img, r.w),
    });
  });
  return out;
}

/* 机械体/自定义前缀 BodyDef（如 Milian_Body：手/指/脚/趾不在 28..33/39..44/49..54/58..63，
   而是落在 64+ 槽位）的手/脚窗口默认部位 ID 自动映射：
   按标准人体规律，左手小拇指→左手大拇指 ID 依次上升，右手、左脚、右脚同理。 */
function resolveLimbBidMap(c) {
  const out = new Map();
  if (!c) return out;
  const list = bodyPartList(c);
  if (!Array.isArray(list) || !list.length) return out;
  const slotSet = new Set(list.map(x => Number(x[0])));
  const hasStdHand = slotSet.has(28) && slotSet.has(39);
  const hasStdFeet = slotSet.has(49) && slotSet.has(58);
  if (hasStdHand && hasStdFeet) return out;

  const entries = list.map(([i, text]) => {
    const raw = String(text || '').trim();
    const parts = raw.split(/\s+/);
    const def = parts.length > 1 ? parts[parts.length - 1] : raw;
    const normDef = def.toLowerCase();
    const tail = normDef.indexOf('_') >= 0 ? normDef.slice(normDef.lastIndexOf('_') + 1) : normDef;
    const stem = tail.replace(/^(?:synthetic|synthic|mechanical|artificial|prosthetic|bionic|cybernetic|cyber|android|robotic|robot|synth|mech|bio)+/, '');
    const low = raw.toLowerCase();
    const side = (/\bleft\b/.test(low) || /左/.test(raw)) ? -1
      : ((/\bright\b/.test(low) || /右/.test(raw)) ? 1 : 0);
    return { i: Number(i), def, stem, side, raw };
  }).filter(e => Number.isFinite(e.i)).sort((a, b) => a.i - b.i);

  const mapLimbGroup = (baseRe, digitRe, leftBase, leftDigits, rightBase, rightDigits) => {
    const bases = entries.filter(e => baseRe.test(e.stem));
    const digits = entries.filter(e => digitRe.test(e.stem));
    if (!bases.length && !digits.length) return;

    let bL = bases.find(b => b.side === -1) || null;
    let bR = bases.find(b => b.side === 1) || null;
    if (!bL && bases.length >= 1) bL = bases[0];
    if (!bR && bases.length >= 2) bR = bases.find(b => b !== bL) || null;

    if (bL) out.set(leftBase, bL.i);
    if (bR) out.set(rightBase, bR.i);

    let dL = digits.filter(d => d.side === -1);
    let dR = digits.filter(d => d.side === 1);
    if (!dL.length && !dR.length && digits.length) {
      if (bL && bR) {
        const minB = Math.min(bL.i, bR.i), maxB = Math.max(bL.i, bR.i);
        const firstGroup = digits.filter(d => d.i > minB && d.i < maxB);
        const secondGroup = digits.filter(d => d.i > maxB);
        if (firstGroup.length || secondGroup.length) {
          if (bL.i < bR.i) { dL = firstGroup; dR = secondGroup; }
          else { dR = firstGroup; dL = secondGroup; }
        }
      }
      if (!dL.length && !dR.length) {
        if (bR) {
          const half = Math.ceil(digits.length / 2);
          dL = digits.slice(0, half);
          dR = digits.slice(half);
        } else {
          dL = digits.slice();
        }
      }
    }
    dL.sort((a, b) => a.i - b.i);
    dR.sort((a, b) => a.i - b.i);
    for (let k = 0; k < Math.min(leftDigits.length, dL.length); k++) out.set(leftDigits[k], dL[k].i);
    for (let k = 0; k < Math.min(rightDigits.length, dR.length); k++) out.set(rightDigits[k], dR[k].i);
  };

  if (!hasStdHand) {
    mapLimbGroup(/^hand$/, /^finger$/, 28, [29, 30, 31, 32, 33], 39, [40, 41, 42, 43, 44]);
  }
  if (!hasStdFeet) {
    mapLimbGroup(/^(?:foot|feet)$/, /^toe$/, 49, [50, 51, 52, 53, 54], 58, [59, 60, 61, 62, 63]);
  }
  return out;
}

/* the default composition of a window, in its own base coordinate space */
export function winBaseParts(id, c) {
  if (id === 'anus') {
    // the panel has a single anus slot: the organ draws it, the surface copy is the fallback
    const parts = panelParts(c, PANEL.anus, ['Anus']);
    return parts.length ? parts : panelParts(c, PANEL.anus, ['OuterAnus']);
  }
  if (id === 'crotch') {
    return panelParts(c, PANEL.repro, SEX_SLOTS[panelSex(c)] || [], true);
  }
  const d = limbParts(id);
  if (!d.length) return [];
  const limbMap = resolveLimbBidMap(c);
  return d.map(p => {
    const [w] = imgDim(p.img);
    const mappedBid = limbMap.has(p.bid) ? limbMap.get(p.bid) : p.bid;
    return {
      key: p.id, label: p.name, img: p.img,
      x: p.x, y: p.y, w: Math.max(2, w * (p.sx || 1)),
      sx: p.sx != null ? Math.abs(Number(p.sx)) : 1,
      sy: p.sy != null ? Math.abs(Number(p.sy)) : 1,
      flip: !!p.flip, detail: true,
      bid: mappedBid,                   // the real body part this limb piece sits on
      def: p.id,
      layer: p.l != null ? p.l : 0,
      armor: p.armor !== false,
      hb: Array.isArray(p.hb) ? p.hb.slice() : (originalHitbox(p.id) || HB_FALLBACK[p.id] || [0.8, 0.8]).slice(),
    };
  });
}

export function winParts(id, c) {
  const st = winState(id);
  return winBaseParts(id, c).map(p => {
    const o = st.parts[p.key] || {};
    const img = o.img != null ? o.img : p.img;
    const [iw] = imgDim(img);
    const w = o.w != null ? o.w : p.w;
    const sx = o.sx != null ? o.sx : round(w / Math.max(1, iw || 1), 3);
    const sy = o.sy != null ? o.sy : sx;
    return Object.assign({}, p, {
      uid: 'win:' + id + ':' + p.key,
      id: p.def || p.key,
      kind: 'body',
      img,
      x: o.x != null ? o.x : p.x,
      y: o.y != null ? o.y : p.y,
      w,
      sx,
      sy,
      rot: o.rot || 0,
      flip: o.flip != null ? o.flip : p.flip,
      bid: o.bid != null ? o.bid : p.bid,
      name: o.name != null ? o.name : (p.name || p.label || p.key),
      nameEn: o.nameEn != null ? o.nameEn : '',
      layer: o.layer != null ? o.layer : (p.layer != null ? p.layer : 0),
      armor: o.armor != null ? o.armor : (p.armor !== false),
      nx: o.nx != null ? o.nx : 0,
      ny: o.ny != null ? o.ny : 0,
      hb: Array.isArray(o.hb) ? o.hb.slice() : (Array.isArray(p.hb) ? p.hb.slice() : [0.8, 0.8]),
      hbox: o.hbox ? Object.assign({}, o.hbox) : undefined,
      hbBig: !!o.hbBig,
      hbPx: !!o.hbPx,
      desat: !!o.desat,
      desatDefaultOff: !!o.desatDefaultOff,
      hairTint: !!o.hairTint,
      skinTint: !!o.skinTint && !o.hairTint,
      mask: o.mask || '',
      overHair: !!o.overHair,
      linkTop: !!o.linkTop,
      overLevel: o.overLevel,
      state: o.state || 'ok',
      sev: o.sev || 35,
      wound: o.wound || 'cut',
      bandage: o.bandage || '',
      prosth: o.prosth || null,
      decor: o.decor === true,
      decorMode: o.decorMode || 'sticker',
      decorFollowDmg: !!o.decorFollowDmg,
      decorFollowBid: o.decorFollowBid != null ? o.decorFollowBid : undefined,
      decorLabel: o.decorLabel || '',
      bidBeforeDecor: o.bidBeforeDecor != null ? o.bidBeforeDecor : undefined,
      followHeadMissing: o.followHeadMissing || 'auto',
      hideOnMissing: !!o.hideOnMissing,
      hideOnMissingBid: o.hideOnMissingBid != null ? o.hideOnMissingBid : undefined,
      _winId: id,
      _winKey: p.key,
      _winDef: WIN_DEF[id],
    });
  });
}

export function selWinPart() {
  if (!S.winSel) return null;
  const c = activeCanvas();
  if (!c) return null;
  return winParts(S.winSel.win, c).find(x => x.key === S.winSel.key) || null;
}

export function variantPreviewOn(c) {
  return !!(c && (S.tab === 'variant' || (S.varSel && S.varSel.cid === c.id)));
}

export function selVarPart() {
  if (!S.varSel) return null;
  const c = activeCanvas();
  if (!c || c.id !== S.varSel.cid) return null;
  const v = (c.colorVariants || []).find(x => x && x.id === S.varSel.vid);
  if (!v) return null;
  if (S.varSel.isExtra) {
    const live = variantExtraPart(v, S.varSel.uid);
    if (!live) return null;
    try {
      Object.defineProperty(live, '_varEdit', {
        value: { cid: c.id, vid: v.id, uid: S.varSel.uid, isExtra: true, isNewDecor: !!live.isNewDecor, label: v.label || v.id },
        configurable: true, enumerable: false, writable: true,
      });
    } catch (e) { }
    return live;
  }
  const baseP = (c.parts || []).find(x => x && x.uid === S.varSel.uid);
  const rec = variantPartRec(v, S.varSel.uid);
  if (!baseP || !rec) return null;
  const view = {
    uid: baseP.uid,
    id: baseP.id,
    name: baseP.name,
    nameEn: baseP.nameEn,
    kind: baseP.kind,
    group: baseP.group,
    bid: baseP.bid,
    layer: baseP.layer,
    custom: !!baseP.custom,
    img: rec.img || baseP.img,
    grayImg: rec.gray || baseP.grayImg,
    x: Number.isFinite(rec.x) ? rec.x : baseP.x,
    y: Number.isFinite(rec.y) ? rec.y : baseP.y,
    sx: Number.isFinite(rec.sx) ? rec.sx : baseP.sx,
    sy: Number.isFinite(rec.sy) ? rec.sy : baseP.sy,
    rot: Number.isFinite(rec.rot) ? rec.rot : (baseP.rot || 0),
    flip: rec.flip != null ? !!rec.flip : !!baseP.flip,
    hide: !!rec.hide,
    hb: Array.isArray(rec.hb) ? rec.hb.slice() : (Array.isArray(baseP.hb) ? baseP.hb.slice() : [0.9, 0.9]),
    hbox: rec.hbox ? Object.assign({}, rec.hbox) : (baseP.hbox ? Object.assign({}, baseP.hbox) : undefined),
    hbPx: !!baseP.hbPx,
    hbBig: !!baseP.hbBig,
    armor: baseP.armor,
    nx: baseP.nx || 0,
    ny: baseP.ny || 0,
    vis: baseP.vis !== false,
    locked: !!baseP.locked,
    state: 'ok',
  };
  try {
    Object.defineProperty(view, '_varEdit', {
      value: { cid: c.id, vid: v.id, uid: S.varSel.uid, isExtra: false, isNewDecor: false, customImg: !!rec.img, label: v.label || v.id },
      configurable: true, enumerable: false, writable: true,
    });
  } catch (e) { }
  return view;
}

export function saveVarPartObj(p, liveOnly) {
  if (!p || !p._varEdit) return false;
  const ve = p._varEdit;
  const c = activeCanvas();
  if (!c || c.id !== ve.cid) return false;
  const v = (c.colorVariants || []).find(x => x && x.id === ve.vid);
  if (!v) return false;
  if (ve.isExtra) {
    variantSetRec(v, ve.uid, p, true);
  } else {
    const baseP = (c.parts || []).find(x => x && x.uid === ve.uid);
    const prev = variantPartRec(v, ve.uid) || {};
    const next = Object.assign({}, prev);
    ['x', 'y', 'sx', 'sy', 'rot'].forEach(k => {
      const nv = Number(p[k]);
      if (!Number.isFinite(nv)) return;
      const bv = baseP && Number.isFinite(Number(baseP[k])) ? Number(baseP[k]) : (k === 'rot' ? 0 : (k === 'sx' || k === 'sy' ? 1 : 0));
      if (Number.isFinite(prev[k]) || !baseP || Math.abs(nv - bv) > 0.0005) next[k] = nv;
      else delete next[k];
    });
    if (prev.flip != null || !baseP || !!p.flip !== !!baseP.flip) next.flip = !!p.flip;
    else delete next.flip;
    if (p.hide) next.hide = true;
    else delete next.hide;
    if (p.hbox) next.hbox = Object.assign({}, p.hbox);
    else delete next.hbox;
    if (Array.isArray(p.hb)) next.hb = p.hb.slice();
    if (!next.img) next.inheritImg = true;
    variantSetRec(v, ve.uid, next, false);
  }
  if (!liveOnly) {
    try { renderStage(); renderOverlay(); } catch (e) { }
  }
  try { persist(); scheduleVariantCanvasSave(); } catch (e) { }
  return true;
}

export function commitEditedPart(p, syncFromScale) {
  if (!p) return;
  if (p._varEdit) { saveVarPartObj(p); return; }
  if (p._winId) { saveWinPartObj(p, syncFromScale); return; }
  persist();
}

export function openVariantPartEdit(uid, isExtra) {
  const c = activeCanvas(); if (!c) return;
  const v = variantState(c); if (!v) { toast('先选一个异种', true); return; }
  const isEx = isExtra != null ? !!isExtra : variantIsExtraUid(v, uid);
  if (!S.ui.variantSel) S.ui.variantSel = {};
  S.ui.variantSel[c.id] = v.id;
  try { closeVariantGeomFloat(false); } catch (e) { }
  S.winSel = null;
  S.varSel = { cid: c.id, vid: v.id, uid, isExtra: isEx };
  S.sel = uid;
  S.tab = 'inspect';
  try { renderTabs(); renderStage(); renderOverlay(); renderInspector(); renderSelInfo(); renderTree(); } catch (e) { }
}

export function activeInspectorPart() {
  return selVarPart() || selWinPart() || selPart();
}

export function saveWinPartObj(p, syncFromScale) {
  if (!p || !p._winId || !p._winKey) return false;
  const st = winState(p._winId);
  const cur = st.parts[p._winKey] || (st.parts[p._winKey] = {});
  const [iw] = imgDim(p.img);
  if (syncFromScale && Number.isFinite(Number(p.sx)) && iw > 0) {
    p.w = clamp(round(iw * Number(p.sx), 1), 4, 400);
  }
  const fields = [
    'name', 'nameEn', 'img', 'x', 'y', 'w', 'sx', 'sy', 'rot', 'flip', 'bid', 'layer',
    'armor', 'nx', 'ny', 'hb', 'hbBig', 'hbPx', 'desat', 'desatDefaultOff', 'hairTint', 'skinTint', 'mask',
    'overHair', 'linkTop', 'overLevel', 'state', 'sev', 'wound', 'bandage', 'prosth',
    'decor', 'decorMode', 'decorFollowDmg', 'decorFollowBid', 'decorLabel', 'bidBeforeDecor',
    'followHeadMissing', 'hideOnMissing', 'hideOnMissingBid',
  ];
  fields.forEach(k => {
    if (p[k] !== undefined) cur[k] = p[k];
  });
  if (p.hbox) cur.hbox = Object.assign({}, p.hbox);
  else delete cur.hbox;
  if (!p.mask) delete cur.mask;
  renderWin(p._winId, activeCanvas());
  persist();
  return true;
}

export const WIN_BOX_PENDING = new Set();

function winAlphaBoxOf(path, winId) {
  if (!path) return null;
  const cached = ALPHA_BOX.get(path);
  if (cached && cached.ok && cached.w > 1 && cached.h > 1 && cached.iw > 1 && cached.ih > 1) {
    return { ab: [cached.x0, cached.y0, cached.x0 + cached.w, cached.y0 + cached.h], w: cached.iw, h: cached.ih };
  }
  const a = ASSETMAP.get(path);
  const fullBox = a && a.ab && a.ab[0] === 0 && a.ab[1] === 0 && a.ab[2] === a.w && a.ab[3] === a.h;
  if (a && a.ab && a.w > 1 && a.h > 1 && !fullBox) {
    return { ab: a.ab, w: a.w, h: a.h };
  }
  // 自定义/外部贴图没有预烘焙紧凑框：异步扫描真实非透明像素框，量完自动收紧选框与居中对齐
  if (winId && !WIN_BOX_PENDING.has(path)) {
    WIN_BOX_PENDING.add(path);
    alphaBoxAsync(path).then(box2 => {
      WIN_BOX_PENDING.delete(path);
      if (box2 && box2.ok) {
        try { renderWin(winId, activeCanvas()); } catch (e) { }
      }
    }).catch(() => { WIN_BOX_PENDING.delete(path); });
  }
  return null;
}

function applyWinPartStyle(d, p, base, winId) {
  // centre the painted pixels of the texture on (p.x, p.y), not its transparent box
  const abRec = winAlphaBoxOf(p.img, winId);
  let dxPct = 0, dyPct = 0;
  if (abRec && abRec.ab) {
    const gcx = (abRec.ab[0] + abRec.ab[2]) / 2, gcy = (abRec.ab[1] + abRec.ab[3]) / 2;
    dxPct = (gcx - abRec.w / 2) * p.w / abRec.w / base.w * 100;
    dyPct = (gcy - abRec.h / 2) * p.w / abRec.w / base.h * 100;
    if (p.flip) dxPct = -dxPct;      // the image is mirrored around the element centre
  }
  d.style.left = (((p.x - base.x) / base.w * 100) - dxPct) + '%';
  d.style.top = (((p.y - base.y) / base.h * 100) - dyPct) + '%';
  d.style.width = (p.w / base.w * 100) + '%';
  d.style.transform = `translate(-50%,-50%) rotate(${p.rot || 0}deg)`;
}

let _winDimRedrawT = 0;

export function renderWin(id, c) {
  const el = winEl(id), st = winState(id);
  if (!el) return;
  const base = winBase(id);
  const w = Math.round(st.w);
  const h = Math.round(w * base.h / base.w);
  el.style.width = w + 'px';
  el.style.height = (h + WIN_BAR) + 'px';
  const body = el.querySelector('.dollwin__body');
  body.innerHTML = '';
  if (!c) return;
  const bg = winBg(id, c);
  body.style.backgroundImage = bg ? `url("${imgURL(bg)}")` : 'none';
  winParts(id, c).forEach(p => {
    if (!p.img) return;
    const d = document.createElement('div');
    d.className = 'wpart';
    d.dataset.win = id;
    d.dataset.key = p.key;
    if (S.winSel && S.winSel.win === id && S.winSel.key === p.key) d.classList.add('is-sel');
    if (p.layer != null) d.style.zIndex = String(p.layer);
    applyWinPartStyle(d, p, base, id);
    const im = document.createElement('img');
    const winSrcUrl = imgURL(p.img);
    im.onload = () => {
      try {
        const nw = im.naturalWidth || 0, nh = im.naturalHeight || 0;
        if (nw > 1 && nh > 1 && syncMeasuredDim(p.img, nw, nh, winSrcUrl)) {
          clearTimeout(_winDimRedrawT);
          _winDimRedrawT = setTimeout(() => {
            try { renderWin(id, activeCanvas()); } catch (e) { }
          }, 30);
        }
      } catch (e) { }
    };
    im.src = winSrcUrl;
    im.style.transform = p.flip ? 'scaleX(-1)' : '';
    im.draggable = false;
    im.alt = p.label || p.key;
    d.appendChild(im);
    // hit box over the real painted pixels (custom textures carry transparent padding)
    const abRec = winAlphaBoxOf(p.img, id);
    const hit = document.createElement('span');
    hit.className = 'wpart__hit';
    if (abRec && abRec.ab) {
      const gw = Math.max(0.04, (abRec.ab[2] - abRec.ab[0]) / abRec.w);
      const gh = Math.max(0.04, (abRec.ab[3] - abRec.ab[1]) / abRec.h);
      const hx = ((abRec.ab[0] + abRec.ab[2]) / 2) / abRec.w * 100;
      hit.style.left = (p.flip ? 100 - hx : hx) + '%';
      hit.style.top = (((abRec.ab[1] + abRec.ab[3]) / 2) / abRec.h * 100) + '%';
      hit.style.width = (gw * 100) + '%';
      hit.style.height = (gh * 100) + '%';
    } else {
      hit.style.left = '50%'; hit.style.top = '50%';
      hit.style.width = '100%'; hit.style.height = '100%';
    }
    d.appendChild(hit);
    body.appendChild(d);
  });
}

export function applyWinPins() {
  WIN_IDS.forEach(id => {
    const el = winEl(id); if (!el) return;
    const st = winState(id);
    el.classList.toggle('is-pinned', !!st.pin);
    const use = el.querySelector('.dollwin__pin use');
    if (use) use.setAttribute('href', st.pin ? '#i-lock' : '#i-unlock');
  });
}

export function layoutWins() {
  const stageEl = $('#stage');
  const W = stageEl.clientWidth, H = stageEl.clientHeight;
  const pad = 24, gap = 10, top0 = 20;
  const defaults = {};
  // one column on the right: anus -> crotch -> hands -> feet
  let y = top0;
  WIN_IDS.forEach(id => {
    const el = winEl(id);
    if (!el || el.hidden) return;
    defaults[id] = { x: W - pad - el.offsetWidth, y };
    y += el.offsetHeight + gap;
  });
  WIN_IDS.forEach(id => {
    const el = winEl(id); if (!el) return;
    const st = winState(id);
    let p = null;
    if (st.nx != null && st.ny != null) {
      // 用户拖动过：位置按舞台尺寸的比例跟随窗口缩放
      p = { x: st.nx * W, y: st.ny * H };
    } else if (st.x != null && st.y != null) {
      p = { x: st.x, y: st.y };
    } else {
      p = defaults[id];
    }
    if (!p) return;
    const x = clamp(p.x, 0, Math.max(0, W - el.offsetWidth));
    const y2 = clamp(p.y, 0, Math.max(0, H - el.offsetHeight));
    el.style.left = x + 'px';
    el.style.top = y2 + 'px';
  });
}

function syncWinChips() {
  WIN_IDS.forEach(id => {
    const chip = document.querySelector('.winchip[data-win="' + id + '"]');
    if (!chip) return;
    const has = (id === 'hand') ? !!DETAILS.hand : !!DETAILS.feet;
    chip.classList.toggle('is-on', has && !winState(id).hidden);
    chip.disabled = !has;
  });
}

export function renderWins(c) {
  if (!c) return;
  // 关闭 RJW 时数据仍保留（只是隐藏），所以这里必须同时看 c.rjw
  const hasRjw = c.rjw === true && c.parts.some(p => p.source === 'rjw');
  const anusEl = winEl('anus'), crotchEl = winEl('crotch');
  if (anusEl) anusEl.hidden = !hasRjw;
  if (crotchEl) crotchEl.hidden = !hasRjw;
  ['hand'].forEach(id => { const el = winEl(id); if (el) el.hidden = !DETAILS.hand || !!winState(id).hidden; });
  ['feet'].forEach(id => { const el = winEl(id); if (el) el.hidden = !DETAILS.feet || !!winState(id).hidden; });
  WIN_IDS.forEach(id => renderWin(id, c));
  layoutWins();
  applyWinPins();
  syncWinChips();
}

/* 手掌/脚掌小窗内按真实不透明像素命中：自动穿透手掌透明边，精准点到手指/脚趾 */
function winPartPixelSolid(partEl, p, clientX, clientY) {
  if (!partEl || !p || !p.img) return false;
  const im = partEl.querySelector('img');
  const r = (im || partEl).getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const rad = -(p.rot || 0) * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = clientX - cx, dy = clientY - cy;
  const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos;
  const w0 = partEl.offsetWidth || r.width;
  const h0 = (im && im.offsetHeight) || partEl.offsetHeight || r.height;
  let u = lx / Math.max(1, w0) + 0.5;
  let v = ly / Math.max(1, h0) + 0.5;
  if (p.flip) u = 1 - u;
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  const ad = ALPHA_DATA.get(p.img) || alphaDataFor(p.img);
  if (!ad || ad.w <= 1 || ad.h <= 1) return null;   // 尚未解码完成
  const px = Math.min(ad.w - 1, Math.max(0, Math.floor(u * ad.w)));
  const py = Math.min(ad.h - 1, Math.max(0, Math.floor(v * ad.h)));
  if (ad.a[py * ad.w + px] > 12) return true;
  for (let oy = -2; oy <= 2; oy++) {
    const yy = py + oy;
    if (yy < 0 || yy >= ad.h) continue;
    const row = yy * ad.w;
    for (let ox = -2; ox <= 2; ox++) {
      const xx = px + ox;
      if (xx < 0 || xx >= ad.w) continue;
      if (ad.a[row + xx] > 16) return true;
    }
  }
  return false;
}

function pickWinPartAt(winElNode, id, clientX, clientY) {
  const c = activeCanvas();
  if (!winElNode || !c) return null;
  const list = winParts(id, c);
  const byKey = new Map(list.map(p => [p.key, p]));
  const stack = (typeof document.elementsFromPoint === 'function')
    ? document.elementsFromPoint(clientX, clientY)
    : [];
  const seen = new Set();
  const cands = [];
  for (let i = 0; i < stack.length; i++) {
    const n = stack[i];
    if (!n || !n.closest) continue;
    const wp = n.closest('.wpart');
    if (!wp || !winElNode.contains(wp) || wp.classList.contains('is-bg')) continue;
    const key = wp.dataset.key;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const p = byKey.get(key);
    if (p) cands.push({ wp, p });
  }
  // 同时补充未被 .wpart__hit 盖住但在窗口内重叠的同窗部件（按 zIndex 降序）
  const body = winElNode.querySelector('.dollwin__body');
  if (body) {
    const allEls = [...body.querySelectorAll('.wpart')].reverse().sort((a, b) => (parseInt(b.style.zIndex || '0', 10) || 0) - (parseInt(a.style.zIndex || '0', 10) || 0));
    allEls.forEach(wp => {
      if (wp.classList.contains('is-bg')) return;
      const key = wp.dataset.key;
      if (!key || seen.has(key)) return;
      const r = wp.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return;
      seen.add(key);
      const p = byKey.get(key);
      if (p) cands.push({ wp, p });
    });
  }
  let fallback = null;
  for (let i = 0; i < cands.length; i++) {
    const { wp, p } = cands[i];
    const hit = winPartPixelSolid(wp, p, clientX, clientY);
    if (hit === true) return wp;
    if (hit === null && !fallback) fallback = wp;
  }
  return fallback;
}

export function onWinPointerDown(e) {
  const el = e.target.closest('.dollwin');
  if (!el) return;
  const id = el.dataset.win;
  const st = winState(id);
  if (e.target.closest('.dollwin__pin')) return;
  e.preventDefault();
  e.stopPropagation();                 // 别让外框/舞台把这次点击当成"点空白"而取消选择
  const sx = e.clientX, sy = e.clientY;
  const grip = e.target.closest('.dollwin__grip');
  const partEl = (!grip && !st.pin) ? pickWinPartAt(el, id, e.clientX, e.clientY) : null;
  if (grip) {
    if (st.pin) return;
    RT.winDrag = { mode: 'resize', id, el, sx, sy, w0: st.w };
  } else if (partEl && !partEl.classList.contains('is-bg') && !st.pin) {
    const key = partEl.dataset.key;
    select(null);
    S.winSel = { win: id, key };
    if (S.tab !== 'assets') S.tab = 'inspect';
    renderTabs();
    renderInspector();
    renderWins(activeCanvas());
    const base = winBase(id);
    const scale = st.w / base.w;
    const part = winParts(id, activeCanvas()).find(p => p.key === key) || { x: 0, y: 0 };
    RT.winDrag = { mode: 'part', id, el, key, sx, sy, x0: part.x, y0: part.y, scale, partW: part.w, partImg: part.img, partRot: part.rot };
  } else {
    if (st.pin) return;
    RT.winDrag = { mode: 'move', id, el, sx, sy, x0: el.offsetLeft, y0: el.offsetTop };
  }
  el.classList.add('is-dragging');
  try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers */ }
}

export function onWinPointerMove(e) {
  if (!RT.winDrag) return;
  const d = RT.winDrag;
  const st = winState(d.id);
  const stageEl = $('#stage');
  if (d.mode === 'move') {
    const x = clamp(d.x0 + (e.clientX - d.sx), 0, Math.max(0, stageEl.clientWidth - d.el.offsetWidth));
    const y = clamp(d.y0 + (e.clientY - d.sy), 0, Math.max(0, stageEl.clientHeight - d.el.offsetHeight));
    d.el.style.left = x + 'px';
    d.el.style.top = y + 'px';
    st.x = Math.round(x); st.y = Math.round(y);
  } else if (d.mode === 'resize') {
    st.w = Math.round(clamp(d.w0 + (e.clientX - d.sx), 72, 520));
    renderWin(d.id, activeCanvas());
    layoutWins();
  } else if (d.mode === 'part') {
    const p = st.parts[d.key] || (st.parts[d.key] = {});
    p.x = Math.round((d.x0 + (e.clientX - d.sx) / d.scale) * 10) / 10;
    p.y = Math.round((d.y0 + (e.clientY - d.sy) / d.scale) * 10) / 10;
    const pel = d.el.querySelector(`.wpart[data-key="${CSS.escape(d.key)}"]`);
    if (pel) applyWinPartStyle(pel, { x: p.x, y: p.y, w: d.partW, img: d.partImg, rot: d.partRot }, winBase(d.id));
    syncWinInputs(p);
  }
}

export function onWinPointerUp() {
  if (!RT.winDrag) return;
  const drag = RT.winDrag;
  drag.el.classList.remove('is-dragging');
  if (drag.mode === 'move') {
    const stageEl = $('#stage');
    const W = Math.max(1, stageEl.clientWidth), H = Math.max(1, stageEl.clientHeight);
    const st = winState(drag.id);
    st.nx = drag.el.offsetLeft / W;
    st.ny = drag.el.offsetTop / H;
  }
  RT.winDrag = null;
  persist();
  pushHistory();
}

function syncWinInputs(p) {
  if (!S.winSel || !p) return;
  [['x', p.x], ['y', p.y]].forEach(([k, v]) => {
    ['wp.' + k, k].forEach(f => {
      const inp = document.querySelector(`#paneInspect [data-f="${f}"]`);
      if (inp && document.activeElement !== inp) inp.value = round(v, 1);
    });
  });
}
