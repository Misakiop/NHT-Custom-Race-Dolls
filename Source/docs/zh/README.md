# NHT_CustomDolls 模组侧总架构（中文总览）

> 语言切换：**简体中文** | [English](../en/README.md) · [返回文档索引](../README.md) · [AI 操作规范](../../../AGENTS.md)

本文档提供 **游戏端（模组侧）** 的分层目录路由、XML 数据契约、运行时子系统与双版本编译指南。`Source/` 主体按职责拆分为 **6 个子目录、35 个 `.cs` 文件**（统一位于 `namespace NHT_CustomDolls`，编译为 `NHT_CustomDolls.dll`），另含独立内置补丁目录 **`Source/RjwLayoutPatch/`**（1 个 `.cs` 文件，独立编译为 `NHT_RJW_LayoutPatch.dll`）。

---

## 1. 模组与 `Source/` 六层目录拓扑

```text
NHT_CustomDollTest/
├── About/About.xml                  # packageId=atian.nht.customdollsTest、依赖与 loadAfter
├── LoadFolders.xml                  # 双版本路由：共享根目录 /，分别加载 1.6/ 或 1.7/
├── 1.6/Assemblies/                  # RimWorld 1.6 (Mono) 产物：NHT_CustomDolls.dll + NHT_RJW_LayoutPatch.dll
├── 1.7/Assemblies/                  # RimWorld 1.7 (Waylith) 产物：NHT_CustomDolls.dll + NHT_RJW_LayoutPatch.dll
├── Defs/                            # HairFits.xml + Example_RaceDoll.xml
├── Patches/                         # nht-*.xml（32 份由编辑器导出的各种族条件补丁）
├── Languages/                       # ChineseSimplified / English（NHTCD.xml + NHTCD_PartNames.xml）
├── Textures/Custom/                 # 编辑器导入/裁剪/灰度/旋转烘焙生成的部位贴图
├── Source/                          # C# 源码与构建脚本（不打包进玩家 ZIP、不参与游戏加载）
│   ├── Core/ (6 个文件)             # CustomDollsMod, CustomDollsSettings, DollsRegistry, HairTuning, DesatCache, NhtL10n
│   ├── Defs/ (4 个文件)             # DollDefs, VariantDefs, HairAndTintDefs, DollModExtensions（13 Def + 9 Extension）
│   ├── Patches/ (5 个文件)          # Bootstrap, BodyPartRemapPatch, ShaderLoadGuard(仅1.7), HitboxOffsetPatch, ArmorIconOffsetPatch
│   ├── Rendering/ (14 个文件)       # HairFix(4分片) + DollPartReflection, TextureEffects, EyeDisplayRuntime, HandOverrideRuntime,
│   │                                # ColorVariantRuntime, PartTintAndFollowRuntime, MissingPartRuntime, BoneOrganRuntime,
│   │                                # DecorPartRuntime, PartTuningAndAutoCorrect
│   ├── UI/ (4 个文件)               # DollSettingsUI, NhtUi, HairAdjustWindow, HairWarnWindow
│   ├── Diagnostics/ (2 个文件)      # DbgFile (Dolls.DbgFile), Diag (NHTCD_Diag)
│   ├── RjwLayoutPatch/ (独立 DLL)   # LayoutPatch.cs + build.ps1 → 1.6/1.7 NHT_RJW_LayoutPatch.dll（主脚本自动排除）
│   ├── docs/                        # 本双语模组侧结构文档（zh/ 与 en/）
│   ├── build-1.6.ps1                # 1.6 Mono 递归构建脚本（/langversion:5 /define:NHT_16，排除 ShaderLoadGuard 与 RjwLayoutPatch）
│   └── build.ps1                    # 1.7 Waylith 递归构建脚本（/langversion:5，排除 RjwLayoutPatch）
└── Editor/                          # 本地可视化解剖编辑器（详见 Editor/docs/README.md）
```

---

## 2. 双版本加载机制（`LoadFolders.xml`）

