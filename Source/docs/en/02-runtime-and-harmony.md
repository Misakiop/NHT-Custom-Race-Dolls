# 02 — Runtime Subsystems & Harmony Patch Inventory

> Language: [简体中文](../zh/02-runtime-and-harmony.md) | **English** · [Overview](README.md)

This document indexes every non-UI runtime module (`Source/Core/`, `Source/Patches/`, `Source/Rendering/`, `Source/Diagnostics/`) and all 4 Harmony patch installers. Jump straight to the exact file instead of scanning `Source/`.

---

## 1. Core, Patches, Rendering & Diagnostics Module Index

### 1.1 `Source/Core/` (6 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Core/CustomDollsMod.cs` | 41 | `CustomDollsMod` | `Verse.Mod` entry point; installs `DecorPartRuntime.InstallHeadPartGuard` (1.6/1.7) and `#if !NHT_16` `ShaderLoadGuard` in constructor; delegates `DollSettingsUI.Draw` |
| `Source/Core/CustomDollsSettings.cs` | 303 | `CustomDollsSettings` | All persisted `ModSettings` fields and `ExposeData()` (invalidates in-memory indexes on `PostLoadInit`/`ResetToDefaults`) |
| `Source/Core/DollsRegistry.cs` | 932 | `Dolls` (`partial`) | Race-indexed `HumanlikeDoll` registry, single-frame `Pick` reuse, cached `BodyAlias`/body normalization, struct-keyed hand/foot overrides, `RaceAliasDef` resolution, `LogDebug`/`LogDebugFile` |
| `Source/Core/HairTuning.cs` | 645 | `HairTuning` | In-game hair/part tuning & opt-out race-sync persistence (race sync defaults ON, per-pawn opt-outs stored in `hairUnsyncPawns`, sync-group color/custom flags isolated in `raceSyncColor`/`raceSyncCustom` and resolved via `EffectiveColorOn`/`EffectiveCustomOn`) with version-stamped O(1) zero-alloc indexes |
| `Source/Core/DesatCache.cs` | 278 | `Desat` | Dictionary-indexed per-part desat checks (`PartOn` cached via version-stamped `DesatPartKey` with zero string allocs) |
| `Source/Core/NhtL10n.cs` | 73 | `NhtL10n` | CN→EN lookup dictionary for `DesatPartsDef.parts` list labels |

### 1.2 `Source/Patches/` (5 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Patches/Bootstrap.cs` | 690 | `Bootstrap` (`partial`, `[StaticConstructorOnStartup]`) | Primary Harmony installer (patches both `Doll.AddPart` & `HumanlikeDoll.AddPart`), startup banner, doll/alias/xeno/non-humanlike/apparel-null/outline/tooltip patches & reset helpers |
| `Source/Patches/BodyPartRemapPatch.cs` | 695 | `Bootstrap` (`partial`) | `SolvePostfix` (caches stable `BodyPartIndexesRemap` per `(BodyDef, HumanlikeDoll, orig)` to eliminate per-frame rebuilds), `ClearRemapCache`, `BuildRemap`, `BuildEditorExactRemap`, `NHT_SLOT_*` slot table & `PartKey` |
| `Source/Patches/ShaderLoadGuard.cs` | 96 | `ShaderLoadGuard` | **1.7 only**: guards `ShaderTypeDef.get_Shader` during `LongEventHandler` load window to prevent upstream NHT `Assets` premature init |
| `Source/Patches/HitboxOffsetPatch.cs` | 326 | `HitboxOffsetBootstrap`, `HitboxOffsetPatch`, `HitboxOffsetContext`, `PartDrawState` | Second `[StaticConstructorOnStartup]`; Harmony `Finalizer` + `ClearIfDangling` protect global `GenUI.ContractedBy` stack safety, cached `HitboxMeta` & direct `PartTuning` apply/restore |
| `Source/Patches/ArmorIconOffsetPatch.cs` | 210 | `ArmorIconOffsetPatch` | Offsets `ArmorCoverToDraw` icons using `notifyPosition` (caches `IsResolveDefault` per `DollBodyPartDef`, zero hot-path reflection) |

