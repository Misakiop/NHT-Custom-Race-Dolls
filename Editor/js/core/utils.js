/* ==========================================================================
   core/utils.js
   ========================================================================== */

/* ---------- tiny helpers ---------- */
export const $ = s => document.querySelector(s);

export const $$ = s => Array.from(document.querySelectorAll(s));

export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const round = (v, n = 1) => { const k = Math.pow(10, n); return Math.round(v * k) / k; };

export const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };

export const icon = (id, cls = '') => `<svg${cls ? ` class="${cls}"` : ''}><use href="#i-${id}"/></svg>`;

export const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const now = () => { const d = new Date(); return d.toLocaleTimeString('zh-CN', { hour12: false }); };

/* 简单字符串哈希，用来判断内容有没有变 */
export function hashStr(str) {
  let h = 2166136261;
  const t = String(str || '');
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function levDist(a, b) {
  const s = String(a || ''), t = String(b || '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length];
}
