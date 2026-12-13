# 03 · Business Domain Layer (`js/domain/`)

> Back to: [Overview](README.md) | Language: [简体中文](../zh/03-domain-modules.md)

`Editor/js/domain/` contains **10 domain modules** encapsulating all anatomy data models, cross-canvas mapping rules, hair/variant logic, texture baking, and validation algorithms.

---

## Module Summary

| Module | Lines | Exports | Domain Scope |
|---|---:|---:|---|
| [domain/model.js](../../js/domain/model.js) | 522 | 15 | Part/canvas constructors, RJW genitalia layer, data normalization & legacy migrations |
| [domain/part-actions.js](../../js/domain/part-actions.js) | 671 | 29 | Selection/canvas switching, part CRUD/mirror/detach, tree grouping, decor & missing-hide rules, My Assets import dirs |
| [domain/body-map.js](../../js/domain/body-map.js) | 756 | 25 | NHT 64-slot standard table, game `body-map-*.json` alignment, RimWorld-safe `defName` generation |
| [domain/skeleton2.js](../../js/domain/skeleton2.js) | 315 | 14 | Skeleton 2 (14-bone extended skeleton template) slot resolution, apply, sync & revert |
| [domain/template-source.js](../../js/domain/template-source.js) | 514 | 8 | Template Source system for sharing body/organ/bone layouts across races |
| [domain/canvas-scope.js](../../js/domain/canvas-scope.js) | 586 | 27 | Body-type scopes, default winner resolution, full duplication, race/form aliases, display-height ↔ export-Y conversion |
| [domain/hair.js](../../js/domain/hair.js) | 1,427 | 58 | HAR vs vanilla HairDef rules, multi-set `hairSets`, back/side/ahoge pairing, per-canvas reference hair |
| [domain/variant.js](../../js/domain/variant.js) | 1,069 | 33 | Color xenotypes, gene matrix logic, variant-only extra parts & geometry overrides, gray/path migrations |
| [domain/gene-bake.js](../../js/domain/gene-bake.js) | 1,002 | 13 | HAR `bodyAddons` multi-layer compositing, bloom glow generation, `follow` part scanning & gene-look builder |
| [domain/validation.js](../../js/domain/validation.js) | 1,063 | 15 | `bakeRotation`, overflow detection, baseline consensus comparison, `canvasHealth` & HAR status badge |

---

## Module Details

### 1. `domain/model.js`
- **Constructors & Queries**: `makePart`, `canvasFromBodytype`, `activeCanvas` (returns `S.preview.canvas` when in read-only preview), `byUid` (supports base & variant-extra parts), `selPart`, `isDetached`.
- **RJW Integration**: `rjwSourceDoll`, `ensureRJW`, `removeRJW`, `rjwDefOfPart`, `isRjwBodyPartDef`, `setCanvasRJW`.
- **Normalization & Migrations**: `normalizeCanvas`, `migrateModPaths`, `pruneGlowLayers`, `migrateVanillaFitStop`, `applyProject`, `seedProject`.

### 2. `domain/part-actions.js`
- **Tree Groups & Decor Rules**: `KGROUPS` (`body`/`organ`/`bone`/`eye`/`decor`/`custom`), `groupOf`, `setPartGroup`, `sortTree`, `movePartTo`, `raceBodyPartSet`, `isDecorPart`, `decorFollowBidOf`, `missingHideBidOf`, `decorModeOf`, `applyRaceBodyPartValidity`.
- **Part Commands**: `select`, `switchCanvas`, `revealKindLayers`, `addPart`, `addAsset`, `addEmptyPart`, `assignAssetTo`, `addPreset`, `detachPart`, `reattachPart`, `deletePart`, `duplicatePart`, `mirrorPart`.
- **Multi-Level My Assets Tracking**: `registerCustomAsset`, `restoreCustomAssets`, `ensureMineImportDirs`, `recordMineImportTarget`, `collectMineImportFolders`, `resolveMineCanonicalPath`, `refreshMineDiskFolders`, `addAssetFiles`.

### 3. `domain/body-map.js`
- **NHT 64-Slot Table**: `HUMAN_PARTS`, `HUMAN_SLOTS`, `NHT_SLOT_DEFS` mirror the C# DLL's `NHT_SLOT_DEFS`; race-specific extra parts start at slot `64`.
- **Slot Remapping**: `loadBodyMap`, `loadRaceRemaps`, `nhtSlotMap`, `migrateRaceBids`, `fixBidsWithMap`, `applyBodyMapFix`, `remapFromBodyParts`, `raceBodyRemap`, `ensureRaceRemap`, `syncBodyPartsFromGame`, `rebuildBodyParts`, `reimportRaceBodyParts`.
- **DefName Sanitization**: `safeDefName`, `defNameSlug` (deterministic `uXXXX` ASCII encoding for non-Latin names), `partDefName`, `defNameFor`, `exportBid`, `bodyPartList`, `bidLabel`.

### 4. `domain/skeleton2.js`
- Uses the 14-bone `SKEL2_SRC_DOLL` (`Milian`) canvas as the anatomical source (`SKEL2_BONES`), skipping appendage bones (wings/tails/ears/horns).
- Exports `skel2Source`, `skel2State`, `skel2ResolveSlot`, `applySkel2` (backs up original textures of the 3 vanilla bones and materializes 11 additional bones), `syncSkel2FromSource`, `clearSkel2`, and `setCanvasSkel2`.

