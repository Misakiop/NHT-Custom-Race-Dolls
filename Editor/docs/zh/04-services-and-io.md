# 04 · 服务与持久化 IO 层（`js/services/`）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/04-services-and-io.md)

`Editor/js/services/` 包含 **9 个 IO、序列化、导入导出与协作服务模块**，封装所有与磁盘、`serve.ps1`、WebView2 `HostApi`、XML 生成及 Git 的交互边界。

---

## 模块总览

| 模块 | 行数 | 导出数 | 核心职责 |
|---|---:|---:|---|
| [services/host-api.js](../../js/services/host-api.js) | 157 | 8 | 本地 HTTP 探测、WebView2 宿主桥接、通用写盘 `apiSave` / 灰度接口与历史快照读取 |
| [services/canvas-store.js](../../js/services/canvas-store.js) | 273 | 12 | `Editor/canvases/<分组>/<标题>__<id>.json` 分文件读写与增量 `index.json` 维护 |
| [services/project-io.js](../../js/services/project-io.js) | 164 | 4 | 项目载荷 `projectPayload`、保存当前画布 / 全部保存与 `nht-project.js` 载入 |
| [services/art-store.js](../../js/services/art-store.js) | 1,103 | 25 | 素材双层持久化（`assets/nht-art.js` 磁盘清单 + `localStorage`）、按栏保存与清单重建 |
| [services/custom-textures.js](../../js/services/custom-textures.js) | 1,733 | 43 | `Textures/Custom` 实时刷新同步、自动裁剪、灰度生成、部位蒙版、废弃贴图与无用补丁清理 |
| [services/xml-export.js](../../js/services/xml-export.js) | 1,298 | 20 | 补丁 XML 编译器：`partXML` / `dollXML` / `detailPartXML` / `hitboxExportXML` / `buildPatchXML` |
| [services/exporter.js](../../js/services/exporter.js) | 944 | 36 | 单/多画布注入模组、纯模组 ZIP 打包、`About.xml` 读写校验、JSON/PNG 导出与保存路径管理 |
| [services/race-import.js](../../js/services/race-import.js) | 1,513 | 15 | 种族模组文件夹扫描 `parseRaceMod`、XML `ParentName` 继承、关键词槽位匹配与画布构建 |
| [services/git-sync.js](../../js/services/git-sync.js) | 1,132 | 33 | Git 状态/拉取/推送、`ui/file-notes.html` 说明解析、推送树默认锁、Git 画布书签预览 |

---

## 数据持久化与导入导出全链路

```mermaid
flowchart LR
    State["内存状态 S / EXT / CUSTOM"] -->|"保存画布 (Ctrl+S)"| CS["canvas-store.js\n单画布 JSON + 增量 index.json"]
    State -->|"全部保存 (Ctrl+Shift+S)"| PIO["project-io.js\n全部 canvases/*.json + nht-project.js"]
    State -->|"注入模组 / 多选注入"| XML["xml-export.js\n生成 Patches/nht-*.xml"]
    XML --> EXP["exporter.js\n推送贴图 + 写补丁 + 写 keyed 翻译"]
    State -->|"导出纯模组 ZIP"| EXP
    MOD["外部种族模组文件夹"] -->|"XML 继承 + 贴图扫描"| RI["race-import.js\nparseRaceMod -> createRaceCanvas"]
    RI --> State
    CS -->|"优先 HOST, 回退 fetch"| HOSTAPI["host-api.js -> HostApi.cs / serve.ps1"]
    PIO --> HOSTAPI
    EXP --> HOSTAPI
```

---

## 各模块详解

### 1. `services/host-api.js` — 宿主与本地 API 网关
- **`LOCAL_HTTP`**：检测 `http:` / `https:` 协议以启用本地服务能力。
- **`mountHostBridge()` / `mountHostRestart()`**：在 `NHT-Anatomy-Editor.exe` WebView2 环境下挂载 `window.chrome.webview.hostObjects.nht` 至 `RT.host`，为 `body` 添加 `.is-host` 显示重启按钮，并监听 C# `FileSystemWatcher` 推送的 `'files-changed'` 消息以防抖刷新磁盘贴图。
- **`apiSave(to, params, body)`** / **`apiGray(key, outKey)`**：统一封装 `POST /__save` 与 `POST /__gray`；**`loadSelf()`** 获取当前模组目录名以修正旧路径前缀；**`openHistory()` / `loadHistoryVersion()`** 浏览并恢复最近 5 份本地保存快照。

