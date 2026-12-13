# 04 · Services & Persistence / IO Layer (`js/services/`)

> Back to: [Overview](README.md) | Language: [简体中文](../zh/04-services-and-io.md)

`Editor/js/services/` contains **9 IO, serialization, import/export, and Git collaboration modules** that encapsulate all interaction with disk files, `serve.ps1`, WebView2 `HostApi`, XML patch compilation, and Git.

---

## Module Summary

| Module | Lines | Exports | Responsibility |
|---|---:|---:|---|
| [services/host-api.js](../../js/services/host-api.js) | 157 | 8 | HTTP detection, WebView2 host bridge, `apiSave`/`apiGray`, mod folder identity & history snapshots |
| [services/canvas-store.js](../../js/services/canvas-store.js) | 273 | 12 | Per-canvas JSON storage under `Editor/canvases/` and incremental `index.json` merging |
| [services/project-io.js](../../js/services/project-io.js) | 164 | 4 | Project payload serialization, Save Canvas / Save All workflows & `nht-project.js` loading |
| [services/art-store.js](../../js/services/art-store.js) | 1,103 | 25 | Dual-layer asset store (`assets/nht-art.js` + `localStorage`), selective save & manifest rebuild |
| [services/custom-textures.js](../../js/services/custom-textures.js) | 1,733 | 43 | Live `Textures/Custom` disk sync, auto-crop, grayscale, part masks, unused texture & patch cleanup |
| [services/xml-export.js](../../js/services/xml-export.js) | 1,298 | 20 | RimWorld `<Patch>` XML compiler (`partXML`, `dollXML`, `detailPartXML`, `hitboxExportXML`, `buildPatchXML`) |
| [services/exporter.js](../../js/services/exporter.js) | 944 | 36 | Single/multi patch injection, clean mod ZIP export, `About.xml` validator, JSON/PNG export & path settings |
| [services/race-import.js](../../js/services/race-import.js) | 1,513 | 15 | Race mod XML scanner (`parseRaceMod`), `ParentName` inheritance, keyword slot matching & canvas builder |
| [services/git-sync.js](../../js/services/git-sync.js) | 1,132 | 33 | Git status/pull/push, `ui/file-notes.html` descriptions, push-tree lock rules & Git canvas bookmarks |

---

## Persistence & Import/Export Data Flow

```mermaid
flowchart LR
    State["In-Memory State S / EXT / CUSTOM"] -->|"Save Canvas (Ctrl+S)"| CS["canvas-store.js\nSingle Canvas JSON + Incremental index.json"]
    State -->|"Save All (Ctrl+Shift+S)"| PIO["project-io.js\nAll canvases/*.json + nht-project.js"]
    State -->|"Inject Patch / Multi-Inject"| XML["xml-export.js\nCompile Patches/nht-*.xml"]
    XML --> EXP["exporter.js\nPush Textures + Write Patch + Keyed Langs"]
    State -->|"Export Clean Mod ZIP"| EXP
    MOD["External Race Mod Folder"] -->|"XML Inheritance + Texture Scan"| RI["race-import.js\nparseRaceMod -> createRaceCanvas"]
    RI --> State
    CS -->|"Prefer HOST, fallback fetch"| HOSTAPI["host-api.js -> HostApi.cs / serve.ps1"]
    PIO --> HOSTAPI
    EXP --> HOSTAPI
```

---

## Module Details

### 1. `services/host-api.js`
- **`LOCAL_HTTP`**: detects `http:`/`https:` to unlock local disk/Git features.
- **`mountHostBridge()` / `mountHostRestart()`**: binds `window.chrome.webview.hostObjects.nht` to `RT.HOST`, adds `.is-host` to `document.body`, and subscribes to C# `FileSystemWatcher` `'files-changed'` events for debounced disk texture refresh.
- **`apiSave` / `apiGray` / `loadSelf` / `openHistory` / `loadHistoryVersion`**: wraps `/__save`, `/__gray`, `/__self`, `/__history`, and `/__history-file`.

### 2. `services/canvas-store.js`
- Stores each canvas at `Editor/canvases/<groupDir>/<slug>__<id>.json` (`canvasFileRel`).
- **Incremental Single-Canvas Save (`saveSingleCanvasAndIndex` + `mergeCanvasEntryInIndex`)**: reads the on-disk `index.json`, updates only the target canvas entry (removing old relative path if renamed/regrouped), and leaves all other canvases untouched.
- Prefers native `RT.HOST` methods inside WebView2 and falls back to `/__canvas-*` HTTP endpoints in standard browsers.

### 3. `services/project-io.js`
- `projectPayload()`: builds the full project snapshot (`v: 4`).
- `saveCurrentCanvasFile()` (`Ctrl+S`): flushes only the active canvas's cropped/grayscale textures, writes its canvas JSON, and incrementally updates `index.json`.
- `saveProjectFile()` (`Ctrl+Shift+S`): writes all canvases, pushes textures, and writes the legacy aggregate `Editor/nht-project.js` (with automatic `.bak.js` and rolling 5-copy `history/` snapshots).
- `loadProjectFile()`: dynamically loads `nht-project.js` (`window.__NHT_PROJECT`).

