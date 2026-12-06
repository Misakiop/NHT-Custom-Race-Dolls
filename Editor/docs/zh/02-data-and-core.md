# 02 · 静态数据层（`data/`）与核心内核层（`js/core/`）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/02-data-and-core.md)

## 1. 静态内置数据层（`Editor/data/`）

原 `anatomy-editor.html` 第 2730 行单行 3.58 MB 的 `<script id="nht-data">` 已无损拆分为独立静态资源，脱离代码文件管理：

| 文件 | 体积 | 内容与字段 Schema |
|---|---:|---|
| [data/favicon.png](../../data/favicon.png) | 3.7 KB | 浏览器标签页图标（原 HTML 第 7 行 base64 解码生成） |
| [data/nht-meta.json](../../data/nht-meta.json) | ~515 KB | NHT 原版结构化元数据（格式化 JSON，便于审阅与 Diff）：<br>• `mod`：原版模组元信息（`name`/`packageId`/`author`/`workshop`/`version`）<br>• `names`：64 个标准 NHT 槽位编号（`"0"`..`"63"`）中英对照表<br>• `bodytypes`：5 套原版默认体型（`Male`/`Female`/`Fat`/`Hulk`/`Kid`）及其基线部位坐标、包围盒与轮廓路径<br>• `assets`：1,301 条原版内置贴图索引（路径 `p`、原始宽高 `w`/`h`、非透明像素区 `ab`、分类 `cat`/`g`/中文名 `n`）<br>• `prosthesis`：42 条义肢状态定义<br>• `groups`：4 组默认部位分组配置<br>• `rjw`：RJW 兼容层元信息、器官定义 `parts` 与形态名称 `formNames`<br>• `details`：手掌/脚掌细节小窗默认部位布局 |
| [data/nht-imgs.json](../../data/nht-imgs.json) | ~3.31 MB | 460 张原版 NHT 内置贴图字典（`textureKey -> data:image/png;base64,...`），供编辑器离线独立预览。经 `serve.ps1` ETag 缓存，二次加载命中 `304 Not Modified`（0 字节传输）。 |

---

## 2. 核心内核层（`Editor/js/core/`，7 个模块）

`core/` 提供无 UI 强耦合的底层基础设施，供所有上层模块复用。

### 2.1 `core/data.js`（37 行 · 16 导出）
- **加载机制**：利用原生 ES Modules Top-Level `await` 与 `Promise.all` 并行 `fetch('data/nht-meta.json')` 和 `fetch('data/nht-imgs.json')`。所有导入本模块的下游文件都会在数据就绪后才执行求值，因此无需改写任何同步访问点。
- **核心导出**：`D`（合并后的完整对象）、`IMG`、`ASSETS`、`NAMES`、`PROSTH`、`MOD`、`RJW`、`RJW_PARTS`、`RJW_MOD`、`RJW_FORM_NAMES`、`RJW_BY_DOLL`（`Map<doll, part[]>`）、`RJW_DOLLS`（`Set`）、`RJW_BY_ID`（`Map<id, part>`）、`DETAILS`、`ASSETMAP`（`Map<path, asset>`）、`MISSING_IMG`（1×1 透明占位 GIF）。

### 2.2 `core/state.js`（103 行 · 8 导出）
本模块是全站**单一状态真源**，包含三大状态区：

1. **贴图注册表与存储键常量**：
   - `EXT`（`Map`）：运行时导入的种族模组贴图（`path -> { url, w, h }`）
   - `CUSTOM`（`Map`）：用户新增/烘焙/裁剪的自定义素材（`path -> { n, w, h, data, ... }`）
   - `PENDING_CUSTOM`（`Set`）：待推送写盘的自定义贴图 key
   - `LS_KEY = 'nht.anatomy.editor.v3'`、`LS_ABOUT_KEY = 'nht.anatomy.about.v1'`
   - `uid()`：基于 `++RT.uidSeq` 与随机后缀生成部位唯一 ID
2. **文档核心状态 `S`**（随项目与 `localStorage` 持久化）：
   - `project`：项目元数据（`name`、`author`、`packageId`、`note`、`aboutXml`、`publishedFileId`、`groups`、`git`、`saveSettings` 等）
   - `canvases`：全部画布对象数组；`active`：当前激活画布 ID；`sel`：当前选中部位 `uid`
   - `tab`：右栏当前页签（`'global' | 'inspect' | 'hair' | 'variant' | 'assets' | 'patch'`）
   - `view`：舞台相机状态（`z` 缩放、`px`/`py` 平移、`userZoom`）
   - `flags`：舞台显示标志（`grid`/`hitbox`/`icons`/`outline`/`hairPreview`/`barCollapsed` 等）
   - `kinds`：内层视图开关（`organ`/`bone`）
   - `ui`：素材搜索/分类、折叠面板状态等；`wins` / `winSel` / `varSel`：细节小窗与异种选中态
   - `customAssets`：我的素材元数据；`history` / `hi`：撤销重做快照栈；`dirty`：脏标记；`preview`：Git/回收站只读预览上下文
