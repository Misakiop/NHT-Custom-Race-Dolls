# 02 · Static Data (`data/`) & Core Kernel (`js/core/`)

> Back to: [Overview](README.md) | Language: [简体中文](../zh/02-data-and-core.md)

## 1. Static Built-in Data Layer (`Editor/data/`)

The former 3.58 MB single-line `<script id="nht-data">` block (line 2730 of the legacy monolith) is extracted into clean static assets:

| File | Size | Schema & Contents |
|---|---:|---|
| [data/favicon.png](../../data/favicon.png) | 3.7 KB | Decoded binary PNG icon (former inline data URI in `<head>`) |
| [data/nht-meta.json](../../data/nht-meta.json) | ~515 KB | Formatted vanilla NHT baseline metadata:<br>• `mod`: vanilla mod descriptor (`name`, `packageId`, `author`, `workshop`, `version`)<br>• `names`: 64 standard NHT slot names (`"0"`..`"63"`, `{ zh, en }`)<br>• `bodytypes`: 5 vanilla dolls (`Male`, `Female`, `Fat`, `Hulk`, `Kid`) with baseline coordinates, bounds, and outline paths<br>• `assets`: 1,301 built-in texture catalog entries (`p`, `w`, `h`, `ab` alpha box, `cat`, `g`, `n`)<br>• `prosthesis`: 42 prosthesis state definitions<br>• `groups`: 4 default part group definitions<br>• `rjw`: RJW compatibility metadata, `parts`, and `formNames`<br>• `details`: default hand/foot detail window layouts |
| [data/nht-imgs.json](../../data/nht-imgs.json) | ~3.31 MB | Map of 460 vanilla NHT textures (`textureKey -> data:image/png;base64,...`) enabling standalone preview without reading the workshop folder. Served with ETag/`304 Not Modified` by `serve.ps1`. |

---

## 2. Core Kernel Layer (`Editor/js/core/`, 7 Modules)

### 2.1 `core/data.js` (37 lines · 16 exports)
- Uses native ES Module **Top-Level `await`** with `Promise.all` to fetch `data/nht-meta.json` and `data/nht-imgs.json` in parallel. All importing modules evaluate only after both JSON payloads resolve, preserving synchronous access to `D`, `IMG`, `ASSETS`, `NAMES`, `PROSTH`, `MOD`, `RJW`, `RJW_PARTS`, `RJW_MOD`, `RJW_FORM_NAMES`, `RJW_BY_DOLL`, `RJW_DOLLS`, `RJW_BY_ID`, `DETAILS`, `ASSETMAP`, and `MISSING_IMG`.

### 2.2 `core/state.js` (103 lines · 8 exports)
Acts as the **single source of truth** across the entire application:

1. **Texture Maps & Storage Keys**:
   - `EXT` (`Map`): runtime imported race mod textures (`path -> { url, w, h }`)
   - `CUSTOM` (`Map`): user-imported, cropped, baked, or masked custom textures (`path -> { n, w, h, data, ... }`)
   - `PENDING_CUSTOM` (`Set`): custom texture keys pending disk write
   - `LS_KEY = 'nht.anatomy.editor.v3'`, `LS_ABOUT_KEY = 'nht.anatomy.about.v1'`, `uid()` generator
2. **Persistent Document State `S`**:
   - `project` (metadata, `aboutXml`, `publishedFileId`, `groups`, `git`, `saveSettings`), `canvases`, `active`, `sel`, `tab`, `view` (`z`, `px`, `py`, `userZoom`), `flags`, `kinds` (`organ`, `bone`), `ui`, `wins`, `winSel`, `varSel`, `customAssets`, `history` / `hi`, `dirty`, `preview`.
