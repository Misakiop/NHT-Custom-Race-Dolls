/* ==========================================================================
   ui/settings-modal.js
   ========================================================================== */

import { RT, S } from '../core/state.js';
import { esc, icon } from '../core/utils.js';
import { DEFAULT_PUBLISHED_FILE_ID, aboutCheck, aboutCurrent, publishedFileIdCurrent, renderSettingsPaths, saveSettings } from '../services/exporter.js';
import { ensureGitSettings, gitLoadInfo, gitLoadRemote, gitRefresh } from '../services/git-sync.js';
import { LOCAL_HTTP } from '../services/host-api.js';
import { gitLogsText, openModal } from './modal-toast.js';

function settingsBodyHTML(tab) {
  const g = ensureGitSettings();
  const gi = RT.gitState.info;
  const gitLine = !LOCAL_HTTP
    ? '<p class="gitlocal is-fail">当前不是本地服务模式：Git 功能不可用，请用「启动编辑器.bat」打开。</p>'
    : (gi === null ? '<p class="gitlocal">正在检测本机 Git…</p>'
      : (gi && gi.installed
        ? `<p class="gitlocal is-ok">本机 Git：<b>${esc(gi.version || '已安装')}</b></p>`
        : '<p class="gitlocal is-fail">没检测到本机 Git：请先安装 <b>Git for Windows</b>，否则推送/拉取不可用。</p>'));
  if (tab === 'about') {
    const txt = aboutCurrent();
    const chk = aboutCheck(txt);
    const lv = chk.level;
    const rowCls = lv === 'ok' ? 'is-ok' : (lv === 'warn' ? 'is-warn' : 'is-bad');
    const inf = chk.info || {};
    const issues = []
      .concat(chk.errors.map(m => `<div class="issue issue--err"><b>err</b><span>${esc(m)}</span></div>`))
      .concat(chk.warns.map(m => `<div class="issue issue--warn"><b>warn</b><span>${esc(m)}</span></div>`));
    return `
      <div class="setabs">
        <button class="setab" data-act="set-tab" data-tab="paths">保存</button>
        <button class="setab" data-act="set-tab" data-tab="git">Git</button>
        <button class="setab" data-act="set-tab" data-tab="ui">界面</button>
        <button class="setab is-on" data-act="set-tab" data-tab="about">About</button>
      </div>
      <p class="mini-note" style="margin:0 0 8px">
        导出模组文件时会<b>忽略模组目录里的 About/About.xml</b>，用这里的内容写进 zip。
        如果这里没配置，才回退到模组目录里的那份。
      </p>
      <div class="aboutstat ${rowCls}">
        <b>${lv === 'ok' ? 'About.xml 正常' : (lv === 'warn' ? '能读，但有警告' : '有问题，导出会被拦下')}</b>
        <span>${chk.ok ? (chk.warns.length ? chk.warns.length + ' 条警告' : '没有发现问题') : chk.errors.length + ' 处错误'}</span>
      </div>
      ${issues.length ? `<div class="issues" style="margin:8px 0">${issues.join('')}</div>` : ''}
      <div class="aboutgrid">
        <div><b>名称</b><span>${esc(inf.name || '—')}</span></div>
        <div><b>作者</b><span>${esc(inf.author || '—')}</span></div>
        <div><b>包名</b><span>${esc(inf.packageId || '—')}</span></div>
        <div><b>版本</b><span>${esc((inf.versions || []).join(' / ') || '—')}</span></div>
        <div><b>依赖</b><span>${esc((inf.deps || []).join('、') || '无')}</span></div>
        <div><b>说明</b><span>${(inf.descLen || 0)} 字</span></div>
      </div>
      <div class="rowflex" style="gap:6px;margin:10px 0 6px;flex-wrap:wrap">
        <button class="btn btn--sm" data-act="about-up">${icon('file')}上传 About.xml</button>
        <button class="btn btn--sm" data-act="about-load-cur" ${LOCAL_HTTP ? '' : 'disabled'}>读取模组目录现有</button>
        <button class="btn btn--sm" data-act="about-auto">用项目信息生成</button>
        <button class="btn btn--sm btn--danger" data-act="about-clear">清空</button>
      </div>
      <textarea class="inp aboutta" id="aboutTa" spellcheck="false"
        placeholder="在这里粘贴 About.xml 内容，或点上面的「上传 About.xml」">${esc(txt)}</textarea>
      <p class="mini-note" style="margin:6px 0 0">修改后会随项目一起保存；导出模组文件时用这份。</p>
      <hr class="sec__rule" style="margin:12px 0 10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap">
        <b style="font-size:12px">PublishedFileId.txt（Steam 创意工坊 ID）</b>
        <div class="rowflex" style="gap:6px;flex-wrap:wrap">
          <button class="btn btn--sm" data-act="about-pubid-up">${icon('file')}上传 txt</button>
          <button class="btn btn--sm" data-act="about-pubid-load" ${LOCAL_HTTP ? '' : 'disabled'}>读取模组现有</button>
          <button class="btn btn--sm" data-act="about-pubid-default">恢复默认</button>
          <button class="btn btn--sm btn--danger" data-act="about-pubid-clear">清空</button>
        </div>
      </div>
      <input class="inp inp--txt" id="aboutPubId" value="${esc(publishedFileIdCurrent())}" spellcheck="false"
        placeholder="默认 ${DEFAULT_PUBLISHED_FILE_ID}；留空则导出时不覆盖模组目录中的 PublishedFileId.txt"
        style="width:100%;font-family:var(--font-mono)">
      <p class="mini-note" style="margin:5px 0 0">导出模组文件时会自动写入 zip 内的 <code>About/PublishedFileId.txt</code>；默认值为当前模组的 <code>${DEFAULT_PUBLISHED_FILE_ID}</code>，可随时手动修改并随项目保存。</p>
    `;
  }
  if (tab === 'ui') {
    return `
      <div class="setabs">
        <button class="setab" data-act="set-tab" data-tab="paths">保存</button>
        <button class="setab" data-act="set-tab" data-tab="git">Git</button>
        <button class="setab is-on" data-act="set-tab" data-tab="ui">界面</button>
        <button class="setab" data-act="set-tab" data-tab="about">About</button>
      </div>
      <p class="mini-note" style="margin:0 0 10px">鼠标悬停提示（气泡）。关掉之后左下两块面板里就不再弹气泡，界面更干净。</p>
      <div class="swrow" style="margin:0 0 10px">
        <button class="switch${S.settings.tipCanvas !== false ? ' is-on' : ''}" data-act="set-tip-canvas" role="switch"
          aria-checked="${S.settings.tipCanvas !== false ? 'true' : 'false'}"
          title="体型画布列表里的悬浮提示"><i></i></button>
        <div style="min-width:0"><b>${S.settings.tipCanvas !== false ? '体型画布：显示悬浮提示' : '体型画布：已关闭悬浮提示'}</b>
          <span>画布条目、分组、右键菜单的说明</span></div>
      </div>
      <div class="swrow" style="margin:0 0 10px">
        <button class="switch${S.settings.tipTree !== false ? ' is-on' : ''}" data-act="set-tip-tree" role="switch"
          aria-checked="${S.settings.tipTree !== false ? 'true' : 'false'}"
          title="部位结构树里的悬浮提示"><i></i></button>
        <div style="min-width:0"><b>${S.settings.tipTree !== false ? '部位结构：显示悬浮提示' : '部位结构：已关闭悬浮提示'}</b>
          <span>部位行、分组行的说明</span></div>
      </div>
      <p class="setnote">其余区域（标签、按钮、字段）的提示保持开启；这两项只影响左侧两块面板。</p>
`;
  }
  if (tab === 'git') {
    return `
      <div class="setabs">
        <button class="setab" data-act="set-tab" data-tab="paths">保存</button>
        <button class="setab is-on" data-act="set-tab" data-tab="git">Git</button>
        <button class="setab" data-act="set-tab" data-tab="ui">界面</button>
        <button class="setab" data-act="set-tab" data-tab="about">About</button>
      </div>
      ${gitLine}
      <div class="repoline">远程仓库：
        <b data-tip="${esc((RT.gitState.remote && RT.gitState.remote.url) || g.remote || '（未读取）')}">${esc((RT.gitState.remote && RT.gitState.remote.url) || g.remote || '（未读取）')}</b>
        <button class="iconbtn iconbtn--xs" data-act="git-change-remote" title="仓库改名 / 换地址后在这里改">${icon('gear')}</button>
      </div>
      <div class="repoline">本机仓库：<b data-tip="${esc(g.dir || '（未设置）')}">${esc(g.dir || '（未设置）')}</b>
        <button class="iconbtn iconbtn--xs" data-act="g-pick" title="选择本机文件夹">${icon('folder')}</button>
      </div>
      <div class="field"><label>提交者名</label><div class="ctl" title="会写进 git 提交记录，GitHub 上显示的就是这个名字">
        <input class="inp" data-f="g.name" value="${esc(g.name || '')}" spellcheck="false" placeholder="可空">
      </div></div>
      <div class="field"><label>提交者邮箱</label><div class="ctl" title="会写进 git 提交记录；留空则用本机 git 全局配置">
        <input class="inp" data-f="g.email" value="${esc(g.email || '')}" spellcheck="false" placeholder="可空">
      </div></div>
      <div class="swrow" style="margin:8px 0 2px">
        <button class="switch${g.syncMod === false ? '' : ' is-on'}" data-act="set-git-sync" role="switch"
          aria-checked="${g.syncMod === false ? 'false' : 'true'}"
          title="推送前把当前正在使用的模组目录内容复制进仓库目录"><i></i></button>
        <div style="min-width:0"><b>${g.syncMod === false ? '推送前不同步模组文件' : '推送前同步模组文件'}</b>
          <span>把模组目录（About / Defs / Patches / Textures …）复制到仓库目录再提交</span></div>
      </div>
      <div class="rowline" style="margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button class="btn btn--sm" data-act="git-test">${icon('check')}测试连接</button>
        <button class="btn btn--sm" data-act="git-open-folder">${icon('refresh')}刷新状态</button>
      </div>
      <p class="setnote">状态：${RT.gitState.status
        ? `<span class="setstat-ok">已连接 · 分支 ${esc(RT.gitState.status.branch)} · 待推送 ${RT.gitState.status.ahead || 0} / 待拉取 ${RT.gitState.status.behind || 0}</span>`
        : '<span class="setstat-idle">未连接</span>'} · ${RT.gitState.stateOk === true
        ? `<span class="setstat-ok">${esc(RT.gitState.stateText || '已同步')}</span>`
        : (RT.gitState.stateOk === false ? `<span class="setstat-fail">${esc(RT.gitState.stateText || '同步失败')}</span>` : '<span class="setstat-idle">未同步</span>')}</p>
      <p class="setnote">默认值仅作参考：仓库目录 <code>C:\\Misaki\\Work\\github\\NHT_CustomDolls</code>。换成你自己的仓库时，路径要改；分支在「项目 → 仓库同步」里写。</p>
      <p class="setnote" style="margin-top:10px"><b>同步日志</b>（测试连接 / 推送 / 拉取的结果与失败原因）</p>
      <div class="setlog">${RT.gitState.logs.length ? esc(gitLogsText()) : ''}</div>`;
  }
  return `
      <div class="setabs">
        <button class="setab is-on" data-act="set-tab" data-tab="paths">保存</button>
        <button class="setab" data-act="set-tab" data-tab="git">Git</button>
        <button class="setab" data-act="set-tab" data-tab="ui">界面</button>
        <button class="setab" data-act="set-tab" data-tab="about">About</button>
      </div>
      <div class="swrow" style="margin:0 0 10px">
        <button class="switch${S.settings.checkPath ? ' is-on' : ''}" data-act="set-checkpath" role="switch"
          aria-checked="${S.settings.checkPath ? 'true' : 'false'}"
          title="保存前验证目标路径是否存在、是否有写权限"><i></i></button>
        <div style="min-width:0"><b>${S.settings.checkPath ? '保存前校验路径：开' : '保存前校验路径：关'}</b>
          <span>关掉后保存不再检查目录，失败会直接报错</span></div>
      </div>
      <p class="mini-note" style="margin:0 0 8px">下面是每个保存按钮对应的路径。用文件夹图标可以手动指定（本地服务模式下路径由服务固定，图标仅作记录）。</p>
      <div class="swrow" style="margin:6px 0 8px">
        <div style="min-width:0"><b>自动裁剪缓存数量</b>
          <span>素材页「自动裁剪」最多同时缓存几张（1–12）</span></div>
        <input class="inp" type="number" min="1" max="12" step="1" style="width:64px"
          data-f="cropMax" value="${S.settings && S.settings.cropMax ? S.settings.cropMax : 4}"
          title="同时缓存的自动裁剪素材数量">
      </div>
      <div class="rowline" style="margin:6px 0 8px;display:flex;gap:6px">
        <button class="btn btn--sm" data-act="clean-scan" title="扫描 Textures/Custom，删除没有被任何画布/补丁引用的贴图；删除前自动备份到 Editor/history">清理无用贴图</button>
        <button class="btn btn--sm" data-act="clean-restore" title="从 Editor/history 的清理备份还原贴图">还原清理备份</button>
        <button class="btn btn--sm" data-act="gray-regen" title="备份当前种族的灰度目录，递归删除后按画布重新生成">重新生成灰度图</button>
        <button class="btn btn--sm" data-act="gray-restore" title="还原最近一次灰度备份（每个种族最多 2 份）">还原灰度备份</button>
      </div>
      <div class="swrow" style="margin:6px 0 8px">
        <div style="min-width:0"><b>从文件重载项目</b>
          <span>丢弃浏览器缓存并重新读取 nht-project.js 与画布文件（未点「本地保存」的画布改动会丢失）</span></div>
        <button class="btn btn--sm btn--danger" data-act="reload-file" title="丢弃浏览器缓存，重新读取 nht-project.js 和画布文件">从文件重载</button>
      </div>
      <div id="setPaths"></div>
      <hr class="sec__rule">
      <div class="swrow" style="margin:8px 0 6px">
        <button class="switch${S.settings.zipStamp !== false ? ' is-on' : ''}" data-act="set-zipstamp" role="switch"
          aria-checked="${S.settings.zipStamp !== false ? 'true' : 'false'}"
          title="导出模组文件时，文件名里是否带上 -mod-日期-时间"><i></i></button>
        <div style="min-width:0"><b>${S.settings.zipStamp !== false ? '导出模组文件带日期后缀' : '导出模组文件不带日期后缀'}</b>
          <span>命名示例：<code>${esc((S.project && S.project.name ? String(S.project.name) : 'NHT_CustomDolls').replace(/[\\/:*?"<>|\s]+/g, '_'))}${S.settings.zipStamp !== false ? '-mod-20261103-1133' : ''}.zip</code></span></div>
      </div>`;
}

