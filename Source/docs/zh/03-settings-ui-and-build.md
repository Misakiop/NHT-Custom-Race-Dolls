# 03 — 设置界面、游戏内微调窗与双版本构建

> 语言切换：**简体中文** | [English](../en/03-settings-ui-and-build.md) · [返回总览](README.md)

本文件说明 `Source/UI/` 下全部 4 个界面模块以及 1.6/1.7 双版本递归构建与验证规范。

---

## 1. `Source/UI/` 模块清单（4 个文件）

| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/UI/DollSettingsUI.cs` | 1,083 | `DollSettingsUI` | Mod 设置窗口（t95 卡片式布局：`ToggleCard`、`FoldSection`、`DrawDesatList`；自动检测 `zoc2k.nicehealthtab.rjwgenitalia`） |
| `Source/UI/NhtUi.cs` | 103 | `NhtUi` (`[StaticConstructorOnStartup]`) | 游戏内自绘轻量 UI 控件（缓存圆角贴图 `Round`、`Header`/`Section`/`Toggle`/`Value`） |
| `Source/UI/HairAdjustWindow.cs` | 886 | `HairAdjustWindow` | 游戏内发型与单部位实时微调窗（解耦 `canvasUnits` 与 `isHar`，集成 `AutoCorrect` 一键矫正） |
| `Source/UI/HairWarnWindow.cs` | 98 | `HairWarnWindow` | 调试或缺失贴图时的游戏内提示弹窗 |

### 1.1 `DollSettingsUI.Draw` 分区总览

| 分区本地化键 | 对应能力与主要开关 |
|---|---|
| `NHTCD_SecAssign`（折叠） | 按种族（含 `RaceMarkerDef` 未安装种族）与默认/性别/体型粒度指定 `HumanlikeDoll`（写入 `settings.rules`） |
| `NHTCD_SecHair` | `NHTCD_DrawAllHairLayers`、`NHTCD_HarHairCoords`、骨骼/器官视图显示头发等 |
| `NHTCD_SecColor` | 按种族控制彩色/灰度默认状态与内嵌 `DrawDesatList`（英文界面经 `NhtL10n.Tr` 翻译） |
| `NHTCD_SecAddons` | `NHTCD_EnableAddonFollow`、`NHTCD_EnableHitboxOffset`、`NHTCD_EnableFollowAutoCorrect` |
| `NHTCD_SecPartDisplay` | `NHTCD_ShowMissingOutline` 与 4 项原版/自定义植入骨骼及器官显示开关 |
| `NHTCD_SecDebug`（默认折叠） | `debug` 与 `debugLogToFile`（写出 `Config/NHTCD_Debug.log`） |
| `NHTCD_SecBuiltinPatches` | 内置补丁开关：`rjwLayoutAdapt`（同时检测到 LFS InspectorTabs 与 RJW Genitalia 时自动开启）与 `rjwHairOverChest`（发型遮挡胸部） |
| `NHTCD_SecReset` | 一键重置设置 / 清除微调参数 |

---

## 2. 双版本递归构建脚本与 `/langversion:5` 硬约束

本模组**没有 `.csproj`**，主构建脚本均递归扫描 `Source/**/*.cs`（自动排除 `bin/`、`obj/`、`build*/`、`docs/`、`RjwLayoutPatch/` 并按路径排序），独立补丁由 `Source/RjwLayoutPatch/build.ps1` 单独构建，均调用 `csc.exe` 编译为双版本 DLL：

| 目标版本 | 脚本 | 关键参数与过滤器 | 输出路径 |
|---|---|---|---|
| **RimWorld 1.6 (Mono)** | `powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` | `/noconfig /nostdlib+ /langversion:5 /optimize+ /define:NHT_16`；自动排除 `ShaderLoadGuard.cs` 与 `RjwLayoutPatch/`；引用 1.6 Managed `mscorlib` + Unity 分模块 DLL + 1.6 NHT/Harmony | `1.6\Assemblies\NHT_CustomDolls.dll` |
| **RimWorld 1.7 (Waylith)** | `powershell -ExecutionPolicy Bypass -File Source\build.ps1` | `/nostdlib+ /langversion:5 /optimize+`；编译主模组全部 35 个 `.cs`（排除 `RjwLayoutPatch/`）；引用 1.7 `Assembly-CSharp.dll`、`UnityStubs.dll`、.NET 10 `System.Private.CoreLib` + 1.7 NHT/Harmony | `1.7\Assemblies\NHT_CustomDolls.dll` |
| **独立 RJW 布局补丁（1.6 + 1.7）** | `powershell -ExecutionPolicy Bypass -File Source\RjwLayoutPatch\build.ps1` | `/langversion:5 /optimize+`；支持 `-Target 1.6\|1.7\|all` 与 `-OutDir`；仅引用游戏核心 + Harmony，零 NHT/主模组编译耦合 | `1.6\Assemblies\NHT_RJW_LayoutPatch.dll` 与 `1.7\Assemblies\NHT_RJW_LayoutPatch.dll` |

### 2.1 必须遵守的编译与验证红线
1. **严格 C# 5 语法与 1.7 `HashSet<T>` 规避**：因 `/langversion:5`，严禁使用 `?.`、`??=`、`$""`、`nameof()`、表达式体 `=>`、`out var`、模式匹配、元组以及 `ref` 返回的 `AccessTools.FieldRef<T, V>`（报 `CS0648`）；另因 1.7 Waylith `build.ps1` 同时引用 `System.Core.dll` 与 .NET 10 `System.Private.CoreLib.dll`，**禁止使用 `HashSet<T>`**（会触发 `CS0433` 类型冲突），请统一用 `Dictionary<T, bool>` 替代；`partial class` / `partial static class` 完全兼容。
2. **双脚本同步 0 错误 0 警告通过**：每次修改 `Source/**/*.cs` 后，**`build-1.6.ps1` 与 `build.ps1` 必须同时通过**（脚本自动过滤无害的 `CS1685`）。
3. **游戏运行期 DLL 锁定规避**：若 RimWorld 正在运行，可传 `-OutDir <临时目录>` 先验证编译，待关闭游戏后再写入正式目录（或用 `Editor/安装新DLL.bat` 安装）。
4. **实机验证工具链**：本机 .NET SDK 位于 `C:\Users\atian\.dotnet`；运行 `rimworld-probe`（`probe.mjs build`）或构建第三方 `.csproj` Mod 时，将该路径加入 `PATH` 并设置 `DOTNET_ROOT=C:\Users\atian\.dotnet`。
