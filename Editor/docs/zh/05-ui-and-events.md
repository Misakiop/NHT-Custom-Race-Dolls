# 05 · 视图渲染层（`js/ui/`）与交互事件层（`js/events/`）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/05-ui-and-events.md)

## 1. 视图渲染层（`Editor/js/ui/`，13 个模块）

视图层采用**声明式模板 + 局部同步**混合策略：结构变更时调用 `render*()` 重建目标容器，高频拖拽与输入框调整时通过 `paintPart` / `syncNums` / `syncHairSwitches` 就地更新 DOM 属性，保证 60fps 交互流畅度且不丢失焦点。

### 1.1 视图模块清单

| 模块 | 行数 | 导出数 | 负责 DOM 区域与核心渲染函数 |
|---|---:|---:|---|
| [ui/render-root.js](../../js/ui/render-root.js) | 106 | 6 | 总调度 `renderAll()`、`renderTabs()`、`renderStatus()`、`applyPanelCollapse()`、`refreshAttention()` |
| [ui/modal-toast.js](../../js/ui/modal-toast.js) | 633 | 25 | `#modalRoot` 通用弹窗、`#toasts`、全站悬浮气泡 `QPOP`、底部轮播提示 `tips`、顶栏通知 `notice`、指南弹窗、新建画布/帮助弹窗与 `bindOverlayEvents()` |
| [ui/canvas-list.js](../../js/ui/canvas-list.js) | 686 | 15 | 左栏 `#canvasList`：`renderCanvasList()`、画布分组折叠/拖拽排序 `bindCanvasDrag()`、右键菜单、组合关联折叠、缩略图绘制 `paintMini()`、最近改动回收站 `renderTrash()` 与 `bindCanvasListEvents()` |
| [ui/part-tree.js](../../js/ui/part-tree.js) | 223 | 4 | 左栏 `#tree` 与 `#trayBar`：`renderTree()`、`renderTrayBar()`、可搜索部位选择器弹窗 `openBidPicker()` / `filterBidList()` |
| [ui/stage.js](../../js/ui/stage.js) | 1,374 | 29 | 中栏 `#stage`：`renderStage()`、`partEl()`、`paintPart()`、头发预览与染色遮罩 `paintHairPreview()` / `syncHairTintMask()`、参考线/备注贴纸 `renderGuides()` / `renderNotes()`、相机视图 `applyView()` / `fitView()` / `zoomAt()`、SVG 选中与命中框覆盖层 `renderOverlay()`、`renderSelInfo()` |
| [ui/detail-windows.js](../../js/ui/detail-windows.js) | 910 | 25 | `#dollWins` 四浮窗（肛门/RJW 下体/手掌/脚掌）：`renderWins()`、`layoutWins()`、窗口内像素穿透命中 `pickWinPartAt()` 与指针拖拽 `onWinPointerDown/Move/Up`、异种/小窗编辑代理 `activeInspectorPart()` |
| [ui/hit-test.js](../../js/ui/hit-test.js) | 290 | 8 | 真实 Alpha 像素命中测试引擎：`alphaDataFor()`、`partPixelSolid()`（含 ±2px 细线条容差）、`partAtPoint()`（基于 `elementsFromPoint` 由上到下无死循环穿透透明层）、`hairSolidAt()`、`pickAt()` 与头发拖动模式 `setHairMode()` |
| [ui/inspector.js](../../js/ui/inspector.js) | 932 | 2 | 右栏 `#paneInspect`：`renderInspector()` 分发至 `canvasInspector`（全局属性）、`partInspector`（部位属性）或 `winPartInspector`（细节小窗部位），配合 `OPEN_FOLDS` 记住 `<details>` 折叠状态 |
| [ui/hair-pane.js](../../js/ui/hair-pane.js) | 377 | 7 | 右栏 `#paneHair`：`renderHairPane()`、`syncHairSwitches()`（就地同步不重建 DOM）、无遮罩可拖动/缩放发型选择悬浮窗 `openHairPickModal()` |
| [ui/variant-pane.js](../../js/ui/variant-pane.js) | 801 | 18 | 右栏 `#paneVariant`：`renderVariantPane()`、基因组合矩阵 `renderGeneMatrix()`、异种部位几何调整悬浮窗 `variantGeomFloat()`、异种贴图选择器 `variantPickModal()` 与「+ 添加部位」弹窗 `modalAddVariantPart()` |
| [ui/library-pane.js](../../js/ui/library-pane.js) | 881 | 21 | 右栏 `#paneAssets` 与 `#refDock`：`renderLibrary()`（尾部直接调用 `injectArtChecks()`）、`renderRefDock()`、素材右键菜单 `assetMenu()`、导入素材/种族/发型/轮廓弹窗 |
| [ui/patch-pane.js](../../js/ui/patch-pane.js) | 137 | 1 | 右栏 `#panePatch`：`renderPatch()`（导出/注入/Git 区块、校验问题列表与 `highlightXML()` 补丁代码高亮预览） |
| [ui/settings-modal.js](../../js/ui/settings-modal.js) | 219 | 2 | 设置弹窗多选项卡（保存路径 / Git / 界面 / About）：`settingsBodyHTML()`、`refreshSettingsInPlace()`、`modalSettings()` |

