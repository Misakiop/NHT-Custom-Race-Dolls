# NHT_CustomDolls Mod-Side Architecture (English Overview)

> Language: [简体中文](../zh/README.md) | **English** · [Docs Hub](../README.md) · [AI Guidelines](../../../AGENTS.en.md)

This documentation provides fast, targeted navigation for the **in-game (mod-side)** C# runtime, XML Def/Patch contracts, and dual-version build pipeline. The main `Source/` tree is organized into **6 responsibility layers and 35 modular `.cs` files** (sharing `namespace NHT_CustomDolls` and compiling into `NHT_CustomDolls.dll`), alongside the standalone built-in patch **`Source/RjwLayoutPatch/`** (1 `.cs` file compiling separately into `NHT_RJW_LayoutPatch.dll`).

---

## 1. Mod & 6-Layer `Source/` Directory Topology

```text
NHT_CustomDollTest/
├── About/About.xml                  # packageId=atian.nht.customdollsTest, dependencies & loadAfter
├── LoadFolders.xml                  # Dual-version routing: shared root /, version-specific 1.6/ or 1.7/
├── 1.6/Assemblies/                  # RimWorld 1.6 (Mono): NHT_CustomDolls.dll + NHT_RJW_LayoutPatch.dll
├── 1.7/Assemblies/                  # RimWorld 1.7 (Waylith): NHT_CustomDolls.dll + NHT_RJW_LayoutPatch.dll
├── Defs/                            # HairFits.xml + Example_RaceDoll.xml
├── Patches/                         # nht-*.xml (32 editor-exported conditional race patches)
├── Languages/                       # ChineseSimplified / English (NHTCD.xml + NHTCD_PartNames.xml)
├── Textures/Custom/                 # Editor-imported / cropped / grayscaled / rotation-baked part textures
├── Source/                          # C# source & build scripts (excluded from release ZIPs & game load)
│   ├── Core/ (6 files)              # CustomDollsMod, CustomDollsSettings, DollsRegistry, HairTuning, DesatCache, NhtL10n
│   ├── Defs/ (4 files)              # DollDefs, VariantDefs, HairAndTintDefs, DollModExtensions (13 Defs + 9 Extensions)
│   ├── Patches/ (5 files)           # Bootstrap, BodyPartRemapPatch, ShaderLoadGuard (1.7 only), HitboxOffsetPatch, ArmorIconOffsetPatch
│   ├── Rendering/ (14 files)        # HairFix (4 partials) + DollPartReflection, TextureEffects, EyeDisplayRuntime, HandOverrideRuntime,
│   │                                # ColorVariantRuntime, PartTintAndFollowRuntime, MissingPartRuntime, BoneOrganRuntime,
│   │                                # DecorPartRuntime, PartTuningAndAutoCorrect
│   ├── UI/ (4 files)                # DollSettingsUI, NhtUi, HairAdjustWindow, HairWarnWindow
│   ├── Diagnostics/ (2 files)       # DbgFile (Dolls.DbgFile), Diag (NHTCD_Diag)
│   ├── RjwLayoutPatch/ (standalone) # LayoutPatch.cs + build.ps1 → 1.6/1.7 NHT_RJW_LayoutPatch.dll (excluded from main build)
│   ├── docs/                        # This bilingual mod-side documentation (zh/ & en/)
│   ├── build-1.6.ps1                # 1.6 Mono recursive build script (/langversion:5 /define:NHT_16, excludes ShaderLoadGuard & RjwLayoutPatch)
│   └── build.ps1                    # 1.7 Waylith recursive build script (/langversion:5, excludes RjwLayoutPatch)
└── Editor/                          # Local visual Anatomy Editor (see Editor/docs/README.md)
```

---

## 2. Dual-Version Loading (`LoadFolders.xml`)

RimWorld 1.6 runs on **Mono / .NET Framework 4.x** and cannot load an assembly referencing `System.Private.CoreLib (v10)` (doing so throws `ReflectionTypeLoadException` and silently disables all custom Defs and Harmony patches). RimWorld 1.7 (Waylith) runs on **.NET 10**.

Therefore this mod keeps **shared root assets + version-isolated assemblies**:
- `<v1.6>` loads `/` and `1.6` (`1.6/Assemblies/*.dll`).
- `<v1.7>` loads `/` and `1.7` (`1.7/Assemblies/*.dll`).
- Dependencies & load order (`About/About.xml`): requires `brrainz.harmony` and `Andromeda.NiceHealthTab`; `loadAfter` includes both plus `erdelf.HumanoidAlienRaces`.

---

## 3. Boot & Render Lifecycle

```mermaid
flowchart TD
    A["Core/CustomDollsMod()"] -->|"1.7 only (!NHT_16)"| B["Patches/ShaderLoadGuard.Install()"]
    A --> C["GetSettings(CustomDollsSettings)"]
    D["XML Load + Patches/nht-*.xml"] --> E["DefDatabase loads Source/Defs/* (13 Defs + 9 Extensions)"]
    E --> F["Patches/Bootstrap (Primary Harmony)"]
    E --> G["Patches/HitboxOffsetBootstrap (Hitbox + ArmorIcon)"]
    E --> H["Diagnostics/NHTCD_Diag (DebugOn only)"]
    F --> I["Install doll-pick / alias / remap / non-humanlike / HairFix / HandOverride / EyeDisplay / DecorPart"]
    G --> J["Install HitboxOffsetPatch and ArmorIconOffsetPatch"]
    I --> K["Health Tab OnGUI Hot Path (60-144+ Hz)"]
    J --> K
    K --> L["Rendering/HairFix.Hooks orchestrates ColorVariant / HandOverride / PartTintAndFollow / MissingPart / BoneOrgan / DecorPart / EyeDisplay"]
```

---

## 4. Task-Based Routing

| When modifying or investigating... | Read this doc first |
|---|---|
| Any custom `<NHT_CustomDolls.*>` Def or `DefModExtension` field, XML patch contract, or bilingual localization | [01-defs-and-xml-contract.md](01-defs-and-xml-contract.md) |
| Doll selection, body part remap, HAR/vanilla hair, color variants, hair/skin tinting, addon follow, eyes/hands/missing/bones/organs/decor/hitbox/armor patches, texture caches, or diagnostics | [02-runtime-and-harmony.md](02-runtime-and-harmony.md) |
| `CustomDollsSettings`, `DollSettingsUI`, `HairAdjustWindow`/`HairWarnWindow`, dual recursive build scripts, or `/langversion:5` rules | [03-settings-ui-and-build.md](03-settings-ui-and-build.md) |
| How the Anatomy Editor generates XML patches and custom textures | [`Editor/docs/en/04-services-and-io.md`](../../../Editor/docs/en/04-services-and-io.md) |

---

## 5. Documentation Backfill Requirement

Whenever a mod-side change introduces or alters any of the following, **you must update `Source/docs/zh/`, `Source/docs/en/`, root `AGENTS.md` / `AGENTS.en.md`, and `Editor/ui/file-notes.html` before handoff**:
1. New, moved, or renamed `Source/` subdirectories, `.cs` modules, top-level runtime classes, or Harmony patch entry points;
2. New or changed custom `Def`, `DefModExtension`, or `Patches/nht-*.xml` schema contracts;
3. New or changed `CustomDollsSettings` fields, `DollSettingsUI` sections, or `NHTCD_*` localization keys;
4. Changes to `LoadFolders.xml`, build scripts, or supported RimWorld versions.
