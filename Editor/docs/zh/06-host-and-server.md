# 06 · 桌面宿主（`host/`）与本地服务（`serve.ps1`）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/06-host-and-server.md)

编辑器支持两种启动方式，底层均通过 `http://127.0.0.1:<port>/anatomy-editor.html` 提供服务：
1. **桌面应用模式（推荐）**：双击 `Editor/NHT-Anatomy-Editor.exe`（由 `Editor/host/*.cs` 编译），自动在后台隐藏拉起 `serve.ps1 -NoBrowser` 并在 WinForms WebView2 窗口中承载编辑器，同时注入原生的 COM 桥 `window.chrome.webview.hostObjects.nht` 与实时文件监听。
2. **浏览器模式**：运行 `Editor/启动编辑器.bat`（当 `.exe` 不存在或手动跑 `serve.ps1` 时），由系统默认浏览器打开本地地址。

---

## 1. WebView2 桌面宿主（`Editor/host/`）

| 文件 | 行数 | 职责说明 |
|---|---:|---|
| [host/Program.cs](../../host/Program.cs) | 158 | 桌面壳入口：在 `8765–8785` 寻找空闲端口 → 隐藏启动 `serve.ps1 -NoBrowser -Port <p>` → 等待端口就绪 → 初始化 `1500×950` DPI 自适应 WinForms + WebView2 → 注入 `nht` 宿主对象 → 映射虚拟主机 `mod.local`（模组根目录）与 `history.local`（`Editor/history`）→ 启动文件监听 → 响应前端 `postMessage('restart')` 实现一键重启 → 窗口关闭时 `taskkill /T /F` 彻底清理服务进程 |
| [host/HostApi.cs](../../host/HostApi.cs) | 390 | COM 可见类 `NhtHostApi`，直接暴露给前端 `RT.HOST` 调用，绕过 HTTP 开销实现高速本地磁盘操作与文件变化监听 |
| [host/Cleanup.cs](../../host/Cleanup.cs) | 331 | `CleanupService` 静态类：扫描 `Editor/canvases/*.json` 与 `Patches`/`Defs` 中的 `Custom/` 贴图引用，计算未引用贴图候选集、执行带 SHA-256 清单的备份清理、对比备份差异与按选定路径还原 |
| [host/app.manifest](../../host/app.manifest) & `app.ico` | — | Windows Per-Monitor DPI 感知清单与可执行文件图标 |

### 1.1 `NhtHostApi` 前端桥接接口全表（`window.chrome.webview.hostObjects.nht`）

| 分类 | 方法签名 | 功能说明 |
|---|---|---|
| **贴图与目录** | `CustomDirs()` / `ListTextures()` | 列出 `Textures/Custom/` 分类子目录与全部 `.png` 键 |
| | `ReadTexture(key)` / `WriteTexture(key, base64)` | 直接读写 `Textures/Custom/*.png`（均校验 `SafeKey` 防路径穿越） |
| **画布存储** | `ListCanvases()` / `ReadCanvas(rel)` / `SaveCanvas(doll, name, json)` / `SaveCanvasRel(rel, text)` / `DeleteCanvas(rel)` | 高速读写 `Editor/canvases/` 分文件与 `index.json` |
| **素材与项目** | `SaveAsset(key, base64)` / `SaveProject(body)` | 写入 `Editor/assets/` 与 `Editor/nht-project.js` |
| **补丁与打包** | `SavePatch(name, xml)` / `PatchExists(name)` | 写入 `Patches/*.xml`（自动在 `history/Patches/<种族>/` 留存最近 3 份备份） |
| | `MakeModZip(aboutXml)` / `MakeModZipWithPubId(aboutXml, pubId)` | 按官方目录白名单（`About/Assemblies/Defs/Languages/Patches/Textures/Sounds`）打包纯模组 ZIP 并返回 base64 |
| **清理与备份** | `CleanupScan(includeGray, keepUncat)` / `CleanupApply(...)` / `CleanupList()` / `CleanupDiff(name)` / `CleanupRestoreSelected(name, pathsPipe)` | 委派 `CleanupService` 完成贴图清理与恢复 |
| **基准与监控** | `ReadBaseline()` / `SaveBaseline(json)` / `ModRoot()` / `StartWatch()` | 读写 `Editor/canvas-baseline.json`；监控 `Textures/Custom`、`Editor/canvases`、`Patches` 变动，400ms 防抖后向网页广播 `'files-changed'` |

---

## 2. 本地 HTTP 服务（`Editor/serve.ps1`）

