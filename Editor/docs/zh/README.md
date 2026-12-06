# NHT 解剖编辑器 — 总架构与开发规范

> 语言切换：[English Version](../en/README.md) | [文档总索引](../README.md)

## 1. 系统定位与核心原则

**NHT 解剖编辑器**（`Editor/anatomy-editor.html`）是 `NHT_CustomDolls` 模组的可视化娃娃布局与补丁工程工具，负责体型/种族画布编排、HAR 与原版发型坐标适配、颜色异种与基因外观烘焙、贴图自动裁剪/灰度/蒙版处理、XML 补丁导出与注入、纯模组 ZIP 打包以及 Git 协作同步。

本架构遵循四项工程原则：
1. **零构建直跑（Zero-Build Native ESM）**：直接采用浏览器与 Edge WebView2 原生 ES Modules（`<script type="module" src="js/main.js">`）和分层 CSS，无需 Node/Webpack/Vite 打包即可“改完刷新生效”。
2. **数据与代码彻底隔离**：将约 3.8 MB 的原版 NHT 静态元数据与 460 张内置贴图剥离至 `Editor/data/`，配合 `serve.ps1` 的 `ETag` + `304 Not Modified` 机制实现秒级热加载与干净的代码 Diff。
3. **单一状态真源（Single Source of Truth）**：文档模型统一存放于 `S`（可持久化），跨模块可变运行时状态统一收敛于 `RT`（`js/core/state.js`），杜绝散落全局变量与对导入绑定的非法赋值。
4. **动作注册表解耦（Action Registry）**：全部 384 个界面按钮动作（`[data-act]`）按业务域拆分为 6 个模块并注册至 `events/actions/registry.js`，实现 O(1) 分发与清晰的领域归属。

---

## 2. 完整目录结构

```text
Editor/
├── anatomy-editor.html              # 纯页面骨架（311 行，SVG 图标集、三栏容器、隐藏文件控件、CSS/ESM 入口）
├── data/                            # 静态内置数据（原版 NHT 基线，脱离 HTML）
│   ├── favicon.png                  # 页面图标（3.7 KB）
│   ├── nht-meta.json                # 原版元数据：mod / names / bodytypes / assets / prosthesis / groups / rjw / details
│   └── nht-imgs.json                # 460 张内置原版 base64 贴图（3.31 MB，独立 ETag 缓存）
├── css/                             # 8 层有序样式表（严格保持原始级联顺序）
│   ├── 01-tokens.css                # 设计令牌 :root、重置与原生控件
│   ├── 02-layout.css                # 顶栏、语言切换、三栏壳体、面板通用样式与底部状态栏
│   ├── 03-sidebar-left.css          # 左栏：体型画布、分组、右键菜单、关联/映射标记、回收站、部位树与托盘
│   ├── 04-stage.css                 # 中栏：舞台、工具栏、标尺/网格/边界、部位/命中框/护甲/X光、头发层与细节小窗
│   ├── 05-inspector.css             # 右栏：页签导航、全局/部位/发型/异种属性、换算行、异种浮窗与基因矩阵
│   ├── 06-library.css               # 素材库、我的素材分组、参考发型浮窗 refDock、部位/发型选择器
│   ├── 07-git-export.css            # 项目/导出页、多选注入、Git 同步/推送树/书签、设置与 About 页
│   └── 08-overlays.css              # 模态框、Toast、全局悬浮提示 QPOP、通知气泡、指南弹窗与未读提醒动画
├── js/                              # 52 个原生 ES Modules（五层架构 + 入口）
│   ├── main.js                      # 启动编排：bindAllEvents()、boot()、autoSync、beforeunload 落盘与 #dev 桥
│   ├── core/                        # L1 核心内核层（7 文件）
│   ├── domain/                      # L2 业务领域层（10 文件）
│   ├── services/                    # L3 服务与 IO 层（9 文件）
│   ├── ui/                          # L4 视图渲染层（13 文件）
│   └── events/                      # L5 交互事件层（5 文件 + actions/ 7 文件）
├── docs/                            # 中英双语结构文档体系（zh/ 与 en/）
├── ui/                              # 可由作者自行维护的文案资源（guides.js / notice.html / tips*.html / file-notes.html）
├── host/                            # WebView2 桌面壳 C# 源码（Program.cs / HostApi.cs / Cleanup.cs）
├── serve.ps1                        # 本地 HTTP 服务（41 个 /__* 接口 + 静态资源 ETag/304）
├── stop-server.ps1                  # 停止本地服务脚本
├── 启动编辑器.bat                     # 一键启动入口
├── NHT-Anatomy-Editor.exe           # 编译好的桌面宿主程序
├── canvases/                        # 按种族分文件存储的画布 JSON 与 index.json（数据目录）
├── meta/                            # 游戏写出的 body-map-*.json 对照表（运行产物）
├── assets/                          # 本机素材库（.gitignore 忽略）
└── history/                         # 本地保存历史与补丁/清理备份（.gitignore 忽略）
```

---

## 3. 五层架构依赖图

