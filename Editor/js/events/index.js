/* ==========================================================================
   events/index.js — Unified Event Binding & Action Dispatch Orchestrator
   ========================================================================== */

import { S } from '../core/state.js';
import { bindLanguageEvents } from '../core/i18n.js';
import { bindCanvasScopeEvents } from '../domain/canvas-scope.js';
import { bindGeneBakeEvents } from '../domain/gene-bake.js';
import { bindCanvasListEvents } from '../ui/canvas-list.js';
import { bindOverlayEvents, toast } from '../ui/modal-toast.js';
import { refreshHairPaneIfActive } from '../ui/hair-pane.js';
import { renderRefDock } from '../ui/library-pane.js';
import { bindPointerEvents } from './pointer.js';
import { bindKeyboardEvents } from './keyboard.js';
import { bindDndAndFileEvents } from './dnd-and-files.js';
import { bindInputEvents } from './input-handlers.js';
import { dispatchAction } from './actions/registry.js';
import { registerCanvasActions } from './actions/canvas-actions.js';
import { registerPartActions } from './actions/part-actions.js';
import { registerHairActions } from './actions/hair-actions.js';
import { registerVariantActions } from './actions/variant-actions.js';
import { registerAssetActions } from './actions/asset-actions.js';
import { registerProjectGitActions } from './actions/project-git-actions.js';

const PREVIEW_BLOCKED_ACTS = new Set([
  'add-part', 'del-part', 'duplicate-part', 'part-img', 'part-img-clear', 'apply-bodytype',
  'flip-h', 'flip-v', 'auto-align', 'canvas-new', 'new-canvas', 'del-canvas-ok', 'import-race',
  'hair-redraw-toggle', 'hairfit-toggle', 'fit-bounds', 'scale-reset', 'box-fit', 'box-reset',
  'dock-detach', 'dock-attach', 'edit-part-name', 'part-lock', 'part-vis', 'layer-up', 'layer-down',
  // 导出 / 注入 / 复制 / 保存 也一并禁用：预览的是仓库版本，不能当成项目内容导出
  'export-patch', 'export-png', 'export-json', 'copy-xml', 'mod-export', 'mod-export-go',
  'patch-to-mod', 'multi-export', 'set-save', 'import-json', 'import-assets', 'import-hair',
  'hair-import', 'hair-clear', 'hair-reset', 'asset-del', 'del-canvas', 'delete-part', 'over-hair',
  'canvas-dup-full', 'canvas-inject-open', 'canvas-inject-now', 'canvas-inject-run'
]);

const HAIR_SYNCED_ACTS = new Set([
  'hairfit-toggle', 'hairfit-useoff', 'hair-tint-toggle', 'hair-back', 'hair-xray', 'hair-follow',
  'hair-lock-fit', 'hair-prev-toggle',
]);

let _eventsBound = false;

export function bindActionClickEvents() {
  registerCanvasActions();
  registerPartActions();
  registerHairActions();
  registerVariantActions();
  registerAssetActions();
  registerProjectGitActions();

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (S.preview && PREVIEW_BLOCKED_ACTS.has(act)) {
      e.stopPropagation();
      e.preventDefault();
      const isExport = /export|patch-to-mod|mod-export|multi-export|copy-xml/.test(act);
      toast(isExport
        ? '只读预览：不能导出 / 注入，请先点「应用」把画布写入项目'
        : '只读预览：要编辑请先点「应用」或「还原」', true);
      return;
    }

    dispatchAction(act, el, e);

    try {
      if (/^hair[-]/.test(act) && !HAIR_SYNCED_ACTS.has(act)) {
        refreshHairPaneIfActive();
        try { renderRefDock(); } catch (e2) { }
      }
    } catch (e1) { }
  });
}

export function bindAllEvents() {
  if (_eventsBound) return;
  _eventsBound = true;
  bindLanguageEvents();
  bindCanvasListEvents();
  bindCanvasScopeEvents();
  bindOverlayEvents();
  bindGeneBakeEvents();
  bindInputEvents();
  bindActionClickEvents();
  bindPointerEvents();
  bindKeyboardEvents();
  bindDndAndFileEvents();
}