### 5. `domain/template-source.js`
- Marks any canvas's `body` / `organ` / `bone` category (`TPL_CATS`) as a reusable template and applies visuals/layout across races using anatomical key resolution (`tplPartAnatomy`, `tplAnnotatedParts`, `tplResolveTargetBoneBid`, `applyTemplateSource`, `clearTemplateSource`, `modalTplPick`).

### 6. `domain/canvas-scope.js`
- **Body Scopes & Defaults**: `NHT_BODY_SCOPES` (`Male`/`Female`/`Fat`/`Hulk`/`Kid`), `normalizeBodyScopes`, `resolveRaceScopeWinners`, `toggleCanvasDefault`, `duplicateFullCanvas`.
- **Canvas Data Injection & Texture Reuse (`texRef`)**: `modalCanvasInject`, `renderCanvasInjectList`, `injectFromCanvas` (injects parts, layout/outline, hair fit, and color variants from another canvas into the active canvas while preserving the target race & BodyDef; parts missing in the target BodyDef are flagged `injectMissing`/`raceOff` and use the existing red-highlight / auto-disable / restore workflow). `duplicateFullCanvas`, `canvasFormDupDo`, and `injectFromCanvas` stamp `texRef: { img, gray }` on copied parts and variant records so unchanged textures reuse the source canvas's paths and grayscale files instead of re-saving duplicates.
- **Aliases & Form Duplication**: `canvasAliasModal/Do`, `canvasRaceAliasModal/Do`, `canvasFormDupModal/Do`, `bindCanvasScopeEvents`.
- **Display Height ↔ Export Y-Offset Formula**: canonical constants `DISPLAY_BASE_H = 890`, `DISPLAY_EXPORT_SCALE = 1.259` with `displayHeightFromOffset`, `displayOffsetFromHeight`, `displayApplyHeight`, `displayApplyOffset`, `syncDisplayConversionRows`, `normalizeBox`, `syncDisplayBox`, and `placeDisplayBox`.

### 7. `domain/hair.js`
- **HAR vs Vanilla HairDef Detection**: `isVanillaHairRace`, `detectHarHair`, `loadHairMap`/`applyHairMap` (from game-generated `hair-map.js`), `harHairOf`, `hairColorModeDefaultOn`/`hairColorModeOn`.
- **Multi-Set Hair Combos (`hairSets`)**: `hairSetsOf`, `activeHairSet`, `hairSetEffFit`, `syncHairSetFitLive`, `hairLayersHTML`, plus archiving custom hair layers into `Textures/Custom/` (`archiveHairTextureToCustom`, `archiveHairSetToCustom`, `importHairLayerFiles`).
- **Smart Layer Pairing**: `findBackHair`, `findSideHair`, `ahogeKeyOf` (numbered ahoge matching).
- **Per-Canvas Visual Reference Hair**: `saveRefForCanvas`, `syncRefForCanvas`, `applyHair`, `setHairZ`, `hairFit`/`saveHairFit`, `nudgeHair`, `resetHairFit`.

### 8. `domain/variant.js`
- **Variant & Gene Matrix State**: `variantState`, `sameGeneSet`, `geneCellVariant`, `geneMatrixData`, `presetGenes`, `geneDotColor`, `glowTint`.
- **Overrides & Variant-Only Parts (t52 / t58)**: `variantPartRec`, `variantExtraPart`, `variantExtraAsPart`, `variantExtraParts`, `variantOverCount`, `variantPreviewImage`.
- **Import & Texture Migrations**: `collectVariantSources` (HAR `<body>` Hediffs, Biotech `XenotypeDef`, sub-models, appearance `HediffDef`), `autoGuessAppearanceTextures`, `importVariantFolder`, `saveVariantTexture`, `regenVariantGrays`, `migrateVariantGrays`, `migrateVariantPaths`.

### 9. `domain/gene-bake.js`
- Parses HAR `bodyAddons` conditional graphic layers (`bodyTypeMatches`, `addonsForPart`, `addonLayerOptions`, `comboProduct`), composites them offscreen (`bakeAddonLayers`), synthesizes soft bloom glow textures (`softGlowTexture`, `ensureEmptyTexture`), detects head/body `follow` parts (`scanFollowParts`, `markFollowParts`), and generates full gene-variant combinations (`buildGeneLooks`, `bindGeneBakeEvents`).

### 10. `domain/validation.js`
- **Rotation Baking (`bakeRotation`)**: bakes part rotation angle (along with paired masks) without distortion into a new PNG in the part's canonical `Custom/<canvas>/` directory, updates dimensions & hitbox, and resets rotation to `0`.
- **Overflow, Baseline & Health Checks**: `gameCanvasOf`, `overflowParts`, `loadTexIndex`/`texOnDisk`, `validateAll`, `computeBaseline`/`loadBaseline`/`baselineDiffs`, `canvasHealth`, `updateHarBadge`, `updateCanvasCardWarn`, and `updateVariantDock`.