export function refreshSettingsInPlace() {
  const mo = document.querySelector('.modal');
  if (!mo) { modalSettings(); return; }
  const body = mo.querySelector('.modal__body');
  if (body) body.innerHTML = settingsBodyHTML(S.ui.settingsTab || 'paths');
  mo.classList.add('is-focus');
  if ((S.ui.settingsTab || 'paths') === 'paths') renderSettingsPaths();
  if (!RT.gitState.info && LOCAL_HTTP) gitLoadInfo().then(() => { if (document.querySelector('.modal')) refreshSettingsInPlace(); });
  if ((S.ui.settingsTab || 'paths') === 'git' && LOCAL_HTTP) {
    const prevUrl = (RT.gitState.remote && RT.gitState.remote.url) || '';
    gitLoadRemote().then(rem => {
      const nextUrl = (rem && rem.url) || '';
      if (nextUrl !== prevUrl && document.querySelector('.modal') && (S.ui.settingsTab || 'paths') === 'git') {
        refreshSettingsInPlace();
      }
    });
    if (!RT.gitState.status && !RT.gitState._refreshingModal) {
      RT.gitState._refreshingModal = true;
      gitRefresh().finally(() => {
        RT.gitState._refreshingModal = false;
        if (RT.gitState.status && document.querySelector('.modal') && (S.ui.settingsTab || 'paths') === 'git') {
          refreshSettingsInPlace();
        }
      });
    }
  }
}

