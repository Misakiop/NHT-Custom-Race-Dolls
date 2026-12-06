# 01 · HTML Shell & CSS Architecture

> Back to: [Overview](README.md) | Language: [简体中文](../zh/01-html-and-css.md)

## 1. Entry Document `anatomy-editor.html` (311 lines / ~22.6 KB)

[anatomy-editor.html](../../anatomy-editor.html) contains **only semantic DOM structure, the inline SVG symbol sprite, hidden file inputs, and external CSS/ESM links** — zero inline `<style>`, zero inline business scripts, and zero embedded base64 assets.

### 1.1 `<head>` Load Order

1. Favicon: `<link rel="icon" id="favicon" href="data/favicon.png">` (updated at boot from `About/ModIcon`).
2. Ordered CSS: `css/01-tokens.css` through `css/08-overlays.css` (**strict numeric order** preserves exact cascade precedence).
3. Editable guide content: `<script src="ui/guides.js"></script>` (`window.NHT_GUIDES`).
4. Native ES Module entry at end of `<body>`: `<script type="module" src="js/main.js"></script>`.

### 1.2 Inline SVG Sprite (`<svg><defs>`)

Lines 22–64 declare 42 reusable `<symbol id="i-...">` icons referenced via `icon(id, cls)` from `core/utils.js`. Keeping the 43-line sprite inline avoids WebView2 cross-document `<use>` Shadow DOM styling quirks and eliminates an extra network round-trip.

### 1.3 Three-Column Layout & Key DOM Anchors

| Region | Key IDs / Classes | Owner Renderer(s) | Purpose |
|---|---|---|---|
| **Topbar** | `header.topbar`, `#projName`, `#langBox`, `#btnUndo`, `#btnRedo`, `#notifWrap`, `#notifPop`, `#buildTag` | `render-root.js`, `modal-toast.js`, `i18n.js` | Branding, patch name, zh/en switcher, undo/redo, history, texture refresh, save canvas / save all, notifications, guides, help, settings, exe restart |
| **Left Col 01** | `aside.col--l > .panel--cvs`, `#cvsCount`, `#canvasList` | `ui/canvas-list.js` | Grouped body canvases, thumbnail cards, link/map badges, trash bin, New Canvas & Import Race actions |
| **Left Col 02** | `aside.col--l > .panel--tree`, `#partCount`, `#tree`, `#trayBar` | `ui/part-tree.js` | Part hierarchy tree (body/organ/bone/eye/decor/custom) & detached parts tray |
| **Center Stage** | `section#stage`, `#stageBar`, `#barMore`, `#rulerX`, `#rulerY`, `#board`, `#gridLayer`, `#boundsRect`, `#gameBounds`, `#dispRect`, `#harBadge`, `#harBubble`, `#guidesLayer`, `#notesLayer`, `#outlineLayer`, `#partsLayer`, `svg#overlay` | `ui/stage.js`, `domain/validation.js` | Main interactive stage, capsule toolbar, rulers/guides, bounds/display frames, HAR health badge, outline, parts & SVG selection overlay |
| **Detail Windows** | `#dollWins` (`#winAnus`, `#winCrotch`, `#winHand`, `#winFeet`) | `ui/detail-windows.js` | Movable & aspect-locked zoom windows for anus, RJW crotch, hands/fingers, and feet/toes |
| **Stage Floating UI** | `#progBar`, `#selInfo`, `#stageEmpty`, `#tipBar`, `#stageBgBtn`, `.zoomer` | `ui/stage.js`, `ui/modal-toast.js`, `services/exporter.js` | Progress bar, selection readout, empty-canvas guide, rotating tip bar, dark/light stage background toggle, zoom controls |
| **Right Col** | `aside.col--r`, `#tabs`, `#paneInspect`, `#paneHair`, `#paneVariant`, `#paneAssets`, `#panePatch` | `inspector.js`, `hair-pane.js`, `variant-pane.js`, `library-pane.js`, `patch-pane.js` | 6 tabs: Global / Part (shared `#paneInspect`), Hair, Xenotypes, Assets, Project |
| **Status Bar** | `footer.statusbar` (`#statusLeft`, `#statusMid`, `#statusRight`) | `ui/render-root.js`, `core/history.js` | Save status, shortcut hint, part counts & zoom level |
| **Global Overlays** | `#floatStack` (`#refDock`, `#refDot`), `#toasts`, `#modalRoot` | `ui/library-pane.js`, `ui/modal-toast.js` | Scroll-to-top, reference hair dock, toast stack, modal root |

### 1.4 Hidden File Inputs

| Input ID | Accept / Mode | Listener Module | Purpose |
|---|---|---|---|
| `#dirInput` | `webkitdirectory multiple` | `events/dnd-and-files.js` | Race mod folder import, bulk asset/hair folder import, variant folder & gene-look baking |
| `#bodyDirInput` | `webkitdirectory multiple` | `events/dnd-and-files.js` | Manual external `BodyDef` folder selection during race import (t52) |
| `#variantXmlInput` | `.xml` multiple | `events/dnd-and-files.js` | Import color xenotype variants from XML files |
| `#fileInput` | `.json,.xml` | `events/dnd-and-files.js` | Import project JSON, `body-map.json`, `About.xml`, or single assets |
| `#hairInput` | `image/*` multiple | `events/dnd-and-files.js` | Direct local hairstyle image import |
| `#hairLayerFileInput` | `image/*` multiple | `events/dnd-and-files.js` | Import custom hairstyle layer images into a hair set |
| `#texFillInput` | `image/*` multiple | `events/dnd-and-files.js` | Fill missing textures modal PNG picker |
| `#assetInput` | `image/*` multiple | `events/dnd-and-files.js` | Import images into My Assets |
| `#pngInput` | `image/png` | `services/custom-textures.js` | Part texture / mask PNG import |
| `#outlineInput` | `image/*` | `events/dnd-and-files.js` | Custom outline background image import |

