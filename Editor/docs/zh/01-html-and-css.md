# 01 · 页面骨架（HTML）与样式层（CSS）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/01-html-and-css.md)

## 1. 页面入口 `anatomy-editor.html`（311 行 / ~22.6 KB）

[anatomy-editor.html](../../anatomy-editor.html) 只承担**语义化 DOM 骨架、SVG 图标定义与外部资源声明**，不含任何内联 `<style>`、内联业务逻辑脚本或 base64 大图数据。

### 1.1 `<head>` 加载顺序

1. 图标：`<link rel="icon" id="favicon" href="data/favicon.png">`（启动后 `boot()` 会用 `About/ModIcon` 覆盖）
2. 有序样式表：`css/01-tokens.css` → `css/08-overlays.css`（**严格保持编号顺序**以维持级联优先级）
3. 可编辑指南脚本：`<script src="ui/guides.js"></script>`（挂载 `window.NHT_GUIDES`）
4. 页面底部 ES Module 入口：`<script type="module" src="js/main.js"></script>`（自动 defer，DOM 就绪后执行）

### 1.2 内联 SVG 图标集（`<svg><defs>`）

第 22–64 行定义 42 个矢量 `<symbol id="i-...">` 图标（如 `#i-plus`、`#i-trash`、`#i-eye`、`#i-lock`、`#i-undo`、`#i-save`、`#i-gear`、`#i-layers`、`#i-body`、`#i-bone`、`#i-organ`、`#i-dna` 等），由 `core/utils.js` 的 `icon(id, cls)` 统一引用。保留内联定义可避免 `<use>` 跨文件引用在 WebView2 中的 Shadow DOM 样式隔离问题。

### 1.3 三栏布局与关键 DOM 锚点

| 区域 | 容器 ID / 类名 | 渲染归属模块 | 职责说明 |
|---|---|---|---|
| **顶栏** | `header.topbar`、`#projName`、`#langBox`、`#btnUndo`、`#btnRedo`、`#notifWrap`、`#notifPop`、`#buildTag` | `render-root.js`、`modal-toast.js`、`i18n.js` | 品牌标识、补丁名、语言切换、撤销重做、历史、刷新贴图、保存画布/全部保存、通知/指南/帮助/设置/exe 重启 |
| **左栏 01** | `aside.col--l > .panel--cvs`、`#cvsCount`、`#canvasList` | `ui/canvas-list.js` | 体型画布分组列表、缩略图卡片、组合关联、回收站与底部「新建画布 / 导入种族」 |
| **左栏 02** | `aside.col--l > .panel--tree`、`#partCount`、`#tree`、`#trayBar` | `ui/part-tree.js` | 当前画布部位结构树（外形/器官/骨骼/眼睛/装饰/自定义）与底部已拆卸部位托盘 |
| **中栏舞台** | `section#stage`、`#stageBar`、`#barMore`、`#rulerX`、`#rulerY`、`#board`、`#gridLayer`、`#boundsRect`、`#gameBounds`、`#dispRect`、`#harBadge`、`#harBubble`、`#guidesLayer`、`#notesLayer`、`#outlineLayer`、`#partsLayer`、`svg#overlay` | `ui/stage.js`、`domain/validation.js` | 主交互画布、顶部胶囊工具栏、标尺/参考线、网格/边界框、HAR 健康检查徽标、轮廓贴图、部位图层与 SVG 选中覆盖层 |
| **细节浮窗** | `#dollWins`（`#winAnus` / `#winCrotch` / `#winHand` / `#winFeet`） | `ui/detail-windows.js` | 可解锁拖拽/等比缩放的局部细节小窗（肛门、RJW 下体、手掌手指、脚掌脚趾） |
| **舞台浮件** | `#progBar`、`#selInfo`、`#stageEmpty`、`#tipBar`、`#stageBgBtn`、`.zoomer` | `ui/stage.js`、`ui/modal-toast.js`、`services/exporter.js` | 进度条、选中信息胶囊、空画布引导、底部轮播提示条、黑白底切换与缩放控件 |
| **右栏面板** | `aside.col--r`、`#tabs`、`#paneInspect`、`#paneHair`、`#paneVariant`、`#paneAssets`、`#panePatch` | `inspector.js`、`hair-pane.js`、`variant-pane.js`、`library-pane.js`、`patch-pane.js` | 六页签切换：全局 / 部位（共用 `#paneInspect`）、发型、异种、素材、项目 |
| **底部状态栏** | `footer.statusbar`（`#statusLeft` / `#statusMid` / `#statusRight`） | `ui/render-root.js`、`core/history.js` | 自动保存/本地保存状态、操作快捷键提示、部位统计与缩放比例 |
| **全局浮层** | `#floatStack`（`#refDock` / `#refDot`）、`#toasts`、`#modalRoot` | `ui/library-pane.js`、`ui/modal-toast.js` | 右下角回到顶部与参考发型停靠窗、Toast 容器、全局 Modal 挂载点 |

