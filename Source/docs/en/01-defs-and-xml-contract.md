# 01 — Custom Defs, DefModExtensions, XML Patch Contract & Localization

> Language: [简体中文](../zh/01-defs-and-xml-contract.md) | **English** · [Overview](README.md)

This document catalogs all **13 custom `Def` types** and **9 custom `DefModExtension` types** under `namespace NHT_CustomDolls`, along with the `Defs/`, `Patches/nht-*.xml`, and `Languages/` contracts. For how the editor exports these patches, see [`Editor/docs/en/04-services-and-io.md`](../../../Editor/docs/en/04-services-and-io.md).

---

## 1. Custom `Def` Inventory (13 Types, All in `Source/NHT_CustomDolls.cs`)

| Def Type | Line | Key Fields | Purpose & Matching Semantics |
|---|---:|---|---|
| `BodyAliasDef` | L15 | `race`, `fromBody`, `toBody` | Maps auxiliary body forms (e.g., `*_YR_Bote`) to the canvas primary body type inside `DollManager<T>.GetDoll` prefix |
| `ColorVariantDef` | L23 | `race`, `bodyType`, `hediff`, `xenotype`, `headType`, `races`, `genes`, `notGenes`, `priority`, `parts` (`List<ColorVariantPart>`) | Conditionally swaps part textures, coordinates/dimensions, or hides parts (`ColorVariantPart`: `part`, `imagePath`, `grayPath`, `x/y/width/height`, `hide`) |
| `HairTintDef` | L63 | `race`, `doll`, `parts` | Marks parts that tint dynamically with the pawn's hair color (HAR `colorChannel=hair`) |
| `SkinTintDef` | L71 | `race`, `doll`, `parts` | Marks parts that tint with `pawn.story.SkinColor` (compatible with Biotech `skinColorOverride`, VEF fur-follows-skin, and HAR skin color) |
| `AddonFollowDef` | L86 | `race`, `doll`, `parts` (`List<AddonFollowPart>`) | Tracks parts that follow a pawn's live HAR `bodyAddon` texture, color, and rotation (`AddonFollowPart`: `part`, `addon`, `path`, `rot`) |
| `DesatPartsDef` | L8788 | `race`, `doll`, `parts` (`List<DesatPartRef>`) | Registers per-part color/grayscale toggles exposed in Mod Settings (`DesatPartRef`: `part`, `id`, `label`, `defaultOff`) |
| `HairFitDef` | L9846 | `race`, `scale`, `offsetX`, `offsetY`, `front`, `layer`, `showInXray`, `aboveParts`, `topParts` (`List<TopPartRef>`), `vanillaScale/OffsetX/OffsetY` | Configures HAR hair & non-HAR vanilla hair scaling, offsets, Z-layer insertion, and parts rendered above hair |
| `HairColorModeDef` | L9865 | `race`, `defaultColorOn`, `tintOff` | Sets whether a race defaults to color-on while keeping hair textures untinted (applied once at startup via `Dolls.ApplyHairColorModeDefaults`) |
| `HairLayerDef` | L9873 | `race`, `doll`, `fixedForDoll`, `hairDef`, `addon`, `nativeFront`, `scale`, `offsetX`, `offsetY`, `front`, `back` | Per-`HairDef` or fixed-doll front/back hair layering; when `nativeFront=true`, vanilla `HairDef` draws the front layer |
| `DollScaleDef` | L9890 | `race`, `scale` | Canvas-wide scale factor used at runtime to scale external parts (such as RJW parts not in exported `DollBodyPart`s) around the body center |
| `NhtHandPartOverride` | L11993 | `race`, `doll`, `part`, `imagePath`, `x/y/width/height`, `bodyPartId`, `isDecor`, `showTooltip`, `decorLabel/En`, `followDamage`, `followPartId`, `hideWhenTargetMissing`, `hideTargetPartId` | Overrides and decor sticker definitions for `HandDoll` / sub-detail dolls |
| `RaceAliasDef` | L12032 | `from`, `to` | Aliases a source race (including non-humanlike/mechanoid defs) to a target race so they share canvases and textures |
| `RaceMarkerDef` | L12040 | `race` | Lightweight marker injected **outside** conditional race guards so Mod Settings can list all built-in race patches even when a race mod is not active |

---

## 2. Custom `DefModExtension` Inventory (9 Types, All in `Source/NHT_CustomDolls.cs`)

Attached under `<modExtensions>` on `NiceHealthTab.HumanlikeDoll`, `DollBodyPart`, `DollOrgan`, or `DollBone`:

