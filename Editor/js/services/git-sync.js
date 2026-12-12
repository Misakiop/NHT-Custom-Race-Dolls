/* ==========================================================================
   services/git-sync.js
   ========================================================================== */

import { persist, pushHistory } from '../core/history.js';
import { LS_GIT_KEY, RT, S } from '../core/state.js';
import { esc, icon } from '../core/utils.js';
import { saveProjectIndexNow, scheduleIndexSave } from './canvas-store.js';
import { saveSettings, setSettingsTab } from './exporter.js';
import { LOCAL_HTTP } from './host-api.js';
import { paintMini, pushTrash } from '../ui/canvas-list.js';
import { closeModal, gitNotifyNewCommits, openModal, toast } from '../ui/modal-toast.js';
import { renderPatch } from '../ui/patch-pane.js';
import { renderAll } from '../ui/render-root.js';
import { modalSettings, refreshSettingsInPlace } from '../ui/settings-modal.js';
import { fitView } from '../ui/stage.js';

const GIT_LOG_MAX = 20;

function gitDefaults() {
  return { dir: (RT.SELF && RT.SELF.dir) || '', remote: '', branch: 'main', name: '', email: '', prefix: 'feature-', syncMod: false, updatedAt: 0 };
}

export function ensureGitSettings() {
  saveSettings();
  if (!S.settings.git || typeof S.settings.git !== 'object') S.settings.git = gitDefaults();
  const d = gitDefaults();
  Object.keys(d).forEach(k => { if (S.settings.git[k] === undefined || S.settings.git[k] === null) S.settings.git[k] = d[k]; });
  return S.settings.git;
}

export function saveGitStore() {
  try {
    const g = ensureGitSettings();
    localStorage.setItem(LS_GIT_KEY, JSON.stringify({
      dir: String(g.dir || ''),
      remote: String(g.remote || ''),
      branch: String(g.branch || 'main'),
      name: String(g.name || ''),
      email: String(g.email || ''),
      prefix: String(g.prefix || ''),
      syncMod: g.syncMod !== false,
      updatedAt: Number(g.updatedAt) || 0,
    }));
  } catch (e) { }
}