### 1.4 隐藏文件输入控件（`<input type="file">`）

| 控件 ID | 接受类型 / 模式 | 监听位置 | 用途 |
|---|---|---|---|
| `#dirInput` | `webkitdirectory multiple` | `events/dnd-and-files.js` | 导入种族模组文件夹 / 批量导入素材文件夹 / 异种文件夹 / 基因外观烘焙 |
| `#bodyDirInput` | `webkitdirectory multiple` | `events/dnd-and-files.js` | 导入种族时手动指定外部 `BodyDef` 文件夹（t52） |
| `#variantXmlInput` | `.xml` multiple | `events/dnd-and-files.js` | 从指定 XML 文件导入颜色异种 |
| `#fileInput` | `.json,.xml` | `events/dnd-and-files.js` | 导入项目 JSON / `body-map.json` / `About.xml` / 素材文件 |
| `#hairInput` | `image/*` multiple | `events/dnd-and-files.js` | 从本机直接导入发型贴图 |
| `#hairLayerFileInput` | `image/*` multiple | `events/dnd-and-files.js` | 导入自定义发型组合卡图层 |
| `#texFillInput` | `image/*` multiple | `events/dnd-and-files.js` | 缺图补齐弹窗选择本地 PNG |
| `#assetInput` | `image/*` multiple | `events/dnd-and-files.js` | 导入单/多张图片至「我的素材」 |
| `#pngInput` | `image/png` | `services/custom-textures.js` | 部位自定义贴图 / 蒙版 PNG 导入 |
| `#outlineInput` | `image/*` | `events/dnd-and-files.js` | 导入自定义轮廓背景图 |

---

## 2. CSS 样式分层（`Editor/css/`）

原 `anatomy-editor.html` 中 2,429 行内联 CSS 已按**加载级联顺序**无损拆分为 8 份独立样式表（经选择器级联审计确认 **0 级联反转**）：

