/* ==========================================================================
   core/data.js — Static Built-in NHT Vanilla Metadata & Textures
   Loads Editor/data/nht-meta.json and Editor/data/nht-imgs.json in parallel.
   ========================================================================== */

const [meta, imgs] = await Promise.all([
  fetch('data/nht-meta.json').then(r => {
    if (!r.ok) throw new Error('Failed to load data/nht-meta.json (' + r.status + ')');
    return r.json();
  }),
  fetch('data/nht-imgs.json').then(r => {
    if (!r.ok) throw new Error('Failed to load data/nht-imgs.json (' + r.status + ')');
    return r.json();
  }),
]);

export const D = { ...meta, imgs };
export const IMG = imgs || {};
export const ASSETS = D.assets || [];
export const NAMES = D.names || {};
export const PROSTH = D.prosthesis || [];
export const MOD = D.mod || {};
export const RJW = D.rjw || null;
export const RJW_PARTS = (RJW && RJW.parts) || [];
export const RJW_MOD = (RJW && RJW.mod) || {};
export const RJW_FORM_NAMES = (RJW && RJW.formNames) || {};
export const RJW_BY_DOLL = new Map();
RJW_PARTS.forEach(p => {
  if (!RJW_BY_DOLL.has(p.doll)) RJW_BY_DOLL.set(p.doll, []);
  RJW_BY_DOLL.get(p.doll).push(p);
});
export const RJW_DOLLS = new Set(RJW_PARTS.map(p => p.doll));
export const RJW_BY_ID = new Map(RJW_PARTS.map(p => [p.id, p]));
export const DETAILS = D.details || {};
export const ASSETMAP = new Map(ASSETS.map(a => [a.p, a]));
export const MISSING_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