export function loadGitStore() {
  try {
    const raw = localStorage.getItem(LS_GIT_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object') ? obj : null;
  } catch (e) { return null; }
}

export function mergeGitFrom(srcGit) {
  if (!srcGit || typeof srcGit !== 'object') return false;
  const g = ensureGitSettings();
  const curTs = Number(g.updatedAt) || 0;
  const srcTs = Number(srcGit.updatedAt) || 0;
  let changed = false;
  if (srcTs > curTs) {
    ['dir', 'remote', 'branch', 'name', 'email', 'prefix'].forEach(k => {
      if (srcGit[k] !== undefined && srcGit[k] !== null) g[k] = String(srcGit[k]);
    });
    if (typeof srcGit.syncMod === 'boolean') g.syncMod = srcGit.syncMod;
    g.updatedAt = srcTs;
    changed = true;
  } else if (curTs === 0 && srcTs === 0) {
    if (!String(g.dir || '').trim() && String(srcGit.dir || '').trim()) { g.dir = String(srcGit.dir); changed = true; }
    if (!String(g.remote || '').trim() && String(srcGit.remote || '').trim()) { g.remote = String(srcGit.remote); changed = true; }
    if (!String(g.name || '').trim() && String(srcGit.name || '').trim()) { g.name = String(srcGit.name); changed = true; }
    if (!String(g.email || '').trim() && String(srcGit.email || '').trim()) { g.email = String(srcGit.email); changed = true; }
  }
  return changed;
}

export function persistGitNow(immediateDisk) {
  const g = ensureGitSettings();
  g.updatedAt = Date.now();
  saveGitStore();
  persist();
  if (immediateDisk) {
    saveProjectIndexNow();
  } else {
    scheduleIndexSave();
  }
}

function cleanGitText(t) {
  return String(t || '')
    .split(/\r?\n/)
    .filter(l => !/^(git\.exe|git) : /.test(l))
    .filter(l => !/^\s*At .*:\d+ char:\d+/.test(l))
    .filter(l => !/(CategoryInfo|FullyQualifiedErrorId|所在位置|^\s*\+ |^\s*\+ CategoryInfo|RemoteException)/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function gitLog(kind, text) {
  const d = new Date();
  const time = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  RT.gitState.logs.unshift({ time, kind, text: cleanGitText(text).slice(0, 4000) });
  if (RT.gitState.logs.length > GIT_LOG_MAX) RT.gitState.logs.length = GIT_LOG_MAX;
}

function gitValid() {
  const g = ensureGitSettings();
  if (!g.dir || !String(g.dir).trim()) {
    toast('还没设置 Git 仓库目录，去「设置 → Git」填一下', true);
    setSettingsTab('git'); modalSettings();
    return false;
  }
  return true;
}

/* 分支命名约定：开头 + 用途说明 */
export const GIT_PREFIXES = [
  { p: 'feature-', label: '新功能', eg: 'feature-milira-hair', desc: '新增内容：画布、部位、发型等' },
  { p: 'fix-', label: '修复', eg: 'fix-ear-slot', desc: '修 BUG / 数值错位' },
  { p: 'docs-', label: '文档', eg: 'docs-readme', desc: '只改说明、截图、README' },
  { p: 'test-', label: '测试', eg: 'test-git-flow', desc: '试验性改动，随时可丢' },
  { p: '', label: '自定义', eg: 'my-branch', desc: '自己写完整分支名（不能是 main）' }
];

export function gitApplyPrefix(prefix) {
  const g = ensureGitSettings();
  const old = g.prefix || '';
  const cur = String(g.branch || '');
  const suffix = (old && cur.indexOf(old) === 0) ? cur.slice(old.length) : (cur === 'main' ? '' : cur.replace(/^[a-z]+-/, ''));
  g.prefix = prefix;
  g.branch = prefix ? (prefix + (suffix || '')) : (suffix || '');
  persistGitNow(false);
}

export function gitBranchBad(branch) {
  return !String(branch || '').trim();
}

/* 仓库是否“看起来配置正确”：目录存在、不是默认值、分支不是 main、能连上 */
function gitConfigState() {
  const g = ensureGitSettings();
  const d = gitDefaults();
  const isDefaultDir = String(g.dir || '').trim() === d.dir;
  const badBranch = gitBranchBad(g.branch);
  const okStatus = !!RT.gitState.status;
  const ok = !badBranch && okStatus;
  return { ok, isDefaultDir, badBranch, okStatus };
}

export function renderRepoGear() {
  const btn = document.getElementById('gitGear');
  if (!btn) return;
  const st = gitConfigState();
  btn.classList.toggle('is-bad', !st.ok);
  btn.classList.toggle('is-ok', st.ok);
  btn.title = st.ok
    ? 'Git 设置已就绪（分支 ' + (ensureGitSettings().branch || '') + '）'
    : 'Git 设置有问题：' + (st.badBranch ? '分支不能为空；' : '') + (!st.okStatus ? '无法连接仓库。' : '');
}

export async function gitRefresh(fetchRemote) {
  const g = ensureGitSettings();
  if (!LOCAL_HTTP) { RT.gitState.note = '需要本地服务'; return; }
  if (!RT.gitState.remote) { try { await gitLoadRemote(); } catch (e) { } }
  try {
    const extra = fetchRemote ? '&fetch=1' : '';
    const r = await fetch('/__git?dir=' + encodeURIComponent(g.dir) + '&branch=' + encodeURIComponent(g.branch || 'main') + extra, { cache: 'no-store' });
    const j = await r.json();
    if (j && j.ok) {
      if (RT.gitState.pushGuardUntil && Date.now() < RT.gitState.pushGuardUntil && Number(j.behind) > 0) {
        j.behind = 0;                     // 保护期内：这个“落后”基本都是刚 push 上去的提交
        j.ahead = Math.max(0, Number(j.ahead) || 0);
      }
      RT.gitState.status = j;
      const t = new Date();
      const hh = String(t.getHours()).padStart(2, '0'), mm = String(t.getMinutes()).padStart(2, '0'), ss = String(t.getSeconds()).padStart(2, '0');
      RT.gitState.stateText = (j.fetched ? `已同步 ${hh}:${mm}` : `已读取本地 ${hh}:${mm}`);
      RT.gitState.stateDetail = '';
      RT.gitState.stateOk = true;
      if (j.fetchNote) RT.gitState.note = j.fetchNote;
      if (j.fetching) {
        // 后台 fetch：几秒后再读一次本地引用，页面本身完全不被阻塞
        clearTimeout(window.__gitFetchPoll);
        window.__gitFetchPoll = setTimeout(() => { try { gitRefresh(false); } catch (e) { } }, 7000);
      }
      gitNotifyNewCommits(j);
    } else {
      RT.gitState.status = null;
      const tb = new Date();
      const hh2 = String(tb.getHours()).padStart(2, '0'), mm2 = String(tb.getMinutes()).padStart(2, '0'), ss2 = String(tb.getSeconds()).padStart(2, '0');
      RT.gitState.stateText = `同步失败 ${hh2}:${mm2}:${ss2}`;
      RT.gitState.stateDetail = (j && j.error) ? String(j.error) : '读取不到仓库';
      RT.gitState.stateOk = false;
      if (j && j.error) gitLog('状态', j.error);
    }
  } catch (e) {
    const tc = new Date();
    const hh3 = String(tc.getHours()).padStart(2, '0'), mm3 = String(tc.getMinutes()).padStart(2, '0'), ss3 = String(tc.getSeconds()).padStart(2, '0');
    RT.gitState.stateText = `同步失败 ${hh3}:${mm3}:${ss3}`;
    RT.gitState.stateDetail = e && e.message;
    RT.gitState.stateOk = false;
    gitLog('状态', e && e.message);
  }
  renderGitUI();
}

/* 未推送计数：提交数 + 未提交且未被默认锁定的文件数 */
export function gitPendingCount() {
  const st = RT.gitState.status || {};
  const commits = st.ahead || 0;
  const unlocked = (st.dirty || []).filter(p => !pushIsDefaultLocked(String(p).replace(/\\/g, '/')));
  return { commits: commits, files: unlocked.length, total: commits + unlocked.length };
}

/* 状态气泡：当前仓库的完整参数（多行显示） */
export function gitStateTip() {
  const st = RT.gitState.status || null;
  const g = ensureGitSettings();
  const remote = (RT.gitState.remote && RT.gitState.remote.url) || '（未读取）';
  const pend = gitPendingCount();
  const L = [];
  L.push('状态：' + (RT.gitState.stateText || '未同步'));
  if (st) {
    L.push('分支：' + (st.branch || g.branch || '-'));
    L.push('待推送：' + pend.total + '（提交 ' + pend.commits + ' + 未提交文件 ' + pend.files + '）');
    L.push('待拉取：' + (st.behind || 0) + ' 个提交');
    L.push('本地提交：' + ((st.commits || []).length) + ' 条记录');
    if (st.fetched) L.push('远端检测：刚刚成功联网');
    else if (st.fetching) L.push('远端检测：后台进行中…');
    else if (st.fetchNote) L.push('远端检测：' + st.fetchNote);
    else L.push('远端检测：未联网（只读本地）');
  } else {
    L.push('仓库：读不到（' + (RT.gitState.stateDetail || '可能未设置目录') + '）');
  }
  L.push('远程仓库：' + remote);
  L.push('本机仓库：' + (g.dir || '（未设置）'));
  return L.join('\n');
}

export function renderGitUI() {
  const st = RT.gitState.status;
  const brInp = document.getElementById('gitBranchInput');
  if (brInp) {
    const want = ensureGitSettings().branch || '';
    if (document.activeElement !== brInp && brInp.value !== want) brInp.value = want;
    brInp.classList.toggle('is-bad', gitBranchBad(want));
  }
  const tag = document.getElementById('gitBranchTag');
  if (tag) {
    tag.textContent = (st && st.behind)
      ? `${st.branch || 'main'} · 有 ${st.behind} 项待拉取`
      : ((st && st.branch) || '未连接');
    tag.style.color = (st && st.behind) ? '#7ef0d4' : '';
  }
  const ahead = document.getElementById('gitAhead');
  if (ahead) {
    const pend = gitPendingCount();
    ahead.textContent = pend.total;
    const wrap = ahead.parentElement;
    if (wrap) wrap.setAttribute('data-tip',
      '未推送 = 还没推到 GitHub 任何分支的提交 ' + pend.commits + ' 个 + 未提交的可推送文件 ' + pend.files + ' 个（默认锁定的文件不计入）');
  }
  const behind = document.getElementById('gitBehind');
  if (behind) behind.textContent = (st && st.behind) || 0;
  const note = document.getElementById('gitLastFetch');
  if (note) {
    note.textContent = RT.gitState.stateText || '未同步';
    note.className = 'gitstate st-right ' + (RT.gitState.stateOk === true ? 'is-ok' : (RT.gitState.stateOk === false ? 'is-fail' : 'is-idle'));
    note.setAttribute('data-tip', gitStateTip());
  }
  const pull = document.getElementById('gitPullBtn');
  if (pull) {
    const has = !!(st && st.behind);
    pull.classList.toggle('has-new', has);
    const badge = document.getElementById('gitPullBadge');
    if (badge) {
      badge.textContent = has ? st.behind : 0;
      badge.style.display = has ? '' : 'none';
    }
  }
  const body = document.getElementById('gitLogBody');
  if (body) {
    body.innerHTML = RT.gitState.logs.length
      ? esc(RT.gitState.logs.map(x => `[${x.time}] ${x.kind}\n${x.text}`).join('\n\n'))
      : '（暂无记录）';
  }
  const box = document.getElementById('gitLogBox');
  if (box) box.open = RT.gitState.logs.length > 0;
  try { renderRepoGear(); } catch (e) { }
}

function gitFlash(ok, which) {
  // which: 'push' | 'pull'；不传则只清掉两颗按钮的旧特效
  const ids = which === 'push' ? ['gitPushBtn'] : (which === 'pull' ? ['gitPullBtn'] : ['gitPushBtn', 'gitPullBtn']);
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('is-ok', 'is-fail');
    if (!which) return;
    void el.offsetWidth;
    el.classList.add(ok ? 'is-ok' : 'is-fail');
  });
}

export const PUSH_STATE = { files: [], tree: null, msg: 'Update from NHT editor', body: '', busy: false, locked: {} };

/* 默认锁住（不推送）的个人数据：别人的仓库里也有这些文件，推上去会覆盖他们的 */
const PUSH_DEFAULT_LOCK = [
  'Editor/history',            // 本地保存快照（个人数据，会覆盖别人）
  'Editor/canvases/.backup',   // 画布备份
  'Editor/body-map',           // 部位序号调试产物（含 body-map-*.json）
  'Editor/hair-map.js',        // 旧版 HAR 判定缓存（新版写到 Editor/history/）
  'Editor/nht-project.js',     // 项目聚合文件（每个人自己的画布）
  'Editor/assets',             // 本机素材库（导入的图、参考图）
  'Editor/ui/notice1.html',    // 早期重复的通知文件
  'Editor/ui/notice.html.bak', // 通知备份
  'Source/bin',                // 编译中间产物
  'Source/obj',                // 编译中间产物
  'Source/build',              // 编译输出目录（真正要用的是 Assemblies/）
  'Textures/Custom/.cache',    // 贴图缓存
  'Editor/NHT-Anatomy-Editor.exe.WebView2', // 编辑器 WebView2 缓存（每次运行都会变）
];

/* 这些后缀/名字一律视为「没用」，默认锁住 */
const PUSH_LOCK_RE = [
  /\.bak[^/]*$/i,             // *.bak / *.bak-slots-*
  /\.orig$/i,                 // 合并残留
  /\.rej$/i,                  // 补丁失败残留
  /\.tmp$/i,                  // 临时文件
  /\.log$/i,                  // 日志
  /(^|\/)Thumbs\.db$/i,      // Windows 缩略图缓存
  /(^|\/)\.DS_Store$/i,      // macOS 缓存
  /(^|\/)_[a-z0-9_-]*\.html$/i, // 编辑器调试用的临时页面 _xxx.html
];

async function loadFileNotes() {
  if (RT.FILE_NOTES) return RT.FILE_NOTES;
  RT.FILE_NOTES = [];
  try {
    const r = await fetch('ui/file-notes.html?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return RT.FILE_NOTES;
    const html = await r.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('[data-path]').forEach(el => {
      const path = (el.dataset.path || '').replace(/\\/g, '/').replace(/\/+$/, '');
      const note = (el.dataset.note || '').trim();
      if (path && note) RT.FILE_NOTES.push({ path, note });
    });
    RT.FILE_NOTES.sort((a, b) => b.path.length - a.path.length);
  } catch (e) { }
  return RT.FILE_NOTES;
}

const NOTE_BY_EXT = [
  [/\.json$/i, '数据文件（JSON）'],
  [/\.(png|jpe?g|webp|gif)$/i, '图片 / 贴图'],
  [/\.xml$/i, 'XML：Def 或补丁'],
  [/\.cs$/i, 'C# 源码'],
  [/\.(js|mjs)$/i, '脚本（JS）'],
  [/\.(css)$/i, '样式表'],
  [/\.(txt|md)$/i, '文本说明'],
  [/\.(bat|ps1)$/i, '脚本（批处理 / PowerShell）'],
  [/\.dll$/i, '编译产物（DLL）'],
  [/\.(zip|7z)$/i, '压缩包'],
];

function fileNoteFor(path, isDir) {
  const p = String(path || '').replace(/\\/g, '/');
  const list = RT.FILE_NOTES || [];
  for (const it of list) {
    if (p === it.path || p.indexOf(it.path + '/') === 0) return { note: it.note, owner: it.path };
  }
  // 文件夹没有专门说明就不显示（避免每个目录都挂一句“其它文件”）
  if (isDir) return null;
  // 文件按扩展名给一句通用说明，保证每个文件都有解释
  for (const [re, note] of NOTE_BY_EXT) {
    if (re.test(p)) return { note, owner: p };
  }
  return { note: '其它文件', owner: p };
}

function pushIsDefaultLocked(path) {
  const p = String(path || '').replace(/\\/g, '/');
  if (PUSH_LOCK_RE.some(re => re.test(p))) return true;
  return PUSH_DEFAULT_LOCK.some(x => p === x || p.indexOf(x + '/') === 0);
}

function pushNodeFiles(node, out) {
  if (!node) return out;
  if (node.type === 'file') { out.push(node); return out; }
  (node.children || []).forEach(c => pushNodeFiles(c, out));
  return out;
}

function pushCollect(node, out) {
  if (!node || node.locked) return out;
  if (node.type === 'file') { if (node.checked) out.push(node.path); return out; }
  (node.children || []).forEach(c => pushCollect(c, out));
  return out;
}

export function pushRecompute(node) {
  if (!node || node.type === 'file') return !!node && !!node.checked;
  let any = 0, all = 0, on = 0;
  node.children.forEach(c => {
    const r = pushRecompute(c);
    if (c.type === 'file') { any++; if (r) on++; }
    if (r) all++;
  });
  node.checked = on === any && any > 0;
  node.partial = on > 0 && on < any;
  return node.checked;
}

export function pushSetAll(node, val) {
  if (!node || node.locked) return;
  if (node.type === 'file') { node.checked = val; return; }
  node.children.forEach(c => pushSetAll(c, val));
  node.checked = val; node.partial = false;
}

function buildPushTree(files) {
  const root = { type: 'dir', name: '', path: '', children: [], open: true, locked: false, checked: true };
  const dirs = new Map();
  const dirNode = (parts) => {
    let cur = root;
    let acc = '';
    parts.forEach(seg => {
      acc = acc ? acc + '/' + seg : seg;
      let n = dirs.get(acc);
      if (!n) {
        n = { type: 'dir', name: seg, path: acc, children: [], open: true, locked: false, checked: true };
        dirs.set(acc, n);
        cur.children.push(n);
      }
      cur = n;
    });
    return cur;
  };
  files.forEach(f => {
    const parts = String(f.path).split('/');
    const name = parts.pop();
    const parent = parts.length ? dirNode(parts) : root;
    parent.children.push({ type: 'file', name, path: f.path, status: f.status, checked: true, locked: false });
  });
  // 上次锁定的文件夹：这次打开保持锁定并默认折叠
  const applyLocked = (node) => {
    if (node.path && (PUSH_STATE.locked[node.path] || pushIsDefaultLocked(node.path))) {
      node.locked = true;
      if (node.type === 'dir') node.open = false;
    }
    (node.children || []).forEach(applyLocked);
  };
  applyLocked(root);
  pushRecompute(root);
  return root;
}

function pushSelectedCount() {
  return pushCollect(PUSH_STATE.tree, []).length;
}

function pushRow(node, depth, parentLocked, coveredBy) {
  const locked = parentLocked || node.locked;
  const cls = ['prow'];
  if (node.type === 'dir') cls.push('is-dir');
  if (locked) cls.push('is-locked');
  const pad = depth * 12;
  const chev = node.type === 'dir'
    ? `<span class="prow__chev" data-act="push-fold" data-path="${esc(node.path)}">${node.open ? '▾' : '▸'}</span>`
    : '<span class="prow__chev"></span>';
  const boxCls = (node.locked || parentLocked) ? 'hidden' : (node.checked ? 'on' : (node.partial ? 'part' : ''));
  const box = `<span class="prow__box ${boxCls}" data-act="push-check" data-path="${esc(node.path)}">${node.checked && !node.partial ? '✓' : ''}</span>`;
  const st = node.type === 'file' && node.status ? `<span class="prow__st st-${esc(node.status[0])}">${esc(node.status)}</span>` : '';
  const lockIcon = node.locked
    ? '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M8 1a3 3 0 0 0-3 3v2H4v8h8V6h-1V4a3 3 0 0 0-3-3zm0 1.5A1.5 1.5 0 0 1 9.5 4v2h-3V4A1.5 1.5 0 0 1 8 2.5z"/></svg>'
    : '<svg viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.4" d="M5 7V4.5a3 3 0 0 1 6 0V7M3.5 7h9v7h-9z"/></svg>';
  const hit = fileNoteFor(node.path, node.type === 'dir');
  // 父级已经解释过这块（hit.owner === 父级说明 owner）就不再重复
  const showNote = !!hit && hit.owner !== coveredBy;
  const noteHtml = showNote ? `<span class="prow__note" title="${esc(hit.note)}">${esc(hit.note)}</span>` : '';
  const row = `<div class="${cls.join(' ')}" style="padding-left:${6 + pad}px">
      ${chev}${box}<span class="prow__name" title="${esc(node.path || node.name)}">${esc(node.name || '/')}</span>${st}${noteHtml}
      <span class="prow__lock ${node.locked ? 'on' : ''}" data-act="push-lock" data-path="${esc(node.path)}" title="${node.locked ? '已锁定：这部分不会推送' : '锁定：这部分不推送'}">${lockIcon}</span>
    </div>`;
  if (node.type === 'dir' && node.open) {
    const cover = hit ? hit.owner : coveredBy;
    return row + node.children.map(c => pushRow(c, depth + 1, locked, cover)).join('');
  }
  return row;
}

export function pushFindNode(node, path) {
  if (!node) return null;
  if (node.path === path) return node;
  for (const c of node.children || []) {
    const r = pushFindNode(c, path);
    if (r) return r;
  }
  return null;
}

function pushDialogHTML() {
  const en = RT.LANG === 'en';
  const loading = !!PUSH_STATE.loading;
  const total = loading ? 0 : pushNodeFiles(PUSH_STATE.tree, []).length;
  const sel = loading ? 0 : pushSelectedCount();
  return `<div class="modal__head"><span class="idx">PUSH</span><h3>${en ? 'Select files to push' : '选择要推送的文件'}</h3>
      <button class="iconbtn x" data-act="push-cancel">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 8px">
        ${(() => {
          const g0 = ensureGitSettings();
          const cur = (RT.gitState.status && RT.gitState.status.branch) || '';
          const target = g0.branch || cur || 'main';
          const warn = cur && target !== cur;
          return `${en ? 'Target branch: ' : '目标分支：'}<b>${esc(target)}</b>${warn
            ? (en ? ` <b style="color:#ffb066">⚠ Local branch is ${esc(cur)}; pushing HEAD:${esc(target)}</b> (rejected if the remote branch has its own commits)` : `　<b style="color:#ffb066">⚠ 当前本地分支是 ${esc(cur)}，会以 HEAD:${esc(target)} 推送</b>（如果远端该分支有自己的提交会被拒绝）`)
            : ''}`;
        })()}<br>
        ${en ? `<b>How to use:</b> everything is checked by default → uncheck files you don't want, or click the lock icon to lock a block (red, checkbox hidden, not pushed).
        Checking/unchecking a folder includes its children; click <b>▾ / ▸</b> to fold/expand.<br>
        <b>Why some files are locked by default:</b> <code>Editor/history</code> (local snapshots), <code>Editor/nht-project.js</code> (your canvas data),
        <code>*.bak</code> backups and <code>Editor/body-map.json</code> are personal data — pushing them would overwrite other people's data, so they are locked.
        You can unlock them manually if needed.` : `<b>怎么用：</b>默认全部勾选 → 不想传的取消勾选，或点右侧锁图标把整块锁住（红色、勾选框消失、不参与本次推送）。
        勾/取消父文件夹会连带子项；点 <b>▾ / ▸</b> 折叠或展开。<br>
        <b>为什么有些文件默认锁住：</b><code>Editor/history</code>（本地保存快照）、<code>Editor/nht-project.js</code>（你自己的画布数据）、
        <code>*.bak</code> 备份、<code>Editor/body-map.json</code> 都是「个人本地数据」—— 传到仓库会把别人拉下来的数据覆盖掉，所以默认锁住，
        需要时你可以手动解锁。`}
      </p>
      ${PUSH_STATE.aheadOnly ? `<p class="mini-note" style="margin:0 0 8px;color:#ffd08a">${en ? `No new file changes; pushing only <b>${PUSH_STATE.aheadCount || 0}</b> local unpushed commits.` : `本次没有新的文件改动，只推送本地已有的 <b>${PUSH_STATE.aheadCount || 0}</b> 个未推送提交。`}</p>` : ''}
      ${(!PUSH_STATE.aheadOnly && PUSH_STATE.ahead) ? `<p class="mini-note" style="margin:0 0 8px">
        ${en ? `There are <b>${PUSH_STATE.ahead}</b> local unpushed commits (not in the list; pushing uploads them too):` : `本地已有 <b>${PUSH_STATE.ahead}</b> 个未推送提交（不在下面的文件列表里，点推送会一起上传）：`}
        <br><code style="opacity:.8">${(PUSH_STATE.aheadCommits || []).slice(0, 5).map(esc).join('<br>')}</code>
        ${PUSH_STATE.ahead > 5 ? '<br><span style="opacity:.6">…</span>' : ''}
      </p>` : ''}
      <div class="pushtree" id="pushTree">${loading ? `<p class="mini-note" style="padding:10px 4px">${en ? 'Reading local changes… (max 20s)' : '正在读取本地更改…（最多 20 秒）'}</p>` : PUSH_STATE.tree.children.map(c => pushRow(c, 0, false)).join('')}</div>
      <div class="pushtools">
        <button class="btn btn--sm" data-act="push-all"${loading ? ' disabled' : ''}>${en ? 'Select all' : '全选'}</button>
        <button class="btn btn--sm" data-act="push-none"${loading ? ' disabled' : ''}>${en ? 'Select none' : '全不选'}</button>
        <span class="n" id="pushCount">${loading ? (en ? 'Reading local changes…' : '正在读取本地更改…') : (en ? `${sel} / ${total} files to push${PUSH_STATE.lockedCount ? ` · ${PUSH_STATE.lockedCount} locked (${(PUSH_STATE.lockedNames || []).join(', ')}${PUSH_STATE.lockedCount > (PUSH_STATE.lockedNames || []).length ? ' …' : ''})` : ''}` : `本次推送 ${sel} / ${total} 个文件${PUSH_STATE.lockedCount ? `　·　已锁定 ${PUSH_STATE.lockedCount} 项不推送（${(PUSH_STATE.lockedNames || []).join('、')}${PUSH_STATE.lockedCount > (PUSH_STATE.lockedNames || []).length ? ' …' : ''}）` : ''}`)}</span>
      </div>
      <div class="field"><label>${en ? 'Commit message' : '提交说明'}</label><div class="ctl">
        <input class="inp" id="pushMsg" value="${esc(PUSH_STATE.msg)}" spellcheck="false">
      </div></div>
      <div class="field"><label>${en ? 'Commit description' : '提交描述'}</label><div class="ctl">
        <textarea class="inp pushbody" id="pushBody" rows="3" spellcheck="false"
          placeholder="${en ? 'Optional: what changed (written into the git commit description)' : '可选：这次改了什么（会写进 git 提交描述）'}">${esc(PUSH_STATE.body || '')}</textarea>
      </div></div>
    </div>
    <div class="modal__foot">
      <button class="btn btn--danger" data-act="push-cancel">${en ? 'Cancel' : '取消'}</button>
      <button class="btn btn--multi" data-act="push-go" id="pushGoBtn" ${(loading || !(sel || PUSH_STATE.aheadOnly)) ? 'disabled' : ''}>${loading ? (en ? 'Loading…' : '读取中…') : (PUSH_STATE.aheadOnly ? (en ? 'Push local commits' : '推送本地提交') : (en ? ('Push ' + sel + ' files') : ('推送 ' + sel + ' 个文件')))}</button>
    </div>`;
}

function refreshPushDialog() {
  const tree = document.getElementById('pushTree');
  if (!tree) { renderPushDialog(); return; }
  tree.innerHTML = PUSH_STATE.tree.children.map(c => pushRow(c, 0, false)).join('');
  const total = pushNodeFiles(PUSH_STATE.tree, []).length;
  const sel = pushSelectedCount();
  const count = document.getElementById('pushCount');
  if (count) count.textContent = RT.LANG === 'en' ? `Selected ${sel} / ${total} files` : `已选 ${sel} / ${total} 个文件`;
  const go = document.getElementById('pushGoBtn');
  if (go) { go.textContent = RT.LANG === 'en' ? `Push ${sel} files` : `推送 ${sel} 个文件`; go.disabled = !sel; }
}

export function renderPushDialog() {
  const tree = document.getElementById('pushTree');
  if (tree) { refreshPushDialog(); return; }
  openModal(`<div class="modalfix modalfix--push">${pushDialogHTML()}</div>`);
  const inp = document.getElementById('pushMsg');
  if (inp) inp.addEventListener('input', () => { PUSH_STATE.msg = inp.value; });
  const bodyInp = document.getElementById('pushBody');
  if (bodyInp) bodyInp.addEventListener('input', () => { PUSH_STATE.body = bodyInp.value; });
}

export async function gitOpenPushDialog() {
  if (!gitValid()) return;
  if (gitBranchBad(ensureGitSettings().branch)) { toast('分支不能为空：请到「设置 → Git」填一个分支名', true); setSettingsTab('git'); modalSettings(); return; }
  if (PUSH_STATE.busy) { toast('正在读取本地更改，请稍候…', true); return; }
  PUSH_STATE.busy = true;
  // 先弹窗，再读取；否则 __gitchanges 里的 robocopy / git status 慢时看起来像按钮失效
  PUSH_STATE.loading = true;
  PUSH_STATE.files = [];
  PUSH_STATE.tree = { path: '', name: '', kind: 'dir', children: [] };
  PUSH_STATE.aheadOnly = false;
  PUSH_STATE.lockedCount = 0;
  PUSH_STATE.lockedNames = [];
  renderPushDialog();
  try {
    await loadFileNotes();
    const g = ensureGitSettings();
    const syncQ = (g.syncMod === false) ? '0' : '1';
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) { } }, 90000);
    let r;
    try {
      r = await fetch('/__gitchanges?dir=' + encodeURIComponent(g.dir) + '&sync=' + syncQ, { cache: 'no-store', signal: ctrl.signal });
    } finally { clearTimeout(timer); }
    const j = await r.json();
    if (!j || !j.ok) {
      PUSH_STATE.loading = false;
      closeModal();
      toast('读取本地更改失败：' + ((j && j.error) || '未知错误'), true);
      return;
    }
    PUSH_STATE.ahead = Number(j.ahead) || 0;
    PUSH_STATE.aheadCommits = Array.isArray(j.aheadCommits) ? j.aheadCommits : [];
    if (!j.files || !j.files.length) {
      // 没有新改动：如果本地还有没推的提交（比如上次推送失败），仍然允许推送
      let ahead = 0;
      try {
        const st = await (await fetch('/__git?dir=' + encodeURIComponent(ensureGitSettings().dir) +
          '&branch=' + encodeURIComponent(ensureGitSettings().branch || 'main'), { cache: 'no-store' })).json();
        if (st && st.ok) { RT.gitState.status = st; ahead = Number(st.ahead) || 0; }
      } catch (e) { }
      if (!ahead) { PUSH_STATE.loading = false; closeModal(); toast('没有需要推送的更改'); return; }
      PUSH_STATE.aheadOnly = true;
      PUSH_STATE.aheadCount = ahead;
      PUSH_STATE.lockedCount = 0;
      PUSH_STATE.lockedNames = [];
      PUSH_STATE.files = [];
      PUSH_STATE.tree = buildPushTree([]);
      PUSH_STATE.loading = false;
      renderPushDialog();
      return;
    }
    PUSH_STATE.aheadOnly = false;
    const allFiles = j.files || [];
    const shown = allFiles.filter(f => !pushIsDefaultLocked(f.path));
    PUSH_STATE.lockedCount = allFiles.length - shown.length;
    PUSH_STATE.lockedNames = Array.from(new Set(allFiles
      .filter(f => pushIsDefaultLocked(f.path))
      .map(f => { const p = String(f.path).split('/'); return p.length > 1 ? p.slice(0, 2).join('/') : p[0]; }))).slice(0, 6);
    if (!shown.length) {
      PUSH_STATE.loading = false;
      closeModal();
      toast('改动都在默认锁定范围内（个人数据 / 临时文件），不需要推送', true);
      return;
    }
    PUSH_STATE.files = shown;
    PUSH_STATE.tree = buildPushTree(shown);
    PUSH_STATE.loading = false;
    renderPushDialog();
  } catch (e) {
    PUSH_STATE.loading = false;
    closeModal();
    const msg = (e && e.name === 'AbortError') ? '读取本地更改超时（20 秒），可能是同步模组文件太慢' : (e && e.message);
    toast('读取本地更改失败：' + msg, true);
  } finally {
    PUSH_STATE.busy = false;
  }
}

