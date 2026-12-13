# 01 — 自定义 Def、DefModExtension、XML 补丁契约与本地化

> 语言切换：**简体中文** | [English](../en/01-defs-and-xml-contract.md) · [返回总览](README.md)

本文件记录 `Source/Defs/` 下全部 **13 个 `public` 自定义 `Def`**、**9 个 `public` `DefModExtension`**，以及 `Defs/`、`Patches/nht-*.xml` 与 `Languages/` 的结构契约。编辑器导出补丁侧的生成逻辑详见 [`Editor/docs/zh/04-services-and-io.md`](../../../Editor/docs/zh/04-services-and-io.md)。

---

## 1. 自定义 `Def` 清单（共 13 个，集中于 `Source/Defs/`）

| 所在文件 | Def 类型 | 核心字段 | 用途与匹配规则 |
|---|---|---|---|
| `Source/Defs/DollDefs.cs` | `BodyAliasDef` | `race`, `fromBody`, `toBody` | 附加形态别名映射（如 `*_YR_Bote` → 主形态），在 `DollManager<T>.GetDoll` 前缀生效 |
| `Source/Defs/DollDefs.cs` | `DollScaleDef` | `race`, `scale` | 编辑器画布整体缩放倍率；运行时用于将 RJW 等外部部位绕身体中心同步缩放对齐 |
| `Source/Defs/DollDefs.cs` | `NhtHandPartOverride` | `race`, `doll`, `part`, `imagePath`, `x/y/width/height`, `bodyPartId`, `isDecor`, `showTooltip`, `decorLabel/En`, `followDamage`, `followPartId`, `hideWhenTargetMissing`, `hideTargetPartId` | 手部/脚部局部细节娃娃（`HandDoll` / `FeetDoll`）部件覆盖与装饰贴纸定义 |
| `Source/Defs/DollDefs.cs` | `RaceAliasDef` | `from`, `to` | 将源种族（含非类人/机械体）映射到目标种族共享画布与贴图 |
| `Source/Defs/DollDefs.cs` | `RaceMarkerDef` | `race` | 写在补丁条件守卫**之外**的轻量标记 Def，使设置页可展示全部内置种族补丁 |
| `Source/Defs/VariantDefs.cs` | `ColorVariantDef` | `race`, `bodyType`, `hediff`, `xenotype`, `headType`, `races`, `genes`, `notGenes`, `priority`, `parts` (`List<ColorVariantPart>`) | 按种族/体型/Hediff/异种/头型/基因条件切换部件贴图、坐标尺寸或隐藏 |
| `Source/Defs/HairAndTintDefs.cs` | `HairTintDef` | `race`, `doll`, `parts` | 标记跟随小人发色着色的部位（对应 HAR `colorChannel=hair`） |
| `Source/Defs/HairAndTintDefs.cs` | `SkinTintDef` | `race`, `doll`, `parts` | 标记跟随小人肤色着色的部位（兼容 Biotech `skinColorOverride` / VEF 毛皮 / HAR 肤色） |
| `Source/Defs/HairAndTintDefs.cs` | `AddonFollowDef` | `race`, `doll`, `parts` (`List<AddonFollowPart>`) | 标记部位跟随小人身上实际 HAR `bodyAddon` 的贴图、颜色与旋转 |
| `Source/Defs/HairAndTintDefs.cs` | `DesatPartsDef` | `race`, `doll`, `parts` (`List<DesatPartRef>`) | 登记支持玩家在 Mod 设置中单独开关色彩/灰度的部位（`defaultOff`） |
| `Source/Defs/HairAndTintDefs.cs` | `HairFitDef` | `race`, `scale`, `offsetX`, `offsetY`, `front`, `layer`, `showInXray`, `aboveParts`, `topParts` (`List<TopPartRef>`), `vanillaScale/OffsetX/OffsetY` | 控制 HAR 头发与非 HAR 原版发型的缩放、偏移、插入层级及置顶压发部位 |
| `Source/Defs/HairAndTintDefs.cs` | `HairColorModeDef` | `race`, `defaultColorOn`, `tintOff` | 指定种族是否默认开启色彩且发型保留原色不乘发色（由 `Dolls.ApplyHairColorModeDefaults` 应用） |
| `Source/Defs/HairAndTintDefs.cs` | `HairLayerDef` | `race`, `doll`, `fixedForDoll`, `hairDef`, `addon`, `nativeFront`, `scale`, `offsetX`, `offsetY`, `front`, `back` | 按特定 `HairDef` 或固定画布定义前后发分层贴图；`nativeFront=true` 时正面交给原版 `HairDef` |

---

## 2. 自定义 `DefModExtension` 清单（共 9 个）

挂在 `NiceHealthTab.HumanlikeDoll`、`DollBodyPart`、`DollOrgan`、`DollBone` 等 Def 的 `<modExtensions>` 中：

