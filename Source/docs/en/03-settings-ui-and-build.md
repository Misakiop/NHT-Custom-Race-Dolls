# 03 — Settings UI, In-Game Adjusters & Dual-Version Build

> Language: [简体中文](../zh/03-settings-ui-and-build.md) | **English** · [Overview](README.md)

This document covers all 4 UI modules in `Source/UI/` and the dual-version RimWorld 1.6 / 1.7 recursive build pipeline.

---

## 1. `Source/UI/` Module Index (4 Files)

| File | Lines | Key Types | Responsibility |
|---|---:|---|---|
| `Source/UI/DollSettingsUI.cs` | 1,083 | `DollSettingsUI` | Mod Settings window (t95 card layout: `ToggleCard`, `FoldSection`, `DrawDesatList`; detects `zoc2k.nicehealthtab.rjwgenitalia`) |
| `Source/UI/NhtUi.cs` | 103 | `NhtUi` (`[StaticConstructorOnStartup]`) | Lightweight IMGUI helpers (cached rounded `Texture2D`, `Header`/`Section`/`Toggle`/`Value`) |
| `Source/UI/HairAdjustWindow.cs` | 886 | `HairAdjustWindow` | In-game real-time hair & single-part adjustment window (decoupled `canvasUnits` vs `isHar`, integrates `AutoCorrect`) |
| `Source/UI/HairWarnWindow.cs` | 98 | `HairWarnWindow` | In-game warning popup for missing textures / debug alerts |

### 1.1 `DollSettingsUI.Draw` Sections

| Section Key | Capabilities & Primary Toggles |
|---|---|
| `NHTCD_SecAssign` (collapsible) | Assigns `HumanlikeDoll` overrides per race (including unloaded races via `RaceMarkerDef`) by default / gender / body type (`settings.rules`) |
| `NHTCD_SecHair` | `NHTCD_DrawAllHairLayers`, `NHTCD_HarHairCoords`, X-ray view hair visibility, etc. |
| `NHTCD_SecColor` | Per-race color/grayscale defaults and embedded `DrawDesatList` (translated via `NhtL10n.Tr` on English UI) |
| `NHTCD_SecAddons` | `NHTCD_EnableAddonFollow`, `NHTCD_EnableHitboxOffset`, `NHTCD_EnableFollowAutoCorrect` |
| `NHTCD_SecPartDisplay` | `NHTCD_ShowMissingOutline` plus 4 toggles for vanilla/custom implanted bones & organs on body view |
| `NHTCD_SecDebug` (collapsed by default) | `debug` mode toggle and `debugLogToFile` (`Config/NHTCD_Debug.log`) |
| `NHTCD_SecBuiltinPatches` | Built-in patch toggles: `rjwLayoutAdapt` (auto-enabled when LFS Inspector Tabs + NHT RJW Genitalia are both active) & `rjwHairOverChest` |
| `NHTCD_SecReset` | One-click settings / tuning reset |

---

## 2. Dual-Version Recursive Build Scripts & `/langversion:5` Rules

This mod has **no `.csproj`**. The main build scripts recursively scan `Source/**/*.cs` (excluding `bin/`, `obj/`, `build*/`, `docs/`, `RjwLayoutPatch/`, sorted deterministically), while the standalone RJW patch is built separately via `Source/RjwLayoutPatch/build.ps1`, all using `csc.exe`:

| Target Version | Build Command | Key Flags & Filters | Output Path |
|---|---|---|---|
| **RimWorld 1.6 (Mono)** | `powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` | `/noconfig /nostdlib+ /langversion:5 /optimize+ /define:NHT_16`; excludes `ShaderLoadGuard.cs` & `RjwLayoutPatch/`; references 1.6 Managed `mscorlib`, Unity modules, 1.6 NHT/Harmony | `1.6\Assemblies\NHT_CustomDolls.dll` |
| **RimWorld 1.7 (Waylith)** | `powershell -ExecutionPolicy Bypass -File Source\build.ps1` | `/nostdlib+ /langversion:5 /optimize+`; compiles all 35 main `.cs` files (excluding `RjwLayoutPatch/`); references 1.7 `Assembly-CSharp.dll`, `UnityStubs.dll`, .NET 10 `System.Private.CoreLib`, 1.7 NHT/Harmony | `1.7\Assemblies\NHT_CustomDolls.dll` |
| **Standalone RJW Layout Patch (1.6 + 1.7)** | `powershell -ExecutionPolicy Bypass -File Source\RjwLayoutPatch\build.ps1` | `/langversion:5 /optimize+`; supports `-Target 1.6\|1.7\|all` & `-OutDir`; references core game + Harmony only (zero compile-time NHT/main coupling) | `1.6\Assemblies\NHT_RJW_LayoutPatch.dll` & `1.7\Assemblies\NHT_RJW_LayoutPatch.dll` |

### 2.1 Mandatory Build & Verification Red Lines
1. **Strictly C# 5 syntax & avoid `HashSet<T>` on 1.7**: Because of `/langversion:5`, never use `?.`, `??=`, `$""` interpolation, `nameof()`, expression-bodied members `=>`, `out var`, pattern matching, tuples, or `ref`-returning `AccessTools.FieldRef<T, V>` (`CS0648`). Under 1.7 Waylith (`build.ps1`), `System.Core.dll` and .NET 10 `System.Private.CoreLib.dll` are both referenced, so **never use `HashSet<T>`** (causes `CS0433` ambiguity); use `Dictionary<T, bool>` instead. `partial class` / `partial static class` are fully supported.
2. **Both scripts must pass with 0 errors and 0 warnings**: After any `Source/**/*.cs` edit, verify both `build-1.6.ps1` and `build.ps1` pass cleanly (harmless `CS1685` warnings are filtered by the scripts).
3. **Avoid DLL file locks while RimWorld is open**: Pass `-OutDir <temp>` to verify compilation while the game holds a lock on the DLL, then write to the final directory after closing the game (or install via `Editor/安装新DLL.bat`).
4. **In-game probe & `.NET SDK` path**: On this workstation, the `.NET SDK` (used by `rimworld-probe` `probe.mjs build` and third-party `.csproj` `dotnet build`) is installed at `C:\Users\atian\.dotnet` — prepend it to `PATH` and set `DOTNET_ROOT=C:\Users\atian\.dotnet`.
