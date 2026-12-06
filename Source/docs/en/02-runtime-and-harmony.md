# 02 — Runtime Subsystems & Harmony Patch Inventory

> Language: [简体中文](../zh/02-runtime-and-harmony.md) | **English** · [Overview](README.md)

This document indexes every non-UI runtime module (`Source/Core/`, `Source/Patches/`, `Source/Rendering/`, `Source/Diagnostics/`) and all 3 Harmony patch installers. Jump straight to the exact file instead of scanning `Source/`.

---

## 1. Core, Patches, Rendering & Diagnostics Module Index

### 1.1 `Source/Core/` (6 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Core/CustomDollsMod.cs` | 38 | `CustomDollsMod` | `Verse.Mod` entry point; installs `ShaderLoadGuard` under `#if !NHT_16` in constructor; delegates `DollSettingsUI.Draw` |
| `Source/Core/CustomDollsSettings.cs` | 293 | `CustomDollsSettings` | All persisted `ModSettings` fields and `ExposeData()` |
| `Source/Core/DollsRegistry.cs` | 712 | `Dolls` (`partial`) | Race-indexed `HumanlikeDoll` registry, doll selection rules, `ApplyHairColorModeDefaults`, `RaceAliasDef` resolution, `LogDebug`/`LogDebugFile` |
| `Source/Core/HairTuning.cs` | 326 | `HairTuning` | In-game hair/part tuning persistence (`key|scale|ox|oy`) with monotonic `Version` counter |
| `Source/Core/DesatCache.cs` | 184 | `Desat` | Runtime texture grayscaling and per-part desat state checks |
| `Source/Core/NhtL10n.cs` | 75 | `NhtL10n` | CN→EN lookup dictionary for `DesatPartsDef.parts` list labels |

### 1.2 `Source/Patches/` (5 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Patches/Bootstrap.cs` | 675 | `Bootstrap` (`partial`, `[StaticConstructorOnStartup]`) | Primary Harmony installer, startup banner, doll/alias/xeno/non-humanlike/apparel-null/outline/tooltip patches & settings reset helpers |
| `Source/Patches/BodyPartRemapPatch.cs` | 636 | `Bootstrap` (`partial`) | `SolvePostfix`, `BuildRemap`, `BuildEditorExactRemap`, `NHT_SLOT_*` slot table & `PartKey` |
| `Source/Patches/ShaderLoadGuard.cs` | 106 | `ShaderLoadGuard` | **1.7 only**: guards `ShaderTypeDef.get_Shader` during `LongEventHandler` load window to prevent upstream NHT `Assets` premature init |
| `Source/Patches/HitboxOffsetPatch.cs` | 287 | `HitboxOffsetBootstrap`, `HitboxOffsetPatch`, `HitboxOffsetContext`, `PartDrawState` | Second `[StaticConstructorOnStartup]`; applies `HitboxRectExtension`/`HitboxOffsetExtension` and transient `PartTuning` overrides |
| `Source/Patches/ArmorIconOffsetPatch.cs` | 211 | `ArmorIconOffsetPatch` | Offsets `ArmorCoverToDraw` icons using `notifyPosition` (auto-skips if host natively reads `notifyPosition`) |

