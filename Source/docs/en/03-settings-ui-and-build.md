# 03 — Settings UI, In-Game Adjusters & Dual-Version Build

> Language: [简体中文](../zh/03-settings-ui-and-build.md) | **English** · [Overview](README.md)

This document covers `CustomDollsSettings`, `Source/DollSettingsUI.cs`, the in-game adjuster windows (`HairAdjustWindow` / `HairWarnWindow`), and the dual-version RimWorld 1.6 / 1.7 build pipeline.

---

## 1. `CustomDollsSettings` & `Source/DollSettingsUI.cs`

### 1.1 Entry & UI Primitives
- Entry: `CustomDollsMod.DoSettingsWindowContents` (`NHT_CustomDolls.cs` ~L373) delegates to `DollSettingsUI.Draw(Rect inRect)` (`DollSettingsUI.cs` L542).
- Card-based UI helpers (t95 layout):
  - `ToggleCard` (L140): Full-row interactive toggle card with localized title and subtitle hint.
  - `FoldSection` (L431) & `FoldHeader`: Collapsible section headers (e.g., Race Assignment with loaded/total badge; Debug collapsed by default).
  - `DrawDesatList` (L889): Per-race list of `DesatPartsDef` part color/grayscale switches; translates Chinese part labels via `NhtL10n.Tr` on English UI.
  - Detects optional `zoc2k.nicehealthtab.rjwgenitalia` for companion UI hints.

### 1.2 Settings Sections (`DollSettingsUI.Draw`)

| Section Key | Capabilities & Primary Toggles |
|---|---|
| `NHTCD_SecAssign` (collapsible) | Assigns `HumanlikeDoll` overrides per race (including unloaded races via `RaceMarkerDef`) by default / gender / body type (`settings.rules`) |
| `NHTCD_SecHair` | `NHTCD_DrawAllHairLayers`, `NHTCD_HarHairCoords`, X-ray view hair visibility, etc. |
| `NHTCD_SecColor` | Per-race color/grayscale defaults and embedded `DrawDesatList` per-part switches |
| `NHTCD_SecAddons` | `NHTCD_EnableAddonFollow`, `NHTCD_EnableHitboxOffset`, `NHTCD_EnableFollowAutoCorrect` |
| `NHTCD_SecPartDisplay` | `NHTCD_ShowMissingOutline` plus 4 toggles for vanilla/custom implanted bones & organs on body view |
| `NHTCD_SecDebug` (collapsed by default) | `debug` mode toggle and `debugLogToFile` (`Config/NHTCD_Debug.log`) |
| `NHTCD_SecBuiltinPatches` | Readout of built-in race patches |
| `NHTCD_SecReset` | One-click settings / tuning reset |

---

## 2. In-Game Adjuster Windows (`Source/NHT_CustomDolls.cs` L8887–L9845)

- **`HairAdjustWindow` (L8887)**:
  - Uses `NhtUi` (L8798) for unified rounded panels, dividers, and sliders.
  - Supports both **hair tuning** and **single-part tuning** (`PartTuning` reuses `HairTuning`'s `key|scale|ox|oy` format for per-pawn `p<thingIDNumber>` or per-race `<race>` persistence).
  - Decouples coordinate units (`canvasUnits`: canvas units vs pixel units) from HAR tint mode (`isHar`).
  - Integrates `AutoCorrect` one-shot alignment button for parts registered in `AddonFollowDef` (writes slider values once; adds zero live offset cost on the draw hot path).
- **`HairWarnWindow` (L9761)**: In-game warning popup for missing textures / debug alerts.

---

## 3. Dual-Version Build Scripts & `/langversion:5` Rules

This mod has **no `.csproj`** and builds directly via .NET Framework `csc.exe`:

| Target Version | Build Command | Key Compiler Flags & References | Output Path |
|---|---|---|---|
| **RimWorld 1.6 (Mono)** | `powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` | `/noconfig /nostdlib+ /langversion:5 /optimize+ /define:NHT_16`; excludes `ShaderLoadGuard.cs`; references 1.6 Managed `mscorlib`, Unity module DLLs, and 1.6 `NiceHediffTab.dll` / `MilkyWay.dll` / `0Harmony.dll` | `1.6\Assemblies\NHT_CustomDolls.dll` |
| **RimWorld 1.7 (Waylith)** | `powershell -ExecutionPolicy Bypass -File Source\build.ps1` | `/nostdlib+ /langversion:5 /optimize+`; compiles all 5 `Source\*.cs` files; references 1.7 `Assembly-CSharp.dll`, `UnityStubs.dll`, .NET 10 `System.Private.CoreLib`, and 1.7 `NiceHediffTab.dll` / `MilkyWay.dll` / `0Harmony.dll` | `1.7\Assemblies\NHT_CustomDolls.dll` |

### 3.1 Mandatory Build Red Lines
1. **Strictly C# 5 syntax**: Because of `/langversion:5`, never use `?.`, `??=`, `$""` interpolation, `nameof()`, expression-bodied members `=>`, `out var`, pattern matching, tuples, or `ref`-returning `AccessTools.FieldRef<T, V>` (`CS0648`).
2. **Both scripts must pass**: After any `Source/*.cs` edit, **both `build-1.6.ps1` and `build.ps1` must finish with 0 errors** (harmless `CS1685` warnings are already filtered by the scripts).
3. **Avoid DLL file locks while RimWorld is open**: Pass `-OutDir <temp>` to verify compilation while the game holds a lock on `1.7\Assemblies\NHT_CustomDolls.dll` (or 1.6), then write to the final directory after closing the game (or install via `Editor/安装新DLL.bat`).
4. **Localization & runtime verification**: Keep `Languages/*/Keyed/NHTCD.xml` keys 100% matched; use `rimarcho:test_run` or the workspace `rimworld-probe` Skill when live in-game verification is required.