3. **运行时可变状态容器 `RT`**（收敛原单文件 61 个跨模块可变 `let`）：
   - **环境与语言**：`LANG`、`TEX_VER`、`uidSeq`、`HOST`、`SELF`
   - **持久化与同步**：`UI_DIRTY`、`persistTimer`、`delArmTimer`、`indexDirty`、`indexSaveTimer`
   - **交互拖拽状态**：`drag`、`winDrag`、`hairDrag`、`guideDrag`、`spaceDown`
   - **发型与素材**：`HAIRS`、`HAIR_REF`、`HAIR_MODE`、`HAIR_MODE_TARGET`、`HAIR_FITS`、`HAIR_DISK_FOLDERS`、`PENDING_HAIR_TARGET`、`PENDING_HAIR_LAYER_SET`、`MINE_DIRS`、`DISK_TEX_KEYS`、`DISK_ART`、`TEX_INDEX_LOADED`、`TEX_MISSING`、`ART_SAVE_PLAN`、`PENDING_ASSET_TARGET`
   - **弹窗与导入**：`modalState`、`dirPurpose`、`filePurpose`、`pendingRace`、`pendingBodyFiles`、`pendingBodyDefs`、`pendingBodyDef`、`SEARCH_FOCUS`、`VG_FLOAT`、`mxSync`
   - **业务与 Git 状态**：`BODY_MAP`、`BASELINE`、`bidPickFor`、`cvGroupPending`、`TPL_PICK_SEL`、`DISPLAY_LINK`、`gitState`、`GIT_PUSH_AUTORETRY`、`MOD_EXPORT_VERSION`、`FILE_NOTES`、`injectDir`、`variantPick*`、`hairPick*`

### 2.3 `core/utils.js`（48 行 · 11 导出）
纯函数与极简 DOM 助手：`$`、`$$`、`esc`（HTML 转义）、`clamp`、`round`、`num`、`icon`（SVG `<use>` 片段）、`norm`（字母数字归一化）、`now`（中文时间串）、`hashStr`（字符串哈希）、`levDist`（编辑距离，供种族/挂件模糊匹配）。

### 2.4 `core/i18n.js`（1,504 行 · 8 导出）
- 内置三套中→英词典（`I18N_EN`、`I18N_EN_MORE`、`I18N_MODAL`）及正则模式表 `I18N_PATTERNS`、常用部位词典 `PART_I18N`。
- 通过 `MutationObserver`（`startI18nObserver()`）在英文模式下自动翻译动态渲染的 DOM 文本与属性（`title`、`placeholder`、`data-tip`、`aria-label`），并通过 `I18N_ATTR_ORIG` `WeakMap` 支持无损切回中文。
- 导出 `partNameEn`、`panelHiddenPart`（与 C# 端 `IsBasePart` 同口径过滤小面板基础部位）、`isPartPanelAdjustable`、`partDisplayName`、`partSubName`、`applyLang`、`startI18nObserver`、`bindLanguageEvents`。

### 2.5 `core/texture-cache.js`（197 行 · 9 导出）
- 统一解析四类贴图来源的加载 URL（`imgURL(key)`）：
  1. 磁盘实时 `Custom/*`（在本地 HTTP 下走 `/__tex?key=...&v=TEX_VER` 实现热刷新）；
  2. `CUSTOM` 内存自定义贴图（dataURL）；
  3. `EXT` 运行时导入的种族贴图（Object URL / dataURL）；
  4. `IMG` 内置原版 NHT base64 贴图。
- 维护自然尺寸缓存 `NAT_DIM` 与非透明像素包围盒缓存 `ALPHA_BOX`；异步测量后通过 `syncMeasuredDim` 防抖触发重绘。

### 2.6 `core/geometry.js`（431 行 · 25 导出）
负责编辑器全部坐标变换、命中框（Hitbox）守卫与图层排序：
- **三套包围盒**：
  - `quadOf(p)`：贴图完整外框（`x, y, w, h, rot`）
  - `visBox(p)` / `visQuad(p)`：裁剪透明边后的真实可见像素框（用于舞台选中框与手柄）
  - `hitBox(p)` / `hitQuad(p)`：实际导出到 RimWorld 的判定框（`hbox` 自由框与 `hb` 比例双向同步 `syncHbFromBox`）
- **专项规则**：
  - 眼睛命中框（t119）：`isEyePart` / `eyeHboxOf` / `applyEyeHitbox`
  - 命中框上下限守卫（t30）：`ensureHitbox`、`hitboxBadReason`、`clampHitboxToVis`、`scaleHboxFromBase`、`repairBadHitboxes`（防止历史 bad 数据无限放大）
- **图层与置顶**：`isWindowOnly`、`isOuterPart`、`isInnerViewActive`、`isPartPickableInView`、`partsExtent`、`canvasBounds`、`sortParts`、置顶等级计算 `overLevelOf` / `normalizeOverRanks` / `moveOverRank`。

### 2.7 `core/history.js`（94 行 · 9 导出）
- 撤销/重做栈：`snapshot()`、`pushHistory()`、`undo()`、`redo()`、`renderHistoryButtons()`。
- 防抖持久化与脏标：`markDirty()`（设置 `RT.uiDirty = true` 并防抖刷新 HAR 健康徽标）、`persist()` / `doPersist()`（写入 `localStorage[LS_KEY]`）、`loadSaved()`、`setSaveStatus()`。