### 1.2 渲染触发与后台自动同步机制

```mermaid
flowchart LR
    Action["用户操作 / 表单输入 / 快捷键"] -->|"显式调用"| RenderAll["ui/render-root.js\nrenderAll()"]
    Action -->|"标记 RT.UI_DIRTY = true"| AutoSync["main.js\nautoSync(delay) 防抖"]
    AutoSync -->|"非拖拽且非输入态"| Partial["局部刷新: Stage / Tree / Status / Inspector / Library / RefDock"]
    RenderAll --> Sub["CanvasList + Tree + Stage + Wins + Inspector/Tab + Patch + Status + injectArtChecks()"]
```

- `renderAll()` 与 `renderLibrary()` 直接在末尾调用 `injectArtChecks()`，彻底替代了原单文件中对函数引用的运行时猴子补丁。
- `main.js` 中的 `runAutoSync()` 会检测 `RT.drag || RT.winDrag || RT.hairDrag || RT.guideDrag`，拖拽期间自动顺延；检测焦点处于 `INPUT`/`TEXTAREA` 时跳过 `renderInspector()` 重建，避免输入丢失光标。

---

## 2. 交互事件层（`Editor/js/events/`，12 个模块）

交互层取代了原单文件中长达 4,300 行的全局裸事件代码，由 `events/index.js` 在 `boot()` 前调用 `bindAllEvents()` 一次性完成幂等挂载。

### 2.1 核心事件模块（5 个）

| 模块 | 行数 | 核心职责 |
|---|---:|---|
| [events/index.js](../../js/events/index.js) | 90 | 导出 `bindAllEvents()` 与 `bindActionClickEvents()`；统一编排所有 10 组 `bind*Events()`；维护只读预览拦截集 `PREVIEW_BLOCKED_ACTS` 与发型后置刷新集 `HAIR_SYNCED_ACTS` |
| [events/pointer.js](../../js/events/pointer.js) | 557 | 舞台 `pointerdown/move/up/cancel` 与滚轮缩放（支持部位平移、四角缩放、旋转、命中框自由拖动、参考线拉出、轮廓图直接拖放缩放、空格平移画布）；导出 `syncNums` / `syncHairNums` 实时回写输入框 |
| [events/keyboard.js](../../js/events/keyboard.js) | 86 | 全局快捷键 `onKeyDown` / `onKeyUp`：`Ctrl+Z` 撤销、`Ctrl+Shift+Z`/`Ctrl+Y` 重做、`Ctrl+S` 保存当前画布、`Ctrl+Shift+S` 全部保存、`Delete` 拆卸部位、方向键（+`Shift` ×10）微调、`F` 适配视图、`O` 切换轮廓、`Space` 按住平移、`Escape` 取消/关闭弹窗 |
| [events/dnd-and-files.js](../../js/events/dnd-and-files.js) | 431 | 部位树拖放换组与排序、素材库拖拽到部位行赋值、我的素材拖放归类排序、右键菜单外部点击/Esc 关闭、窗口 `resize` 自适应、以及全部 `<input type="file">` 的 `change` 监听与 `importArtFolder()` |
| [events/input-handlers.js](../../js/events/input-handlers.js) | 540 | `blockPreviewEdit()` 只读预览输入回滚守卫、页签 `.tab` 点击切换、全局 `input`/`change` 委托（处理 `[data-f]` 部位/画布/发型/异种/显示框/过滤控件的实时写入与防抖持久化） |

