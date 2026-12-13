# 05 · UI Renderers (`js/ui/`) & Event / Action Layer (`js/events/`)

> Back to: [Overview](README.md) | Language: [简体中文](../zh/05-ui-and-events.md)

## 1. UI Rendering Layer (`Editor/js/ui/`, 13 Modules)

The UI layer combines **declarative container renders** (`render*()`) for structural updates with **targeted in-place DOM mutations** (`paintPart`, `syncNums`, `syncHairSwitches`) during high-frequency drags and typing to maintain 60fps responsiveness without losing input focus.

### 1.1 Renderer Inventory

| Module | Lines | Exports | DOM Region & Primary Exports |
|---|---:|---:|---|
| [ui/render-root.js](../../js/ui/render-root.js) | 106 | 6 | Master coordinator: `renderAll()`, `renderTabs()`, `renderStatus()`, `applyPanelCollapse()`, `refreshAttention()` |
| [ui/modal-toast.js](../../js/ui/modal-toast.js) | 633 | 25 | `#modalRoot`, `#toasts`, global tooltip `QPOP`, rotating `tips`, notification popover `notice`, `modalGuides()`, New Canvas & Help modals, `bindOverlayEvents()` |
| [ui/canvas-list.js](../../js/ui/canvas-list.js) | 686 | 15 | `#canvasList`: `renderCanvasList()`, group management & DnD reorder (`bindCanvasDrag`), context menu, linked/mapped canvas nesting, thumbnail renderer `paintMini()`, trash bin `renderTrash()`, `bindCanvasListEvents()` |
| [ui/part-tree.js](../../js/ui/part-tree.js) | 223 | 4 | `#tree` & `#trayBar`: `renderTree()`, `renderTrayBar()`, searchable body-part picker `openBidPicker()` / `filterBidList()` |
| [ui/stage.js](../../js/ui/stage.js) | 1,374 | 29 | `#stage`: `renderStage()`, `partEl()`, `paintPart()`, hair preview & tint mask (`paintHairPreview`, `syncHairTintMask`), rulers/guides/notes, camera transforms (`applyView`, `fitView`, `zoomAt`), SVG selection & hitbox overlay `renderOverlay()`, `renderSelInfo()` |
| [ui/detail-windows.js](../../js/ui/detail-windows.js) | 910 | 25 | `#dollWins` (`anus`, `crotch`, `hand`, `feet`): `renderWins()`, `layoutWins()`, per-pixel window picking `pickWinPartAt()`, window drag/resize (`onWinPointerDown/Move/Up`), `activeInspectorPart()` |
| [ui/hit-test.js](../../js/ui/hit-test.js) | 290 | 8 | Real alpha-channel pixel hit-tester: `alphaDataFor()`, `partPixelSolid()` (±2px thin-line tolerance), `partAtPoint()` (non-looping top-down `elementsFromPoint` transparency penetration), `hairSolidAt()`, `pickAt()`, `setHairMode()` |
| [ui/inspector.js](../../js/ui/inspector.js) | 932 | 2 | `#paneInspect`: `renderInspector()` routing to `canvasInspector` (Global), `partInspector` (Part), or `winPartInspector` (Detail Window Part) while preserving `<details>` folds in `OPEN_FOLDS` |
| [ui/hair-pane.js](../../js/ui/hair-pane.js) | 377 | 7 | `#paneHair`: `renderHairPane()`, in-place switch updater `syncHairSwitches()`, modeless draggable hair picker float `openHairPickModal()` |
| [ui/variant-pane.js](../../js/ui/variant-pane.js) | 801 | 18 | `#paneVariant`: `renderVariantPane()`, `renderGeneMatrix()`, floating variant geometry editor `variantGeomFloat()`, variant texture picker `variantPickModal()`, Add Variant Part modal `modalAddVariantPart()` |
| [ui/library-pane.js](../../js/ui/library-pane.js) | 881 | 21 | `#paneAssets` & `#refDock`: `renderLibrary()` (directly invokes `injectArtChecks()`), `renderRefDock()`, `assetMenu()`, Asset/Race/Hair/Outline import modals |
| [ui/patch-pane.js](../../js/ui/patch-pane.js) | 137 | 1 | `#panePatch`: `renderPatch()` (inject/export/Git cards, validation issue list & `highlightXML()` preview) |
| [ui/settings-modal.js](../../js/ui/settings-modal.js) | 219 | 2 | Multi-tab Settings modal (`Save`, `Git`, `UI`, `About`): `settingsBodyHTML()`, `refreshSettingsInPlace()`, `modalSettings()` |

### 1.2 Render Pipeline & Background Auto-Sync

```mermaid
flowchart LR
    Action["User Action / Form Input / Shortcut"] -->|"Explicit Call"| RenderAll["ui/render-root.js\nrenderAll()"]
    Action -->|"Sets RT.UI_DIRTY = true"| AutoSync["main.js\nautoSync(delay) Debounce"]
    AutoSync -->|"Idle & not typing"| Partial["Targeted Refresh: Stage / Tree / Status / Inspector / Library / RefDock"]
    RenderAll --> Sub["CanvasList + Tree + Stage + Wins + Inspector/Tab + Patch + Status + injectArtChecks()"]
```