[serve.ps1](../../serve.ps1) 基于 PowerShell 5.1 的 `System.Net.Sockets.TcpListener` 实现，**无需管理员权限且不占用 `http.sys`**。启动时会自动监控父进程 PID（若宿主 `.exe` 异常退出，后台 Job 2 秒内自动结束服务），并将根目录散落的 `body-map*.json` / `hair-map.js` 归位至 `Editor/meta/`。

### 2.1 静态资源分发与 ETag 缓存策略

- 根路径 `/` 自动映射至 `/anatomy-editor.html`，严禁路径穿越与访问 `.git/` 目录（返回 `403`）。
- MIME 映射支持：`.html/.htm`、`.js/.mjs`（`application/javascript; charset=utf-8`）、`.css`、`.json`、`.md`、`.png/.jpg/.jpeg/.gif/.webp/.svg/.ico`、`.xml/.txt`。
- **`Send-StaticFile` 缓存机制**：
  - 按文件字节长度与 `LastWriteTimeUtc.Ticks` 生成强 `ETag`；
  - 返回 `Cache-Control: no-cache` + `ETag`（**不再发送全站清空缓存的 `Clear-Site-Data: "cache"`**）；
  - 请求携带匹配的 `If-None-Match` 时直接响应 `304 Not Modified`（0 字节传输、跳过磁盘读盘），保证模块化拆分后二次加载 `data/nht-imgs.json`（3.31 MB）及 52 个 JS 模块近乎零耗时，且编辑任意代码后刷新立即失效更新。
- 所有 `/__*` 动态接口均通过 `Send-Bytes` / `Send-Json` 返回 `Cache-Control: no-store`。

### 2.2 全量 HTTP API 路由表（41 个端点）

| 分组 | 路由 | 方法 | 功能说明 |
|---|---|---|---|
| **通用保存** | `/__save?to=project\|patch\|texture\|asset\|lang` | `POST` | 写入项目文件（自动轮换 5 份 `history/` 快照）、补丁（3 份备份）、贴图（含 `NHTCD_Gray` 目录大小写同步）、素材、或合并读写 `Languages/<lang>/Keyed/*.xml` |
| **画布分文件** | `/__canvas-list` / `/__canvas-get?rel=` / `/__canvas-put?rel=` / `/__canvas-del?rel=` | `GET` / `POST` | 枚举、读取、保存与删除 `Editor/canvases/` 下的画布 JSON 与 `index.json` |
| **贴图与目录** | `/__tex?key=` / `/__tex-exists?key=` / `/__texindex` / `/__assetindex` | `GET` | 实时读取 `Textures/Custom/*.png`、存在性检查、全量贴图与 `Editor/assets/` 索引 |
| | `/__customdirs` / `/__custommkdir` / `/__customrename` / `/__customdelete` / `/__customdelfile` / `/__custommove` | `GET` / `POST` | 管理 `Textures/Custom/` 分类文件夹与移动/删除贴图文件 |
| | `/__gray` | `GET` / `POST` | 服务端生成并保存灰度贴图（`Textures/Custom/NHTCD_Gray/...`） |
| **补丁管理** | `/__patch-exists?name=` / `/__patch-list` / `/__patch-delete` | `GET` / `POST` | 查询 `Patches/*.xml` 存在性、列举补丁列表、带备份批量清理废弃 `nht-*.xml` |
| **废弃贴图清理** | `/__cleanup-scan` / `/__cleanup-apply` / `/__cleanup-list` / `/__cleanup-diff` / `/__cleanup-backup-tex` / `/__cleanup-restore` / `/__cleanup-restore-selected` | `GET` / `POST` | 扫描未引用自定义贴图、备份移动清理、预览备份图、对比差异与整批/单选还原 |
| **历史与元信息** | `/__history` / `/__history-file?name=` / `/__self` / `/__about` / `/__pickdir` | `GET` | 查询最近 5 份项目历史快照、获取当前模组目录名、读取磁盘 `About.xml`、调起系统文件夹选择框 |
| **纯模组打包** | `/__modzip?about=&pubid=` | `GET` | 排除 `Editor/Source/tools/_*/.*` 等开发目录，按当前磁盘状态现场打包纯模组 ZIP（支持注入编辑器内最新 `About.xml` 与 `PublishedFileId.txt`） |
| **Git 协作** | `/__git` / `/__gitpush` / `/__gitpull` / `/__gitchanges` / `/__gitcanvases` / `/__gitinfo` / `/__gitremote` / `/__gitsetremote` | `GET` / `POST` | UTF-8 编码安全调用本机 `git.exe`（网络命令带超时保护）：状态检查、差异文件列表、可选文件提交推送、自动 stash 拉取合并、读取最近 3 个版本的 `Editor/canvases` 书签、读写远端 URL |
