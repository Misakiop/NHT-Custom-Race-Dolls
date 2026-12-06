# NHT_CustomDolls 模组侧总架构（中文总览）

> 语言切换：**简体中文** | [English](../en/README.md) · [返回文档索引](../README.md) · [AI 操作规范](../../../AGENTS.md)

本文档用于快速定位 **游戏端（模组侧）** 的代码、Def/Patch 契约与编译机制，避免在修改 C# 或 XML 时盲目通读 12,044 行的 `Source/NHT_CustomDolls.cs` 或遍历数十个种族补丁文件。

---

## 1. 模组目录拓扑

```text
NHT_CustomDollTest/
├── About/
│   └── About.xml                    # packageId=atian.nht.customdollsTest、依赖与 loadAfter
├── LoadFolders.xml                  # 双版本路由：共享根目录 /，分别加载 1.6/ 或 1.7/
├── 1.6/Assemblies/
│   ├── NHT_CustomDolls.dll          # RimWorld 1.6 (Mono) 编译产物（Source/build-1.6.ps1）
│   └── NHT_RJW_LayoutPatch.dll      # 可选 RJW 布局伴随程序集
├── 1.7/Assemblies/
│   ├── NHT_CustomDolls.dll          # RimWorld 1.7 (Waylith) 编译产物（Source/build.ps1）
│   └── NHT_RJW_LayoutPatch.dll      # 可选 RJW 布局伴随程序集
├── Defs/
│   ├── HairFits.xml                 # 默认 HairFitDef（NHTCD_HairFit_Default）
│   └── Example_RaceDoll.xml         # 手动粘贴自定义娃娃 Def 的空模板注释文件
├── Patches/
│   └── nht-*.xml (共 32 份)         # 由编辑器导出的各种族条件补丁（按 RaceDef 存在性守卫）
├── Languages/
│   ├── ChineseSimplified/Keyed/     # NHTCD.xml（界面与设置）+ NHTCD_PartNames.xml（部位译名）
│   └── English/Keyed/               # 与简体中文严格 1:1 键名对齐
├── Textures/
│   └── Custom/                      # 编辑器导入/裁剪/灰度化/旋转烘焙生成的部位贴图
├── Source/                          # C# 源码与构建脚本（不打包进玩家 ZIP、不参与游戏加载）
│   ├── NHT_CustomDolls.cs           # 12,044 行：全部 Def/Extension、运行时子系统、Harmony 补丁、游戏内小窗
│   ├── DollSettingsUI.cs            # 1,088 行：Mod 设置界面绘制（卡片/折叠分组）
│   ├── ShaderLoadGuard.cs           # 106 行：仅 1.7 的 PostLoad 期 ShaderTypeDef.get_Shader 守卫
│   ├── Diag.cs                      # 203 行：仅 Debug 模式开启时的启动期诊断 dump
│   ├── NhtL10n.cs                   # 75 行：DesatPartsDef.parts 列表项的运行期中→英查表翻译
│   ├── build-1.6.ps1                # 1.6 Mono 构建脚本（/langversion:5 /define:NHT_16）
│   ├── build.ps1                    # 1.7 Waylith 构建脚本（/langversion:5）
│   └── docs/                        # 本双语模组侧结构文档（zh/ 与 en/）
└── Editor/                          # 本地可视化解剖编辑器（详见 Editor/docs/README.md）
```

---

## 2. 双版本加载机制（`LoadFolders.xml`）

RimWorld 1.6 运行在 **Mono / .NET Framework 4.x**，无法加载元数据指向 `System.Private.CoreLib (v10)` 的程序集（否则会静默抛 `ReflectionTypeLoadException`，导致全部自定义 Def 与 Harmony 补丁失效）；而 RimWorld 1.7（Waylith）基于 **.NET 10**。

因此本模组采用 **单目录共享资源 + 分版本程序集**：
- `<v1.6>` 加载 `/` 与 `1.6`（读取 `1.6/Assemblies/*.dll`）。
- `<v1.7>` 加载 `/` 与 `1.7`（读取 `1.7/Assemblies/*.dll`）。
- 依赖与加载顺序（`About/About.xml`）：必需前置 `brrainz.harmony`、`Andromeda.NiceHealthTab`；强制 `loadAfter` 包含上述两者及 `erdelf.HumanoidAlienRaces`。

---

## 3. 启动与绘制核心生命周期

```mermaid
flowchart TD
    A["Mod 构造: CustomDollsMod()"] -->|"仅 1.7 (!NHT_16)"| B["ShaderLoadGuard.Install() 拦截 PostLoad 抢跑"]
    A --> C["GetSettings(CustomDollsSettings)"]
    D["XML 加载与 Patches/nht-*.xml 注入"] --> E["DefDatabase 解析 13 个自定义 Def + 9 个 Extension"]
    E --> F["[StaticConstructorOnStartup] Bootstrap()"]
    E --> G["[StaticConstructorOnStartup] HitboxOffsetBootstrap()"]
    E --> H["[StaticConstructorOnStartup] NHTCD_Diag() (仅 DebugOn)"]
    F --> I["挂接 NHT 选娃/体型别名/异种/非类人放行/发型与部位绘制/装饰提示 Harmony 补丁"]
    G --> J["挂接 HitboxOffsetPatch 与 ArmorIconOffsetPatch"]
    I --> K["健康面板 OnGUI 热路径 (60-144+ Hz)"]
    J --> K
    K --> L["DrawMainDoll / DrawDoll / DrawPart: 贴图切换 + 灰度/着色 + HAR 发型插层 + 骨骼/器官/装饰/缺失联动 + 命中框/护甲偏移"]
```

---

## 4. 按任务快速路由

| 如果你要修改或排查…… | 先读这份文档 |
|---|---|
| 某个自定义 `<NHT_CustomDolls.*>` Def 或 `DefModExtension` 字段、XML 补丁导出格式、中英译名 | [01-defs-and-xml-contract.md](01-defs-and-xml-contract.md) |
| 选娃规则、HAR 发型层级/着色、颜色异种/基因切换、灰度/肤色染色、缺失联动、骨骼器官覆盖、装饰贴纸、命中框与护甲图标偏移、加载期 Shader 守卫或诊断日志 | [02-runtime-and-harmony.md](02-runtime-and-harmony.md) |
| Mod 设置项持久化、设置页面分组与 UI 控件、游戏内发型/部位微调窗口（`HairAdjustWindow`）、双版本编译脚本或 `/langversion:5` 避坑 | [03-settings-ui-and-build.md](03-settings-ui-and-build.md) |
| 编辑器侧如何生成这些 XML 补丁与贴图资源 | [`Editor/docs/zh/04-services-and-io.md`](../../../Editor/docs/zh/04-services-and-io.md) |

---

## 5. 文档回填约定

凡在模组侧新增以下结构，**必须在交付前同步更新本目录（`Source/docs/zh/` 与 `Source/docs/en/`）以及根目录 `AGENTS.md` / `AGENTS.en.md`**：
1. 新增/重命名 `.cs` 源码文件、顶层运行时类或 Harmony 补丁入口；
2. 新增/修改自定义 `Def`、`DefModExtension` 或 `Patches/nht-*.xml` 导出契约；
3. 新增/修改 `CustomDollsSettings` 持久化字段、`DollSettingsUI` 分区或 `NHTCD_*` 本地化键；
4. 调整 `LoadFolders.xml`、编译脚本参数或目标游戏版本。