| 文件 | 行数 | 体积 | 负责模块与核心选择器 |
|---|---:|---:|---|
| [01-tokens.css](../../css/01-tokens.css) | 58 | 2.5 KB | `:root` 色板/字体/圆角令牌、盒模型重置、滚动条、`input[type=range/number]`、基础 SVG 尺寸 |
| [02-layout.css](../../css/02-layout.css) | 153 | 9.3 KB | `.app`、`.topbar`、`.brand`、`.langbox/.langmenu`、`.workspace` 三栏、`.panel` 折叠（`.is-shut`）、`.statusbar`、`.btn--host` |
| [03-sidebar-left.css](../../css/03-sidebar-left.css) | 278 | 19.0 KB | `.cv` 画布卡片、`.cvg` 分组、`.cvmenu` 右键菜单、`.cv__warn/.cv__fold/.cv__linkmark/.cv__mapmark`、`.trash` 回收站、`.row/.group` 部位树、`.traybar` |
| [04-stage.css](../../css/04-stage.css) | 592 | 37.3 KB | `.stage`、`.stage__bar/.tsgroup/.bar-more`、`.ruler/.guide`、`.board/.bounds/.gbounds/.dbounds`、`.part/.hb/.ico`、`.is-xray` 护甲X光、`.hairprev/.hair-ref`、`.harbadge/.harwarn/.hhealth__*`、`.dollwin`、`.zoomer` |
| [05-inspector.css](../../css/05-inspector.css) | 404 | 27.1 KB | `.tabs/.tab/.tab--export`、`.pane`、`.sec/.gfold/.field`、`.is-preview` 只读态、`.displaylink` 高度↔偏移换算、`.varlist/.varrow/.vpcvgroup`、`.vgfloat` 异种浮窗、`.gmx/.gpreset` 基因矩阵、`.swrow/.hair-flags` |
| [06-library.css](../../css/06-library.css) | 212 | 13.4 KB | `#paneAssets`、`.libsearch/.libact/.grid/.tile`、`.artchk` 本地保存复选框、`.ctx` 素材右键菜单、`.refdock/.refdot` 参考发型停靠窗、`.bidpick` 部位选择器、`.hpfloat` 无遮罩发型选择浮窗 |
| [07-git-export.css](../../css/07-git-export.css) | 488 | 31.7 KB | `.scope/.code` 补丁预览、`.btn--multi/.btn--modx`、`.mxgrp/.mxrow` 多选注入、`.gitbox/.gitbtn/.gitstat/.gitsel` Git 同步特效、`.pushtree/.prow` 推送文件树、`.gmk/.gmkc/.gmkview` Git 画布书签、`.sitem/.spath` 设置与 About |
| [08-overlays.css](../../css/08-overlays.css) | 300 | 18.1 KB | `.modal/.modal.is-focus`、`.toasts`、`.qmark/.qpop` 全站悬浮气泡、`.notif__btn/.notif__pop` 通知气泡、`.gdlist` 指南弹窗、`.attn/@keyframes notifBreath` 未读呼吸提醒 |

---

## 3. 设计令牌与 `z-index` 层级约定

### 3.1 核心 CSS 变量（`01-tokens.css`）

| 变量 | 值 | 用途 |
|---|---|---|
| `--bg` / `--panel` / `--panel-2` | `#0a0c0d` / `#111416` / `#15191b` | 深色主画布与侧栏背景阶梯 |
| `--raise` / `--raise-2` | `#1b2023` / `#232a2e` | 悬浮卡片与按钮抬升底色 |
| `--line` / `--line-2` | `#252b2f` / `#333c41` | 常规分割线与强化边框 |
| `--text` / `--muted` / `--dim` | `#dcd9d3` / `#8d9499` / `#5d6569` | 主正文、次级说明与弱提示文字 |
| `--accent` / `--accent-2` | `#ff9541` / `#ffb26b` | 品牌强调橙色与悬停高亮 |
| `--danger` / `--warn` / `--ok` / `--prosth` | `#e2564a` / `#e3b558` / `#7fbd8e` / `#8fb6d2` | 语义状态色（错误/警告/正常/义肢） |
| `--font-ui` / `--font-disp` / `--font-mono` | 微软雅黑 / Bahnschrift / Cascadia Mono | UI 正文、大写展示标题、数值与代码等宽体 |

### 3.2 `z-index` 全局叠放阶梯

为防止悬浮窗、通知、设置框与提示气泡互相遮挡，全站遵循严格分层：

| 层级范围 | 代表组件 | 说明 |
|---|---|---|
| `10` – `9000` | `#partsLayer .part`、`.part.hair-ref (9000)` | 舞台内部位按 `sortParts` 层级叠放，参考发型位于普通部位上方 |
| `1250` | `.hpfloat`、`.vgfloat` | 无遮罩可拖动工具悬浮窗（发型选择 / 异种部位几何调整） |
| `9999` | `.ctx`、`.cvmenu` | 画布/素材右键上下文菜单 |
| `23000` – `24000` | `#harBadge`、`.gmkview` | 画布健康徽标与 Git 只读预览顶部横幅 |
| `30000` | `#notifPop` | 顶栏通知气泡（挂载至 `body` 脱离顶栏层叠上下文） |
| `60000` – `65000` | `.qpop` 基础层级 | 通用悬浮提示 |
| `95000` | `.modal`（含设置弹窗 `.modal.is-focus`） | 模态弹窗（压暗并模糊底层） |
| `200000` – `210000` | `.toasts (200000)`、`.qpop (210000)` | 全局最高层：确保弹窗内的错误提示与问号气泡始终可见 |
