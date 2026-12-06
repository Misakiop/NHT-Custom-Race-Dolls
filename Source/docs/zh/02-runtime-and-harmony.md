# 02 — 运行时子系统与 Harmony 补丁总览

> 语言切换：**简体中文** | [English](../en/02-runtime-and-harmony.md) · [返回总览](README.md)

本文件为 `Source/NHT_CustomDolls.cs`（12,044 行）、`Source/ShaderLoadGuard.cs`（106 行）与 `Source/Diag.cs`（203 行）的精确行号导航与运行时架构说明。**修改游戏端逻辑前先查此地图，按行号区间精准读取，禁止从头通读整份单文件。**

---

## 1. `Source/NHT_CustomDolls.cs` 精确分块行号地图

| 行号区间 | 核心类型 | 职责摘要 |
|---:|---|---|
| L15–L91 | `BodyAliasDef`, `ColorVariantDef`, `VariantOnlyExtension`, `HairTintDef`, `SkinTintDef`, `AddonFollowDef` | 顶部自定义 Def 与条件扩展（见 `01-defs-and-xml-contract.md`） |
| L94–L372 | `CustomDollsSettings` | `ModSettings` 全部持久化字段、`ExposeData()` 与配置读写 |
| L373–L398 | `CustomDollsMod` | `Verse.Mod` 入口；在 `#if !NHT_16` 下于构造函数最早期调用 `ShaderLoadGuard.Install()`；将 `DoSettingsWindowContents` 委托给 `DollSettingsUI.Draw` |
| L399–L570 | `Desat` | 运行期贴图灰度化转换与缓存表（按原始 `Texture2D` 缓存灰度副本，避免每帧 `GetPixels`） |
| L571–L884 | `HairTuning` | 玩家在游戏内微调的发型/部位参数存储（格式 `key|scale|ox|oy`，带 `Version` 递增版本号供绘制缓存失效） |
| L885–L1738 | `Dolls`, `DbgFile` | 按种族聚合 `HumanlikeDoll` 索引、选娃规则求值、默认色彩开关应用（`ApplyHairColorModeDefaults`）、`DebugOn` 判断与带节流的文件日志通道（`Config/NHTCD_Debug.log`） |
| L1739–L3032 | `Bootstrap` | `[StaticConstructorOnStartup]` 主 Harmony 补丁装配器、版本横幅日志、选娃/体型别名/异种/部位重映射/非类人放行/护甲空指针保护/轮廓偏移等补丁实现 |
| L3033–L8769 | `Bootstrap.HairFix` | 核心绘制管线：HAR 发型解析与缓存（`AddonMeta`, `AddonSet`, `TintTexKey`, `RotTexKey`, `AlphaBoxEntry`, `HaloMatchKey`, `HaloMatchCache`, `TintPartKey`）、前后发分层插入、颜色变体（`ColorVariantDef`）切换、发色/肤色着色、旋转贴图缓存、眼睛始终显示、手部覆盖（`HandOvBackup`）与原版白发拦截 |
| L8770–L8796 | `DesatPartRef`, `TopPartRef`, `DesatPartsDef` | 灰度开关部位列表与置顶部位数据结构 |
| L8798–L8885 | `NhtUi` | 游戏内自绘轻量 UI 控件（圆角贴图 `Round`、`Header`/`Section`/`Toggle`/`Value`） |
| L8887–L9845 | `HairAdjustWindow`, `HairWarnWindow` | 游戏内发型与单部位实时微调弹窗（支持画布单位与像素单位解耦、个人/种族维度保存、自动矫正触发）及缺图警告窗 |
| L9846–L10025 | `HairFitDef`, `HairColorModeDef`, `HairLayerDef`, `DollScaleDef` 与 8 个 `DefModExtension` | 底部自定义 Def 与全部扩展定义 |
| L10027–L10392 | `MissingPartRuntime` | 头部缺失白色轮廓剪影缓存（`silOutlineCache`）与 `PartMissingExtension` 缺失联动隐藏逻辑 |
| L10394–L10932 | `BoneOrganRuntime` | 骨骼/器官视图反射桥接（缓存 `NiceHediffTabSettings`、`DollPartRenderer.GetCommonTooltip`、`DollOperations.OpenFloatMenuForPart`），处理原版/自定义植入骨骼与器官在身体视图的叠加显示 |
| L10934–L11220 | `DecorPartRuntime` | 装饰贴纸/虚拟部位运行时：注册补救（`AddPartPrefix`/`RegisterMissingDecorParts`）、三视图隔离、悬停状态追踪与自定义 Tooltip 接管 |
| L11222–L11476 | `PartDrawState`, `HitboxOffsetContext`, `HitboxOffsetPatch` | 判定框偏移与直出判定框（`HitboxRectExtension` / `HitboxOffsetExtension`）+ 单部位 `PartTuning` 瞬时写入/还原；挂接 `DrawPart` 全重载与 `GenUI.ContractedBy` |
| L11479–L11780 | `PartTuning`, `AutoCorrect` | 单部位微调绘制缓存（监听 `HairTuning.Version` 整体失效，灰度件 `_NHTCD_Gray` 自动继承基础部位参数）与 Follow 部位一次性对齐矫正 |
| L11781–L11968 | `ArmorIconOffsetPatch` | 护甲覆盖图标偏移补丁（检测宿主是否已原生读取 `notifyPosition`，避免双重平移） |
| L11970–L12044 | `HitboxOffsetBootstrap`, `NhtHandPartOverride`, `RaceAliasDef`, `RaceMarkerDef` | 第二套 `[StaticConstructorOnStartup]` 装配器及末尾 3 个自定义 Def |

