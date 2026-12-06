/* ==========================================================================
   services/host-api.js
   ========================================================================== */

import { persist, pushHistory } from '../core/history.js';
import { RT, S } from '../core/state.js';
import { esc, icon } from '../core/utils.js';
import { applyProject, migrateModPaths } from '../domain/model.js';
import { refreshDiskTextures } from './custom-textures.js';
import { closeModal, openModal, toast } from '../ui/modal-toast.js';
import { renderAll } from '../ui/render-root.js';
import { fitView } from '../ui/stage.js';

export async function loadSelf() {
  if (!LOCAL_HTTP) return;
  try {
    const r = await fetch('/__self', { cache: 'no-store' });
    const j = await r.json();
    if (j && j.ok) {
      RT.SELF.name = j.name || RT.SELF.name;
      RT.SELF.dir = j.dir || '';
      // 文件夹改过名：把保存路径里旧的模组名前缀换成新的
      if (migrateModPaths()) { try { persist(); } catch (e) { } }
    }
  } catch (e) { }
}

/* ==========================================================================
   boot
   ========================================================================== */

/* the whole project, in the same shape localStorage uses */

/* ---------------- 本地 HTTP 服务（Editor/serve.ps1）----------------
   用 http://127.0.0.1:8765 打开时，保存可以直接写盘，不必再选目录。 */
const LOCAL_API = /^https?:$/.test(location.protocol) ? '' : '';

export const LOCAL_HTTP = /^https?:$/.test(location.protocol);

export async function apiSave(query, body) {
  // 程序模式：保存直接走 WebView2 宿主对象
  try {
    if (RT.HOST && query) {
      const qp = new URLSearchParams(query);
      const to = qp.get('to');
      const key = qp.get('key');
      const name = qp.get('name');
      const txt = String(body == null ? '' : body);
      const b64 = txt.indexOf('base64,') >= 0 ? txt.slice(txt.indexOf('base64,') + 7) : txt;
      let ok = false;
      // HOST.SaveProject 只写 nht-project.js，不会生成 Editor/history 快照；
      // 项目保存必须走本地服务的 /__save，才能在服务端轮换历史文件。
      if (!(to === 'project' && LOCAL_HTTP) && !(to === 'patch' && LOCAL_HTTP)) {
        if (to === 'texture' && key) ok = await RT.HOST.WriteTexture(key, b64);
        else if (to === 'asset' && key) ok = await RT.HOST.SaveAsset(key, b64);
        else if (to === 'patch' && name) ok = await RT.HOST.SavePatch(name, txt);
        else if (to === 'project') ok = await RT.HOST.SaveProject(txt);
        if (ok) return true;
      }
    }
  } catch (e) { }
  if (!LOCAL_HTTP) return false;
  try {
    const r = await fetch('/__save?' + query, { method: 'POST', body: String(body) });
    return r.ok;
  } catch (e) { return false; }
}

export async function apiGray(action, race, name) {
  const q = new URLSearchParams({ action: action || '', race: race || '', name: name || '' }).toString();
  try {
    if (RT.HOST && RT.HOST.GrayAction) {
      const j = await RT.HOST.GrayAction(action || '', race || '', name || '');
      if (j) return JSON.parse(j);
    }
  } catch (e) { }
  try {
    const r = await fetch('/__gray?' + q, { method: 'POST' });
    return await r.json();
  } catch (e) { return { ok: false, error: String(e) }; }
}

/* ---------------- 本地保存历史（最多 5 份，服务端轮换） ---------------- */
export async function openHistory() {
  if (!LOCAL_HTTP) { toast('历史版本需要从「启动编辑器.bat」打开的页面使用', true); return; }
  let rows = [];
  try {
    const r = await fetch('/__history', { cache: 'no-store' });
    rows = await r.json();
  } catch (e) { toast('读取历史失败：' + e.message, true); return; }
  if (!Array.isArray(rows)) rows = rows ? [rows] : [];
  const list = rows.map((x, i) => `
    <div class="rowline" style="justify-content:space-between;align-items:center;margin:4px 0">
      <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        <b>${esc(x.time || x.name)}</b>
        <span class="mini-note" style="margin-left:6px">${Math.round((x.size || 0) / 1024)} KB</span>
      </span>
      <button class="btn btn--sm" data-act="history-load" data-name="${esc(x.name)}">载入这份</button>
    </div>`).join('');
  openModal(`
    <div class="modal__head"><span class="idx">HISTORY</span><h3>本地保存历史</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note">每次「本地保存」会留一份快照，最多保留 5 份，保存新的会替换最旧的一份。</p>
      ${list || '<p class="mini-note">还没有历史版本。</p>'}
    </div>`);
}

export async function loadHistoryVersion(name) {
  if (S.preview) { S.preview = null; document.body.classList.remove('is-preview'); }
  try {
    const r = await fetch('/__history-file?name=' + encodeURIComponent(name), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    const m = /window\.__NHT_PROJECT\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(txt);
    if (!m) throw new Error('文件格式不对');
    const proj = JSON.parse(m[1]);
    applyProject(proj);
    if (proj.flags) Object.assign(S.flags, proj.flags);
    if (proj.wins && typeof proj.wins === 'object') S.wins = proj.wins;
    renderAll(); fitView();
    closeModal();
    persist(); pushHistory();
    toast('已载入历史版本：' + name + '（如需保留请再点「本地保存」）');
  } catch (e) {
    toast('载入历史失败：' + e.message, true);
  }
}

export async function mountHostBridge() {
  try {
    const wv = window.chrome && window.chrome.webview;
    if (!wv) return;
    RT.HOST = (wv.hostObjects && wv.hostObjects.nht) || null;
    if (!RT.HOST) return;
    document.body.classList.add('is-host');
    let _fsReloadT = 0;
    wv.addEventListener('message', ev => {
      if (ev && ev.data === 'files-changed') {
        clearTimeout(_fsReloadT);
        _fsReloadT = setTimeout(() => {
          try { refreshDiskTextures({ silent: true }); } catch (e) { }
        }, 120);
      }
    });
    try { RT.HOST.StartWatch(); } catch (e) { }
  } catch (e) { }
}

export function mountHostRestart() {
  try {
    const wv = window.chrome && window.chrome.webview;
    if (!wv) return;
    document.body.classList.add('is-host');   // 只有 exe 内才有：设置里显示“重启”
  } catch (e) { }
}
