# NHT_CustomDolls — Mod-Side Architecture & Structural Documentation / 模组侧架构与结构文档

Welcome to the mod-side structural documentation of **Nice Health Tab - Custom Race Dolls** (`atian.nht.customdollsTest`).
This documentation covers the modular in-game C# runtime (`Source/` — 6 layers, 35 `.cs` files), dual-version assembly packaging (`1.6/` & `1.7/`), XML Def/Patch contracts (`Defs/`, `Patches/`), and bilingual localization (`Languages/`). For the visual Anatomy Editor (`Editor/`), see [`Editor/docs/README.md`](../../Editor/docs/README.md).

欢迎查阅 **Nice Health Tab - Custom Race Dolls**（`atian.nht.customdollsTest`）模组侧的完整架构与结构文档。
本目录覆盖模块化后的游戏端 C# 运行时（`Source/`，6 层目录、35 个 `.cs` 文件）、1.6/1.7 双版本加载（`LoadFolders.xml`、`1.6/`、`1.7/`）、XML Def/Patch 数据契约（`Defs/`、`Patches/`）与中英本地化体系（`Languages/`）。可视化解剖编辑器文档请见 [`Editor/docs/README.md`](../../Editor/docs/README.md)。

> **Release Safety / 发布包安全**：`Source/`（含 `Source/docs/`）已由 `Editor/serve.ps1` 与 `Editor/host/HostApi.cs` 排除，不会打包进玩家发布 ZIP，也不会被游戏加载。

---

## Language / 语言导航

| Section / 章节 | 简体中文 (`zh/`) | English (`en/`) | Scope / 覆盖范围 |
|---|---|---|---|
| **Overview / 总架构** | [zh/README.md](zh/README.md) | [en/README.md](en/README.md) | 模组与 `Source/` 6 层目录拓扑、`LoadFolders.xml` 双版本机制、加载与渲染生命周期 / Mod & 6-layer `Source/` tree, dual-version `LoadFolders.xml`, boot/render lifecycle |
| **01 Defs & XML Contract** | [zh/01-defs-and-xml-contract.md](zh/01-defs-and-xml-contract.md) | [en/01-defs-and-xml-contract.md](en/01-defs-and-xml-contract.md) | `Source/Defs/` 4 份文件（13 个 `public` `Def`、9 个 `DefModExtension`）、`Defs/`、`Patches/nht-*.xml` 与 `Languages/` / `Source/Defs/` (13 public `Def`s, 9 `DefModExtension`s), XML patch schema & localization |
| **02 Runtime & Harmony** | [zh/02-runtime-and-harmony.md](zh/02-runtime-and-harmony.md) | [en/02-runtime-and-harmony.md](en/02-runtime-and-harmony.md) | `Core/`、`Patches/`、`Rendering/`、`Diagnostics/` 全部模块清单、3 套 Harmony 补丁总表与热路径缓存 / Module index for `Core/`, `Patches/`, `Rendering/`, `Diagnostics/`, Harmony hooks & caches |
| **03 Settings UI & Build** | [zh/03-settings-ui-and-build.md](zh/03-settings-ui-and-build.md) | [en/03-settings-ui-and-build.md](en/03-settings-ui-and-build.md) | `Source/UI/`（`DollSettingsUI` / `NhtUi` / `HairAdjustWindow` / `HairWarnWindow`）、1.6/1.7 递归编译脚本与 `/langversion:5` / `Source/UI/`, dual recursive build scripts & C# 5 constraints |

---

## Quick Facts / 规模速览

- **Package ID**: `atian.nht.customdollsTest` (depends on `brrainz.harmony` & `Andromeda.NiceHealthTab`; loads after `erdelf.HumanoidAlienRaces`)
- **Dual-Version Assemblies**:
  - `1.6/Assemblies/NHT_CustomDolls.dll` (Mono / .NET Framework 4.x, built via `Source/build-1.6.ps1`, defines `NHT_16`, excludes `ShaderLoadGuard.cs`)
  - `1.7/Assemblies/NHT_CustomDolls.dll` (Waylith / .NET 10, built via `Source/build.ps1`)
  - Companion assembly: `NHT_RJW_LayoutPatch.dll` (shipped in both `1.6/Assemblies/` and `1.7/Assemblies/`)
- **C# Source Layout (`Source/`, 35 `.cs` files across 6 layers)**:
  - `Core/` (6) · `Defs/` (4) · `Patches/` (5) · `Rendering/` (14) · `UI/` (4) · `Diagnostics/` (2)
- **Content & Patches**: `Defs/` (2 XML files), `Patches/` (32 `nht-*.xml` race patches), `Languages/` (`ChineseSimplified` + `English`, `NHTCD.xml` + `NHTCD_PartNames.xml`), `Textures/Custom/`
- **Compiler Hard Constraint**: Both build scripts recursively scan `Source/**/*.cs` (excluding `bin`/`obj`/`build*`/`docs`) and compile with `csc.exe /langversion:5` — **strictly C# 5 syntax only**.