- Both `renderAll()` and `renderLibrary()` call `injectArtChecks()` directly at completion, eliminating the legacy monkey-patches (`hookArtChecksAll` / `hookArtChecks`).
- `runAutoSync()` in `main.js` defers while `RT.drag || RT.winDrag || RT.hairDrag || RT.guideDrag` is active, and skips `renderInspector()` when focus is inside an `INPUT` or `TEXTAREA` so text cursors never jump.

---

## 2. Events & Action Layer (`Editor/js/events/`, 12 Modules)

Replaces the legacy 4,300-line global event block. `bindAllEvents()` in `events/index.js` is called once from `main.js` right before `boot()`.

### 2.1 Core Event Modules (5)

| Module | Lines | Responsibility |
|---|---:|---|
| [events/index.js](../../js/events/index.js) | 90 | Exports `bindAllEvents()` & `bindActionClickEvents()`, orchestrating all 10 `bind*Events()` hooks plus `PREVIEW_BLOCKED_ACTS` read-only guards and `HAIR_SYNCED_ACTS` post-action refresh |
| [events/pointer.js](../../js/events/pointer.js) | 557 | Stage pointer state machine (move, corner scale, rotate, free hitbox resize, ruler guide creation, outline drag/scale, space-pan, wheel zoom) plus live numeric sync (`syncNums`, `syncHairNums`) |
| [events/keyboard.js](../../js/events/keyboard.js) | 86 | Global keyboard shortcuts (`Ctrl+Z`, `Ctrl+Shift+Z`/`Ctrl+Y`, `Ctrl+S`, `Ctrl+Shift+S`, `Delete`, arrow nudge ±1/±10, `F` fit, `O` outline, `Space` pan, `Escape` close) |
| [events/dnd-and-files.js](../../js/events/dnd-and-files.js) | 431 | Part-tree DnD reorder, library-to-tree texture drop, My Assets folder sorting, context-menu dismissal, window resize handler, and all `<input type="file">` listeners (`importArtFolder`) |
| [events/input-handlers.js](../../js/events/input-handlers.js) | 540 | Read-only preview input rollback (`blockPreviewEdit`), right-column `.tab` switching, and global `input`/`change` delegation for `[data-f]` fields |

### 2.2 Action Registry (`Editor/js/events/actions/`, 7 Modules, 388 Actions)

Replaces the former 3,030-line monolithic `switch (act)` with an **O(1) `Map` registry**:

| Module | Lines | Actions | Covered `[data-act]` Domains |
|---|---:|---:|---|
| [actions/registry.js](../../js/events/actions/registry.js) | 27 | — | `registerActions(map)` (throws on duplicate keys), `dispatchAction(act, el, e)`, `registeredActionCount()` |
| [actions/canvas-actions.js](../../js/events/actions/canvas-actions.js) | 837 | 96 | Canvas CRUD/lock/duplicate/canvas-inject/grouping, race & BodyDef import, RJW, Skeleton 2, template sources, body scopes, aliases, display-box conversion, outlines, stage toggles/zoom/guides/notes, HAR badge |
| [actions/part-actions.js](../../js/events/actions/part-actions.js) | 577 | 68 | Part selection/detach/reattach/delete/duplicate/mirror, group lock/vis/collapse, layer & over-hair rank (`over-level-up/down`), rotation bake, hitbox reset, masks/tints/decor/wound states, detail window pin/reset, part picker |
| [actions/hair-actions.js](../../js/events/actions/hair-actions.js) | 401 | 50 | HAR redraw/fit export/offset follow/color mode/tints, `hair-set-*` multi-sets & layer ops, reference hair dock/z/lock/reset, floating hair picker & imports |
| [actions/variant-actions.js](../../js/events/actions/variant-actions.js) | 503 | 46 | Variant import/add/select/inherit/delete, gene matrix cells & presets, variant-only parts, floating geometry editor (`variant-geom-*`), variant texture picker, gene-look baking & follow scan |
| [actions/asset-actions.js](../../js/events/actions/asset-actions.js) | 363 | 34 | Asset library categories/groups/presets/apply, My Assets folders, selective save to `assets/` (`art-sel-all/none`), auto-crop, grayscale regen, texture & unused patch cleanup |
| [actions/project-git-actions.js](../../js/events/actions/project-git-actions.js) | 736 | 94 | Export/inject/multi-inject/mod ZIP, Git pull/push/push-tree/branch prefix/remote/Git bookmarks & trash preview, settings & `About.xml`, history snapshots, notifications/guides/help/tips, language toggle, undo/redo, save & exe restart |

#### Registering a New Action

```js
// Inside the appropriate js/events/actions/<domain>-actions.js:
registerActions({
  'my-new-action': (el, e, act) => {
    const id = el.dataset.id;
    // Domain mutation -> pushHistory() -> renderAll()
  },
});
```