```mermaid
flowchart TD
    HTML["anatomy-editor.html (入口骨架)"] --> CSS["css/01..08.css (8 层样式)"]
    HTML --> MAIN["js/main.js (启动编排)"]
    MAIN --> EVENTS["L5: js/events/* (交互与 384 动作注册表)"]
    MAIN --> UI["L4: js/ui/* (13 个视图渲染模块)"]
    EVENTS --> UI
    EVENTS --> DOMAIN["L2: js/domain/* (10 个业务领域模块)"]
    EVENTS --> SERVICES["L3: js/services/* (9 个服务与 IO 模块)"]
    UI --> DOMAIN
    UI --> SERVICES
    DOMAIN --> CORE["L1: js/core/* (7 个核心内核模块)"]
    SERVICES --> CORE
    UI --> CORE
    CORE --> DATA["Editor/data/*.json (静态元数据与内置贴图)"]
    SERVICES --> SERVER["Editor/serve.ps1 + WebView2 HostApi.cs"]
```

### 层级职责速览

| 层级 | 目录 | 文件数 | 核心职责 | 详细文档 |
|---|---|---|---|---|
| **表现骨架** | `anatomy-editor.html`, `css/` | 1 + 8 | DOM 容器与 SVG 符号定义；按级联顺序组织视觉样式 | [01-html-and-css.md](01-html-and-css.md) |
| **L1 内核层** | `data/`, `js/core/` | 3 + 7 | 静态数据并行拉取、`S`/`RT` 状态、基础工具、双语 i18n、贴图缓存、几何与撤销栈 | [02-data-and-core.md](02-data-and-core.md) |
| **L2 领域层** | `js/domain/` | 10 | 模型规范化、部位操作、64 槽位映射、第二套骨骼、来源画布、体型范围、发型、异种、基因烘焙、校验 | [03-domain-modules.md](03-domain-modules.md) |
| **L3 服务层** | `js/services/` | 9 | 宿主/HTTP 桥、分文件画布读写、素材存储、磁盘贴图管线、XML 生成、模组导出、种族导入、Git 与项目 IO | [04-services-and-io.md](04-services-and-io.md) |
| **L4 视图层** | `js/ui/` | 13 | 总渲染调度、弹窗/提示、左栏画布与部位树、舞台、细节小窗、Alpha 命中、右栏 6 页签与设置弹窗 | [05-ui-and-events.md](05-ui-and-events.md) |
| **L5 交互层** | `js/events/` | 12 | 指针拖拽/滚轮、快捷键、拖放与文件选择、表单委托、384 动作注册表与只读预览拦截 | [05-ui-and-events.md](05-ui-and-events.md) |
| **宿主与服务** | `host/`, `serve.ps1` | 4 | WebView2 进程生命周期、COM 宿主桥、文件监视器、本地 HTTP API 与 ETag 静态缓存 | [06-host-and-server.md](06-host-and-server.md) |

---

## 4. 启动与数据同步时序

```mermaid
sequenceDiagram
    participant Browser as 浏览器 / WebView2
    participant Server as serve.ps1 (127.0.0.1)
    participant Data as core/data.js
    participant Main as main.js
    participant Events as events/index.js
    participant Store as project-io & canvas-store
    participant UI as ui/render-root.js

    Browser->>Server: GET /anatomy-editor.html
    Server-->>Browser: 200 HTML (~22.6 KB)
    Browser->>Server: 并行拉取 css/01..08.css & js/main.js 模块树
    Data->>Server: 并行 fetch data/nht-meta.json & data/nht-imgs.json (Top-Level await)
    Server-->>Data: 200 / 304 Not Modified (ETag)
    Main->>Events: bindAllEvents() 注册 384 动作与全部 DOM 事件
    Main->>Main: boot() 初始化品牌图标、WebView2 桥、通知/提示/语言
    Main->>Store: 1) loadSaved() 读 localStorage -> 2) loadProjectFile() -> 3) loadCanvasFiles()
    Store-->>Main: 按 savedAt 择新合并，避免旧文件覆盖新编辑
    Main->>UI: renderAll() + hydrateArt() 异步恢复素材库后二次渲染
```

---

## 5. 代码规范与扩展指南

1. **禁止模块顶层副作用**：除 `core/data.js` 的数据加载和纯 `Map`/`Set` 常量初始化外，任何 DOM 事件绑定必须封装在 `bind*Events()` 函数中，由 `js/events/index.js` 在 `boot()` 前统一挂载，避免循环引用触发 TDZ。
2. **可变状态归属原则**：
   - 仅单模块内部写入的变量保持模块私有 `let`（外部只读时可用 `export let`）；
   - 存在跨模块写入的运行时状态统一放入 `js/core/state.js` 的 `RT` 对象；
   - 需要随项目持久化的数据统一写入 `S`（并在 `domain/model.js` 与 `services/project-io.js` 做好规范化）。
3. **新增按钮动作（`data-act`）流程**：
   - 在 HTML 模板或渲染函数中写入 `data-act="your-action"`；
   - 在 `js/events/actions/` 下按业务归属选择对应文件（`canvas` / `part` / `hair` / `variant` / `asset` / `project-git`），在 `registerActions({ ... })` 中添加处理函数；
   - 若该动作会修改画布/项目且只读预览模式应禁止，将其名称加入 `events/index.js` 的 `PREVIEW_BLOCKED_ACTS`。
4. **样式修改原则**：按组件归属修改对应的 `css/01..08.css`，不要把无关组件样式混写到同一文件中；新增浮层必须遵守 [01-html-and-css.md](01-html-and-css.md) 的 `z-index` 层级规范。
5. **调试入口**：打开 `http://127.0.0.1:<port>/anatomy-editor.html#dev` 后，控制台可通过 `window.__nhtDev` 访问核心状态与内部工具函数。
