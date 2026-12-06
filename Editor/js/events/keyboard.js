/* ==========================================================================
   events/keyboard.js
   ========================================================================== */

import { pushHistory, redo, undo } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { $, round } from '../core/utils.js';
import { selPart } from '../domain/model.js';
import { detachPart, duplicatePart, mirrorPart, select } from '../domain/part-actions.js';
import { clearPreview } from '../services/git-sync.js';
import { saveCurrentCanvasFile, saveProjectFile } from '../services/project-io.js';
import { renderInspector } from '../ui/inspector.js';
import { closeModal, toast } from '../ui/modal-toast.js';
import { renderTree } from '../ui/part-tree.js';
import { fitView, paintPart, renderKindChips, renderOverlay, renderStage } from '../ui/stage.js';
import { syncNums } from './pointer.js';

/* ==========================================================================
   keyboard
   ========================================================================== */
function onKeyDown(e) {
  const t = e.target;
  const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const mod = e.ctrlKey || e.metaKey;
  const modalOpen = !!$('#modalRoot').firstElementChild;

  if (e.key === 'Escape') {
    if (S.preview) { clearPreview(); return; }
    if (modalOpen) { closeModal(); e.preventDefault(); }
    else select(null);
    return;
  }
  if (modalOpen) return;

  if (e.code === 'Space' && !typing) { RT.spaceDown = true; }

  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); e.shiftKey ? saveProjectFile() : saveCurrentCanvasFile(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); if (selPart()) duplicatePart(selPart()); return; }

  if (typing) return;
  if (S.preview && (e.key === 'Delete' || e.key === 'Backspace' || (mod && (e.key.toLowerCase() === 'd')))) {
    e.preventDefault();
    toast('只读预览：要编辑请先点「应用」或「还原」', true);
    return;
  }

  if (e.key === 'f' || e.key === 'F') { fitView(); return; }
  if (e.key === 'g' || e.key === 'G') { S.flags.grid = !S.flags.grid; $('#gridLayer').classList.toggle('is-off', !S.flags.grid); renderKindChips(); return; }
  if (e.key === 'o' || e.key === 'O') {
    S.flags.outline = !S.flags.outline;
    renderStage(); renderKindChips();
    if (S.tab === 'global') renderInspector();
    toast(S.flags.outline ? '已显示轮廓贴图' : '已隐藏轮廓贴图');
    return;
  }

  const p = selPart();
  if (!p) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); detachPart(p); return; }
  if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowLeft') p.x -= step;
    if (e.key === 'ArrowRight') p.x += step;
    if (e.key === 'ArrowUp') p.y -= step;
    if (e.key === 'ArrowDown') p.y += step;
    p.x = round(p.x, 1); p.y = round(p.y, 1);
    paintPart(p); renderOverlay(); syncNums(p); renderTree();
    pushHistory();
    return;
  }
  if (e.key === '[') { p.layer -= 1; paintPart(p); renderStage(); pushHistory(); }
  if (e.key === ']') { p.layer += 1; paintPart(p); renderStage(); pushHistory(); }
  if (e.key === 'm' || e.key === 'M') { mirrorPart(p); }
}

function onKeyUp(e) { if (e.code === 'Space') RT.spaceDown = false; }

export function bindKeyboardEvents() {
  window.addEventListener('keydown', onKeyDown);

  window.addEventListener('keyup', onKeyUp);
}