---

## 2. 全部 Harmony 补丁总表

本模组共创建 **3 个独立 Harmony 实例**，各司其职：

### 2.1 `ShaderLoadGuard`（仅 1.7，`atian.nht.customdolls.shaderguard`）
- **安装时机**：`CustomDollsMod` 构造函数（早于所有 `Def` 的 `PostLoad`，因为 `[StaticConstructorOnStartup]` 来不及拦加载期）。
- **目标**：`Verse.ShaderTypeDef.get_Shader`（Prefix）。
- **机制**：仅在 `LongEventHandler` 处于加载期窗口内，直接按原版等价逻辑调用 `ShaderDatabase.LoadShader` 并回写 `shaderInt`，阻止上游 NHT 在 `ThingDef.PostLoad` 期间提前触发其 `Assets` 静态构造而导致大量贴图加载失败报错；加载完成后零开销 `return true`。
- **1.6 兼容**：`Source/build-1.6.ps1` 自动排除 `ShaderLoadGuard.cs` 并定义 `NHT_16`。

### 2.2 `Bootstrap`（主实例，`Dolls.Prefix`，`[StaticConstructorOnStartup]`）

| 上游目标方法 | 补丁类型 | 职责 |
|---|---|---|
| `DollRenderContext.GetMainDoll(Pawn, string, string, string)` | Postfix | 按规则与体型作用域（`DollScopeExtension`）替换为自定义种族娃娃 |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(string, string, string)` | Prefix | 应用 `BodyAliasDef` 将附加形态名映射回主形态 |
| `DollDrawer.GetXenotype(Pawn)` | Prefix | 异种识别与自定义娃娃兼容 |
| `BodyPartIndexesRemap.Solve(Pawn)` | Postfix | 补全 64 号之后自定义部位（翅膀/尾巴/角等）的索引重映射 |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | Postfix | 为拥有自定义娃娃的非类人/机械体放宽健康页宽度 |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | Transpiler | 精准放行已注册自定义娃娃（含 `RaceAliasDef`）的非类人单位，不影响原版动物与未配置机械体 |
| `DollPartRenderer.IsApparelCoversPart` / `DollDrawer.IsApparelCoversPart` / `DollDrawer.CalcArmorCover` | Prefix | 对 `pawn.apparel == null` 的非类人/机械体提供空指针守卫 |
| `Doll.GetOutlineRect(Rect)` | Postfix | 应用 `DollOutlineExtension` 的整体偏移与缩放 |
| `DollWidget.DrawMainDoll` | Prefix + Postfix | `HairFix` 主绘制上下文建立与收尾 |
| NHT 汇编内所有 `DrawDoll` & `DrawPart` 方法 | Prefix + Postfix | `HairFix` 贴图切换、颜色变体、灰度/着色、HAR 头发分层插画、骨骼/器官/缺失联动 |
| NHT 汇编内所有 `get_ShowEyes` getter | Postfix | 支持画布 `DollScopeExtension.alwaysShowEyes` 强制显示眼睛 |
| NHT 汇编内所有含 `Draw` 且含 `Hair` 的方法 | Prefix | 开关开启时拦截原版白色头发绘制（避免与 HAR 发型重叠） |
| `DollPartRenderer.DrawHeadOverlay` | Prefix | 拦截头部缺失剪影与原版头饰覆盖冲突 |
| `DollWidget.DrawTooltips` | Prefix（常驻）+ Postfix（仅 `DebugOn`） | `DecorPartRuntime` 接管虚拟装饰部位悬停提示；`DebugOn` 时额外挂接 `TooltipHandler.DoTooltipGUI` 诊断 |
| `Doll.AddPart(DollBodyPartDef)` | Prefix | `DecorPartRuntime.AddPartPrefix` 规范装饰部位 `bodyPartId` 并补救注册 |

### 2.3 `HitboxOffsetBootstrap`（`NHT_CustomDolls.HitboxOffset`，`[StaticConstructorOnStartup]`）

| 上游目标方法 | 补丁类型 | 职责 |
|---|---|---|
| `DollDrawer.DrawPart` & `DollPartRenderer.DrawPart`（所有重载，`HigherThanNormal`） | Prefix + Postfix | `HitboxOffsetPatch`：记录 `HitboxOffsetContext`、应用 `PartTuning` 瞬时坐标缩放并在 Postfix 还原 |
| `Verse.GenUI.ContractedBy(Rect, float, float)` | Postfix | 在 `HitboxOffsetContext` 激活期间将点击/悬停判定框替换为 `HitboxRectExtension` 或施加 `HitboxOffsetExtension` 偏移 |
| `DollPartRenderer.DrawPart` & `DollDrawer.DrawPart` | Prefix + Postfix | `ArmorIconOffsetPatch`：按 `notifyPosition` 偏移新增的 `ArmorCoverToDraw` 护甲图标（若检测到宿主原生已读 `notifyPosition` 则整段跳过） |

---

## 3. 热路径缓存与性能设计要点

健康面板打开期间绘制补丁会以 **60–144+ Hz** 触发（每帧 Layout + Repaint）：
- **零热路径反射**：`ShaderLoadGuard`、`BoneOrganRuntime`、`DecorPartRuntime`、`PartTuning`、`AutoCorrect`、`HitboxOffsetPatch` 与 `NHTCD_Diag` 均将 `FieldInfo`/`MethodInfo`/`PropertyInfo` 缓存到静态字段或按 `Type` 索引的字典中。
- **结构体复合键缓存**：`HairFix` 使用实现 `IEquatable<T>` 的值类型键（`TintTexKey`、`RotTexKey`、`HaloMatchKey`、`TintPartKey`）配合字典，避免装箱与字符串拼接。
- **版本号驱动失效**：`PartTuning` 监听 `HairTuning.Version`，仅在玩家调整滑条后清空重建，平常绘制直接命中嵌套字典。
- **诊断零开销**：`Source/Diag.cs`（`NHTCD_Diag`）与 `DbgFile` 均先判定 `Dolls.DebugOn`，关闭调试模式时启动期与运行期均不执行 dump 或文件写入。