### 1.3 `Source/Rendering/` (14 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Rendering/DollPartReflection.cs` | 200 | `DollPartReflection` | Shared cached `DollBodyPartDef` reflection handles & arg helpers (`TexFieldOf`/`DefNameOf`/`PartDefOfArgs`/`DollOfArgs`/`LayerOfArg`) |
| `Source/Rendering/TextureEffects.cs` | 412 | `TextureEffects` | Unified texture cache & pixel ops (`CachedTex`, `GrayHairTex`, `TintedTexture`, `RotateTexture`, `AlphaBBox`, `CropToAlphaBBox`, `AddonMaskOf`, `AddonDirectionFallback`) + frame-boundary VRAM cap (`TrimCachesIfNeeded`) |
| `Source/Rendering/EyeDisplayRuntime.cs` | 111 | `EyeDisplayRuntime` | `DollScopeExtension.alwaysShowEyes` (`ShowEyesPostfix`) and `DollEye` missing-texture fallback |
| `Source/Rendering/HandOverrideRuntime.cs` | 303 | `HandOverrideRuntime` | `NhtHandPartOverride` hand/foot doll overrides (value-type `HandOvBackup` + direct `DollBodyPartDef` access) and `DrawDollPrefix`/`DrawDollPostfix` |
| `Source/Rendering/ColorVariantRuntime.cs` | 486 | `ColorVariantRuntime` | `ColorVariantDef` / `VariantOnlyExtension` matching, value-type `ColorVariantBackup` swaps & zero-reflection HAR tail mirroring via `HairFix.AddonVariantsOf` |
| `Source/Rendering/PartTintAndFollowRuntime.cs` | 1,198 | `PartTintAndFollowRuntime` | `HairTintDef`/`SkinTintDef` tinting, `AddonFollowDef` (Halo; `AlienComp.nodeProps` + HAR `<conditions>` filtered 3-tier dynamic matcher cached by `HaloMatchKey`/`PawnAddonStateSig`) live tracking & static desat swap |
| `Source/Rendering/HairFix.State.cs` | 305 | `HairFix` (`partial`) | Frame draw context (`CurPawn`/`CurWidget`/`CurRect`), value-type `PawnAddonStateSig`/`AddonSetCacheKey`, `RaceHairRefInfo`, `VanillaHairExtInfo`, shared read-only `EmptyAddonSet`, `HairTintOff*`, `WantGrayHair`, `ResetDiag` |
| `Source/Rendering/HairFix.HarAddons.cs` | 2,090 | `HairFix` (`partial`) | `HairFitDef` loading, frame-cached `UseFit`, dynamic recursive HAR `<conditions>` evaluation (skips transient `Posture`/`Apparel` while evaluating `Backstory`/`Gene`/`Hediff`/`Age`/`Style`/custom conditions), relative `drawSize`/`offsets.south` compensation for expansion hairs, dynamic `HairDef.modExtensions` (`hairOffset`/`drawSize`/`frontHairPath`/`backHairPath`) reader, `AlienComp.nodeProps` bridge, cached `ResolveAddonPath`/`AutoFixShift` & typed `DollBodyPartDef` head refs |
| `Source/Rendering/HairFix.HairDraw.cs` | 1,918 | `HairFix` (`partial`) | HAR/vanilla/mech hair rendering (with HAR relative `relScale`/`relOffFrac` & `HairDef.modExtensions` offset / explicit `frontHairPath`/`backHairPath` support), zero-alloc 5-field `LoadHairLayerDef`, cached `TopPartLookup` + O(1) `GetGrayTwin` in `RedrawAboveHair`/`DeferTopPart`, lazy-debug `DrawHairGear`, `ComputeFit`/`WantGrayNow`/`SkipPart` |
| `Source/Rendering/HairFix.Hooks.cs` | 546 | `HairFix` (`partial`) | Primary Harmony draw orchestration: `Prefix` (frame-boundary VRAM trim & stack guard)/`Postfix` (clears `curWidget` strong refs), `PartPrefix`/`PartPostfix`, `HeadOverlayPrefix` |
| `Source/Rendering/MissingPartRuntime.cs` | 434 | `MissingPartRuntime` | Missing-head silhouette cache (with `TrimCachesIfNeeded` VRAM cap), `SafePixels` `isReadable` fast path & unified `PartMissingMeta` cache |
| `Source/Rendering/BoneOrganRuntime.cs` | 569 | `BoneOrganRuntime` | Bone/organ reflection bridge, early view-mode filter, `vanillaBoneCache`/`vanillaOrganCache` & implanted bone/organ body-view drawing |
| `Source/Rendering/DecorPartRuntime.cs` | 440 | `DecorPartRuntime` | Decor sticker / virtual part registration recovery (`AddPartPrefix`), early `HumanlikeDoll.headPart` overwrite guard (`InstallHeadPartGuard`/`RepairHumanlikeHeadParts`), view isolation & custom tooltips (clears `hoverCtx` strong ref after Repaint) |
| `Source/Rendering/PartTuningAndAutoCorrect.cs` | 317 | `PartTuning`, `AutoCorrect` | Per-part tuning render cache (invalidated on `HairTuning.Version`, capped at 512 pawns, `_NHTCD_Gray` inherits base params) & one-shot Follow alignment |

