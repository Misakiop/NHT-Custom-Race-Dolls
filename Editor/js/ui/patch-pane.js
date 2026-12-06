/* ==========================================================================
   ui/patch-pane.js
   ========================================================================== */

import { RT, S } from '../core/state.js';
import { $, esc, icon } from '../core/utils.js';
import { activeCanvas } from '../domain/model.js';
import { validateAll } from '../domain/validation.js';
import { GIT_PREFIXES, ensureGitSettings, gitBranchBad, gitPendingCount, gitStateTip, renderGitUI, renderRepoGear } from '../services/git-sync.js';
import { LOCAL_HTTP } from '../services/host-api.js';
import { buildPatchXML } from '../services/xml-export.js';

/* ==========================================================================
   RENDER: patch pane
   ========================================================================== */
export function renderPatch() {
  { const old0 = document.getElementById('gitPrefixMenu'); if (old0 && old0.parentElement === document.body) old0.remove(); }
  const pane = $('#panePatch');
  const issues = validateAll();
  const errs = issues.filter(i => i.lv === 'error').length;
  const warns = issues.filter(i => i.lv === 'warn').length;
  $('#vdot').parentElement.classList.toggle('has-issue', errs + warns > 0);
  const checking = LOCAL_HTTP && !RT.TEX_INDEX_LOADED;
  const xml = buildPatchXML('one');
  const xmlLines = xml.split('\n').length;
  const opCount = t => (t.match(/<Operation /g) || []).length;
  pane.innerHTML = `
  <div class="sec">
    <div class="sec__h"><b>补丁信息 PATCH</b></div>
    <div class="field"><label>名称</label><div class="ctl"><input class="inp inp--txt" data-f="p.name" value="${esc(S.project.name)}" spellcheck="false"></div></div>
    <div class="field"><label>作者</label><div class="ctl"><input class="inp inp--txt" data-f="p.author" value="${esc(S.project.author)}" placeholder="你的名字"></div></div>
    <div class="field"><label>包名</label><div class="ctl"><input class="inp" data-f="p.packageId" value="${esc(S.project.packageId)}" spellcheck="false"></div></div>
    <div class="field field--wide"><label>备注</label><div class="ctl"><textarea class="inp inp--txt" data-f="p.note" rows="2" style="height:auto;padding:6px 7px;resize:vertical">${esc(S.project.note || '')}</textarea></div></div>
  </div>

  <div class="sec">
    <div class="sec__h"><b>仓库同步 REPO</b><span class="tagx" id="gitBranchTag">${esc((RT.gitState.status && RT.gitState.status.branch) || '未连接')}</span></div>
    <div class="gitbox">
      <div class="gitrow">
        <button class="gitbtn gitbtn--push" data-act="git-push" id="gitPushBtn" title="把本机仓库的改动提交并推送；第一次推送会自动在远端创建当前分支">${icon('up')}推送更改</button>
        <button class="gitbtn gitbtn--pull${RT.gitState.status && RT.gitState.status.behind ? ' has-new' : ''}" data-act="git-pull" id="gitPullBtn" title="从远端拉取更新（fast-forward）；有未拉取的提交时按钮会发光并显示数量">${icon('dl')}拉取远端<span class="gitbadge" id="gitPullBadge" style="${RT.gitState.status && RT.gitState.status.behind ? '' : 'display:none'}">${(RT.gitState.status && RT.gitState.status.behind) || 0}</span></button>
      </div>
      <div class="gitbranchrow">
        <div class="gitsel" id="gitPrefixSel">
          <button class="gitsel__btn" data-act="git-prefix-menu" title="分支命名开头：${esc((GIT_PREFIXES.find(x => x.p === (ensureGitSettings().prefix || '')) || GIT_PREFIXES[4]).desc)}">
            <span>${esc(ensureGitSettings().prefix || '无前缀')}</span><i>▾</i>
          </button>
          <div class="gitsel__menu" id="gitPrefixMenu" hidden>
            ${GIT_PREFIXES.map(x => `<button class="gitsel__item${(ensureGitSettings().prefix || '') === x.p ? ' is-on' : ''}"
              data-act="git-prefix-set" data-prefix="${x.p}"
              data-tip="${esc(x.label)}：${esc(x.desc)}　例：${esc(x.eg)}">
              ${esc(x.p || '无前缀')}<span>${esc(x.label)}</span></button>`).join('')}
          </div>
        </div>
        <input class="inp${gitBranchBad(ensureGitSettings().branch) ? ' is-bad' : ''}" id="gitBranchInput" data-f="g.branch"
          value="${esc(ensureGitSettings().branch || '')}" spellcheck="false" placeholder="分支名，例如 feature-milira-hair"
          title="${gitBranchBad(ensureGitSettings().branch) ? '分支不能为空' : '推送 / 拉取使用的分支（会自动在远端创建）'}">
      </div>
      <div class="gitcurrow">
        <span>当前本地分支：<b>${esc((RT.gitState.status && RT.gitState.status.branch) || '—')}</b></span>
        <button class="btn btn--xs" data-act="git-use-current" title="把「分支」改成当前本地分支">用当前分支</button>
      </div>
      <div class="gitstat gitstat--three">
        <span class="st-left" data-tip="未推送 = 还没推到 GitHub 任何分支的提交 ${gitPendingCount().commits} 个 + 未提交的可推送文件 ${gitPendingCount().files} 个（默认锁定的文件不计入）">未推送 <b id="gitAhead">${gitPendingCount().total}</b></span>
        <span class="st-mid" data-tip="GitHub 上还没拉到本地的提交数（不是文件数）">未拉取 <b id="gitBehind">${(RT.gitState.status && RT.gitState.status.behind) || 0}</b></span>
        <span class="st-right gitstate is-${RT.gitState.stateOk === true ? 'ok' : (RT.gitState.stateOk === false ? 'fail' : 'idle')}" id="gitLastFetch" data-tip="${esc(gitStateTip())}">${esc(RT.gitState.stateText || '未同步')}</span>
      </div>
      <details class="gitlog" id="gitLogBox"${RT.gitState.logs.length ? ' open' : ''}>
        <summary title="推送 / 拉取 / 测试连接的完整输出，失败原因都在这里"><span>同步日志（${RT.gitState.logs.length}）</span>
          <span class="gitlog__t">
            <button class="gitico" data-act="git-sync-now" title="立即同步：重新读取仓库状态">${icon('rot')}</button>
            <button class="gitico" id="gitGear" data-act="git-gear" title="Git 设置">${icon('gear')}</button>
          </span></summary>
        <div class="gitlog__b" id="gitLogBody">${RT.gitState.logs.length ? esc(RT.gitState.logs.map(x => `[${x.time}] ${x.kind} ${x.text}`).join(' · ')) : '（暂无记录）'}</div>
      </details>
    </div>
  </div>

  <div class="sec">
    <div class="sec__h"><b>注入 INJECT</b></div>
    <div class="scopewarn">⚠ 只保存<b>当前画布</b>：<b>${esc((activeCanvas() || {}).title || '—')}</b> · 其它画布不会写入</div>
    <div class="actions">
      <button class="btn btn--sm btn--primary" data-act="patch-to-mod">${icon('folder')}单独注入模组${RT.injectDir ? `<span class="sub">${esc(RT.injectDir.name)}</span>` : '<span class="sub">NHT_CustomDolls</span>'}</button>
      <button class="btn btn--sm btn--multi" data-act="multi-export">${icon('dl')}多选注入模组</button>
      <button class="btn btn--sm" data-act="clean-patches" title="扫描 Patches/ 中不再对应任何画布的已注入补丁（nht-*.xml），备份到 Editor/history/Patches 后一键清理">${icon('trash')}清理无用补丁</button>
    </div>
    <p class="mini-note" style="margin:6px 0 0">单独注入只写<b>当前画布</b>（其它画布不动）；多选注入可以勾选多张画布一起写，
      改过的画布会自动预选。补丁写进模组的 <code>Patches/</code>，本机导入的贴图写进 <code>Textures/</code>。</p>
  </div>

  <div class="sec">
    <div class="sec__h"><b>导出 EXPORT</b><span class="tagx">PROJECT</span></div>
    <div class="actions">
      <button class="btn btn--sm btn--modx" data-act="mod-export" title="导出纯模组文件：按磁盘现状打包整份模组（含 1.6/1.7、Patches、Textures、LoadFolders），保持原目录结构，不含编辑器/源码等开发内容">${icon('tag')}导出模组文件<span class="sub">纯模组</span></button>
      <button class="btn btn--sm" data-act="export-patch" title="只导出当前画布的补丁文本（.xml）">${icon('dl')}导出补丁 XML<span class="sub">.xml</span></button>
      <button class="btn btn--sm" data-act="export-json">${icon('save')}导出项目 JSON<span class="sub">.json</span></button>
      <button class="btn btn--sm" data-act="import-json">${icon('up')}导入项目 JSON<span class="sub">.json</span></button>
      <button class="btn btn--sm" data-act="export-png" title="把当前画布渲染成 2 倍尺寸的 PNG">${icon('img')}导出画布 PNG<span class="sub">2×</span></button>
    </div>
    <p class="mini-note" style="margin:8px 0 0;border-top:1px dashed rgba(255,255,255,.12);padding-top:7px">
      <b>导出范围 SCOPE</b>：补丁只导出<b>当前画布</b>（${esc((activeCanvas() || {}).title || '—')}）。已有的体型 / 部位用 <code>PatchOperationReplace</code> 覆盖，新部位与拆卸用 Add / Remove。要导别的体型，先切到那张画布再导出。</p>
  </div>

  <div class="sec">
    <div class="sec__h"><b>校验 CHECK</b><span class="tagx">${checking ? '读取中…' : `${errs} 错误 · ${warns} 警告`}</span></div>
    <div class="issues">
      ${checking
        ? '<div class="issue"><b>…</b><span>正在读取模组 Textures 清单，读完后这里会显示完整检查结果。</span></div>'
        : (issues.length ? issues.map(i => `<div class="issue issue--${i.lv}"><b>${i.lv}</b><span>${esc(i.msg)}</span></div>`).join('') : `<div class="issue issue--ok"><b>ok</b><span>全部检查通过，可以导出。</span></div>`)}
    </div>
  </div>

  <div class="sec">
    <div class="sec__h"><b>补丁预览 PREVIEW</b><span class="tagx">${esc((activeCanvas() || {}).title || '—')}</span></div>
    <div class="codetools">
      <button class="btn btn--sm" data-act="copy-xml">${icon('copy')}复制</button>
      <button class="btn btn--sm" data-act="preview-toggle">${icon(S.ui.previewFull ? 'arrup' : 'arrdn')}${S.ui.previewFull ? '收起' : '展开全部'}</button>
      <span class="n">${xmlLines} 行 · ${Math.round(xml.length / 1024)} KB · ${opCount(xml)} 个操作</span>
    </div>
    <pre class="code">${(() => {
      const all = xml.split('\n');
      const shown = S.ui.previewFull ? all : all.slice(0, 90);
      const body = highlightXML(shown.join('\n'));
      return S.ui.previewFull ? body : (body + (all.length > 90 ? '\n<span class="c">… 还有 ' + (all.length - 90) + ' 行，点「展开全部」查看</span>' : ''));
    })()}</pre>
    <p class="mini-note" style="margin:6px 0 0">这里只预览<b>当前画布</b>的补丁；多个画布请用「多选注入模组」或「导出模组文件」。</p>
  </div>`;
  try { renderGitUI(); renderRepoGear(); } catch (e) { }
}

function highlightXML(s) {
  return esc(s)
    .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="c">$1</span>')
    .replace(/(&lt;\/?)([A-Za-z_][\w.:]*)/g, '$1<span class="t">$2</span>')
    .replace(/([\w.:]+)=&quot;([^&]*)&quot;/g, '<span class="a">$1</span>=&quot;$2&quot;');
}