export async function gitPushNow() {
  if (!gitValid()) return;
  const g = ensureGitSettings();
  const files = pushCollect(PUSH_STATE.tree, []);
  if (!files.length && !PUSH_STATE.aheadOnly) { toast('没有选中任何文件', true); return; }
  const message = (PUSH_STATE.msg || '').trim() || 'Update from NHT editor';
  if (!RT.GIT_PUSH_AUTORETRY) { /* 第一次进入：允许一次自动重试 */ }
  RT.gitState.busy = true;
  gitFlash(false);
  const goBtn = document.getElementById('pushGoBtn');
  const goTxt = goBtn ? goBtn.textContent : '';
  if (goBtn) { goBtn.disabled = true; goBtn.textContent = '正在推送…'; }
  toast('正在推送 ' + files.length + ' 个文件到仓库…');
  try {
    const url = '/__gitpush?dir=' + encodeURIComponent(g.dir)
      + '&branch=' + encodeURIComponent(g.branch || 'main')
      + '&message=' + encodeURIComponent(message)
      + '&name=' + encodeURIComponent(g.name || '')
      + '&email=' + encodeURIComponent(g.email || '')
      + '&sync=0'
      + '&body=' + encodeURIComponent(PUSH_STATE.body || '')
      + '&files=' + encodeURIComponent(files.join('\n'));
    const r = await fetch(url, { cache: 'no-store', method: 'POST' });
    const j = await r.json();
    if (j && j.ok) {
      gitFlash(true, 'push');
      gitLog('Push 成功', (j.log || '').trim() || '已推送');
      closeModal();
      RT.gitState.pushGuardUntil = Date.now() + 6000;   // 刚推完：短暂忽略“落后”判定，避免自己刚推的提交被当成新提交
      await gitRefresh();                      // 立刻刷新「未推送 / 已同步」
      try { renderPatch(); } catch (e) { }      // 右侧区块重画
      try { gmkCheckNew(); } catch (e) { }      // 书签检查新版本
      toast(files.length ? ('已推送 ' + files.length + ' 个文件并同步状态：' + message) : ('已推送本地未推送的提交：' + message));
    } else if (j && j.hint === 'nothing-staged') {
      gitFlash(false, 'push');
      gitLog('Push 失败：没有改动', (j.log || ''));
      toast('选中的文件没有产生改动（可能路径不匹配/被忽略），已阻止推送空分支；刷新后重试', true);
      await gitRefresh();
      gitFlash(false, 'push');
    } else if (j && (j.hint === 'diverged' || j.hint === 'pull-first')) {
      gitLog('Push 被阻止', (j.log || '').trim());
      if (!RT.GIT_PUSH_AUTORETRY) {
        // 第一次遇到：自动拉取（服务端会 ff 或「以本地为准」合并），然后重试一次推送
        RT.GIT_PUSH_AUTORETRY = true;
        toast('远端有更新，正在自动拉取后重试推送…');
        const g2 = ensureGitSettings();
        try {
          const pr = await fetch('/__gitpull?dir=' + encodeURIComponent(g2.dir) + '&branch=' + encodeURIComponent(g2.branch || 'main'),
            { cache: 'no-store', method: 'POST' });
          const pj = await pr.json();
          if (pj && pj.ok) {
            gitLog('自动拉取完成', (pj.log || '').trim());
            await gitRefresh();
            gitFlash(false, 'push');
            setTimeout(() => { try { gitPushNow(); } catch (e) { } }, 60);
            return;
          }
          gitLog('自动拉取失败', (pj && (pj.log || pj.error)) || '未知错误');
        } catch (e) {
          gitLog('自动拉取失败', e && e.message);
        }
      }
      toast('本地和远端都有新提交：拉取未能自动完成，请手动点「拉取远端」后再推送', true);
      await gitRefresh();
      gitFlash(false, 'push');
    } else {
      gitFlash(false, 'push');
      const failLog = String((j && (j.log || j.error)) || '');
      if (/网络超时/.test(failLog)) {
        gitLog('Push 超时', failLog);
        toast('推送超时：连不上远端（网络 / 代理问题），已中止，不会卡住页面', true);
        await gitRefresh();
        gitFlash(false, 'push');
      } else
      gitLog('Push 失败', failLog || '未知错误');
      if (/Repository not found|repository .* not found|does not appear to be a git repository|This repository moved|redirect/i.test(failLog)) {
        toast('推送失败：远程地址可能已改名 / 迁移 —— 到「设置 → Git → 远程仓库」点齿轮改地址', true);
        setSettingsTab('git'); modalSettings();
      } else {
        toast('Push 失败，展开「同步日志」看原因', true);
      }
    }
  } catch (e) {
    gitFlash(false, 'push');
    gitLog('Push 失败', e && e.message);
    toast('Push 失败：' + (e && e.message), true);
  } finally {
    RT.gitState.busy = false;
    if (goBtn) { goBtn.disabled = false; goBtn.textContent = goTxt || '推送'; }
    renderGitUI();
  }
}