| 所在文件 | Extension 类型 | 挂载目标 | 核心字段与职责 |
|---|---|---|---|
| `Source/Defs/VariantDefs.cs` | `VariantOnlyExtension` | `DollBodyPart` / `DollOrgan` / `DollBone` | 异种/条件专属部位：仅满足 `race`/`bodyType`/`hediff`/`xenotype`/`headType`/`races`/`genes`/`notGenes` 时绘制与悬停 |
| `Source/Defs/DollModExtensions.cs` | `DollOutlineExtension` | `HumanlikeDoll` | 画布整体导出偏移与缩放（`offsetX`, `offsetY`, `scale`, `scaleX`, `scaleY`），驱动 `Doll.GetOutlineRect` |
| `Source/Defs/DollModExtensions.cs` | `DollScopeExtension` | `HumanlikeDoll` | 适用体型（`bodyScopes`：`Male`/`Female`/`Fat`/`Hulk`/`Kid`）、默认画布（`isDefault`）及始终显示眼睛（`alwaysShowEyes`） |
| `Source/Defs/DollModExtensions.cs` | `HitboxOffsetExtension` | `DollBodyPartDef` | 判定框偏移（`x`, `y` 占部位可视宽高的比例），由 `HitboxOffsetPatch` 应用 |
| `Source/Defs/DollModExtensions.cs` | `HitboxRectExtension` | `DollBodyPartDef` | 编辑器直出判定框（`w`, `h`, `dx`, `dy`，512 画布单位），规避宿主 `hitboxScale` 漂移 |
| `Source/Defs/DollModExtensions.cs` | `PartNameExtension` | `DollBodyPartDef` | 部位显示名称（`key` 优先 Keyed 翻译，回退 `labelCn`/`labelEn`），供健康面板微调下拉框使用 |
| `Source/Defs/DollModExtensions.cs` | `PanelAdjustExtension` | `DollBodyPartDef` | `enabled=true` 时允许原本被 `IsBasePart` 过滤的基础部位加入健康面板微调列表 |
| `Source/Defs/DollModExtensions.cs` | `DecorPartExtension` | `DollBodyPart` / `DollOrgan` / `DollBone` | 装饰贴纸/虚拟部位配置（`isDecor`, `showTooltip`, `decorLabel`, `decorLabelEn`, `followDamage`, `followPartId`） |
| `Source/Defs/DollModExtensions.cs` | `PartMissingExtension` | `DollBodyPartDef` | 部位缺失联动：`followHeadMissing`（`0` 自动 / `1` 强制 / `-1` 禁用）、`hideWhenTargetMissing`、`hideTargetPartId` |

---

## 3. `Patches/nht-*.xml` 结构契约

- 本模组不单独维护根目录 `Defs/`（通配发型默认参数 `0.78 / 0 / -0.21 / layer=15` 已由 `HairFix` 代码内置兜底），所有种族自定义 Def 均通过 `Patches/nht-*.xml` 按条件注入全局 `Defs`：
- **`Patches/nht-*.xml`（种族补丁）**：
  1. **守卫外标记**：先注入 `<NHT_CustomDolls.RaceMarkerDef>`，确保未安装对应种族 Mod 时设置清单完整；
  2. **存在性守卫**：外层使用 `<Operation Class="PatchOperationConditional">`，XPath 精确锁定目标种族：
     `Defs/ThingDef[defName='<Race>'] | Defs/AlienRace.ThingDef_AlienRace[defName='<Race>']`（严禁 `//*` 通配扫描）；
  3. **条件序列内操作**：注入各类 `NHT_CustomDolls.*Def`、`NiceHealthTab.HumanlikeDoll`、`DollBodyPart`（彩色件 + `_NHTCD_Gray` 灰度件）、`DollOrgan`、`DollBone` 及其 `<modExtensions>`；RJW 层附带 `MayRequire="rim.job.world"`。
- **`Patches/SpecialHediffIgnore.xml`（手写非 `nht-*.xml` 补丁）**：
  - 编辑器重新注入或「清理无用补丁」会自动跳过非 `nht-*` 手写补丁，但打包发布仍会一并打入。
  - 按 `PatchOperationConditional` 精确守卫 `Defs/HediffDef[defName='...']`，注入上游 `NiceHealthTab.SpecialHediffDataDef`（`hediffsToIgnore`）屏蔽特定种族自带常驻状态在娃娃部位上的滤镜染色（不影响左侧病症列表及受伤/义体显示）。

---

## 4. `Languages/` 中英双语本地化体系

| 文件 | 职责与同步要求 |
|---|---|
| `Languages/ChineseSimplified/Keyed/NHTCD.xml`<br>`Languages/English/Keyed/NHTCD.xml` | `NHTCD_*` 全部设置与弹窗文案；修改 C# 时**必须 100% 同步两端 XML 并校验合法性** |
| `Languages/ChineseSimplified/Keyed/NHTCD_PartNames.xml`<br>`Languages/English/Keyed/NHTCD_PartNames.xml` | `NHTCD_Part_*` 部位译名，配合 `PartNameExtension.key` 使用 |
| `Source/Core/NhtL10n.cs`（75 行） | `DesatPartsDef.parts` 为列表项，`DefInjected` 无法覆盖；英文界面下由 `NhtL10n.Tr(string)` 查静态字典 `Map` 翻译，并缓存当前语言目录 |
