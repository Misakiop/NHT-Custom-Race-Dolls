# 03 — 设置界面、游戏内微调窗与双版本构建

> 语言切换：**简体中文** | [English](../en/03-settings-ui-and-build.md) · [返回总览](README.md)

本文件说明 `CustomDollsSettings`、`Source/DollSettingsUI.cs`、游戏内微调弹窗（`HairAdjustWindow` / `HairWarnWindow`）以及 1.6/1.7 双版本编译与验证规范。

---

## 1. `CustomDollsSettings` 与 `Source/DollSettingsUI.cs`

### 1.1 设置入口与 UI 组件
- 入口：`CustomDollsMod.DoSettingsWindowContents`（`NHT_CustomDolls.cs` L373 附近）直接调用 `DollSettingsUI.Draw(Rect inRect)`（`DollSettingsUI.cs` L542）。
- 视觉架构（t95 卡片式布局）：
  - `ToggleCard`（L140）：带标题、说明副文案与整行交互的开关卡片。
  - `FoldSection`（L431）与 `FoldHeader`：支持折叠/展开的分区标题栏（如“种族娃娃分配”附带已加载/总数计数、“调试与诊断”默认折叠）。
  - `DrawDesatList`（L889）：按种族展示 `DesatPartsDef` 登记的可单独切换色彩/灰度的部位列表，英文界面下自动经 `NhtL10n.Tr` 翻译。
  - 自动检测可选前置 `zoc2k.nicehealthtab.rjwgenitalia` 以控制相关说明显示。

### 1.2 设置分区总览（`DollSettingsUI.Draw`）

| 分区本地化键 | 对应能力与主要开关 |
|---|---|
| `NHTCD_SecAssign`（折叠） | 按种族（兼容未安装种族的 `RaceMarkerDef`）与默认/性别/体型粒度指定 `HumanlikeDoll` 映射规则（写入 `settings.rules`） |
| `NHTCD_SecHair` | `NHTCD_DrawAllHairLayers`（绘制全部发型 addon）、`NHTCD_HarHairCoords`（HAR 发型坐标模式）、骨骼/器官视图显示头发等 |
| `NHTCD_SecColor` | 按种族控制彩色/灰度默认状态，以及内嵌 `DrawDesatList` 单部位色彩微调 |
| `NHTCD_SecAddons` | `NHTCD_EnableAddonFollow`（HAR 附加件跟随）、`NHTCD_EnableHitboxOffset`（判定框偏移）、`NHTCD_EnableFollowAutoCorrect`（Follow 部位自动矫正） |
| `NHTCD_SecPartDisplay` | `NHTCD_ShowMissingOutline`（头部缺失白色轮廓剪影），以及原版/自定义植入骨骼与器官在身体视图的 4 项独立开关 |
| `NHTCD_SecDebug`（默认折叠） | `debug` 调试开关与 `debugLogToFile`（同步写出至 `Config/NHTCD_Debug.log`） |
| `NHTCD_SecBuiltinPatches` | 内置种族补丁清单展示 |
| `NHTCD_SecReset` | 一键重置设置 / 清除微调参数 |

---

## 2. 游戏内微调弹窗（`Source/NHT_CustomDolls.cs` L8887–L9845）

- **`HairAdjustWindow`（L8887）**：
  - 使用 `NhtUi`（L8798）绘制统一风格的圆角分组与滑条。
  - 支持 **发型微调** 与 **单部位微调**（经 `PartTuning` 复用 `HairTuning` 的 `key|scale|ox|oy` 存储，支持按个人 `p<thingIDNumber>` 或按种族 `<race>` 生效）。
  - 坐标单位（`canvasUnits`：画布单位 vs 像素单位）与是否 HAR 染色口径（`isHar`）解耦。
  - 集成 `AutoCorrect`「矫正」按钮：对登记在 `AddonFollowDef` 内的部位一次性计算目标偏移并写回滑条，绘制热路径不额外叠加 live 偏移。
- **`HairWarnWindow`（L9761）**：调试或缺失贴图时的游戏内提示弹窗。

---

## 3. 双版本构建脚本与 `/langversion:5` 硬约束

本模组**没有 `.csproj`**，直接调用 .NET Framework `csc.exe` 编译为双版本 DLL：

| 目标版本 | 脚本 | 关键编译参数 | 输出路径 |
|---|---|---|---|
| **RimWorld 1.6 (Mono)** | `powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` | `/noconfig /nostdlib+ /langversion:5 /optimize+ /define:NHT_16`；自动排除 `ShaderLoadGuard.cs`；引用 1.6 Managed `mscorlib` + Unity 分模块 DLL + 1.6 `NiceHediffTab.dll` / `MilkyWay.dll` / `0Harmony.dll` | `1.6\Assemblies\NHT_CustomDolls.dll` |
| **RimWorld 1.7 (Waylith)** | `powershell -ExecutionPolicy Bypass -File Source\build.ps1` | `/nostdlib+ /langversion:5 /optimize+`；编译 `Source\*.cs` 全部 5 个文件；引用 1.7 `Assembly-CSharp.dll`、`UnityStubs.dll`、.NET 10 `System.Private.CoreLib` + 1.7 `NiceHediffTab.dll` / `MilkyWay.dll` / `0Harmony.dll` | `1.7\Assemblies\NHT_CustomDolls.dll` |

### 3.1 必须遵守的编译红线
1. **严格 C# 5 语法**：因 `/langversion:5`，严禁使用 `?.`、`??=`、`$""`、`nameof()`、表达式体 `=>`、`out var`、模式匹配、元组以及 `ref` 返回的 `AccessTools.FieldRef<T, V>`（报 `CS0648`）。
2. **双脚本同步通过**：每次修改 `Source/*.cs` 后，**`build-1.6.ps1` 与 `build.ps1` 必须同时 0 错误通过**。注意脚本内已过滤无害的 `CS1685` 重复预定义类型警告。
3. **游戏运行期 DLL 锁定规避**：若 RimWorld 正在运行，`1.7\Assemblies\NHT_CustomDolls.dll`（或 1.6 目录）会被文件锁占用。两份脚本均支持 `-OutDir <临时目录>` 先行验证编译，待游戏关闭后再不带 `-OutDir` 写入正式目录（或通过 `Editor/安装新DLL.bat` 复制安装）。
4. **本地化与测试闭环**：改完 C# 后同步检查 `Languages/*/Keyed/NHTCD.xml` 键一致，需要实机确认时结合 `rimarcho:test_run` 或工作区 `rimworld-probe` Skill 验证。
