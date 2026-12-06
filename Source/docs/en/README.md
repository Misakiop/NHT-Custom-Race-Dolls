# NHT_CustomDolls Mod-Side Architecture (English Overview)

> Language: [简体中文](../zh/README.md) | **English** · [Docs Hub](../README.md) · [AI Guidelines](../../../AGENTS.en.md)

This documentation provides fast, targeted navigation for the **in-game (mod-side)** C# runtime, XML Def/Patch contracts, and dual-version build pipeline — preventing blind sequential reads of the 12,044-line `Source/NHT_CustomDolls.cs` or scanning dozens of race patch files.

---

## 1. Mod Directory Topology

```text
NHT_CustomDollTest/
├── About/
│   └── About.xml                    # packageId=atian.nht.customdollsTest, dependencies & loadAfter
├── LoadFolders.xml                  # Dual-version routing: shared root /, version-specific 1.6/ or 1.7/
├── 1.6/Assemblies/
│   ├── NHT_CustomDolls.dll          # RimWorld 1.6 (Mono) build artifact (Source/build-1.6.ps1)
│   └── NHT_RJW_LayoutPatch.dll      # Optional RJW layout companion assembly
├── 1.7/Assemblies/
│   ├── NHT_CustomDolls.dll          # RimWorld 1.7 (Waylith) build artifact (Source/build.ps1)
│   └── NHT_RJW_LayoutPatch.dll      # Optional RJW layout companion assembly
├── Defs/
│   ├── HairFits.xml                 # Default HairFitDef (NHTCD_HairFit_Default)
│   └── Example_RaceDoll.xml         # Commented template for manually pasting custom doll Defs
├── Patches/
│   └── nht-*.xml (32 files)         # Editor-exported race patches (guarded by RaceDef existence)
├── Languages/
│   ├── ChineseSimplified/Keyed/     # NHTCD.xml (UI/settings) + NHTCD_PartNames.xml (part names)
│   └── English/Keyed/               # Strict 1:1 key mirror of ChineseSimplified
├── Textures/
│   └── Custom/                      # Editor-imported / cropped / grayscaled / rotation-baked part textures
├── Source/                          # C# source & build scripts (excluded from release ZIPs & game load)
│   ├── NHT_CustomDolls.cs           # 12,044 lines: all Defs/Extensions, runtimes, Harmony patches, adjust windows
│   ├── DollSettingsUI.cs            # 1,088 lines: Mod Settings UI renderer (cards & collapsible sections)
│   ├── ShaderLoadGuard.cs           # 106 lines: 1.7-only load-phase ShaderTypeDef.get_Shader guard
│   ├── Diag.cs                      # 203 lines: startup diagnostic dump (strictly gated by Dolls.DebugOn)
│   ├── NhtL10n.cs                   # 75 lines: runtime CN->EN lookup table for DesatPartsDef.parts labels
│   ├── build-1.6.ps1                # 1.6 Mono build script (/langversion:5 /define:NHT_16)
│   ├── build.ps1                    # 1.7 Waylith build script (/langversion:5)
│   └── docs/                        # This bilingual mod-side documentation (zh/ & en/)
└── Editor/                          # Local visual Anatomy Editor (see Editor/docs/README.md)
```

---

## 2. Dual-Version Loading (`LoadFolders.xml`)

RimWorld 1.6 runs on **Mono / .NET Framework 4.x** and cannot load an assembly whose metadata references `System.Private.CoreLib (v10)` (doing so throws `ReflectionTypeLoadException` and silently disables all custom Defs and Harmony patches). RimWorld 1.7 (Waylith) runs on **.NET 10**.

Therefore this mod keeps **shared root assets + version-isolated assemblies**:
- `<v1.6>` loads `/` and `1.6` (`1.6/Assemblies/*.dll`).
- `<v1.7>` loads `/` and `1.7` (`1.7/Assemblies/*.dll`).
- Dependencies & load order (`About/About.xml`): requires `brrainz.harmony` and `Andromeda.NiceHealthTab`; `loadAfter` includes both plus `erdelf.HumanoidAlienRaces`.

---

## 3. Boot & Render Lifecycle

```mermaid
flowchart TD
    A["Mod Ctor: CustomDollsMod()"] -->|"1.7 only (!NHT_16)"| B["ShaderLoadGuard.Install() blocks PostLoad race"]
    A --> C["GetSettings(CustomDollsSettings)"]
    D["XML Load + Patches/nht-*.xml"] --> E["DefDatabase loads 13 custom Defs + 9 Extensions"]
    E --> F["[StaticConstructorOnStartup] Bootstrap()"]
    E --> G["[StaticConstructorOnStartup] HitboxOffsetBootstrap()"]
    E --> H["[StaticConstructorOnStartup] NHTCD_Diag() (DebugOn only)"]
    F --> I["Install NHT doll-pick / alias / xeno / non-humanlike / hair+part draw / decor hooks"]
    G --> J["Install HitboxOffsetPatch and ArmorIconOffsetPatch"]
    I --> K["Health Tab OnGUI Hot Path (60-144+ Hz)"]
    J --> K
    K --> L["DrawMainDoll / DrawDoll / DrawPart: swaps, desat/tint, HAR hair layers, bone/organ/decor/missing, hitbox+armor offset"]
```

---

## 4. Task-Based Routing

| When modifying or investigating... | Read this doc first |
|---|---|
| Any custom `<NHT_CustomDolls.*>` Def or `DefModExtension` field, XML patch export contract, or bilingual localization | [01-defs-and-xml-contract.md](01-defs-and-xml-contract.md) |
| Doll selection, HAR hair layers/tinting, color variants/genes, grayscale/skin tint, missing-part silhouettes, bone/organ overlays, decor stickers, hitbox & armor icon offsets, `ShaderLoadGuard`, or diagnostics | [02-runtime-and-harmony.md](02-runtime-and-harmony.md) |
| `CustomDollsSettings` persistence, `DollSettingsUI` sections/widgets, `HairAdjustWindow`/`HairWarnWindow`, dual build scripts, or `/langversion:5` rules | [03-settings-ui-and-build.md](03-settings-ui-and-build.md) |
| How the Anatomy Editor generates XML patches and custom textures | [`Editor/docs/en/04-services-and-io.md`](../../../Editor/docs/en/04-services-and-io.md) |

---

## 5. Documentation Backfill Requirement

Whenever a mod-side change introduces any of the following, **you must update `Source/docs/zh/`, `Source/docs/en/`, and root `AGENTS.md` / `AGENTS.en.md` before handoff**:
1. New or renamed `.cs` files, top-level runtime classes, or Harmony patch entry points;
2. New or changed custom `Def`, `DefModExtension`, or `Patches/nht-*.xml` schema contracts;
3. New or changed `CustomDollsSettings` fields, `DollSettingsUI` sections, or `NHTCD_*` localization keys;
4. Changes to `LoadFolders.xml`, build scripts, or supported RimWorld versions.
