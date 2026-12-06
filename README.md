<p align="center">
  <img src="Editor/Mainimg/Preview.png" alt="Nice Health Tab - Custom Race Dolls Preview" width="820">
</p>

<h1 align="center">Nice Health Tab - Custom Race Dolls</h1>

<p align="center">
  <b>RimWorld 1.6 & 1.7</b> ·
  Requires <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=2009463077">Harmony</a> &amp; <a href="https://steamcommunity.com/sharedfiles/filedetails/?id=3328729902">Nice Health Tab</a>
</p>

<p align="center">
  <a href="#简体中文">简体中文</a> &nbsp;|&nbsp; <a href="#english">English</a>
</p>

---

# 简体中文

为 [Nice Health Tab](https://steamcommunity.com/sharedfiles/filedetails/?id=3328729902)（NHT）的健康解剖面板提供**种族专属娃娃、发型分层渲染与自定义身体部位**，并附带可独立运行的可视化**解剖编辑器（NHT Anatomy Editor）**，支持导入种族、排版调校、生成灰度图与一键导出模组补丁。

## 核心功能

- **种族与多形态娃娃替换**
  - 按种族、性别、体型（`Male / Female / Fat / Hulk / Kid`）以及异种/基因自动匹配对应娃娃，或随时回退至 NHT 原版体型。
  - 支持非类人/特殊单位与机械体（如 `DMS_Mech_*` 机兵、`Milian`、`Anty_swarmy`、`Anty_prototype_Wild` 等）绕过原版隐藏限制，正常显示自定义娃娃，并支持通过 `RaceAliasDef` 复用同源体型。
- **完整身体部位映射与扩展（`0–63` + `64+`）**
  - `0–63` 人类标准槽位与 `64+` 种族专属部位（翅膀、尾巴、角、光环、触角、提灯、机械合成臂/手/腿/足等）自动对齐并映射回种族自身 `BodyDef`，受伤提示与悬停判定完整可用。
  - 支持第二套骨骼（头骨、锁骨、肱骨、桡骨、股骨、胫骨共 14 根）、手/脚/指/趾覆写（`NhtHandPartOverride`）、外形/器官/骨骼三视图隔离的装饰贴纸与虚拟部位（`DecorPartExtension`）、护甲图标偏移以及头部/部位缺失轮廓剪影（`PartMissingExtension`）。
- **发型、呆毛与动态部件（HAR / 原版 / 固定发型）**
  - **HAR 发型按层级插入**：按 `HairFitDef.layer` 插入到身体部位栈中，耳朵、角、光环等更高图层部位可自然遮挡在头发之上；支持呆毛（Ahoge）与后脑层（Back Hair）。
  - **动态附加件自动跟随**：通过 `AddonFollowDef` 读取小人实际的 HAR `bodyAddon` 贴图、颜色与朝向（如翅膀、光环、触角、尾巴等）。
  - **固定发型与发型组合**：通过 `HairLayerDef` 为无 `hairDef` 的机械体或特殊种族配置固定前后发（`fixedForDoll`），也可按卡片切换组合。
  - **非 HAR 原版发色与部位染色**：支持按发色重绘原版 `HairDef`，并可通过 `HairTintDef`（跟随发色）与 `SkinTintDef`（跟随肤色，兼容 Biotech / VEF / HAR）配合遮罩贴图（`_m.png`）给耳朵、尾巴、毛皮等部位动态着色。
- **精细化色彩 / 灰度与变体控制**
  - 支持「部位颜色」总开关、按种族开关、按小人开关，以及单部位 `DesatPartsDef` 控制（含 `<defaultOff>true</defaultOff>` 默认去色，玩家可在模组设置中单独恢复彩色）。
  - 支持按异种、基因或状态切换部位贴图与配色的颜色变体（`ColorVariantDef`）。
- **游戏内设置齿轮与双语界面**
  - 解剖面板右下角提供设置小齿轮（仅对支持或已配置补丁的单位显示），可实时微调发型缩放/偏移、可控部位（`PanelAdjustExtension`）位置/大小以及色彩显示，支持仅作用于当前小人或一键同步到全族。
  - 完整中文 / English 模组设置页，逐种族管理默认 / 性别 / 体型娃娃与显示开关。

## 内置适配种族与补丁（共 32 份）

| 分类 | 已内置种族 / 补丁 | 说明 |
| --- | --- | --- |
| **常见异种族 / 类人** | Milira (`Milira_Race`) · Miho (`Alien_Miho`) · Kiiro (`Kiiro_Race`) · Wolfein (`Wolfein_Race`) · Nyaron (`Alien_Nyaron`) · Yuran (`Yuran_Race`) · Dragonian (`Dragonian_Race`) · Maru (`Maru`) · Cinder (`Alien_Cinder`) · Moyo (`Alien_Moyo`) · Koelime (`Alien_Koelime`) · Nivarian (`NivarianRace_Pawn`) · Mugirl (`Mugirl`) · Angel / Viska (`AG_Race_Angel`) | 支持 HAR 附加件（羽翼、兽耳、兽尾、光环、角等）、发型分层与颜色/灰度切换 |
| **鼠鼠 & 蜜蜂系列** | Ratkin (`Ratkin` / `Ratkin_New`) · Vivi (`VV_Vivi`) | 支持 Ratkin 常规与新体型、Vivi 皇冠/触角/羽翼与多异种变体 |
| **Biotech 异种专属** | Erin's Experiment / Expie (`ERN_Expie`) | 支持按 `XenotypeDef` 条件守卫自动匹配 Biotech 异种专属娃娃与基因表现 |
| **原版发型 / 特殊渲染** | Axolotl / MoeLotl (`Axolotl`) · Mincho (`Mincho_ThingDef`) · Monolyn (`MNRace`) · Epona / Destrier (`Alien_Epona`) · Unicorn (`Alien_Unicorn`) | 支持原版 `HairDef` 重绘、独角兽/半人马体型、`defaultColorOn` 等特化配置 |
| **蚂蚁系列（含非类人）** | Anty (`Anty` / `Anty_prototype`) · Swarmy (`Anty_swarmy`) · Wild Proty (`Anty_prototype_Wild`) | 适配 `Anty` 自定义 `BodyDef`、触角/腹部动态跟随、固定发型与默认去色 |
| **机械体 / 合成体** | Milian (`Milian_Race`) · Dead Man's Switch 5 机兵（`DMS_Mech_Hirsch` / `Lady` / `Maiden` / `Shell` / `Skylark`） | 支持 `64+` 机械体部位、手/脚细部覆写、第二套骨骼、固定发型与非类人设置齿轮 |
| **基础回退** | NHT 原版体型（`Male / Female / Fat / Hulk / Kid`） | 可在模组设置中按种族/性别/体型自由切回原版娃娃 |

> 补丁文件位于 `Patches/nht-*.xml`，可在编辑器中按需求继续调整或新增其他种族。

## 配套解剖编辑器（NHT Anatomy Editor）

仓库自带完整的本地可视化解剖编辑器，无需手写冗长的 XML：

- **主界面概览（Milira 画布示例）**

  <p align="center">
    <img src="Editor/Mainimg/Edit1.png" alt="NHT Anatomy Editor - Milira 画布与部位编辑界面" width="880">
  </p>

  - **左侧栏**：多画布管理（按种族/分组折叠，带 `RACE` / `HAR` / `HAIR` 状态标记与最近改动恢复）、部位结构树（外形/装饰/器官/骨骼分级管理）与已拆卸部位暂存区。
  - **中间工作区**：所见即所得实时画布，支持**网格、命中框、护甲图标、器官、骨骼、手掌、脚掌**一键显隐开关，可直接拖拽移动、滚轮缩放、预览受伤与灰度效果。
  - **右侧栏**：画布全局属性与适用体型（`BodyScope`）、单部位精确参数（槽位映射、置顶重画、色彩/默认去色、跟随发色、遮罩、自动变换、面板可控）、HAR 发型与组合卡、异种颜色变体、自定义素材库及工程导出。

- **机械体 / 自定义部位与手脚微调（DMS Skylark 示例）**

  <p align="center">
    <img src="Editor/Mainimg/Edit2.png" alt="NHT Anatomy Editor - Dead Man's Switch Skylark 自定义部位与第二套骨骼" width="880">
  </p>

  - 完整支持 `DMS_Synthroid` 等自带专属 `BodyDef` 的合成体/机械体：左侧可直接识别并绑定 `64+` 合成臂/手/腿/足部位，右侧提供**第二套骨骼**一键对齐与手/脚/指/趾覆写，底部栏会自动提示 HAR 发型叠层或贴图缺失检查。

- **使用流程**
  1. 双击 `Editor/NHT-Anatomy-Editor.exe`（或运行 `Editor/启动编辑器.bat` 启动本地服务并打开浏览器）。
  2. 点击「导入种族」选择目标种族模组目录，自动读取 `BodyDef`、`ThingDef` 贴图与 HAR `bodyAddons`。
  3. 调整部位坐标、判定框、灰图（支持自动生成）、发型与异种变体后，点击导出页「注入模组」写入 `Patches/nht-<种族>.xml`（或一键打包纯模组 `.zip`）。

## 安装与加载顺序

1. **适用版本**：同时支持 **RimWorld 1.6**（`1.6/Assemblies`）与 **RimWorld 1.7**（`1.7/Assemblies`），由根目录 [`LoadFolders.xml`](LoadFolders.xml) 自动分流。
2. **必需前置**：
   - **Harmony** (`brrainz.harmony`)
   - **Nice Health Tab** (`Andromeda.NiceHealthTab`)
3. **推荐加载顺序**：
   `Harmony` → `Nice Health Tab` → `Humanoid Alien Races (HAR)` → 各类种族模组 → `Nice Health Tab - Custom Race Dolls`
4. 将本模组放入游戏 `Mods/` 目录并在模组管理界面启用即可。

## 目录结构

```text
LoadFolders.xml        RimWorld 1.6 / 1.7 多版本加载入口
About/                 模组元数据、ModIcon 与 Preview 预览图
1.6/Assemblies/        RimWorld 1.6 (Mono) 专用编译 DLL（NHT_CustomDolls.dll + NHT_RJW_LayoutPatch.dll）
1.7/Assemblies/        RimWorld 1.7 (Waylith / .NET 10) 专用编译 DLL
Defs/                  默认发型参数等内置 Def
Patches/nht-*.xml      内置及编辑器导出的种族/异种补丁（共 32 份）
Textures/              自定义部位、发型与 NHTCD_Gray 灰度贴图
Languages/             简体中文 / English 界面与部位译名（NHTCD.xml + NHTCD_PartNames.xml）
Editor/                NHT Anatomy Editor 零构建模块化编辑器（anatomy-editor.html + css/ 8 层 + js/ 五层 52 模块 + data/ + host/ + serve.ps1 + docs/）
Source/                C# 六层模块化源码（Core / Defs / Patches / Rendering / UI / Diagnostics 共 35 个文件）、docs/ 结构文档与双版本递归构建脚本
AGENTS.md / .agents/   工作区 AI 协作规范、RimArcho 离线速查与探针技能（打包发布模组时自动排除）
```

## 架构与开发文档

仓库为**编辑器前端**与**游戏端 C# 运行时**均提供了完整的中英双语结构文档，方便二次开发与 AI 协作快速定位代码：

- **模组侧结构文档（C# 六层架构 / Def & Patch 契约 / Harmony 补丁总表 / 双版本构建）**：[`Source/docs/README.md`](Source/docs/README.md)（[中文总览](Source/docs/zh/README.md) · [English](Source/docs/en/README.md)）
- **编辑器结构文档（原生 ES Modules 五层架构 / CSS 分层 / 41 个 `serve.ps1` 与 WebView2 接口）**：[`Editor/docs/README.md`](Editor/docs/README.md)（[中文总览](Editor/docs/zh/README.md) · [English](Editor/docs/en/README.md)）
- **AI 应用操作规范**：[`AGENTS.md`](AGENTS.md)（[English](AGENTS.en.md)）

## 重编 DLL（面向开发者）

如果修改了 `Source/**/*.cs`（两份脚本均自动递归扫描 `Source/` 全部 6 个子目录并使用 `csc.exe /langversion:5` 编译；`build-1.6.ps1` 自动定义 `NHT_16` 并排除仅 1.7 的 `ShaderLoadGuard.cs`。编译写入正式目录前请先关闭 RimWorld，或先传 `-OutDir <临时目录>` 验证）：

```powershell
# 编译 RimWorld 1.7 DLL -> 1.7/Assemblies/NHT_CustomDolls.dll
powershell -ExecutionPolicy Bypass -File Source\build.ps1

# 编译 RimWorld 1.6 DLL -> 1.6/Assemblies/NHT_CustomDolls.dll
powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1
```

## 授权与致谢

- 基于 [Nice Health Tab](https://steamcommunity.com/sharedfiles/filedetails/?id=3328729902) 制作，核心逻辑与编辑器由本仓库维护。
- 仓库内附带的各类族补丁引用或整理自原种族模组公开资源，贴图与角色设定版权均归原模组作者所有；如原作者有任何异议，欢迎提交 Issue 联系移除。

---

# English

Provides **race-specific dolls, layered hair rendering, and custom body parts** for [Nice Health Tab](https://steamcommunity.com/sharedfiles/filedetails/?id=3328729902) (NHT), paired with a built-in visual **NHT Anatomy Editor** for importing race mods, aligning parts/hair/skeletons, generating grayscale textures, and exporting ready-to-use patch XMLs.

## Key Features

- **Per-Race & Multi-Form Doll Replacement**
  - Automatically assigns dolls by race, gender, body type (`Male / Female / Fat / Hulk / Kid`), and xenotype/gene, with clean per-race fallback to vanilla NHT bodies in Mod Settings.
  - Supports non-humanlike units and mechanoids (`DMS_Mech_*`, `Milian`, `Anty_swarmy`, `Anty_prototype_Wild`, etc.) alongside `RaceAliasDef` sharing for variant/wild sub-races.
- **Full Body Part Mapping (`0–63` & `64+`)**
  - Maps standard slots `0–63` plus `64+` custom anatomical parts (wings, tails, horns, halos, antennae, lanterns, synthetic arms/hands/legs/feet, etc.) back onto each race's real `BodyDef` so hitboxes, armor coverage icons, wounds, and missing-part silhouettes work properly.
  - Includes optional **Skeleton 2** support (14 extra bones: skull, clavicles, humeri, radii, femurs, tibiae), detailed **Hand / Foot / Digit overrides** (`NhtHandPartOverride`), view-isolated **Decor Stickers / Virtual Parts** (`DecorPartExtension`), and missing-part linkage (`PartMissingExtension`).
- **Hair, Ahoge & Dynamic Addon Following**
  - **Layered HAR hair insertion**: inserts hair at `HairFitDef.layer` inside the doll stack so higher-layer ears, horns, or halos naturally render over hair; supports ahoge and back-hair layers.
  - **Dynamic `bodyAddon` following (`AddonFollowDef`)**: mirrors each pawn's actual runtime HAR addon texture, color, and facing (wings, halos, ears/antennae, tails).
  - **Fixed & Preset Hair (`HairLayerDef`)**: supports fixed front/back hair (`fixedForDoll`) for non-humanlike/mechanoid dolls without `pawn.story`, plus card presets.
  - **Vanilla `HairDef` recoloring & masked tinting (`HairTintDef` / `SkinTintDef`)**: on-demand vanilla hair color overlay plus per-part dynamic hair-color or skin-color tinting (Biotech / VEF / HAR compatible) with optional `_m.png` masks.
- **Granular Color / Grayscale & Variant Controls**
  - Supports master color toggle, per-race toggle, per-pawn toggle, and per-part `DesatPartsDef` switching (including `<defaultOff>true</defaultOff>` to default a specific part to grayscale while still allowing players to toggle it back on in Mod Settings).
  - Supports `ColorVariantDef` for xenotype, gene, and gene-state texture/color variants.
- **In-Game Settings Gear & Bilingual UI**
  - A subtle settings gear button at the bottom-right of the NHT doll panel (shown only when a pawn has matching custom doll/hair patches) opens a live adjustment popup for hair scale/offset, panel-adjustable custom parts (`PanelAdjustExtension`), per-pawn or race-wide sync, and color toggles.

## Built-in Race Patches (32 Included)

| Category | Included Races / Patches | Highlights |
| --- | --- | --- |
| **Alien & Humanlike Races** | Milira (`Milira_Race`) · Miho (`Alien_Miho`) · Kiiro (`Kiiro_Race`) · Wolfein (`Wolfein_Race`) · Nyaron (`Alien_Nyaron`) · Yuran (`Yuran_Race`) · Dragonian (`Dragonian_Race`) · Maru (`Maru`) · Cinder (`Alien_Cinder`) · Moyo (`Alien_Moyo`) · Koelime (`Alien_Koelime`) · Nivarian (`NivarianRace_Pawn`) · Mugirl (`Mugirl`) · Angel / Viska (`AG_Race_Angel`) | Full HAR addon integration (wings, ears, tails, halos, horns), layered hair, grayscale & color variants |
| **Ratkin & Vivi** | Ratkin (`Ratkin` / `Ratkin_New`) · Vivi (`VV_Vivi`) | Standard & new Ratkin body types, Vivi crown/antennae/wings and variant forms |
| **Biotech Xenotypes** | Erin's Experiment / Expie (`ERN_Expie`) | Conditionally guarded via `XenotypeDef` for dedicated Biotech xenotype dolls |
| **Vanilla Hair / Custom Color Modes** | Axolotl / MoeLotl (`Axolotl`) · Mincho (`Mincho_ThingDef`) · Monolyn (`MNRace`) · Epona / Destrier (`Alien_Epona`) · Unicorn (`Alien_Unicorn`) | Vanilla `HairDef` color overlay, centaur/unicorn layouts, `HairColorModeDef` presets |
| **Anty Series (incl. Non-Humanlike)** | Anty (`Anty` / `Anty_prototype`) · Swarmy (`Anty_swarmy`) · Wild Proty (`Anty_prototype_Wild`) | Custom `Anty` `BodyDef` slot alignment, feeler/abdomen addon following, fixed hair, default-gray part toggles |
| **Mechanoids & Synthroids** | Milian (`Milian_Race`) · Dead Man's Switch Mechs (`DMS_Mech_Hirsch` / `Lady` / `Maiden` / `Shell` / `Skylark`) | `64+` synthetic limb slots, hand/foot/toe detail overrides, Skeleton 2 bones, fixed hair & in-game gear window |
| **Vanilla Fallback** | NHT Base Bodies (`Male / Female / Fat / Hulk / Kid`) | Assignable per race/gender/body type in Mod Settings |

> All patch XMLs live in `Patches/nht-*.xml` and can be freely customized or extended via the editor.

## NHT Anatomy Editor Showcase

The repository ships with a complete local visual editor (`Editor/NHT-Anatomy-Editor.exe` or `Editor/启动编辑器.bat`) so you don't need to hand-craft XMLs:

- **Main Workspace (Milira Canvas Example)**

  <p align="center">
    <img src="Editor/Mainimg/Edit1.png" alt="NHT Anatomy Editor - Milira Canvas & Part Inspector" width="880">
  </p>

  - **Left Panel**: Canvas switcher grouped by race/category (`RACE` / `HAR` / `HAIR` badges + recent edit recovery), hierarchical part tree (Exterior / Decor / Organs / Bones), and detached parts staging list.
  - **Center Stage**: Live WYSIWYG preview with one-click toggles for **Grid, Hitboxes, Armor Icons, Organs, Bones, Hands, and Feet**, plus drag/zoom and injury/grayscale previewing.
  - **Right Panel**: Canvas `BodyScope` mapping, per-part slot binding & flags (top-layer redraw, color switch / default-gray, hair tint, mask, auto-follow, panel adjust), HAR hair & presets, xenotype variants, asset library, and one-click patch/zip export.

- **Custom `BodyDef` (`64+` Limbs), Skeleton 2 & Fixed Hair (DMS Skylark Example)**

  <p align="center">
    <img src="Editor/Mainimg/Edit2.png" alt="NHT Anatomy Editor - Dead Man's Switch Skylark Synthroid & Skeleton 2" width="880">
  </p>

  - Handles custom synthroid/mechanoid bodies like `DMS_Synthroid`: maps `64+` synthetic arms/hands/legs/feet directly in the tree, aligns the 14-bone **Skeleton 2** overlay, configures fixed front/back hair, and surfaces automatic health checks along the bottom bar.

- **Typical Workflow**
  1. Launch `Editor/NHT-Anatomy-Editor.exe` (or `Editor/启动编辑器.bat`).
  2. Click **Import Race** and pick a race mod folder to parse its `BodyDef`, `ThingDef`, textures, and HAR `bodyAddons`.
  3. Adjust parts, hitboxes, grayscale sprites, hair layers, and variants, then inject directly into `Patches/nht-<race>.xml` or export a clean standalone mod `.zip`.

## Installation & Load Order

1. **Game Versions**: Supports both **RimWorld 1.6** (`1.6/Assemblies`) and **RimWorld 1.7** (`1.7/Assemblies`) automatically via [`LoadFolders.xml`](LoadFolders.xml).
2. **Required Dependencies**:
   - **Harmony** (`brrainz.harmony`)
   - **Nice Health Tab** (`Andromeda.NiceHealthTab`)
3. **Recommended Load Order**:
   `Harmony` → `Nice Health Tab` → `Humanoid Alien Races (HAR)` → Race Mods → `Nice Health Tab - Custom Race Dolls`
4. Place this mod folder inside RimWorld's `Mods/` directory and enable it in the Mod Manager.

## Directory Layout

```text
LoadFolders.xml        Multi-version load routing for RimWorld 1.6 & 1.7
About/                 ModMetadata, ModIcon, and Preview image
1.6/Assemblies/        Compiled DLLs for RimWorld 1.6 (Mono / .NET 4.x)
1.7/Assemblies/        Compiled DLLs for RimWorld 1.7 (Waylith / .NET 10)
Defs/                  Base mod Defs (default HairFitDef, etc.)
Patches/nht-*.xml      Built-in & editor-exported race/xenotype patches (32 files)
Textures/              Custom parts, hair layers, and NHTCD_Gray grayscale sprites
Languages/             English & Simplified Chinese localization (NHTCD.xml + NHTCD_PartNames.xml)
Editor/                Zero-build modular NHT Anatomy Editor (anatomy-editor.html + 8 CSS layers + 52 ES Modules + data/ + host/ + serve.ps1 + docs/)
Source/                6-layer modular C# source (Core / Defs / Patches / Rendering / UI / Diagnostics, 35 files), docs/ & recursive build scripts
AGENTS.md / .agents/   AI agent guidelines, RimArcho references & probe skill (automatically excluded from release ZIPs)
```

## Architecture & Developer Documentation

Bilingual structural documentation is maintained for both the **in-game C# mod runtime** and the **visual Anatomy Editor**:

- **Mod-Side Structural Docs (6-layer C# layout, Def/Patch contracts, Harmony hooks & dual build)**: [`Source/docs/README.md`](Source/docs/README.md) ([English](Source/docs/en/README.md) · [中文总览](Source/docs/zh/README.md))
- **Anatomy Editor Structural Docs (5-layer native ES Modules, CSS cascade, 41 `serve.ps1` & WebView2 routes)**: [`Editor/docs/README.md`](Editor/docs/README.md) ([English](Editor/docs/en/README.md) · [中文总览](Editor/docs/zh/README.md))
- **AI Operational Guidelines**: [`AGENTS.en.md`](AGENTS.en.md) ([简体中文](AGENTS.md))

## Building DLLs from Source

Both scripts recursively scan all 6 subdirectories under `Source/**/*.cs` and compile with `csc.exe /langversion:5` (`build-1.6.ps1` defines `NHT_16` and excludes 1.7-only `ShaderLoadGuard.cs`). Ensure RimWorld is closed before writing to the final `Assemblies/` folder (or pass `-OutDir <temp>` to verify compilation while the game is open):

```powershell
# Build RimWorld 1.7 assembly -> 1.7/Assemblies/NHT_CustomDolls.dll
powershell -ExecutionPolicy Bypass -File Source\build.ps1

# Build RimWorld 1.6 assembly -> 1.6/Assemblies/NHT_CustomDolls.dll
powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1
```

## License & Credits

- Built for and extending [Nice Health Tab](https://steamcommunity.com/sharedfiles/filedetails/?id=3328729902).
- Included race patches reference assets from their respective race mods; all original race textures and character designs belong to their original authors. Please open an issue if any author wishes their race patch/references removed.
