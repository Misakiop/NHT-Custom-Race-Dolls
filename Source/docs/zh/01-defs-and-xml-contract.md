# 01 — 自定义 Def、DefModExtension、XML 补丁契约与本地化

> 语言切换：**简体中文** | [English](../en/01-defs-and-xml-contract.md) · [返回总览](README.md)

本文件记录模组在 `NHT_CustomDolls` 命名空间下定义的 **13 个自定义 `Def`**、**9 个 `DefModExtension`**，以及 `Defs/`、`Patches/nht-*.xml` 与 `Languages/` 的结构契约。编辑器导出补丁侧的生成逻辑详见 [`Editor/docs/zh/04-services-and-io.md`](../../../Editor/docs/zh/04-services-and-io.md)。

---

## 1. 自定义 `Def` 清单（共 13 个，均位于 `Source/NHT_CustomDolls.cs`）

| Def 类型 | 行号 | 核心字段 | 用途与匹配规则 |
|---|---:|---|---|
| `BodyAliasDef` | L15 | `race`, `fromBody`, `toBody` | 附加形态别名映射（如 `*_YR_Bote` 映射到画布主形态），在 `DollManager<T>.GetDoll` 前缀中生效 |
| `ColorVariantDef` | L23 | `race`, `bodyType`, `hediff`, `xenotype`, `headType`, `races`, `genes`, `notGenes`, `priority`, `parts` (`List<ColorVariantPart>`) | 按种族/体型/Hediff/异种/头型/基因条件切换部件贴图、坐标尺寸或隐藏（`ColorVariantPart`: `part`, `imagePath`, `grayPath`, `x/y/width/height`, `hide`） |
| `HairTintDef` | L63 | `race`, `doll`, `parts` | 标记跟随小人当前发色着色的部位（对应 HAR `colorChannel=hair`） |
| `SkinTintDef` | L71 | `race`, `doll`, `parts` | 标记跟随小人肤色着色的部位（兼容 Biotech `skinColorOverride` / VEF 毛皮随肤色 / HAR 肤色） |
| `AddonFollowDef` | L86 | `race`, `doll`, `parts` (`List<AddonFollowPart>`) | 标记部位跟随小人身上实际 HAR `bodyAddon` 的贴图、颜色与旋转（`AddonFollowPart`: `part`, `addon`, `path`, `rot`） |
| `DesatPartsDef` | L8788 | `race`, `doll`, `parts` (`List<DesatPartRef>`) | 登记支持玩家在 Mod 设置中单独开关色彩/灰度的部位（`DesatPartRef`: `part`, `id`, `label`, `defaultOff`） |
| `HairFitDef` | L9846 | `race`, `scale`, `offsetX`, `offsetY`, `front`, `layer`, `showInXray`, `aboveParts`, `topParts` (`List<TopPartRef>`), `vanillaScale/OffsetX/OffsetY` | 控制 HAR 头发与非 HAR 原版发型的缩放、偏移、插入层级及压在头发之上的部位列表 |
| `HairColorModeDef` | L9865 | `race`, `defaultColorOn`, `tintOff` | 控制指定种族是否默认开启色彩显示且发型保留原色不乘发色（启动时由 `Dolls.ApplyHairColorModeDefaults` 应用一次） |
| `HairLayerDef` | L9873 | `race`, `doll`, `fixedForDoll`, `hairDef`, `addon`, `nativeFront`, `scale`, `offsetX`, `offsetY`, `front`, `back` | 按特定 `HairDef` 或固定画布定义前后发分层贴图；`nativeFront=true` 时正面交给原版 `HairDef` 绘制 |
| `DollScaleDef` | L9890 | `race`, `scale` | 编辑器画布整体缩放倍率；运行时用于将 RJW 等未在导出列表里的外部部位绕身体中心同步缩放对齐 |
| `NhtHandPartOverride` | L11993 | `race`, `doll`, `part`, `imagePath`, `x/y/width/height`, `bodyPartId`, `isDecor`, `showTooltip`, `decorLabel/En`, `followDamage`, `followPartId`, `hideWhenTargetMissing`, `hideTargetPartId` | 手部/局部细节娃娃（`HandDoll` 等）的部件覆盖与装饰贴纸定义 |
| `RaceAliasDef` | L12032 | `from`, `to` | 将源种族（含非类人/机械体等）映射到目标种族以共享同一套画布与贴图 |
| `RaceMarkerDef` | L12040 | `race` | 写在补丁条件守卫**之外**的轻量标记 Def，用于让 Mod 设置页识别“本模组内置了哪些种族补丁（即使当前存档未加载该种族 Mod）” |

---

## 2. 自定义 `DefModExtension` 清单（共 9 个，均位于 `Source/NHT_CustomDolls.cs`）

挂在 `NiceHealthTab.HumanlikeDoll`、`DollBodyPart`、`DollOrgan`、`DollBone` 等 Def 的 `<modExtensions>` 中：