### 1.4 `Source/Diagnostics/` (2 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Diagnostics/DbgFile.cs` | 166 | `Dolls.DbgFile` | Dedicated debug log file `Config/NHTCD_Debug.log` (8 MB rotation, 16 MB cap, buffered flush; zero cost when `DebugOn` is false) |
| `Source/Diagnostics/Diag.cs` | 203 | `NHTCD_Diag` | `[StaticConstructorOnStartup]` diagnostic dump (strictly gated by `Dolls.DebugOn`) |

### 1.5 `Source/RjwLayoutPatch/` (Standalone Built-in Patch → `NHT_RJW_LayoutPatch.dll`)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/RjwLayoutPatch/LayoutPatch.cs` | 730 | `NHTRJWLayoutPatch.LayoutPatch` | Standalone reflection-only patch (zero compile-time coupling): adapts `Nice Health Tab - RJW Genitalia` 1.2.0 panel/button/anus layout to non-native doll columns (e.g., LFS UI), hooks `DollWidget.Draw` to run `DollStateApplier.Prefix(Pawn)`, and adjusts chest/nipple layer order on `DollRenderer.DrawDoll` per `rjwHairOverChest` |
| `Source/RjwLayoutPatch/build.ps1` | 66 | — | Standalone dual-version build script (`-Target 1.6\|1.7\|all`, `-OutDir`) producing `1.6/1.7/Assemblies/NHT_RJW_LayoutPatch.dll` |

---

## 2. Complete Harmony Patch Inventory (4 Harmony Instances)

### 2.1 `ShaderLoadGuard` (1.7 Only, `atian.nht.customdolls.shaderguard`) & `HeadPartGuard` (1.6/1.7, `atian.nht.customdolls.headguard`)
- Installed in `CustomDollsMod` constructor:
  - `ShaderLoadGuard` (1.7 only) → Prefix on `Verse.ShaderTypeDef.get_Shader` during `LongEventHandler` load phase only; zero-cost `return true` after load.
  - `DecorPartRuntime.InstallHeadPartGuard` (1.6/1.7) → Prefix/Postfix on `NiceHealthTab.HumanlikeDoll.AddPart(DollBodyPart)` before upstream `Assets` static init, preventing parts whose `defName` contains `"Head"` (cheek scales, ears, halos, or `_NHTCD_Gray` twins) from overwriting a valid `headPart`.

### 2.2 `Bootstrap` (Primary Instance, `atian.nht.customdolls`, `[StaticConstructorOnStartup]`)