### 2.2 动作注册表（`Editor/js/events/actions/`，7 个模块，共 388 个动作）

原 `anatomy-editor.html` 第 26645–29659 行长达 3,030 行的单体 `switch (act)` 已被重构为 **O(1) 哈希分发注册表**：

| 模块 | 行数 | 注册动作数 | 覆盖的 `data-act` 领域 |
|---|---:|---:|---|
| [actions/registry.js](../../js/events/actions/registry.js) | 27 | — | 核心注册器：`registerActions(map)`（自动防重名报错）、`dispatchAction(act, el, e)`、`registeredActionCount()` |
| [actions/canvas-actions.js](../../js/events/actions/canvas-actions.js) | 837 | 96 | 画布切换/新建/删除/锁定/复制/选择画布注入/分组、种族导入与 BodyDef 选择、RJW、第二套骨骼、来源模板、适用体型、别名、显示框换算、轮廓图、舞台开关/缩放/参考线/备注、HAR 徽标 |
| [actions/part-actions.js](../../js/events/actions/part-actions.js) | 577 | 68 | 部位选中/拆卸/装回/删除/复制/镜像、分组折叠/锁定/显隐、层级与置顶等级（含共享处理 `over-level-up/down`）、旋转烘焙、命中框重置、蒙版/色彩/装饰件/伤情状态、细节小窗锁定/重置、部位选择器 |
| [actions/hair-actions.js](../../js/events/actions/hair-actions.js) | 401 | 50 | HAR 发型重绘/坐标导出/跟随偏移/发色模式/发色染色、多组合卡 `hair-set-*` 与图层增删排序、参考发型停靠窗/层级/锁定/重置、发型选择浮窗与导入 |
| [actions/variant-actions.js](../../js/events/actions/variant-actions.js) | 503 | 46 | 异种导入/新增/切换/继承/删除、基因组合矩阵单元格与预设、异种专属部位添加与删除、异种几何调整悬浮窗 `variant-geom-*`、异种贴图选择器、基因外观烘焙与 `follow` 扫描 |
| [actions/asset-actions.js](../../js/events/actions/asset-actions.js) | 363 | 34 | 素材库分类/折叠/快速预设/添加到部位、我的素材新建/重命名/移动目录、按栏保存到 `assets/`（含共享处理 `art-sel-all/none`）、自动裁剪、灰度重建与贴图/无用补丁清理 |
| [actions/project-git-actions.js](../../js/events/actions/project-git-actions.js) | 736 | 94 | 导出/注入/多选注入/纯模组 ZIP、Git 拉取/推送/推送树勾选锁定/分支前缀/远程地址/Git 画布书签与回收站预览、设置弹窗与 `About.xml`、历史快照、通知/指南/帮助/提示条、语言切换、撤销重做、保存与 exe 重启 |

#### 新增动作标准写法示例

```js
// 在对应的 js/events/actions/<domain>-actions.js 中：
registerActions({
  'my-new-action': (el, e, act) => {
    // el 为触发的 [data-act] 元素，e 为原生 MouseEvent
    const id = el.dataset.id;
    // 执行领域逻辑 -> pushHistory() -> renderAll()
  },
});
```