export async function gitDoPull() {
  if (!gitValid()) return;
  if (gitBranchBad(ensureGitSettings().branch)) { toast('分支不能为空：请到「设置 → Git」填一个分支名', true); setSettingsTab('git'); modalSettings(); return; }
  if (!String(ensureGitSettings().branch || '').trim()) { toast('分支不能为空：先到「设置 → Git」选一个命名开头', true); setSettingsTab('git'); modalSettings(); return; }
  if (RT.gitState.busy) return;
  if (!RT.gitState.status) {
    await gitRefresh();
    if (!RT.gitState.status) {
      toast('Git 配置有问题：连不上仓库（去看「设置 → Git」和同步日志）', true);
      setSettingsTab('git'); modalSettings();
      return;
    }
  }
  const g = ensureGitSettings();
  RT.gitState.busy = true;
  try {
    const url = '/__gitpull?dir=' + encodeURIComponent(g.dir) + '&branch=' + encodeURIComponent((RT.gitState.status && RT.gitState.status.branch) || g.branch || 'main');
    const r = await fetch(url, { cache: 'no-store', method: 'POST' });
    const j = await r.json();
    if (j && j.ok) {
      gitFlash(true, 'pull');
      const modeTxt = j.mode === 'rebase' ? '（本地提交已变基到远端）'
        : (j.mode === 'merge' ? '（生成了一个合并提交）'
          : (j.mode === 'merge-ours' ? '（分叉冲突：已按「本地为准」合并）' : ''));
      gitLog('拉取成功' + modeTxt, (j.log || '').trim() || '已是最新');
      toast('已拉取仓库更新' + modeTxt);
    } else {
      gitFlash(false, 'pull');
      const pl = String((j && (j.log || j.error)) || '未知错误');
      gitLog('拉取失败', pl);
      if (/网络超时/.test(pl)) toast('拉取超时：连不上远端（网络 / 代理问题），已中止，页面其他操作不受影响', true);
      else toast('拉取失败，展开「同步日志」看原因', true);
    }
  } catch (e) {
    gitFlash(false, 'pull');
    gitLog('拉取失败', e && e.message);
    toast('拉取失败：' + (e && e.message), true);
  }
  RT.gitState.busy = false;
  await gitRefresh();
  try { gmkCheckNew(); } catch (e) { }
  renderPatch();
}