RimWorld 1.6 运行在 **Mono / .NET Framework 4.x**，无法加载元数据指向 `System.Private.CoreLib (v10)` 的程序集（否则抛 `ReflectionTypeLoadException`，静默禁用全部自定义 Def 与 Harmony 补丁）；而 RimWorld 1.7（Waylith）基于 **.NET 10**。

因此本模组采用 **单目录共享资源 + 分版本程序集**：
- `<v1.6>` 加载 `/` 与 `1.6`（读取 `1.6/Assemblies/*.dll`）。
- `<v1.7>` 加载 `/` 与 `1.7`（读取 `1.7/Assemblies/*.dll`）。
- 依赖与加载顺序（`About/About.xml`）：必需前置 `brrainz.harmony`、`Andromeda.NiceHealthTab`；强制 `loadAfter` 包含上述两者及 `erdelf.HumanoidAlienRaces`。

---

## 3. 启动与绘制核心生命周期

```mermaid
flowchart TD
    A["Core/CustomDollsMod()"] -->|"仅 1.7 (!NHT_16)"| B["Patches/ShaderLoadGuard.Install()"]
    A --> C["GetSettings(CustomDollsSettings)"]
    D["XML 加载与 Patches/nht-*.xml"] --> E["DefDatabase 加载 Source/Defs/* (13 Def + 9 Extension)"]
    E --> F["Patches/Bootstrap (主 Harmony 实例)"]
    E --> G["Patches/HitboxOffsetBootstrap (Hitbox + ArmorIcon)"]
    E --> H["Diagnostics/NHTCD_Diag (仅 DebugOn)"]
    F --> I["挂接 Doll 选娃/体型别名/部位重映射/非类人放行/HairFix/HandOverride/EyeDisplay/DecorPart"]
    G --> J["挂接 HitboxOffsetPatch 与 ArmorIconOffsetPatch"]
    I --> K["健康面板 OnGUI 热路径 (60-144+ Hz)"]
    J --> K
    K --> L["Rendering/HairFix.Hooks 编排: ColorVariant / HandOverride / PartTintAndFollow / MissingPart / BoneOrgan / DecorPart / EyeDisplay"]
```

---

## 4. 按任务快速路由

| 如果你要修改或排查…… | 先读这份文档 |
|---|---|
| 某个自定义 `<NHT_CustomDolls.*>` Def 或 `DefModExtension` 字段、XML 补丁导出格式、中英译名 | [01-defs-and-xml-contract.md](01-defs-and-xml-contract.md) |
| 选娃规则、部位重映射、HAR/原版发型、颜色变体、发色/肤色着色、Addon 跟随、眼睛/手部/缺失/骨骼器官/装饰/命中框/护甲图标补丁、贴图缓存或诊断日志 | [02-runtime-and-harmony.md](02-runtime-and-harmony.md) |
| `CustomDollsSettings`、`DollSettingsUI`、`HairAdjustWindow`/`HairWarnWindow`、1.6/1.7 递归编译脚本与 `/langversion:5` 避坑 | [03-settings-ui-and-build.md](03-settings-ui-and-build.md) |
| 编辑器侧如何生成这些 XML 补丁与贴图资源 | [`Editor/docs/zh/04-services-and-io.md`](../../../Editor/docs/zh/04-services-and-io.md) |

---

## 5. 文档回填约定

凡在模组侧新增或调整以下结构，**必须在交付前同步更新本目录（`Source/docs/zh/` 与 `Source/docs/en/`）、根目录 `AGENTS.md` / `AGENTS.en.md` 以及 `Editor/ui/file-notes.html`**：
1. 新增/重命名/移动 `Source/` 子目录、`.cs` 模块、顶层运行时类或 Harmony 补丁入口；
2. 新增/修改自定义 `Def`、`DefModExtension` 或 `Patches/nht-*.xml` 导出契约；
3. 新增/修改 `CustomDollsSettings` 持久化字段、`DollSettingsUI` 分区或 `NHTCD_*` 本地化键；
4. 调整 `LoadFolders.xml`、编译脚本参数或目标游戏版本。