### 4. `services/art-store.js`
- Persists imported mod assets and hair references across page reloads: `hydrateArt()` reads `assets/nht-art.js` (`loadLocalArt`) and scans saved hair directories (`scanSavedHairAssets`), then merges `localStorage` entries within `ART_BUDGET = 4.2 MB`.
- Provides hierarchical per-group local asset saving (`artSavePlan`, `artSelHierarchy`, `injectArtChecks`, `saveArtToAssets`) and `rebuildArtManifest()` recovery.

### 5. `services/custom-textures.js`
- **Live Disk Sync**: `refreshDiskTextures` and `syncCustomPathsFromDisk` reconcile `Textures/Custom/` changes on disk, purge stale base64 caches, repair moved paths, and bump `RT.TEX_VER`.
- **Auto Crop**: `cropPng` trims transparent margins with content hashing (`dataHash8`), keeping canvas visual bounds identical (`autoCropApplied`, `cropSelectedPart`), while `organizeCanvasCustomPartTextures` places bone/organ art under `Bones/` and `Organs/`.
- **Grayscale, Reuse & Masks**: `grayKeyFor`, `grayPngDataURL`, `ensureGrayArt`, `flushGrayForCanvas` generate `Textures/Custom/NHTCD_Gray/...`, while parts/variants with an unchanged `texRef` reuse their copied source paths (skipped by `organizeCanvasCustomPartTextures`, `pushCustomTextures`, `migrateVariantPaths`, and `migrateVariantGrays` when already on disk); `expectedMaskKeyFor`, `autoMaskOfPath`, `cropMaskToMatch`, `pickMaskForPart`, `cleanupUnusedTempMask` manage synchronized masks (t114).
- **Cleanup Center**: `openCleanupScanModal` / `openCleanupRestore` (scan/backup/restore unreferenced custom PNGs), `openCleanUnusedPatchesModal` (clean orphaned `Patches/nht-*.xml`), `openTexFix` / `fillMissingTextures`.

### 6. `services/xml-export.js`
Compiles canvas data into RimWorld `<Patch>` XML compatible with `Nice Health Tab` and `NHT_CustomDolls`:
- `partXML`: emits `DollBodyPart`/`DollOrgan`/`DollBone`/`DollEye` entries including transforms, layers, `overHair`/`overRank`, `hitboxExportXML` (`HitboxOffsetExtension`), grayscale/mask/tint flags, decor & missing-hide extensions.
- `dollXML`: emits root doll defs, body scopes, outlines, `HairFitDef`, per-doll `showEyes`, and variant overrides.
- `detailPartXML` & `variantExtraDecorExports`: exports custom hand/foot/RJW detail windows and `VariantOnlyExtension` decor parts.
- `buildPatchXML(scope)`: assembles single-canvas or full-project `<Patch>` documents with `MayRequire="rim.job.world"` and `bodyRemapXML`.

### 7. `services/exporter.js`
- `savePatchToMod(c)`: flushes textures, writes custom keyed part translations (`savePartNameLangs`), writes `Patches/nht-<doll>.xml` (auto-backing up last 3 versions), and updates `canvasSig(c)`.
- Multi-inject (`modalMultiExport`, `mxInit`, `multiExportRun`), clean mod ZIP export (`exportModFiles`, `/__modzip` / `MakeModZipWithPubId`), `About.xml` validation & dedicated persistence (`aboutCheck`, `saveAboutStore`, `loadAboutStore`), JSON/PNG export, and save directory settings.

### 8. `services/race-import.js`
- `parseRaceMod(files)` (699 lines): parses `AlienRace.ThingDef_AlienRace`, `BodyDef`, `HairDef`, `bodyAddons`, and texture trees with full RimWorld `ParentName` XML inheritance support.
- `autoAlignRaceBids` & `matchRaceBodyPartsByKeyword`: tokenizes and scores custom/mechanoid `BodyPartDef` names against `RACE_PART_KEYWORDS` to align NHT slots.
- `createRaceCanvas` / `createFromRace`: builds a ready-to-edit race canvas with alpha measurements (`measureAlpha`).

### 9. `services/git-sync.js`
- `gitRefresh`, `gitDoPull` (auto-stash + merge-ours fallback), `gitOpenPushDialog`, `gitPushNow` (selective file staging).
- Reads `ui/file-notes.html` (`loadFileNotes`/`fileNoteFor`) for push-tree annotations and enforces `PUSH_DEFAULT_LOCK` / `PUSH_LOCK_RE` to prevent accidentally committing local personal data.
- **Git Canvas Bookmarks (`gmk*`)**: fetches the last 3 commits touching `Editor/canvases/` via `/__gitcanvases` and enables read-only stage preview (`S.preview`) with one-click Apply / Undo.