export function modalSettings() {
  saveSettings();
  const tab = S.ui.settingsTab || 'paths';
  openModal(`<div class="modalfix">
    <div class="modal__head"><span class="idx">SETTINGS</span><h3>设置</h3>
      <button class="iconbtn x" data-act="close-modal">${icon('x')}</button></div>
    <div class="modal__body">${settingsBodyHTML(tab)}</div>
    <div class="modal__foot">
      <button class="btn btn--danger" data-act="close-modal">放弃</button>
      <button class="btn btn--multi" data-act="set-save">保存</button>
    </div></div>`);
  const mo = document.querySelector('.modal');
  if (mo) mo.classList.add('is-focus');
  if (tab === 'paths') renderSettingsPaths();
  if (LOCAL_HTTP && !RT.gitState.info) gitLoadInfo().then(() => refreshSettingsInPlace());
  if (tab === 'git' && LOCAL_HTTP) {
    const prevUrl = (RT.gitState.remote && RT.gitState.remote.url) || '';
    gitLoadRemote().then(rem => {
      const nextUrl = (rem && rem.url) || '';
      if (nextUrl !== prevUrl && document.querySelector('.modal') && (S.ui.settingsTab || 'paths') === 'git') {
        refreshSettingsInPlace();
      }
    });
    if (!RT.gitState.status) gitRefresh().then(() => {
      if (RT.gitState.status && document.querySelector('.modal') && (S.ui.settingsTab || 'paths') === 'git') {
        refreshSettingsInPlace();
      }
    });
  }
}
