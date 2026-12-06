# NHT Anatomy Editor — Architecture Overview & Engineering Guide

> Language: [简体中文](../zh/README.md) | [Docs Index](../README.md)

## 1. Purpose & Core Architectural Principles

The **NHT Anatomy Editor** (`Editor/anatomy-editor.html`) is the visual layout and patch-authoring workbench for the `NHT_CustomDolls` RimWorld mod. It manages body-type and alien race canvases, HAR and vanilla `HairDef` fitting, color xenotype variants and gene-appearance texture baking, automatic cropping/grayscale/mask pipelines, XML patch compilation and injection, clean mod ZIP packaging, and Git collaboration.

The modular architecture follows four engineering principles:
1. **Zero-Build Native ES Modules**: Runs directly via browser and Edge WebView2 native ESM (`<script type="module" src="js/main.js">`) and ordered CSS files — edit any file and refresh immediately without `npm`/bundler overhead.
2. **Data/Code Separation**: Extracts ~3.8 MB of static vanilla Nice Health Tab metadata and 460 built-in textures into `Editor/data/`, paired with `ETag` / `304 Not Modified` caching in `serve.ps1` for instant warm reloads and clean Git diffs.
3. **Single Source of Truth**: Persistent document state lives exclusively in `S`, while all cross-module mutable runtime state is converged into `RT` (`js/core/state.js`), preventing global leakage and illegal mutations of ES Module imports.
4. **Action Registry Decoupling**: All 384 `[data-act]` UI click actions are grouped into 6 domain modules registered with `events/actions/registry.js` for O(1) dispatch and clear ownership.

---

## 2. Complete Directory Layout

```text
Editor/
├── anatomy-editor.html              # Pure HTML shell (311 lines: SVG sprite, 3-column layout, hidden file inputs, CSS/ESM links)
├── data/                            # Static built-in vanilla NHT baseline data
│   ├── favicon.png                  # Page icon (3.7 KB)
│   ├── nht-meta.json                # Vanilla metadata: mod / names / bodytypes / assets / prosthesis / groups / rjw / details
│   └── nht-imgs.json                # 460 embedded vanilla base64 textures (3.31 MB, ETag-cached)
├── css/                             # 8 ordered stylesheets (cascade-verified, zero inversions)
│   ├── 01-tokens.css                # :root design tokens, reset & native control styles
│   ├── 02-layout.css                # Topbar, language switcher, 3-column shell, collapsible panels & status bar
│   ├── 03-sidebar-left.css          # Left sidebar: body canvases, groups, context menu, link/map badges, trash, part tree & tray
│   ├── 04-stage.css                 # Center stage: toolbar, rulers/grid/bounds, parts/hitboxes/armor/x-ray, hair layers & detail windows
│   ├── 05-inspector.css             # Right inspector: tabs, global/part/hair/variant panes, conversion rows, variant float & gene matrix
│   ├── 06-library.css               # Asset library, My Assets folders, reference hair dock, part & hair pickers
│   ├── 07-git-export.css            # Project/export pane, multi-export, Git sync/push tree/bookmarks, settings & About tab
│   └── 08-overlays.css              # Modals, toasts, global QPOP tooltips, notification popover, guides & attention animations
├── js/                              # 52 native ES Modules (5 layers + entry)
│   ├── main.js                      # Boot orchestrator: bindAllEvents(), boot(), autoSync, beforeunload flush & #dev hook
│   ├── core/                        # L1 Core kernel (7 files)
│   ├── domain/                      # L2 Business domain (10 files)
│   ├── services/                    # L3 Services & IO (9 files)
│   ├── ui/                          # L4 UI renderers (13 files)
│   └── events/                      # L5 Interactions & actions (5 files + actions/ 7 files)
├── docs/                            # Bilingual architecture documentation (zh/ & en/)
├── ui/                              # User-editable UI copy (guides.js / notice.html / tips*.html / file-notes.html)
├── host/                            # WebView2 desktop host C# source (Program.cs / HostApi.cs / Cleanup.cs)
├── serve.ps1                        # Local HTTP server (41 /__* endpoints + ETag/304 static file serving)
├── stop-server.ps1                  # Helper to stop background server
├── 启动编辑器.bat                     # Launcher script
├── NHT-Anatomy-Editor.exe           # Compiled WebView2 desktop host executable
├── canvases/                        # Per-canvas JSON files & index.json
├── meta/                            # Game-exported body-map-*.json slot tables
├── assets/                          # Local imported asset store (gitignored)
└── history/                         # Local save snapshots & patch/cleanup backups (gitignored)
```

---

## 3. Five-Layer Dependency Architecture