| Extension Type | Line | Target Def | Fields & Responsibility |
|---|---:|---|---|
| `VariantOnlyExtension` | L50 | `DollBodyPart` / `DollOrgan` / `DollBone` | Variant-exclusive part: drawn and hoverable only when the pawn satisfies `race`/`bodyType`/`hediff`/`xenotype`/`headType`/`races`/`genes`/`notGenes` |
| `DollOutlineExtension` | L9897 | `HumanlikeDoll` | Export-wide canvas offset & scale (`offsetX`, `offsetY`, `scale`, `scaleX`, `scaleY`), consumed by `Doll.GetOutlineRect` postfix |
| `DollScopeExtension` | L9907 | `HumanlikeDoll` | Declares applicable body scopes (`bodyScopes`: `Male`/`Female`/`Fat`/`Hulk`/`Kid`), `isDefault`, and `alwaysShowEyes` |
| `HitboxOffsetExtension` | L9932 | `DollBodyPartDef` | Hitbox offset (`x`, `y` as fractions of visual part width/height), applied by `HitboxOffsetPatch` |
| `HitboxRectExtension` | L9945 | `DollBodyPartDef` | Direct hitbox rectangle (`w`, `h`, `dx`, `dy` in 512-unit canvas coordinates) to avoid host `hitboxScale` drift across texture resolutions and UI scaling |
| `PartNameExtension` | L9954 | `DollBodyPartDef` | Display name for Health Tab part-adjust dropdown (`key` prefers Keyed translation, falling back to `labelCn`/`labelEn`) |
| `PanelAdjustExtension` | L9978 | `DollBodyPartDef` | When `enabled=true`, opts a base part (normally filtered by `IsBasePart`) into the in-game Health Tab part adjuster |
| `DecorPartExtension` | L9984 | `DollBodyPart` / `DollOrgan` / `DollBone` | Decor sticker / virtual part settings (`isDecor`, `showTooltip`, `decorLabel`, `decorLabelEn`, `followDamage`, `followPartId`) with isolated body/organ/bone views |
| `PartMissingExtension` | L10017 | `DollBodyPartDef` | Missing-part behavior: `followHeadMissing` (`0` auto / `1` force / `-1` disable), `hideWhenTargetMissing`, `hideTargetPartId` (`<0` auto) |

---

## 3. `Defs/` & `Patches/nht-*.xml` Contract

### 3.1 `Defs/` (2 Files)
- `Defs/HairFits.xml`: Defines wildcard fallback `NHTCD_HairFit_Default` (`race="*"`, `scale=0.78`, `offsetY=-0.21`, `layer=15`).
- `Defs/Example_RaceDoll.xml`: Commented manual-paste template.

### 3.2 `Patches/nht-*.xml` (32 Race Patch Files)
Exported by the editor using a consistent structure:
1. **Unguarded race marker**: First `<Operation Class="PatchOperationAdd"><xpath>Defs</xpath>` adds `<NHT_CustomDolls.RaceMarkerDef>` so the Settings UI always knows which races are bundled.
2. **Targeted existence guard**: Wraps race defs in `<Operation Class="PatchOperationConditional">` with an exact XPath:
   `Defs/ThingDef[defName='<Race>'] | Defs/AlienRace.ThingDef_AlienRace[defName='<Race>']`
   (**Never** replace with wildcard `//*` scans).
3. **Conditional sequence payload**: Injects `HairFitDef`, `HairLayerDef`, `HairColorModeDef`, `DollScaleDef`, `BodyAliasDef`, `RaceAliasDef`, `HairTintDef`, `SkinTintDef`, `AddonFollowDef`, `DesatPartsDef`, `ColorVariantDef`, `NhtHandPartOverride`, plus `NiceHealthTab.HumanlikeDoll`, `DollBodyPart` (color + `<base>_NHTCD_Gray` grayscale twins), `DollOrgan`, `DollBone`, and their `<modExtensions>`. Optional RJW layers carry `MayRequire="rim.job.world"`.

---

## 4. `Languages/` Bilingual Localization System

| File | Prefix & Purpose | Sync Contract |
|---|---|---|
| `Languages/ChineseSimplified/Keyed/NHTCD.xml`<br>`Languages/English/Keyed/NHTCD.xml` | `NHTCD_*`: Mod Settings labels, section subtitles, toggle cards, dialog strings & tooltips | Any add/rename/delete in `DollSettingsUI.cs` or `NHT_CustomDolls.cs` **must be 100% mirrored in both XMLs** and XML-validated |
| `Languages/ChineseSimplified/Keyed/NHTCD_PartNames.xml`<br>`Languages/English/Keyed/NHTCD_PartNames.xml` | `NHTCD_Part_*`: Keyed part display names referenced by `PartNameExtension.key` | Maintained together during editor export / translation updates |
| `Source/NhtL10n.cs` (75 lines) | Translates Chinese list-item labels inside `DesatPartsDef.parts` (which `DefInjected` cannot patch) to English via static dictionary `Map` (30 common entries), caching the active language folder to avoid per-frame checks | Add entries to `Map` when introducing new common Chinese part labels shown in the desat list |