### 1.3 `Source/Rendering/` (14 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Rendering/DollPartReflection.cs` | 201 | `DollPartReflection` | Shared cached `DollBodyPartDef` reflection handles & arg helpers (`TexFieldOf`/`DefNameOf`/`PartDefOfArgs`/`DollOfArgs`/`LayerOfArg`) |
| `Source/Rendering/TextureEffects.cs` | 392 | `TextureEffects` | Unified texture cache & pixel ops (`CachedTex`, `GrayHairTex`, `TintedTexture`, `RotateTexture`, `AlphaBBox`, `CropToAlphaBBox`, `AddonMaskOf`, `AddonDirectionFallback`) |
| `Source/Rendering/EyeDisplayRuntime.cs` | 112 | `EyeDisplayRuntime` | `DollScopeExtension.alwaysShowEyes` (`ShowEyesPostfix`) and `DollEye` missing-texture fallback |
| `Source/Rendering/HandOverrideRuntime.cs` | 250 | `HandOverrideRuntime` | `NhtHandPartOverride` hand/foot doll overrides and `DrawDollPrefix`/`DrawDollPostfix` hooks |
| `Source/Rendering/ColorVariantRuntime.cs` | 444 | `ColorVariantRuntime` | `ColorVariantDef` / `VariantOnlyExtension` condition matching, texture/rect swaps & HAR tail mirroring |
| `Source/Rendering/PartTintAndFollowRuntime.cs` | 816 | `PartTintAndFollowRuntime` | `HairTintDef`/`SkinTintDef` tinting, `AddonFollowDef` (Halo) live tracking & static desat swap |
| `Source/Rendering/HairFix.State.cs` | 158 | `HairFix` (`partial`) | Frame draw context (`CurPawn`/`CurWidget`/`CurRect`), `AddonSet`/`AddonMeta`, `HairTintOff*`, `WantGrayHair`, `ResetDiag` |
| `Source/Rendering/HairFix.HarAddons.cs` | 1,119 | `HairFix` (`partial`) | `HairFitDef` loading, HAR `AlienSettings`/`InitAddons`/`FindAlienComp`/`AddonVariantsOf`, auto-shift & reference head |
| `Source/Rendering/HairFix.HairDraw.cs` | 1,822 | `HairFix` (`partial`) | HAR/vanilla/mech hair rendering, `HairLayerDef`, `HairDrawPrefix`, `RedrawAboveHair`, `DrawHairGear`, `ComputeFit`/`WantGrayNow`/`SkipPart` |
| `Source/Rendering/HairFix.Hooks.cs` | 539 | `HairFix` (`partial`) | Primary Harmony draw orchestration: `Prefix`/`Postfix`, `PartPrefix`/`PartPostfix`, `HeadOverlayPrefix`, missing-head silhouettes & custom part dispatch |
| `Source/Rendering/MissingPartRuntime.cs` | 380 | `MissingPartRuntime` | White silhouette outline texture cache (`silOutlineCache`) & `PartMissingExtension` hide logic |
| `Source/Rendering/BoneOrganRuntime.cs` | 553 | `BoneOrganRuntime` | Bone/organ reflection bridge & rendering of vanilla/custom implanted bones and organs on body view |
| `Source/Rendering/DecorPartRuntime.cs` | 301 | `DecorPartRuntime` | Decor sticker / virtual part registration recovery (`AddPartPrefix`), view isolation & custom tooltips (`DrawTooltipsPrefix`) |
| `Source/Rendering/PartTuningAndAutoCorrect.cs` | 308 | `PartTuning`, `AutoCorrect` | Per-part tuning render cache (invalidated on `HairTuning.Version`, `_NHTCD_Gray` inherits base params) & one-shot Follow alignment |

