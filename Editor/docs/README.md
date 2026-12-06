# NHT Anatomy Editor — Architecture & Structural Documentation / 架构与结构文档

Welcome to the structural documentation of the **Nice Health Tab (NHT) Anatomy Editor** (`Editor/`).
This editor is built as a **zero-build, native ES Modules** web application served locally by `Editor/serve.ps1` and optionally hosted inside the `Editor/NHT-Anatomy-Editor.exe` WebView2 desktop shell.

欢迎查阅 **Nice Health Tab（NHT）解剖编辑器**（`Editor/`）的完整架构与各部分结构文档。
本编辑器采用 **零构建、原生 ES Modules** 前端架构，由本地 HTTP 服务 `Editor/serve.ps1` 提供静态与写盘能力，并可由桌面壳 `Editor/NHT-Anatomy-Editor.exe`（WebView2）承载运行。

---

## Language / 语言导航

| Section / 章节 | 简体中文 (`zh/`) | English (`en/`) | Scope / 覆盖范围 |
|---|---|---|---|
| **Overview / 总架构** | [zh/README.md](zh/README.md) | [en/README.md](en/README.md) | 五层架构、完整目录树、启动链路、工程规范 / 5-layer architecture, directory tree, boot lifecycle, coding standards |
| **01 HTML & CSS** | [zh/01-html-and-css.md](zh/01-html-and-css.md) | [en/01-html-and-css.md](en/01-html-and-css.md) | 页面骨架 DOM 契约、`css/01..08.css` 样式分层与 `z-index` / DOM anchors, 8 layered CSS files & cascade |
| **02 Data & Core** | [zh/02-data-and-core.md](zh/02-data-and-core.md) | [en/02-data-and-core.md](en/02-data-and-core.md) | `data/*.json` Schema、`core/` 7 模块、`S`/`RT` 状态字典 / Static data schemas, 7 core modules, `S`/`RT` state contracts |
| **03 Domain** | [zh/03-domain-modules.md](zh/03-domain-modules.md) | [en/03-domain-modules.md](en/03-domain-modules.md) | `domain/` 10 个业务领域模块（模型、槽位、骨骼2、模板、发型、异种、烘焙、校验）/ 10 business-domain modules |
| **04 Services & IO** | [zh/04-services-and-io.md](zh/04-services-and-io.md) | [en/04-services-and-io.md](en/04-services-and-io.md) | `services/` 9 模块（画布分文件、素材库、XML 导出、种族导入、Git、清理）/ 9 persistence, import/export, Git & IO services |
| **05 UI & Events** | [zh/05-ui-and-events.md](zh/05-ui-and-events.md) | [en/05-ui-and-events.md](en/05-ui-and-events.md) | `ui/` 13 视图模块、`events/` 交互层与 384 动作注册表 / 13 UI renderers, event wiring & 384-action registry |
| **06 Host & Server** | [zh/06-host-and-server.md](zh/06-host-and-server.md) | [en/06-host-and-server.md](en/06-host-and-server.md) | WebView2 宿主（`host/*.cs`）与 `serve.ps1` 全部 41 个接口 / WebView2 host bridge (`host/*.cs`) & 41 `serve.ps1` routes |

---

## Quick Facts / 规模速览

- **Entry HTML**: `Editor/anatomy-editor.html` (311 lines / ~22.6 KB)
- **Static Data (`Editor/data/`)**: `nht-meta.json` (~515 KB), `nht-imgs.json` (~3.31 MB, 460 built-in NHT textures), `favicon.png` (3.7 KB)
- **Stylesheets (`Editor/css/`)**: 8 ordered stylesheets (`01-tokens.css` .. `08-overlays.css`, 2,545 lines total, zero cascade inversions)
- **JavaScript Modules (`Editor/js/`)**: 52 native ES Modules across 5 layers (`core/` 7, `domain/` 10, `services/` 9, `ui/` 13, `events/` 12, `main.js` 1) with 384 registered click actions
- **Runtime Requirement**: Always launch via `Editor/NHT-Anatomy-Editor.exe` or `Editor/启动编辑器.bat` (`http://127.0.0.1:<port>/anatomy-editor.html`). Opening via `file://` is intentionally unsupported due to ES Modules CORS and pixel/disk API restrictions.
