/* ==========================================================================
   ui/render-root.js
   ========================================================================== */

import { renderHistoryButtons } from '../core/history.js';
import { S } from '../core/state.js';
import { $, $$, hashStr } from '../core/utils.js';
import { activeCanvas, selPart } from '../domain/model.js';
import { injectArtChecks } from '../services/art-store.js';
import { syncGmkViewBar } from '../services/git-sync.js';
import { renderCanvasList } from './canvas-list.js';
import { renderHairPane } from './hair-pane.js';
import { renderInspector } from './inspector.js';
import { renderLibrary, renderRefDock } from './library-pane.js';
import { NOTICE_HASH, seenGet } from './modal-toast.js';
import { renderTree } from './part-tree.js';
import { renderPatch } from './patch-pane.js';
import { renderStage } from './stage.js';
import { renderVariantPane } from './variant-pane.js';

/* ---------- 顶栏三个图标：未读时黄色闪烁 + 抖动 ---------- */
export function helpVersion() { return 'help-v1'; }

function attentionState() {
  // 闪烁只看内容是否更新过；「收到」只影响铃铛上的圆点
  const noticeUnread = !!(NOTICE_HASH && seenGet('notice') !== NOTICE_HASH);
  const guidesHash = hashStr(JSON.stringify(window.NHT_GUIDES || []));
  const guidesUnread = seenGet('guides') !== guidesHash;
  const helpUnread = seenGet('help') !== hashStr(helpVersion());
  return { notice: !!noticeUnread, guides: guidesUnread, help: helpUnread };
}

export function refreshAttention() {
  const st = attentionState();
  const map = { notice: '#notifBtn', guides: '[data-act="guides"]', help: '[data-act="help"]' };
  Object.keys(map).forEach(k => {
    const el = document.querySelector(map[k]);
    if (el) el.classList.toggle('attn', !!st[k]);
  });
  const dot = document.getElementById('notifDot');
  const unread = !S.flags.notifAck || !!st.notice;
  if (dot) dot.classList.toggle('is-on', unread);
  const nb = document.getElementById('notifBtn');
  if (nb) nb.classList.toggle('is-unread', unread);
  const ack = document.getElementById('notifAck');
  if (ack) ack.classList.toggle('attn', !!st.notice);
}

/* ==========================================================================
   RENDER: root
   ========================================================================== */
export function renderAll() {
  const pn = $('#projName');
  if (pn && document.activeElement !== pn) pn.value = (S.project && S.project.name) || '';
  renderCanvasList();
  renderTree();
  renderInspector();
  // 素材页/补丁页只在当前显示时重建；否则切画布会白白重建几千个素材 DOM
  if (S.tab === 'assets') renderLibrary();
  if (S.tab === 'patch') renderPatch();
  renderStage();
  renderTabs();
  renderHistoryButtons();
  renderStatus();
  // t122：只读预览浮条必须随每次整体重绘同步，否则切画布后它会残留
  try { syncGmkViewBar(); } catch (e) { }
  try { injectArtChecks(); } catch (e) { }
}

export function renderStatus() {
  const c = activeCanvas();
  $('#statusRight').textContent = c ? `${c.parts.length} 部位 · ${c.detached.length} 已拆卸 · ${Math.round(S.view.z * 100)}%` : '';
}

/* ---------------- 左侧面板折叠状态（记忆在项目里） ---------------- */
export function applyPanelCollapse() {
  const st = (S.ui && S.ui.panels) || {};
  document.querySelectorAll('.panel__head[data-panel]').forEach(h => {
    const id = h.dataset.panel;
    const p = h.closest('.panel');
    if (!p) return;
    const shut = st[id] === true;
    p.classList.toggle('is-shut', shut);
    const ch = h.querySelector('.phead__chev');
    if (ch) ch.textContent = shut ? '▸' : '▾';
  });
}

export function renderTabs() {
  $$('.tab').forEach(t => t.classList.toggle('is-on', t.dataset.tab === S.tab));
  try {
    const sel = selPart();
    const tp = document.getElementById('tabPart');
    if (tp) tp.classList.toggle('is-off', !sel);
  } catch (e) { }
  $('#paneInspect').hidden = !(S.tab === 'inspect' || S.tab === 'global');
  $('#paneHair').hidden = S.tab !== 'hair';
  $('#paneAssets').hidden = S.tab !== 'assets';
  $('#paneVariant').hidden = S.tab !== 'variant';
  $('#panePatch').hidden = S.tab !== 'patch';
  if (S.tab === 'hair') { try { renderHairPane(); } catch (e) { } }
  try { renderRefDock(); } catch (e) { }
  if (S.tab === 'assets') renderLibrary();
  if (S.tab === 'variant') renderVariantPane();
  if (S.tab === 'patch') renderPatch();
  if (S.tab === 'inspect' || S.tab === 'global') renderInspector();
}