export async function gitLoadRemote() {
  if (!LOCAL_HTTP) return null;
  try {
    const g = ensureGitSettings();
    const r = await fetch('/__gitremote?dir=' + encodeURIComponent(g.dir), { cache: 'no-store' });
    const j = await r.json();
    RT.gitState.remote = (j && j.ok) ? j : null;
    if (j && j.ok && j.url && g.remote !== j.url) {
      g.remote = j.url;
      saveGitStore();
    }
  } catch (e) { RT.gitState.remote = null; }
  return RT.gitState.remote;
}

export async function gitChangeRemote() {
  const g = ensureGitSettings();
  const cur = (RT.gitState.remote && RT.gitState.remote.url) || g.remote || '';
  const url = window.prompt('远程仓库地址（GitHub 改名后填新地址）', cur);
  if (url === null) return;
  const clean = url.trim();
  if (!clean) return;
  if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(clean)) { toast('地址要以 https:// 或 git@ 开头', true); return; }
  const r = await fetch('/__gitsetremote?dir=' + encodeURIComponent(g.dir) + '&url=' + encodeURIComponent(clean), { method: 'POST', cache: 'no-store' });
  const j = await r.json();
  if (j && j.ok) {
    g.remote = clean;
    RT.gitState.remote = null;
    persistGitNow(true);
    toast('远程地址已改为：' + clean);
    gitLog('远程地址', clean);
    await gitLoadRemote();
    await gitRefresh();
    refreshSettingsInPlace();
  } else {
    const err = (j && j.error) || (j && j.log) || '未知错误';
    toast(err === 'bad dir/git'
      ? '修改失败：本机仓库目录不存在或不是 Git 仓库，请先点下方文件夹图标选择正确的本机仓库目录'
      : ('修改失败：' + err), true);
  }
}