3. **Converged Mutable Runtime Container `RT`** (61 former cross-module `let` variables):
   - **Environment**: `LANG`, `TEX_VER`, `uidSeq`, `HOST`, `SELF`
   - **Sync & Timers**: `UI_DIRTY`, `persistTimer`, `delArmTimer`, `indexDirty`, `indexSaveTimer`
   - **Interaction Drag**: `drag`, `winDrag`, `hairDrag`, `guideDrag`, `spaceDown`
   - **Hair & Assets**: `HAIRS`, `HAIR_REF`, `HAIR_MODE`, `HAIR_MODE_TARGET`, `HAIR_FITS`, `HAIR_DISK_FOLDERS`, `PENDING_HAIR_TARGET`, `PENDING_HAIR_LAYER_SET`, `MINE_DIRS`, `DISK_TEX_KEYS`, `DISK_ART`, `TEX_INDEX_LOADED`, `TEX_MISSING`, `ART_SAVE_PLAN`, `PENDING_ASSET_TARGET`
   - **Modals & Import**: `modalState`, `dirPurpose`, `filePurpose`, `pendingRace`, `pendingBodyFiles`, `pendingBodyDefs`, `pendingBodyDef`, `SEARCH_FOCUS`, `VG_FLOAT`, `mxSync`
   - **Domain & Git**: `BODY_MAP`, `BASELINE`, `bidPickFor`, `cvGroupPending`, `TPL_PICK_SEL`, `DISPLAY_LINK`, `gitState`, `GIT_PUSH_AUTORETRY`, `MOD_EXPORT_VERSION`, `FILE_NOTES`, `injectDir`, `variantPick*`, `hairPick*`

### 2.3 `core/utils.js` (48 lines · 11 exports)
Pure helpers and minimal DOM shorthands: `$`, `$$`, `esc`, `clamp`, `round`, `num`, `icon`, `norm`, `now`, `hashStr`, `levDist`.

### 2.4 `core/i18n.js` (1,504 lines · 8 exports)
- Holds Chinese→English dictionaries (`I18N_EN`, `I18N_EN_MORE`, `I18N_MODAL`), regex translation patterns (`I18N_PATTERNS`), and body-part dictionary (`PART_I18N`).
- Runs a `MutationObserver` (`startI18nObserver`) in English mode to translate dynamically rendered DOM text and attributes while recording original strings in `I18N_ATTR_ORIG` (`WeakMap`) for lossless switching back to Chinese.
- Also exports `panelHiddenPart` / `isPartPanelAdjustable` (matching the C# mod's `IsBasePart` filter semantics), `partNameEn`, `partDisplayName`, `partSubName`, `applyLang`, and `bindLanguageEvents`.

### 2.5 `core/texture-cache.js` (197 lines · 9 exports)
- Resolves texture URLs in priority order via `imgURL(key)`: live disk `Custom/*` (`/__tex?key=...&v=TEX_VER`) → `CUSTOM` memory dataURL → `EXT` runtime race textures → `IMG` built-in vanilla base64.
- Caches natural dimensions (`NAT_DIM`) and opaque pixel bounding boxes (`ALPHA_BOX`), triggering debounced stage redraws via `syncMeasuredDim` when async measurements complete.

### 2.6 `core/geometry.js` (431 lines · 25 exports)
- **Three Bounding Box Models**: full image `quadOf(p)`, opaque visible pixel box `visBox(p)`/`visQuad(p)` (for selection handles), and exported clickable hitbox `hitBox(p)`/`hitQuad(p)` (two-way synced between free `hbox` and ratio `hb` via `syncHbFromBox`).
- **Specialized Guards**: eye hitbox sizing (`isEyePart`, `eyeHboxOf`, `applyEyeHitbox`, t119) and hitbox min/max runaway prevention (`ensureHitbox`, `hitboxBadReason`, `clampHitboxToVis`, `scaleHboxFromBase`, `repairBadHitboxes`, t30).
- **Visibility & Ordering**: `isWindowOnly`, `isOuterPart`, `isInnerViewActive`, `isPartPickableInView`, `partsExtent`, `canvasBounds`, `sortParts`, and over-hair top-layer ranking (`overLevelOf`, `normalizeOverRanks`, `moveOverRank`).

### 2.7 `core/history.js` (94 lines · 9 exports)
- Undo/redo snapshot stack (`snapshot`, `pushHistory`, `undo`, `redo`, `renderHistoryButtons`), dirty tracking (`markDirty`, `scheduleHarBadgeRefresh`), and debounced `localStorage` persistence (`persist`, `doPersist`, `loadSaved`, `setSaveStatus`).