---

## 2. Layered Stylesheets (`Editor/css/`)

All 2,429 lines of original inline CSS are split losslessly into 8 semantic stylesheets verified for **zero cross-file cascade inversions**:

| File | Lines | Size | Scope & Key Selectors |
|---|---:|---:|---|
| [01-tokens.css](../../css/01-tokens.css) | 58 | 2.5 KB | `:root` tokens (palette, fonts, radii), box-sizing reset, custom scrollbars, `input[type=range/number]` |
| [02-layout.css](../../css/02-layout.css) | 153 | 9.3 KB | `.app`, `.topbar`, `.brand`, `.langbox/.langmenu`, `.workspace` 3-column grid, collapsible `.panel.is-shut`, `.statusbar`, `.btn--host` |
| [03-sidebar-left.css](../../css/03-sidebar-left.css) | 278 | 19.0 KB | `.cv` canvas cards, `.cvg` groups, `.cvmenu`, `.cv__warn/.cv__fold/.cv__linkmark/.cv__mapmark`, `.trash`, `.row/.group` part tree, `.traybar` |
| [04-stage.css](../../css/04-stage.css) | 592 | 37.3 KB | `.stage`, `.stage__bar/.tsgroup/.bar-more`, `.ruler/.guide`, `.board/.bounds/.gbounds/.dbounds`, `.part/.hb/.ico`, `.is-xray`, `.hairprev/.hair-ref`, `.harbadge/.harwarn/.hhealth__*`, `.dollwin`, `.zoomer` |
| [05-inspector.css](../../css/05-inspector.css) | 404 | 27.1 KB | `.tabs/.tab/.tab--export`, `.pane`, `.sec/.gfold/.field`, `.is-preview`, `.displaylink` conversion rows, `.varlist/.varrow/.vpcvgroup`, `.vgfloat`, `.gmx/.gpreset`, `.swrow/.hair-flags` |
| [06-library.css](../../css/06-library.css) | 212 | 13.4 KB | `#paneAssets`, `.libsearch/.libact/.grid/.tile`, `.artchk`, `.ctx` asset menu, `.refdock/.refdot`, `.bidpick` part picker, `.hpfloat` floating hair picker |
| [07-git-export.css](../../css/07-git-export.css) | 488 | 31.7 KB | `.scope/.code` XML preview, `.btn--multi/.btn--modx`, `.mxgrp/.mxrow`, `.gitbox/.gitbtn/.gitstat/.gitsel`, `.pushtree/.prow`, `.gmk/.gmkc/.gmkview` Git bookmarks, `.sitem/.spath` settings & About |
| [08-overlays.css](../../css/08-overlays.css) | 300 | 18.1 KB | `.modal/.modal.is-focus`, `.toasts`, `.qmark/.qpop` tooltips, `.notif__btn/.notif__pop`, `.gdlist` guides, `.attn/@keyframes notifBreath` attention glow |

---

## 3. Design Tokens & Global `z-index` Tiers

### 3.1 Core Design Tokens (`01-tokens.css`)

| Token | Value | Usage |
|---|---|---|
| `--bg` / `--panel` / `--panel-2` | `#0a0c0d` / `#111416` / `#15191b` | Dark background elevation steps |
| `--raise` / `--raise-2` | `#1b2023` / `#232a2e` | Elevated cards and interactive controls |
| `--line` / `--line-2` | `#252b2f` / `#333c41` | Standard and emphasized hairline borders |
| `--text` / `--muted` / `--dim` | `#dcd9d3` / `#8d9499` / `#5d6569` | Primary, secondary, and muted typography |
| `--accent` / `--accent-2` | `#ff9541` / `#ffb26b` | Signature accent orange and hover tint |
| `--danger` / `--warn` / `--ok` / `--prosth` | `#e2564a` / `#e3b558` / `#7fbd8e` / `#8fb6d2` | Semantic feedback colors |

### 3.2 Global `z-index` Stacking Scale

| Range | Components | Purpose |
|---|---|---|
| `10` – `9000` | `#partsLayer .part`, `.part.hair-ref (9000)` | Stage parts ordered by `sortParts`, reference hair above normal parts |
| `1250` | `.hpfloat`, `.vgfloat` | Modeless draggable/resizable tool floats (hair picker / variant geometry) |
| `9999` | `.ctx`, `.cvmenu` | Context menus for assets and canvases |
| `23000` – `24000` | `#harBadge`, `.gmkview` | Health badge & Git read-only preview top banner |
| `30000` | `#notifPop` | Notification popover (re-parented to `body` to escape topbar stacking) |
| `60000` – `65000` | `.qpop` base tier | Standard floating tooltips |
| `95000` | `.modal` (incl. `.modal.is-focus`) | Modal backdrop & dialogs (blurs background) |
| `200000` – `210000` | `.toasts (200000)`, `.qpop (210000)` | Topmost tier so validation errors & tooltips inside modals stay visible |
