# 01 — Custom Defs, DefModExtensions, XML Patch Contract & Localization

> Language: [简体中文](../zh/01-defs-and-xml-contract.md) | **English** · [Overview](README.md)

This document catalogs all **13 `public` custom `Def` types** and **9 `public` `DefModExtension` types** centralized in `Source/Defs/`, along with the `Defs/`, `Patches/nht-*.xml`, and `Languages/` contracts. For how the editor exports these patches, see [`Editor/docs/en/04-services-and-io.md`](../../../Editor/docs/en/04-services-and-io.md).

---

## 1. Custom `Def` Inventory (13 Public Types in `Source/Defs/`)

| Source File | Def Type | Key Fields | Purpose & Matching Semantics |
|---|---|---|---|
| `Source/Defs/DollDefs.cs` | `BodyAliasDef` | `race`, `fromBody`, `toBody` | Maps auxiliary body forms (e.g., `*_YR_Bote`) to the primary canvas body type in `DollManager<T>.GetDoll` prefix |
| `Source/Defs/DollDefs.cs` | `DollScaleDef` | `race`, `scale` | Canvas-wide scale factor used at runtime to scale external parts (e.g., RJW) around the body center |
| `Source/Defs/DollDefs.cs` | `NhtHandPartOverride` | `race`, `doll`, `part`, `imagePath`, `x/y/width/height`, `bodyPartId`, `isDecor`, `showTooltip`, `decorLabel/En`, `followDamage`, `followPartId`, `hideWhenTargetMissing`, `hideTargetPartId` | Overrides and decor stickers for `HandDoll` / `FeetDoll` detail dolls |
| `Source/Defs/DollDefs.cs` | `RaceAliasDef` | `from`, `to` | Aliases a source race (including non-humanlike/mechanoids) to a target race sharing canvases/textures |
| `Source/Defs/DollDefs.cs` | `RaceMarkerDef` | `race` | Lightweight marker injected **outside** conditional race guards so Settings lists all bundled race patches |
| `Source/Defs/VariantDefs.cs` | `ColorVariantDef` | `race`, `bodyType`, `hediff`, `xenotype`, `headType`, `races`, `genes`, `notGenes`, `priority`, `parts` (`List<ColorVariantPart>`) | Conditionally swaps part textures, coordinates/dimensions, or hides parts |
| `Source/Defs/HairAndTintDefs.cs` | `HairTintDef` | `race`, `doll`, `parts` | Marks parts that tint dynamically with pawn hair color (HAR `colorChannel=hair`) |
| `Source/Defs/HairAndTintDefs.cs` | `SkinTintDef` | `race`, `doll`, `parts` | Marks parts that tint with `pawn.story.SkinColor` (Biotech / VEF / HAR compatible) |
| `Source/Defs/HairAndTintDefs.cs` | `AddonFollowDef` | `race`, `doll`, `parts` (`List<AddonFollowPart>`) | Tracks parts following a pawn's live HAR `bodyAddon` texture, color, and rotation |
| `Source/Defs/HairAndTintDefs.cs` | `DesatPartsDef` | `race`, `doll`, `parts` (`List<DesatPartRef>`) | Registers per-part color/grayscale toggles exposed in Mod Settings (`defaultOff`) |
| `Source/Defs/HairAndTintDefs.cs` | `HairFitDef` | `race`, `scale`, `offsetX`, `offsetY`, `front`, `layer`, `showInXray`, `aboveParts`, `topParts` (`List<TopPartRef>`), `vanillaScale/OffsetX/OffsetY` | Configures HAR hair & vanilla hair scaling, offsets, Z-layer insertion, and parts rendered above hair |
| `Source/Defs/HairAndTintDefs.cs` | `HairColorModeDef` | `race`, `defaultColorOn`, `tintOff` | Controls default color-on state and untinted hair rendering (applied by `Dolls.ApplyHairColorModeDefaults`) |
| `Source/Defs/HairAndTintDefs.cs` | `HairLayerDef` | `race`, `doll`, `fixedForDoll`, `hairDef`, `addon`, `nativeFront`, `scale`, `offsetX`, `offsetY`, `front`, `back` | Per-`HairDef` or fixed-doll front/back hair layering (`nativeFront=true` leaves front to vanilla `HairDef`) |

---

## 2. Custom `DefModExtension` Inventory (9 Public Types)

Attached under `<modExtensions>` on `NiceHealthTab.HumanlikeDoll`, `DollBodyPart`, `DollOrgan`, or `DollBone`:

| Source File | Extension Type | Target Def | Fields & Responsibility |
|---|---|---|---|
| `Source/Defs/VariantDefs.cs` | `VariantOnlyExtension` | `DollBodyPart` / `DollOrgan` / `DollBone` | Variant-exclusive part drawn/hoverable only when `race`/`bodyType`/`hediff`/`xenotype`/`headType`/`races`/`genes`/`notGenes` match |
| `Source/Defs/DollModExtensions.cs` | `DollOutlineExtension` | `HumanlikeDoll` | Export-wide canvas offset & scale (`offsetX`, `offsetY`, `scale`, `scaleX`, `scaleY`), consumed by `Doll.GetOutlineRect` |
| `Source/Defs/DollModExtensions.cs` | `DollScopeExtension` | `HumanlikeDoll` | Declares applicable `bodyScopes` (`Male`/`Female`/`Fat`/`Hulk`/`Kid`), `isDefault`, and `alwaysShowEyes` |
| `Source/Defs/DollModExtensions.cs` | `HitboxOffsetExtension` | `DollBodyPartDef` | Hitbox offset (`x`, `y` as fractions of visual part dimensions), applied by `HitboxOffsetPatch` |
| `Source/Defs/DollModExtensions.cs` | `HitboxRectExtension` | `DollBodyPartDef` | Direct hitbox rectangle (`w`, `h`, `dx`, `dy` in 512-unit canvas space) avoiding host `hitboxScale` drift |
| `Source/Defs/DollModExtensions.cs` | `PartNameExtension` | `DollBodyPartDef` | Display name for Health Tab part-adjust dropdown (`key` prefers Keyed translation, falling back to `labelCn`/`labelEn`) |
| `Source/Defs/DollModExtensions.cs` | `PanelAdjustExtension` | `DollBodyPartDef` | When `enabled=true`, opts a base part (normally filtered by `IsBasePart`) into the in-game part adjuster |
| `Source/Defs/DollModExtensions.cs` | `DecorPartExtension` | `DollBodyPart` / `DollOrgan` / `DollBone` | Decor sticker / virtual part settings (`isDecor`, `showTooltip`, `decorLabel`, `decorLabelEn`, `followDamage`, `followPartId`) |
| `Source/Defs/DollModExtensions.cs` | `PartMissingExtension` | `DollBodyPartDef` | Missing-part behavior: `followHeadMissing` (`0` auto / `1` force / `-1` disable), `hideWhenTargetMissing`, `hideTargetPartId` |

---

## 3. `Patches/nht-*.xml` Contract

- This mod does not keep a root `Defs/` folder (fallback hair defaults `0.78 / 0 / -0.21 / layer=15` are built into `HairFix`); all custom race Defs are conditionally injected into global `Defs` via `Patches/nht-*.xml`:
- **`Patches/nht-*.xml` (race patches)**:
  1. **Unguarded race marker**: First injects `<NHT_CustomDolls.RaceMarkerDef>` so Settings knows every bundled race;
  2. **Targeted existence guard**: Wraps race payload in `<Operation Class="PatchOperationConditional">` with exact XPath:
     `Defs/ThingDef[defName='<Race>'] | Defs/AlienRace.ThingDef_AlienRace[defName='<Race>']` (never wildcard `//*`);
  3. **Conditional sequence payload**: Injects `NHT_CustomDolls.*Def`, `NiceHealthTab.HumanlikeDoll`, `DollBodyPart` (color + `_NHTCD_Gray`), `DollOrgan`, `DollBone`, and `<modExtensions>`; optional RJW ops carry `MayRequire="rim.job.world"`.
- **`Patches/SpecialHediffIgnore.xml` (hand-maintained non-`nht-*.xml` patch)**:
  - Skipped by editor re-injection and unused-patch cleanup, while still included in release mod packages.
  - Uses targeted `PatchOperationConditional` guards on `Defs/HediffDef[defName='...']` to inject upstream `NiceHealthTab.SpecialHediffDataDef` (`hediffsToIgnore`), suppressing doll part tint overlays caused by innate racial hediffs without hiding them from the Health Tab hediff list or affecting injury/implant coloring.

---

## 4. `Languages/` Bilingual Localization System

| File | Responsibility & Sync Contract |
|---|---|
| `Languages/ChineseSimplified/Keyed/NHTCD.xml`<br>`Languages/English/Keyed/NHTCD.xml` | `NHTCD_*` UI & settings strings; any C# key change **must be 100% mirrored in both XMLs** and XML-validated |
| `Languages/ChineseSimplified/Keyed/NHTCD_PartNames.xml`<br>`Languages/English/Keyed/NHTCD_PartNames.xml` | `NHTCD_Part_*` part display names referenced by `PartNameExtension.key` |
| `Source/Core/NhtL10n.cs` (75 lines) | Translates Chinese list-item labels inside `DesatPartsDef.parts` (unpatchable by `DefInjected`) to English via static dictionary `Map`, caching active language folder |