### 2. `services/canvas-store.js` — 画布分文件存储引擎
- 文件命名规则：`Editor/canvases/<分组目录>/<标题slug>__<id>.json`（`canvasFileRel`），其中默认体型入 `Default/`，种族画布入种族名目录。
- **增量单画布落盘（`saveSingleCanvasAndIndex` + `mergeCanvasEntryInIndex`）**：保存单个画布时先读取磁盘现有 `index.json`，仅替换或插入当前画布条目（若改名/换组则删除旧相对路径），**绝不覆盖其他未修改画布**。
- **优先链路**：桌面壳下优先直调 `RT.host.SaveCanvasRel/ReadCanvas/ListCanvases/DeleteCanvas`，浏览器模式下走 `/__canvas-put`、`/__canvas-get`、`/__canvas-list`、`/__canvas-del`。

### 3. `services/project-io.js` — 项目聚合 IO
- `projectPayload()`：组装完整项目快照（`v: 4`、全部画布、自定义素材、分组、设置、`aboutXml`、`publishedFileId`）。
- `saveCurrentCanvasFile()`（`Ctrl+S`）：只落盘当前画布用到的裁剪/灰度贴图 + 当前画布 JSON + 增量 `index.json`。
- `saveProjectFile()`（`Ctrl+Shift+S`）：全量推送贴图、写入所有画布 JSON、并写入兼容聚合文件 `Editor/nht-project.js`（服务端自动备份 `nht-project.bak.js` 与 `history/` 快照）。
- `loadProjectFile()`：通过动态 `<script src="nht-project.js">` 读取 `window.__NHT_PROJECT`。

### 4. `services/art-store.js` — 素材与发型本地存储
- 管理外部导入素材（`EXT`、`CUSTOM`、`RT.HAIRS`）的跨刷新恢复：`hydrateArt()` 优先读取磁盘 `assets/nht-art.js`（`loadLocalArt`）与扫描已保存发型目录（`scanSavedHairAssets`），再回退 `localStorage` 分片索引（上限 `ART_BUDGET = 4.2 MB`）。
- 提供按大栏/子栏勾选保存素材到本地 `Editor/assets/` 的计划器（`artSavePlan`、`artSelHierarchy`、`injectArtChecks`、`saveArtToAssets`）以及断链修复工具 `rebuildArtManifest()`。

### 5. `services/custom-textures.js` — 磁盘自定义贴图、裁剪、灰度与清理管线
- **实时磁盘同步**：`refreshDiskTextures()` 与 `syncCustomPathsFromDisk()` 扫描 `Textures/Custom/` 实时目录，清除过时 base64 缓存、修复被手工移动的贴图引用并递增 `RT.TEX_VER` 强制重绘。
- **自动裁剪（Auto Crop）**：`cropPng` 计算透明边并生成内容哈希去重（`dataHash8`），`autoCropApplied` / `cropSelectedPart` 保持裁剪前后画布视觉位置与大小不变；`organizeCanvasCustomPartTextures` 自动将骨骼/内脏贴图归类至 `Bones/` 与 `Organs/` 子目录。
- **灰度贴图与源路径复用（部位染色）**：`grayKeyFor`、`grayPngDataURL`、`ensureGrayArt`、`flushGrayForCanvas` 生成并落盘 `Textures/Custom/NHTCD_Gray/...`；带有未改贴图 `texRef` 的复制/注入部位与异种记录会优先沿用源画布的贴图与灰度路径，`organizeCanvasCustomPartTextures`、`pushCustomTextures`、`migrateVariantPaths` 与 `migrateVariantGrays` 在原文件已存在于磁盘时直接跳过，避免重复落盘。
- **部位蒙版（t114）**：`expectedMaskKeyFor`、`autoMaskOfPath`、`cropMaskToMatch`、`pickMaskForPart`、`cleanupUnusedTempMask`（保证蒙版尺寸/裁剪与原贴图同步，并与游戏端 `AddonMaskOf` 同名匹配）。
- **清理中心**：`openCleanupScanModal` / `openCleanupRestore`（扫描并备份清理未引用 `Textures/Custom/*.png`）、`openCleanUnusedPatchesModal`（一键清理 `Patches/` 下无画布对应的废弃 `nht-*.xml`）、`openTexFix` / `fillMissingTextures`（缺图补齐）。