export async function gitLoadInfo() {
  if (!LOCAL_HTTP) { RT.gitState.info = { installed: false }; return; }
  try {
    const r = await fetch('/__gitinfo', { cache: 'no-store' });
    RT.gitState.info = await r.json();
    try {
      const g = ensureGitSettings();
      const inf = RT.gitState.info || {};
      let changed = false;
      if (!String(g.name || '').trim() && inf.userName) { g.name = inf.userName; changed = true; }
      if (!String(g.email || '').trim() && inf.userEmail) { g.email = inf.userEmail; changed = true; }
      if (changed) { saveSettings(); saveGitStore(); try { refreshSettingsInPlace(); } catch (e) { } }
    } catch (e) { }
  } catch (e) { RT.gitState.info = { installed: false, error: e && e.message }; }
}

export async function gitPickDir() {
  if (!LOCAL_HTTP) { toast('需要本地服务才能选目录', true); return; }
  toast('请在弹出的窗口里选择仓库文件夹…');
  try {
    const r = await fetch('/__pickdir', { cache: 'no-store' });
    const j = await r.json();
    if (j && j.ok && j.path) {
      const g = ensureGitSettings();
      g.dir = j.path;
      RT.gitState.remote = null;
      RT.gitState.status = null;
      const rem = await gitLoadRemote();
      if (rem && rem.url) g.remote = rem.url;
      else g.remote = '';
      persistGitNow(true);
      refreshSettingsInPlace();
      toast('已选择并保存：' + j.path);
      await gitRefresh();
      if (document.querySelector('.modal')) refreshSettingsInPlace();
    } else {
      toast('没有选择文件夹', true);
    }
  } catch (e) { toast('选择失败：' + (e && e.message), true); }
}

/* ==========================================================================
   Git 画布书签：读取仓库里 Editor/canvases 最近 3 个版本的画布，可预览 / 应用 / 撤销
   ========================================================================== */
export const GMK = { loaded: false, loading: false, open: false, versions: null, openRev: null, applied: {}, err: null, hasNew: false, newCount: 0 };