```mermaid
flowchart TD
    HTML["anatomy-editor.html (HTML Shell)"] --> CSS["css/01..08.css (8 Layered Stylesheets)"]
    HTML --> MAIN["js/main.js (Boot Orchestrator)"]
    MAIN --> EVENTS["L5: js/events/* (Interactions & 384-Action Registry)"]
    MAIN --> UI["L4: js/ui/* (13 View Renderers)"]
    EVENTS --> UI
    EVENTS --> DOMAIN["L2: js/domain/* (10 Domain Modules)"]
    EVENTS --> SERVICES["L3: js/services/* (9 IO & Service Modules)"]
    UI --> DOMAIN
    UI --> SERVICES
    DOMAIN --> CORE["L1: js/core/* (7 Core Kernel Modules)"]
    SERVICES --> CORE
    UI --> CORE
    CORE --> DATA["Editor/data/*.json (Static Metadata & Textures)"]
    SERVICES --> SERVER["Editor/serve.ps1 + WebView2 HostApi.cs"]
```

### Layer Reference Index

| Layer | Directory | Files | Responsibility | Detailed Doc |
|---|---|---:|---|---|
| **View Shell** | `anatomy-editor.html`, `css/` | 1 + 8 | Semantic DOM anchors, SVG icon sprite, ordered visual stylesheets | [01-html-and-css.md](01-html-and-css.md) |
| **L1 Core** | `data/`, `js/core/` | 3 + 7 | Parallel static data loading, `S`/`RT` state, utils, i18n, texture cache, geometry & undo history | [02-data-and-core.md](02-data-and-core.md) |
| **L2 Domain** | `js/domain/` | 10 | Model normalization, part ops, 64-slot mapping, Skeleton 2, templates, body scopes, hair, variants, gene baking & validation | [03-domain-modules.md](03-domain-modules.md) |
| **L3 Services** | `js/services/` | 9 | Host/HTTP gateway, per-canvas storage, art store, custom textures, XML export, mod exporter, race import, Git & project IO | [04-services-and-io.md](04-services-and-io.md) |
| **L4 UI** | `js/ui/` | 13 | Root renderer, modals/toasts/notifs, canvas list, part tree, stage, detail windows, alpha hit-test, 6 inspector tabs & settings | [05-ui-and-events.md](05-ui-and-events.md) |
| **L5 Events** | `js/events/` | 12 | Pointer drag/zoom, shortcuts, DnD & file inputs, form delegation, 384-action registry & preview guards | [05-ui-and-events.md](05-ui-and-events.md) |
| **Host & Server** | `host/`, `serve.ps1` | 4 | WebView2 lifecycle, COM `NhtHostApi`, filesystem watcher, 41 local HTTP endpoints & ETag static caching | [06-host-and-server.md](06-host-and-server.md) |

---

## 4. Startup & Hydration Sequence

```mermaid
sequenceDiagram
    participant Browser as Browser / WebView2
    participant Server as serve.ps1 (127.0.0.1)
    participant Data as core/data.js
    participant Main as main.js
    participant Events as events/index.js
    participant Store as project-io & canvas-store
    participant UI as ui/render-root.js

    Browser->>Server: GET /anatomy-editor.html
    Server-->>Browser: 200 HTML (~22.6 KB)
    Browser->>Server: Parallel fetch of css/01..08.css & js/main.js ESM graph
    Data->>Server: Parallel fetch data/nht-meta.json & data/nht-imgs.json (Top-Level await)
    Server-->>Data: 200 / 304 Not Modified (ETag)
    Main->>Events: bindAllEvents() wires 384 actions & all DOM listeners
    Main->>Main: boot() mounts icons, WebView2 bridge, notices, tips & language
    Main->>Store: 1) loadSaved() (localStorage) -> 2) loadProjectFile() -> 3) loadCanvasFiles()
    Store-->>Main: Merge newest by savedAt so stale files never overwrite newer edits
    Main->>UI: renderAll() + async hydrateArt() refresh
```

---

## 5. Coding Standards & Extension Rules

1. **No Top-Level DOM Side Effects**: Except `core/data.js` JSON loading and pure `Map`/`Set` constants, all event listeners must live inside exported `bind*Events()` helpers invoked from `js/events/index.js` before `boot()` to guarantee zero circular TDZ issues.
2. **Mutable State Placement**:
   - Module-private state written only within its owning file remains a module-local `let` (or `export let` if read-only elsewhere);
   - Cross-module mutable runtime state belongs in `RT` (`js/core/state.js`);
   - Persistent project/canvas fields belong in `S` (and must be normalized in `domain/model.js`).
3. **Adding a New `[data-act]` Action**:
   - Add `data-act="your-action"` in markup or template HTML;
   - Register the handler in the appropriate domain file under `js/events/actions/` via `registerActions({ ... })`;
   - If the action mutates state and must be blocked during read-only preview, add its key to `PREVIEW_BLOCKED_ACTS` in `events/index.js`.
4. **Styling Discipline**: Place new rules in their matching `css/01..08.css` layer and respect the global `z-index` tiers documented in [01-html-and-css.md](01-html-and-css.md).
5. **Dev Console Hook**: Load `http://127.0.0.1:<port>/anatomy-editor.html#dev` to inspect `window.__nhtDev`.