### 6. `services/xml-export.js` — RimWorld Patch XML 编译器
将画布模型编译为 `Nice Health Tab` + `NHT_CustomDolls` 兼容的 `<Patch>` XML：
- `partXML`：输出 `DollBodyPart` / `DollOrgan` / `DollBone` / `DollEye` 定义，涵盖 `position`、`scale`、`layer`、`flip`、`overHair`/`overRank`、`hitboxExportXML`（支持 `HitboxOffsetExtension` 偏移比例与自动变换矩形）、灰度路径、蒙版、色彩/肤色开关、装饰件与缺失隐藏扩展。
- `dollXML`：输出娃娃根 Def、适用体型范围、轮廓、头发适配 `HairFitDef`、眼睛强制显示开关（`showEyes`）、异种覆盖表与基因条件。
- `detailPartXML`：导出手掌/脚掌/RJW 细节小窗自定义布局。
- `variantExtraDecorExports`：收集异种专属装饰部位并附加 `VariantOnlyExtension`。
- `buildPatchXML(scope)`：按单画布或全项目汇总 PatchOperations，自动附带 `MayRequire="rim.job.world"`（RJW）与 `bodyRemapXML`（自定义身体槽位映射）。

### 7. `services/exporter.js` — 注入、打包与 `About.xml` 管理
- **补丁注入**：`savePatchToMod(c)` 自动确保灰度/裁剪/自定义贴图全部写盘 → 写出 `Languages/*/Keyed/` 自定义部位翻译（`savePartNameLangs`）→ 写出 `Patches/nht-<doll>.xml`（覆盖前自动在 `history/Patches/` 保留 3 份备份）→ 记录当前 `canvasSig(c)` 签名消除脏标。
- **多选注入**：`modalMultiExport` / `mxInit` / `multiExportRun` 支持按分组勾选与「只选已修改」一键筛出。
- **纯模组 ZIP 导出**：`exportModFiles` 检查未注入画布并提醒，随后调用 `/__modzip` 或 `HOST.MakeModZipWithPubId` 打包不含 `Editor/`、`Source/` 等开发目录的干净发布包。
- **`About.xml` 与保存路径**：`aboutCheck` 校验必填项与 `packageId` 格式；`saveAboutStore` / `loadAboutStore` / `mergeAboutFrom` 独立持久化避免版本回退；`ensureSavePath` / `pickSaveDir` 支持 File System Access API 兜底。

### 8. `services/race-import.js` — 种族模组 XML 导入器
- `parseRaceMod(files)`（699 行核心解析器）：遍历用户选择的模组目录，解析 `AlienRace.ThingDef_AlienRace`、`BodyDef`、`HairDef`、`bodyAddons` 与贴图目录，**完整支持 RimWorld `ParentName` 抽象基类 XML 继承**（解决 `<race><body>` 写在基类中的种族如 Seraphim/Viska）。
- **智能槽位对齐**：`autoAlignRaceBids` 与 `matchRaceBodyPartsByKeyword` 利用英文词元切分、左右侧识别与 `RACE_PART_KEYWORDS` 权重打分，自动匹配带自定义前缀或机械体命名的 `BodyPartDef`。
- `createRaceCanvas` / `createFromRace`：按解析结果组装画布、自动测量贴图透明包围盒 `measureAlpha` 并注册贴图与发型。

### 9. `services/git-sync.js` — Git 协作与画布书签
- **状态与同步**：`gitRefresh`、`gitDoPull`（支持自动 stash 与分叉合并）、`gitOpenPushDialog`、`gitPushNow`（支持仅勾选提交选中文件）。
- **推送树与防误推锁**：读取 `ui/file-notes.html`（`loadFileNotes` / `fileNoteFor`）解释每个目录/文件；通过 `PUSH_DEFAULT_LOCK` 与 `PUSH_LOCK_RE` 默认锁定本机个人数据（`history/`、`assets/`、`nht-project.js`、`*.bak`、WebView2 缓存等）。
- **Git 画布书签（`gmk*`）**：通过 `/__gitcanvases` 读取仓库最近 3 次提交的画布快照，挂载在舞台左侧绿色标签，支持点击进入**只读预览模式（`S.preview`）**并一键「应用」或「撤销」。