function gmkHTML() {
  return `<button class="gmk__tab" data-act="gmk-toggle" title="Git 画布书签：看看最近推送过的画布版本，可一键应用或撤销">
      <svg viewBox="0 0 16 16"><path fill="currentColor" d="M3 2h8a1 1 0 0 1 1 1v11l-4.5-2.6L3 14V3a1 1 0 0 1 1-1z"/></svg>
      <span class="gmk__label">GIT</span>
      <span class="gmk__title">GIT 画布书签</span>
    </button>
    <div class="gmk__panel" id="gmkPanel" hidden></div>`;
}

export function gmkMount() {
  const panel = document.querySelector('.panel--cvs');
  if (!panel || document.getElementById('gitBookmark')) return;
  const wrap = document.createElement('div');
  GMK.open = false;   // 默认折叠：只有手动点开才展开
  wrap.className = 'gmk';
  wrap.id = 'gitBookmark';
  wrap.innerHTML = gmkHTML();
  panel.appendChild(wrap);
}

function gmkVersionLabel(v) {
  return (v.date || '').slice(0, 16) || (v.rev || '').slice(0, 7);
}

function gmkParse(file) {
  try { return JSON.parse(file.text); } catch (e) { return null; }
}

/* 临时查看 Git 画布时，顶部显示提示条 */
export function syncGmkViewBar() {
  let bar = document.getElementById('gmkViewBar');
  if (S.preview) {
    const meta = S.preview.meta || {};
    const cv = S.preview.canvas || {};
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'gmkViewBar';
      bar.className = 'gmkview is-preview';
      document.body.appendChild(bar);
    }
    const act = meta.kind === 'trash'
      ? `<button class="gmkview__x" data-act="trash-restore" data-trid="${esc(meta.trashId || '')}" title="把这个画布放回项目">还原</button>`
      : `<button class="gmkview__x" data-act="gmk-apply-preview" title="把这版画布写入项目（可编辑）">应用</button>`;
    bar.innerHTML = `<span class="gmkview__ico">只读</span>
      <span>预览${meta.kind === 'trash' ? '（最近改动）' : '（Git 版本）'}：<b>${esc(cv.title || '')}</b> · ${(cv.parts || []).length} 部位</span>
      ${act}
      <button class="gmkview__x" data-act="gmk-exit" title="关闭预览">返回</button>`;
    return;
  }
  if (!S.viewOnly) { if (bar) bar.remove(); return; }
  const cv = S.canvases.find(c => c.id === S.viewOnly);
  if (!cv) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'gmkViewBar';
    bar.className = 'gmkview';
    document.body.appendChild(bar);
  }
  bar.className = 'gmkview';
  bar.innerHTML = `<span class="gmkview__ico">GIT</span>
    <span>正在查看 Git 画布：<b>${esc(cv.title || '')}</b></span>
    <button class="gmkview__x" data-act="gmk-exit" title="退出临时查看，回到原来的画布">返回</button>`;
}

export function gmkRender() {
  const wrap = document.getElementById('gitBookmark');
  if (!wrap) return;
  wrap.classList.toggle('is-open', !!GMK.open);
  wrap.classList.toggle('has-new', !!GMK.hasNew && !GMK.open);
  try { syncGmkViewBar(); } catch (e) { }
  const panel = document.getElementById('gmkPanel');
  if (!panel) return;
  if (!GMK.open) { panel.hidden = true; return; }
  panel.hidden = false;
  if (GMK.loading) { panel.innerHTML = '<div class="gmk__empty">正在读取仓库里的画布版本…</div>'; return; }
  if (GMK.err) { panel.innerHTML = `<div class="gmk__empty">读取失败：${esc(GMK.err)}</div>`; return; }
  const vers = GMK.versions || [];
  if (!vers.length) {
    panel.innerHTML = `<div class="gmk__h"><b>Git 画布书签</b><span class="n">0 个版本</span></div>
      <div class="gmk__empty">仓库里还没有画布的历史版本。<br>先在「仓库同步 REPO」推送一次画布，这里就会出现最近 3 个版本。</div>`;
    return;
  }
  const body = vers.map((v, i) => {
    const open = GMK.openRev ? GMK.openRev === v.rev : i === 0;
    const cards = (v.files || []).filter(f => f.rel !== 'index.json' && f.rel.indexOf('.backup/') < 0).map(f => {
      const c = gmkParse(f);
      const key = v.rev + ':' + f.rel;
      const appliedRec = GMK.applied[key];
      const isApplied = !!appliedRec;
      const isStale = !!(appliedRec && appliedRec.stale);
      const title = c ? (c.title || f.rel) : f.rel;
      const doll = c ? c.doll : '';
      const n = c && c.parts ? c.parts.length : 0;
      const isRace = c && c.kind === 'race';
      return `<div class="gmkc${isApplied ? ' is-applied' : ''}${isStale ? ' is-stale' : ''}" data-gmkkey="${esc(key)}" data-act="gmk-card" data-rev="${esc(v.rev)}" data-rel="${esc(f.rel)}" title="点击打开这版画布，像普通画布一样编辑部位">
          <div class="cv__fig gmkc__fig" data-gmkfig="${esc(key)}"></div>
          <div class="gmkc__body">
          <div class="gmkc__top"><b>${esc(title)}</b>
            <button class="gmk__btn${isApplied ? (isStale ? ' is-stale' : ' is-undo') : ''}" data-act="gmk-apply" data-rev="${esc(v.rev)}" data-rel="${esc(f.rel)}"${isStale ? ' disabled' : ''}
              title="${isStale ? '已被更新的版本替代' : (isApplied ? '撤销：恢复到应用之前的画布' : '应用：有同名画布就替换，没有就作为游离画布加入')}">${isStale ? '已替代' : (isApplied ? '撤销' : '应用')}</button>
          </div>
          <div class="gmkc__line"><span>${esc(doll)} · ${n} 部位</span>
            <span class="tags">${isRace ? '<span class="cv__tag">RACE</span>' : '<span class="cv__tag">MOD</span>'}</span>
          </div>
          </div>
        </div>`;
    }).join('');
    return `<div class="gmkv">
        <div class="gmkv__h" data-act="gmk-fold" data-rev="${esc(v.rev)}">
          <span class="gmkv__chev">${open ? '▾' : '▸'}</span>
          <b>${esc(gmkVersionLabel(v))}</b>
          <span class="gmkv__sha">${esc((v.rev || '').slice(0, 7))}</span>
          <span class="gmkv__n">${(v.files || []).length} 张</span>
        </div>
        <div class="gmkv__items${open ? '' : ' is-shut'}">${cards || '<div class="gmk__empty">这个提交里没有画布文件</div>'}</div>
      </div>`;
  }).join('');
  panel.innerHTML = `<div class="gmk__h"><b>Git 画布书签</b><span class="n">最近 ${vers.length} 个版本</span></div>${body}`;
  try { syncGmkViewBar(); } catch (e) { }
  try {
    vers.forEach(v => {
      (v.files || []).forEach(f => {
        if (f.rel === 'index.json') return;
        const key = v.rev + ':' + f.rel;
        const box = panel.querySelector(`[data-gmkfig="${CSS.escape(key)}"]`);
        if (!box) return;
        const cv = gmkParse(f);
        if (!cv) return;
        box.innerHTML = '';
        try { paintMini(box, cv); } catch (e) { }
        // 贴图是异步解码的：稍后重画一次，避免缩略图空白
        [300, 900, 1800].forEach(ms => setTimeout(() => {
          try { if (box.isConnected) { box.innerHTML = ''; paintMini(box, cv); } } catch (e) { }
        }, ms));
      });
    });
  } catch (e) { }
}

const GMK_SEEN_KEY = 'nht.gmk.seen';