### 1.4 `Source/Diagnostics/` (2 Files)
| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/Diagnostics/DbgFile.cs` | 166 | `Dolls.DbgFile` | Dedicated debug log file `Config/NHTCD_Debug.log` (8 MB rotation, 16 MB cap, buffered flush; zero cost when `DebugOn` is false) |
| `Source/Diagnostics/Diag.cs` | 203 | `NHTCD_Diag` | `[StaticConstructorOnStartup]` diagnostic dump (strictly gated by `Dolls.DebugOn`) |

---

## 2. Complete Harmony Patch Inventory (3 Harmony Instances)

### 2.1 `ShaderLoadGuard` (1.7 Only, `atian.nht.customdolls.shaderguard`)
- Installed in `CustomDollsMod` constructor → Prefix on `Verse.ShaderTypeDef.get_Shader` during `LongEventHandler` load phase only; zero-cost `return true` after load.

### 2.2 `Bootstrap` (Primary Instance, `atian.nht.customdolls`, `[StaticConstructorOnStartup]`)

| Upstream Target Method | Patch Callback | Responsibility |
|---|---|---|
| `DollRenderContext.GetMainDoll(...)` | `Bootstrap.GetMainDollPostfix` | Selects custom race `HumanlikeDoll` via rules and `DollScopeExtension` |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(...)` | `Bootstrap.BodyAliasPrefix` | Maps `BodyAliasDef` auxiliary forms to main body type |
| `DollDrawer.GetXenotype(Pawn)` | `Bootstrap.GetXenotypePrefix` | Xenotype resolution compatibility |
| `BodyPartIndexesRemap.Solve(Pawn)` | `Bootstrap.SolvePostfix` | Remaps custom body parts beyond slot 63 |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | `Bootstrap.WindowWidthForPostfix` | Expands Health Tab width for custom-doll non-humanlikes/mechanoids |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | `Bootstrap.NonHumanlikeToHideDollTranspiler` | Permits non-humanlike units with custom dolls only |
| `DollPartRenderer/DollDrawer.IsApparelCoversPart` & `CalcArmorCover` | `Bootstrap.ApparelNullGuard*Prefix` | Null-guards `pawn.apparel == null` |
| `Doll.GetOutlineRect(Rect)` | `Bootstrap.GetOutlineRectPostfix` | Applies `DollOutlineExtension` offset & scale |
| `DollWidget.DrawMainDoll` | `HairFix.Prefix` / `HairFix.Postfix` | Frame setup, front/back hair & above-hair part redraws |
| All `DrawDoll` in NHT assembly | `HandOverrideRuntime.DrawDollPrefix` / `DrawDollPostfix` | Transient `bodyPartId` override/restore for hand/foot dolls |
| All `DrawPart` in NHT assembly | `HairFix.PartPrefix` / `HairFix.PartPostfix` | Orchestrates variants, hands, tint/halo, missing silhouettes, bones/organs, decor, eyes & hair insertion |
| All `get_ShowEyes` in NHT assembly | `EyeDisplayRuntime.ShowEyesPostfix` | Enforces `alwaysShowEyes` |
| All NHT methods containing `Draw` & `Hair` | `HairFix.HairDrawPrefix` | Suppresses vanilla white hair when enabled |
| `DollPartRenderer.DrawHeadOverlay` | `HairFix.HeadOverlayPrefix` | Prevents head overlay conflicts with missing-head silhouettes |
| `DollWidget.DrawTooltips` & `Doll.AddPart` | `DecorPartRuntime.DrawTooltipsPrefix` / `AddPartPrefix` | Virtual-part tooltips & decor registration recovery (`DebugOn` adds `Bootstrap.Tooltip*Diag*`) |

### 2.3 `HitboxOffsetBootstrap` (`NHT_CustomDolls.HitboxOffset`, `[StaticConstructorOnStartup]`)
- `HitboxOffsetPatch.Prefix`/`Postfix` (all `DollDrawer`/`DollPartRenderer.DrawPart` overloads, `HigherThanNormal`) + `HitboxOffsetPatch.ContractedPostfix` (`Verse.GenUI.ContractedBy`).
- `ArmorIconOffsetPatch.PrefixRenderer`/`PostfixRenderer` & `PrefixDrawer`/`PostfixDrawer` (auto-skipped if host reads `notifyPosition`).

---

## 3. Hot-Path Caching & Performance Design

Health Tab hooks run at **60–144+ Hz** (Layout + Repaint per frame):
- **Zero hot-path reflection**: `DollPartReflection`, `ShaderLoadGuard`, `BoneOrganRuntime`, `DecorPartRuntime`, `PartTuning`, `AutoCorrect`, `HitboxOffsetPatch`, and `NHTCD_Diag` cache all reflection handles statically.
- **Value-type composite keys**: `TextureEffects` (`TintTexKey`/`RotTexKey`) and `PartTintAndFollowRuntime` (`TintPartKey`/`HaloMatchKey`) use `IEquatable<T>` structs to avoid boxing and string allocations.
- **Version-stamped invalidation**: `PartTuning` tracks `HairTuning.Version`; `DbgFile` and `NHTCD_Diag` short-circuit immediately when `!Dolls.DebugOn`.