| Extension 类型 | 行号 | 挂载目标 | 核心字段与职责 |
|---|---:|---|---|
| `VariantOnlyExtension` | L50 | `DollBodyPart` / `DollOrgan` / `DollBone` | 异种/条件专属部位：仅当 Pawn 满足 `race`/`bodyType`/`hediff`/`xenotype`/`headType`/`races`/`genes`/`notGenes` 条件时才绘制与响应悬停 |
| `DollOutlineExtension` | L9897 | `HumanlikeDoll` | 画布整体导出偏移与缩放（`offsetX`, `offsetY`, `scale`, `scaleX`, `scaleY`），驱动 `Doll.GetOutlineRect` 同步对齐轮廓图 |
| `DollScopeExtension` | L9907 | `HumanlikeDoll` | 声明画布适用体型（`bodyScopes`：`Male`/`Female`/`Fat`/`Hulk`/`Kid`）、默认画布标志（`isDefault`）及始终显示眼睛（`alwaysShowEyes`） |
| `HitboxOffsetExtension` | L9932 | `DollBodyPartDef` | 判定框偏移（`x`, `y` 占部位可视宽高的比例），由 `HitboxOffsetPatch` 应用 |
| `HitboxRectExtension` | L9945 | `DollBodyPartDef` | 编辑器直出判定框（`w`, `h`, `dx`, `dy`，512 画布单位），彻底规避宿主 `hitboxScale` 随贴图尺寸/UI 缩放漂移 |
| `PartNameExtension` | L9954 | `DollBodyPartDef` | 部位显示名称（`key` 优先走 Keyed 翻译，其次 `labelCn`/`labelEn` 双语回退），供健康面板部位微调下拉框使用 |
| `PanelAdjustExtension` | L9978 | `DollBodyPartDef` | `enabled=true` 时允许原本被 `IsBasePart` 过滤的基础部位加入健康面板微调列表 |
| `DecorPartExtension` | L9984 | `DollBodyPart` / `DollOrgan` / `DollBone` | 装饰贴纸/虚拟部位配置（`isDecor`, `showTooltip`, `decorLabel`, `decorLabelEn`, `followDamage`, `followPartId`），支持外形/器官/骨骼三视图隔离 |
| `PartMissingExtension` | L10017 | `DollBodyPartDef` | 部位缺失联动：`followHeadMissing`（`0` 自动 / `1` 强制 / `-1` 禁用）、`hideWhenTargetMissing`、`hideTargetPartId`（`<0` 自动推导） |

---

## 3. `Defs/` 与 `Patches/nht-*.xml` 结构契约

### 3.1 `Defs/`（2 个文件）
- `Defs/HairFits.xml`：提供通配默认项 `NHTCD_HairFit_Default`（`race="*"`，`scale=0.78`，`offsetY=-0.21`，`layer=15`）。
- `Defs/Example_RaceDoll.xml`：面向手动用户的空模板注释文件。

### 3.2 `Patches/nht-*.xml`（当前共 32 份种族补丁）
由编辑器按固定骨架导出：
1. **守卫外标记**：先用 `<Operation Class="PatchOperationAdd"><xpath>Defs</xpath>` 注入 `<NHT_CustomDolls.RaceMarkerDef>`，确保未安装对应种族 Mod 时设置界面的种族清单依然完整。
2. **存在性守卫**：外层使用 `<Operation Class="PatchOperationConditional">`，XPath 精确锁定目标种族 Def：
   `Defs/ThingDef[defName='<Race>'] | Defs/AlienRace.ThingDef_AlienRace[defName='<Race>']`
   （**严禁**改写成 `//*` 全库通配扫描）。
3. **条件序列内操作**：命中后通过 `PatchOperationSequence` 注入：
   - `HairFitDef`、`HairLayerDef`、`HairColorModeDef`、`DollScaleDef`、`BodyAliasDef`、`RaceAliasDef`、`HairTintDef`、`SkinTintDef`、`AddonFollowDef`、`DesatPartsDef`、`ColorVariantDef`、`NhtHandPartOverride`；
   - `NiceHealthTab.HumanlikeDoll`、`NiceHealthTab.DollBodyPart`（含彩色件与 `<基础部位>_NHTCD_Gray` 灰度件）、`DollOrgan`、`DollBone` 及其 `<modExtensions>`；
   - 涉及 RJW 生殖器层时附带 `MayRequire="rim.job.world"`。

---

## 4. `Languages/` 中英双语本地化体系

| 文件 | 键前缀与职责 | 同步要求 |
|---|---|---|
| `Languages/ChineseSimplified/Keyed/NHTCD.xml`<br>`Languages/English/Keyed/NHTCD.xml` | `NHTCD_*`：Mod 设置界面标题、分区说明、开关卡片、弹窗与提示文案 | 凡在 `DollSettingsUI.cs` 或 `NHT_CustomDolls.cs` 增删改 `NHTCD_*` 键，**必须 100% 同步两端 XML 并校验解析** |
| `Languages/ChineseSimplified/Keyed/NHTCD_PartNames.xml`<br>`Languages/English/Keyed/NHTCD_PartNames.xml` | `NHTCD_Part_*`：与 `PartNameExtension.key` 配合，供健康面板下拉框与语言补丁覆盖部位译名 | 由编辑器导出/更新时同步维护 |
| `Source/NhtL10n.cs`（75 行） | `DesatPartsDef.parts` 为列表项，`DefInjected` 无法覆盖；英文界面下由 `NhtL10n.Tr(string)` 按静态字典 `Map` 将常见中文部位名（尾巴、左耳、左翼等 30 项）映射为英文，并缓存当前语言目录避免每帧重复判定 | 新增常见中文部位标签且需在设置页灰度列表显示时补充 `Map` |