function gmkSeen() { try { return localStorage.getItem(GMK_SEEN_KEY) || ''; } catch (e) { return ''; } }

function gmkMarkSeen() {
  const v = (GMK.versions || [])[0];
  if (!v) return;
  try { localStorage.setItem(GMK_SEEN_KEY, v.rev || ''); } catch (e) { }
  GMK.hasNew = false; GMK.newCount = 0;
  gmkRender();
}

export async function gmkCheckNew() {
  try {
    const g = ensureGitSettings();
    const r = await fetch('/__gitcanvases?dir=' + encodeURIComponent(g.dir), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.ok) return;
    GMK.versions = j.commits || [];
    GMK.loaded = true;
    const seen = gmkSeen();
    let count = 0;
    for (const v of GMK.versions) {
      if (v.rev === seen) break;
      count++;
    }
    // 第一次打开（没有已读记录）也算有新画布，这样刚拉取下来就能看到提醒
    GMK.hasNew = count > 0;
    GMK.newCount = count;
    gmkRender();
  } catch (e) { }
}

async function gmkLoad() {
  GMK.loading = true; GMK.err = null; gmkRender();
  try {
    const g = ensureGitSettings();
    const r = await fetch('/__gitcanvases?dir=' + encodeURIComponent(g.dir), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.ok) { GMK.err = (j && j.error) || '读取失败'; GMK.versions = []; }
    else GMK.versions = j.commits || [];
  } catch (e) {
    GMK.err = e && e.message; GMK.versions = [];
  }
  GMK.loading = false; GMK.loaded = true; gmkRender();
}

export async function gmkToggle() {
  GMK.open = !GMK.open;
  if (GMK.open && !GMK.loaded) await gmkLoad();
  if (GMK.open) gmkMarkSeen();
  gmkRender();
}

function gmkFind(rev, rel) {
  const v = (GMK.versions || []).find(x => x.rev === rev);
  const f = v && (v.files || []).find(x => x.rel === rel);
  return f ? { ver: v, file: f, canvas: gmkParse(f) } : null;
}

export function gmkApply(rev, rel) {
  const hit = gmkFind(rev, rel);
  if (!hit || !hit.canvas) { toast('这版画布内容解析失败', true); return; }
  const key = rev + ':' + rel;
  if (GMK.applied[key] && !GMK.applied[key].stale) { gmkUndo(rev, rel); return; }

  const c = JSON.parse(JSON.stringify(hit.canvas));
  const existing = S.canvases.find(x => x.doll === c.doll && (x.kind || '') === (c.kind || '')) || S.canvases.find(x => x.id === c.id);

  if (existing) {
    Object.keys(GMK.applied).forEach(k => {
      const st = GMK.applied[k];
      if (k !== key && st && st.canvasId === existing.id) st.stale = true;
    });
    pushTrash(existing, '替换');
    GMK.applied[key] = { mode: 'replace', canvasId: existing.id, doll: c.doll, prev: JSON.parse(JSON.stringify(existing)) };
    const idx = S.canvases.indexOf(existing);
    c.id = existing.id;
    c.group = existing.group;
    S.canvases[idx] = c;
    S.active = c.id;
    renderAll(); persist(); pushHistory();
    toast('已用该版本替换画布：' + (c.title || rel));
  } else {
    c.id = 'gmk' + Math.random().toString(36).slice(2, 8);
    c.group = null;
    c.gmkOrphan = true;
    GMK.applied[key] = { mode: 'add', canvasId: c.id, doll: c.doll };
    S.canvases.push(c);
    S.active = c.id;
    renderAll(); persist(); pushHistory();
    toast('项目里没有 Doll「' + (c.doll || '?') + '」对应的画布，已作为「游离」画布加入（未分组，可自行归组）', true);
  }
  gmkRender();
}

function gmkUndo(rev, rel) {
  const key = rev + ':' + rel;
  const st = GMK.applied[key];
  if (!st) return;
  if (st.stale) {
    delete GMK.applied[key];
    toast('这版已被更新的版本替代，不能再单独撤销（画布保持最新应用的那一版）', true);
    gmkRender();
    return;
  }
  if (st.mode === 'replace' && st.prev) {
    const idx = S.canvases.findIndex(x => x.id === st.canvasId);
    if (idx >= 0) S.canvases[idx] = st.prev;
    S.active = st.canvasId;
  } else if (st.mode === 'add') {
    S.canvases = S.canvases.filter(x => x.id !== st.canvasId);
    if (!S.canvases.some(x => x.id === S.active)) S.active = S.canvases[0] && S.canvases[0].id;
  }
  delete GMK.applied[key];
  renderAll(); persist(); pushHistory();
  toast('已撤销，恢复到应用前的画布');
  gmkRender();
}

/* 点击卡片：把这版画布打开到画布列表并切过去，像普通画布一样编辑部位 */
/* 点击卡片：临时把该版本画布显示到画布区（不改变左侧列表的选中，不跳转） */
/* 点击卡片：只读预览该版本（不写入项目、不能编辑） */
export function gmkOpenCanvas(rev, rel) {
  const hit = gmkFind(rev, rel);
  if (!hit || !hit.canvas) { toast('这版画布内容解析失败', true); return; }
  setPreview(hit.canvas, { kind: 'git', rev: rev, rel: rel, title: hit.canvas.title || rel });
}

/* 点击回收站条目：同样只读预览 */
export function trashPreview(id) {
  if (!Array.isArray(S.trash)) return;
  const item = S.trash.find(x => x.id === id);
  if (!item) return;
  setPreview(item.canvas, { kind: 'trash', trashId: id, title: (item.canvas && item.canvas.title) || '已删除的画布' });
}

function setPreview(canvas, meta) {
  S.preview = { canvas: JSON.parse(JSON.stringify(canvas)), meta: meta || {} };
  S.sel = null;
  S.viewOnly = null;
  document.body.classList.add('is-preview');
  GMK.open = false;
  renderAll();
  try { fitView(); } catch (e) { }
  gmkRender();
  toast('只读预览：' + (meta && meta.title ? meta.title : '') + '（不能编辑；要编辑请先「应用」或「还原」）');
}

export function clearPreview() {
  if (!S.preview) return;
  S.preview = null;
  document.body.classList.remove('is-preview');
  renderAll();
  try { fitView(); } catch (e) { }
  gmkRender();
}

export function gmkExitView() {
  if (S.preview) { clearPreview(); return; }
  if (!S.viewOnly) return;
  S.viewOnly = null;
  renderAll();
  try { fitView(); } catch (e) { }
  gmkRender();
}

function gmkPreview(rev, rel) {
  const hit = gmkFind(rev, rel);
  if (!hit || !hit.canvas) { toast('这版画布内容解析失败', true); return; }
  const c = hit.canvas;
  const applied = !!GMK.applied[rev + ':' + rel];
  openModal(`<div class="modalfix" style="width:min(520px,92vw);height:auto">
    <div class="modal__head"><span class="idx">GIT</span><h3>${esc(c.title || rel)}</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">
      <p class="mini-note" style="margin:0 0 8px">版本 ${esc((hit.ver.date || '').slice(0, 16))} · ${esc((hit.ver.rev || '').slice(0, 7))}</p>
      <p class="setnote">Doll：<code>${esc(c.doll || '')}</code> · 部位 ${(c.parts || []).length} 个 · 分组 ${esc(c.kind || '')}</p>
      <p class="setnote">${esc(c.desc || '（无备注）')}</p>
    </div>
    <div class="modal__foot">
      <button class="btn btn--danger" data-act="close-modal">关闭</button>
      <button class="btn btn--multi" data-act="gmk-apply" data-rev="${esc(rev)}" data-rel="${esc(rel)}">${applied ? '撤销' : '应用这版画布'}</button>
    </div></div>`);
}