| Upstream Target Method | Patch Callback | Responsibility |
|---|---|---|
| `DollRenderContext.GetMainDoll(...)` | `Bootstrap.GetMainDollPostfix` | Selects custom race `HumanlikeDoll` via rules and `DollScopeExtension` |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(...)` | `Bootstrap.BodyAliasPrefix` | Maps `BodyAliasDef` auxiliary forms to main body type |
| `DollDrawer.GetXenotype(Pawn)` | `Bootstrap.GetXenotypePrefix` | Xenotype resolution compatibility |
| `BodyPartIndexesRemap.Solve(Pawn)` | `Bootstrap.SolvePostfix` | Remaps custom body parts beyond slot 63 |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | `Bootstrap.WindowWidthForPostfix` | Expands Health Tab width for custom-doll non-humanlikes/mechanoids |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | `Bootstrap.NonHumanlikeToHideDollTranspiler` | Permits non-humanlike units with custom dolls only |
| `UIRethemed.InspectorTabs.TabColumnDef.ShowsFor(Pawn)` (when LFS is active) | `Bootstrap.LfsTabColumnShowsForPostfix` | Permits `NiceHealthTab_Body` column in LFS Inspector Tabs for non-humanlikes/mechanoids with custom dolls (respects LFS `failed`/`TurnedOff`) |
| `DollPartRenderer/DollDrawer.IsApparelCoversPart` & `CalcArmorCover` | `Bootstrap.ApparelNullGuard*Prefix` | Null-guards `pawn.apparel == null` |
| `Doll.GetOutlineRect(Rect)` | `Bootstrap.GetOutlineRectPostfix` | Applies `DollOutlineExtension` offset & scale |
| `DollWidget.DrawMainDoll` | `HairFix.Prefix` / `HairFix.Postfix` | Frame setup, front/back hair & above-hair part redraws |
| All `DrawDoll` in NHT assembly | `HandOverrideRuntime.DrawDollPrefix` / `DrawDollPostfix` | Transient `bodyPartId` override/restore for hand/foot dolls |
| All `DrawPart` in NHT assembly | `HairFix.PartPrefix` / `HairFix.PartPostfix` | Orchestrates variants, hands, tint/halo, missing silhouettes, bones/organs, decor, eyes & hair insertion |
| All `get_ShowEyes` in NHT assembly | `EyeDisplayRuntime.ShowEyesPostfix` | Enforces `alwaysShowEyes` |
| All NHT methods containing `Draw` & `Hair` | `HairFix.HairDrawPrefix` | Suppresses vanilla white hair when enabled |
| `DollPartRenderer.DrawHeadOverlay` | `HairFix.HeadOverlayPrefix` | Prevents head overlay conflicts with missing-head silhouettes |
| `DollWidget.DrawTooltips`, `Doll.AddPart(DollBodyPart)` & `HumanlikeDoll.AddPart(DollBodyPart)` | `DecorPartRuntime.DrawTooltipsPrefix` / `AddPartPrefix` | Virtual-part tooltips & decor registration recovery (`DebugOn` adds `Bootstrap.Tooltip*Diag*`) |

### 2.3 `HitboxOffsetBootstrap` (`NHT_CustomDolls.HitboxOffset`, `[StaticConstructorOnStartup]`)
- `HitboxOffsetPatch.Prefix`/`Finalizer` (all `DollDrawer`/`DollPartRenderer.DrawPart` overloads, `HigherThanNormal`; guarantees stack pop & field restore even on exceptions so global `GenUI.ContractedBy` is never corrupted) + `HitboxOffsetPatch.ContractedPostfix` (`Verse.GenUI.ContractedBy`).
- `ArmorIconOffsetPatch.PrefixRenderer`/`PostfixRenderer` & `PrefixDrawer`/`PostfixDrawer` (auto-skipped if host reads `notifyPosition`).

### 2.4 `NHTRJWLayoutPatch.LayoutPatch` (Standalone `NHT_RJW_LayoutPatch.dll`, `atian.nht.rjw.layoutpatch`, `[StaticConstructorOnStartup]`)
- Installed only when `zoc2k.nicehealthtab.rjwgenitalia` is active and passes the 1.2.0 probe & numeric self-check:
  - `NHTRJWGenitalia.PanelRenderer` `PanelOf`/`ButtonOf` (Postfix) & `DrawAnusWindow`/`DrawPanel`/`DrawButton`/`AnusPlacement` (Prefix): dynamically maps panel/button/anus geometry when `rjwLayoutAdapt` is on (auto-enabled by `Bootstrap` when both LFS Inspector Tabs and NHT RJW Genitalia are active).
  - `NiceHealthTab.DollWidget.Draw` (Prefix `WidgetDrawPrefix`): invokes `DollStateApplier.Prefix(Pawn)` for custom-drawn columns like LFS that bypass `HealthCardUtility.DrawPawnHealthCard`.
  - `NiceHealthTab.DollRenderer.DrawDoll` (Prefix `DollDrawPrefix`): moves chest/nipple layers under hair (10/11) or restores addon layer order per `rjwHairOverChest`.

---

## 3. Hot-Path Caching & Performance Design

Health Tab hooks run at **60–144+ Hz** (Layout + Repaint per frame):
- **Zero hot-path reflection & zero `AllDefs` enumerators**: Hot rendering paths access typed `DollBodyPartDef`/`HumanlikeDoll` fields directly or via statically cached reflection handles, and all Def scans use indexed `DefDatabase<T>.AllDefsListForReading` loops.
- **Value-type composite keys & reusable buffers**: `TextureEffects` (`TintTexKey`/`RotTexKey`), `HairFix` (`PawnAddonStateSig`/`AddonSetCacheKey`/`AddonPathKey`), `PartTintAndFollowRuntime` (`TintPartKey`/`AddonFollowKey`/`HaloMatchKey`/`BaseAddonHintKey`), `Dolls` (`HandOverrideKey`/`RacePartKey`/`RaceBodyKey`), `Desat` (`DesatPartKey`), and backups (`ColorVariantBackup`/`HandOvBackup`) use `struct`s to avoid boxing and string allocations; shared read-only `EmptyAddonSet` and reusable `aboveQueue`/`singleRectBuf`.
- **Version-stamped invalidation & frame-boundary VRAM caps**: `HairTuning`, `Desat`, `PartTuning` (capped at 512 pawns), `Dolls.Pick`, and `HairFix.UseFit` invalidate cleanly by frame/version; `TextureEffects.TrimCachesIfNeeded()` and `MissingPartRuntime.TrimCachesIfNeeded()` safely `Destroy` excess runtime `Texture2D` entries only at `HairFix.Prefix` frame boundaries (`tintTexCache` 512, `grayHairCache`/`rotCache`/`addonCropCache`/`silOutlineCache` 256).
