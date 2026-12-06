# 02 — Runtime Subsystems & Harmony Patch Inventory

> Language: [简体中文](../zh/02-runtime-and-harmony.md) | **English** · [Overview](README.md)

This document provides an exact line-number map of `Source/NHT_CustomDolls.cs` (12,044 lines), `Source/ShaderLoadGuard.cs` (106 lines), and `Source/Diag.cs` (203 lines), along with every Harmony hook installed by the mod. **Consult this map and read only the target line range — never read the entire 12,044-line file end-to-end.**

---

## 1. `Source/NHT_CustomDolls.cs` Line-Range Map

| Line Range | Key Types | Responsibility Summary |
|---:|---|---|
| L15–L91 | `BodyAliasDef`, `ColorVariantDef`, `VariantOnlyExtension`, `HairTintDef`, `SkinTintDef`, `AddonFollowDef` | Top-of-file custom Defs & condition extensions (see `01-defs-and-xml-contract.md`) |
| L94–L372 | `CustomDollsSettings` | All persisted `ModSettings` fields, `ExposeData()`, and settings helpers |
| L373–L398 | `CustomDollsMod` | `Verse.Mod` entry point; invokes `ShaderLoadGuard.Install()` under `#if !NHT_16` in constructor; delegates `DoSettingsWindowContents` to `DollSettingsUI.Draw` |
| L399–L570 | `Desat` | Runtime grayscale texture conversion and per-`Texture2D` cache (zero per-frame `GetPixels`) |
| L571–L884 | `HairTuning` | In-game user hair/part tuning storage (`key|scale|ox|oy`) with monotonic `Version` counter for cache invalidation |
| L885–L1738 | `Dolls`, `DbgFile` | Race-indexed `HumanlikeDoll` registry, rule evaluation, `ApplyHairColorModeDefaults`, `DebugOn` guard, and throttled file logger (`Config/NHTCD_Debug.log`) |
| L1739–L3032 | `Bootstrap` | `[StaticConstructorOnStartup]` primary Harmony installer, startup build banner, doll selection, body aliases, xenotype/remap/non-humanlike allowance, apparel null guards, outline scaling |
| L3033–L8769 | `Bootstrap.HairFix` | Core rendering pipeline: HAR hair parsing & caches (`AddonMeta`, `AddonSet`, `TintTexKey`, `RotTexKey`, `AlphaBoxEntry`, `HaloMatchKey`, `HaloMatchCache`, `TintPartKey`), layered front/back hair insertion, `ColorVariantDef` swaps, hair/skin tinting, rotated texture cache, `alwaysShowEyes`, `HandOvBackup`, and vanilla hair suppression |
| L8770–L8796 | `DesatPartRef`, `TopPartRef`, `DesatPartsDef` | Per-part desat toggle & hair-top-part data structures |
| L8798–L8885 | `NhtUi` | Lightweight IMGUI helper widgets (cached rounded `Texture2D`, `Header`/`Section`/`Toggle`/`Value`) |
| L8887–L9845 | `HairAdjustWindow`, `HairWarnWindow` | In-game real-time hair & single-part adjustment window (decoupled `canvasUnits` vs `isHar`, per-pawn/per-race save, `AutoCorrect` trigger) and missing-texture warning popup |
| L9846–L10025 | `HairFitDef`, `HairColorModeDef`, `HairLayerDef`, `DollScaleDef` & 8 `DefModExtension`s | Bottom custom Defs & extension definitions |
| L10027–L10392 | `MissingPartRuntime` | White silhouette outline texture cache (`silOutlineCache`) for missing head and `PartMissingExtension` hide logic |
| L10394–L10932 | `BoneOrganRuntime` | Cached reflection bridge to `NiceHediffTabSettings`, `DollPartRenderer.GetCommonTooltip`, and `DollOperations.OpenFloatMenuForPart`; renders vanilla/custom implanted bones & organs on body view |
| L10934–L11220 | `DecorPartRuntime` | Decor sticker / virtual part runtime: registration recovery (`AddPartPrefix`/`RegisterMissingDecorParts`), body/organ/bone view isolation, hover tracking, and custom tooltip override |
| L11222–L11476 | `PartDrawState`, `HitboxOffsetContext`, `HitboxOffsetPatch` | Hitbox override (`HitboxRectExtension` / `HitboxOffsetExtension`) + transient `PartTuning` apply/restore across all `DrawPart` overloads and `GenUI.ContractedBy` |
| L11479–L11780 | `PartTuning`, `AutoCorrect` | Per-part tuning render cache (invalidated on `HairTuning.Version`, `_NHTCD_Gray` inherits base part params) and one-shot Follow-part alignment correction |
| L11781–L11968 | `ArmorIconOffsetPatch` | Shifts `ArmorCoverToDraw` icons using `notifyPosition` (auto-skips if upstream NHT natively reads `notifyPosition`) |
| L11970–L12044 | `HitboxOffsetBootstrap`, `NhtHandPartOverride`, `RaceAliasDef`, `RaceMarkerDef` | Second `[StaticConstructorOnStartup]` installer and trailing 3 custom Defs |

---

## 2. Complete Harmony Patch Inventory

The mod initializes **3 distinct Harmony instances**:

### 2.1 `ShaderLoadGuard` (1.7 Only, `atian.nht.customdolls.shaderguard`)
- **Install Timing**: Inside `CustomDollsMod` constructor (must execute before `ThingDef.PostLoad`; `[StaticConstructorOnStartup]` runs too late).
- **Target**: `Verse.ShaderTypeDef.get_Shader` (Prefix).
- **Behavior**: Only while `LongEventHandler` is in the load window, runs vanilla-equivalent `ShaderDatabase.LoadShader` and caches `shaderInt`, preventing upstream NHT from prematurely firing its `Assets` static constructor during `PostLoad` before mod textures are mounted. Zero-cost `return true` after load finishes.
- **1.6 Exclusion**: `Source/build-1.6.ps1` excludes `ShaderLoadGuard.cs` and defines `NHT_16`.

### 2.2 `Bootstrap` (Primary Instance, `Dolls.Prefix`, `[StaticConstructorOnStartup]`)

| Upstream Target Method | Patch Kind | Responsibility |
|---|---|---|
| `DollRenderContext.GetMainDoll(Pawn, string, string, string)` | Postfix | Selects custom race `HumanlikeDoll` using rules and `DollScopeExtension` body scopes |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(string, string, string)` | Prefix | Resolves `BodyAliasDef` auxiliary body types back to the main body type |
| `DollDrawer.GetXenotype(Pawn)` | Prefix | Xenotype resolution compatibility for custom dolls |
| `BodyPartIndexesRemap.Solve(Pawn)` | Postfix | Completes index remapping for custom parts beyond slot 63 (wings, tails, horns, etc.) |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | Postfix | Expands Health Tab width for non-humanlike/mechanoid pawns that have a custom doll |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | Transpiler | Allows non-humanlike units with a registered custom doll (or `RaceAliasDef`) without affecting vanilla animals or unconfigured mechanoids |
| `DollPartRenderer.IsApparelCoversPart` / `DollDrawer.IsApparelCoversPart` / `DollDrawer.CalcArmorCover` | Prefix | Null-guards `pawn.apparel == null` for mechanoids/non-humanlikes |
| `Doll.GetOutlineRect(Rect)` | Postfix | Applies `DollOutlineExtension` canvas offset & scale |
| `DollWidget.DrawMainDoll` | Prefix + Postfix | Sets up and tears down `HairFix` main draw context |
| All `DrawDoll` & `DrawPart` methods in NHT assembly | Prefix + Postfix | `HairFix` texture swaps, color variants, desat/tinting, HAR hair layering, bone/organ/missing-part handling |
| All `get_ShowEyes` getters in NHT assembly | Postfix | Enforces `DollScopeExtension.alwaysShowEyes` |
| All NHT methods containing both `Draw` and `Hair` | Prefix | Suppresses vanilla white hair drawing when enabled to avoid overlapping HAR hair |
| `DollPartRenderer.DrawHeadOverlay` | Prefix | Prevents vanilla head overlay conflicts with missing-head silhouettes |
| `DollWidget.DrawTooltips` | Prefix (always) + Postfix (`DebugOn` only) | `DecorPartRuntime` virtual-part tooltips; when `DebugOn`, also hooks `TooltipHandler.DoTooltipGUI` for hover diagnostics |
| `Doll.AddPart(DollBodyPartDef)` | Prefix | `DecorPartRuntime.AddPartPrefix` normalizes decor `bodyPartId` and recovers missing registrations |

### 2.3 `HitboxOffsetBootstrap` (`NHT_CustomDolls.HitboxOffset`, `[StaticConstructorOnStartup]`)

| Upstream Target Method | Patch Kind | Responsibility |
|---|---|---|
| `DollDrawer.DrawPart` & `DollPartRenderer.DrawPart` (all overloads, `HigherThanNormal`) | Prefix + Postfix | `HitboxOffsetPatch`: captures `HitboxOffsetContext`, transiently applies `PartTuning` position/scale, and restores in Postfix |
| `Verse.GenUI.ContractedBy(Rect, float, float)` | Postfix | Applies `HitboxRectExtension` or `HitboxOffsetExtension` while `HitboxOffsetContext` is active |
| `DollPartRenderer.DrawPart` & `DollDrawer.DrawPart` | Prefix + Postfix | `ArmorIconOffsetPatch`: offsets newly appended `ArmorCoverToDraw` entries by `notifyPosition` (auto-skipped if host natively reads `notifyPosition`) |

---

## 3. Hot-Path Caching & Performance Design

Health Tab draw hooks fire at **60–144+ Hz** (Layout + Repaint per frame):
- **Zero hot-path reflection**: `ShaderLoadGuard`, `BoneOrganRuntime`, `DecorPartRuntime`, `PartTuning`, `AutoCorrect`, `HitboxOffsetPatch`, and `NHTCD_Diag` cache all `FieldInfo`/`MethodInfo`/`PropertyInfo` handles in static fields or `Dictionary<Type, ...>` maps.
- **Value-type composite keys**: `HairFix` uses `IEquatable<T>` structs (`TintTexKey`, `RotTexKey`, `HaloMatchKey`, `TintPartKey`) to avoid boxing and string allocations.
- **Version-stamped invalidation**: `PartTuning` tracks `HairTuning.Version` and clears its nested dictionary only when a slider changes.
- **Zero-cost diagnostics when disabled**: Both `Source/Diag.cs` (`NHTCD_Diag`) and `DbgFile` bail out immediately when `!Dolls.DebugOn`.
