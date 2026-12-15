# 02 — 运行时子系统与 Harmony 补丁总览

> 语言切换：**简体中文** | [English](../en/02-runtime-and-harmony.md) · [返回总览](README.md)

本文件为模组端全部非 UI 运行时模块的直达索引（`Source/Core/`、`Source/Patches/`、`Source/Rendering/`、`Source/Diagnostics/`）以及 4 套 Harmony 补丁总表。修改逻辑时直接打开对应小文件，无需扫描全局。

---

## 1. 核心、补丁、渲染与诊断模块清单

### 1.1 `Source/Core/`（6 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Core/CustomDollsMod.cs` | 41 | `CustomDollsMod` | `Verse.Mod` 入口；构造函数最早期安装 `DecorPartRuntime.InstallHeadPartGuard`（1.6/1.7）与 `#if !NHT_16` `ShaderLoadGuard`；委托 `DollSettingsUI.Draw` |
| `Source/Core/CustomDollsSettings.cs` | 303 | `CustomDollsSettings` | 全部持久化 `ModSettings` 字段与 `ExposeData()`（`PostLoadInit`/`ResetToDefaults` 联动失效内存索引） |
| `Source/Core/DollsRegistry.cs` | 932 | `Dolls` (`partial`) | 按种族聚合 `HumanlikeDoll` 索引、单帧 `Pick` 复用、`BodyAlias`/体型规范化缓存、值类型复合键手/脚覆盖查询、`RaceAliasDef` 映射、`LogDebug`/`LogDebugFile` |
| `Source/Core/HairTuning.cs` | 645 | `HairTuning` | 玩家游戏内发型/部位微调与「与全族同步」存储（默认开启同步，独立小人记入 `hairUnsyncPawns`，同步组色彩/总开关独立存于 `raceSyncColor`/`raceSyncCustom` 并由 `EffectiveColorOn`/`EffectiveCustomOn` 统一裁决），内置版本号驱动的内存解析索引（热路径 O(1) 零分配） |
| `Source/Core/DesatCache.cs` | 278 | `Desat` | 字典索引化部位去色判定（`PartOn` 按版本与 `DesatPartKey` 零分配缓存） |
| `Source/Core/NhtL10n.cs` | 73 | `NhtL10n` | `DesatPartsDef.parts` 中文部位名 → 英文查表翻译 |

### 1.2 `Source/Patches/`（5 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Patches/Bootstrap.cs` | 690 | `Bootstrap` (`partial`, `[StaticConstructorOnStartup]`) | 主 Harmony 补丁装配器（含 `Doll.AddPart` 与 `HumanlikeDoll.AddPart` 双钩子）、版本横幅日志、选娃/体型别名/异种/非类人放行/护甲空保护/轮廓偏移/Tooltip 诊断及设置重置入口 |
| `Source/Patches/BodyPartRemapPatch.cs` | 695 | `Bootstrap` (`partial`) | `SolvePostfix`（按 `(BodyDef, HumanlikeDoll, orig)` 缓存稳定 `BodyPartIndexesRemap` 实例防每帧重建）、`ClearRemapCache`、`BuildRemap`、`BuildEditorExactRemap`、`NHT_SLOT_*` 槽位映射与 `PartKey` |
| `Source/Patches/ShaderLoadGuard.cs` | 96 | `ShaderLoadGuard` | **仅 1.7**：`Mod` 构造期接管加载窗口内的 `ShaderTypeDef.get_Shader`，防上游 NHT `Assets` 在 `PostLoad` 抢跑 |
| `Source/Patches/HitboxOffsetPatch.cs` | 326 | `HitboxOffsetBootstrap`, `HitboxOffsetPatch`, `HitboxOffsetContext`, `PartDrawState` | 第二套 `[StaticConstructorOnStartup]`；用 Harmony `Finalizer` + `ClearIfDangling` 保护 `GenUI.ContractedBy` 全局栈安全，按 `HitboxMeta` 缓存应用命中框与 `PartTuning` |
| `Source/Patches/ArmorIconOffsetPatch.cs` | 210 | `ArmorIconOffsetPatch` | 按 `notifyPosition` 偏移 `ArmorCoverToDraw` 护甲图标（按 `DollBodyPartDef` 缓存 `IsResolveDefault`，零热路径反射） |

### 1.3 `Source/Rendering/`（14 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Rendering/DollPartReflection.cs` | 200 | `DollPartReflection` | 共享的 `DollBodyPartDef` 反射字段缓存与通用参数解析（`TexFieldOf`/`DefNameOf`/`PartDefOfArgs`/`DollOfArgs`/`LayerOfArg`） |
| `Source/Rendering/TextureEffects.cs` | 412 | `TextureEffects` | 统一贴图缓存与像素管线（`CachedTex`、`GrayHairTex`、`TintedTexture`、`RotateTexture`、`AlphaBBox`、`CropToAlphaBBox`、`AddonMaskOf`、`AddonDirectionFallback`）及帧首 VRAM 上限安全回收（`TrimCachesIfNeeded`） |
| `Source/Rendering/EyeDisplayRuntime.cs` | 111 | `EyeDisplayRuntime` | `DollScopeExtension.alwaysShowEyes` 控制（`ShowEyesPostfix`）与 `DollEye` 缺贴图兜底 |
| `Source/Rendering/HandOverrideRuntime.cs` | 303 | `HandOverrideRuntime` | `NhtHandPartOverride` 手/脚局部娃娃覆盖（值类型 `HandOvBackup` + `DollBodyPartDef` 直访）及 `DrawDollPrefix`/`DrawDollPostfix` |
| `Source/Rendering/ColorVariantRuntime.cs` | 486 | `ColorVariantRuntime` | `ColorVariantDef` / `VariantOnlyExtension` 条件匹配、值类型 `ColorVariantBackup` 替换与零反射 HAR 尾巴左右镜像（复用 `HairFix.AddonVariantsOf`） |
| `Source/Rendering/PartTintAndFollowRuntime.cs` | 1,198 | `PartTintAndFollowRuntime` | `HairTintDef`/`SkinTintDef` 动态染色、`AddonFollowDef`（Halo，优先基于 `AlienComp.nodeProps` 与 HAR `<conditions>` 过滤进行三档动态评分匹配，按 `HaloMatchKey`/`PawnAddonStateSig` 缓存）活体跟随与静态灰化 |
| `Source/Rendering/HairFix.State.cs` | 305 | `HairFix` (`partial`) | 主绘制帧上下文（`CurPawn`/`CurWidget`/`CurRect`）、值类型 `PawnAddonStateSig`/`AddonSetCacheKey`、种族基准发型引用 `RaceHairRefInfo`、`VanillaHairExtInfo`、只读 `EmptyAddonSet`、`HairTintOff*`、`WantGrayHair`、`ResetDiag` |
| `Source/Rendering/HairFix.HarAddons.cs` | 2,090 | `HairFix` (`partial`) | `HairFitDef` 加载、帧级 `UseFit` 缓存、HAR `<conditions>` 动态递归评估（跳过 `Posture`/`Apparel` 等瞬态条件，实时评估 `Backstory`/`Gene`/`Hediff`/`Age`/`Style` 等）、附属异尺寸发型相对 `drawSize/offsets.south` 换算、原版 `HairDef.modExtensions`（`hairOffset`/`drawSize`/`frontHairPath`/`backHairPath`）动态读取、`AlienComp.nodeProps` 桥接、带缓存的 `ResolveAddonPath`/`AutoFixShift` 与 `DollBodyPartDef` 强类型头顶/头心参考点 |
| `Source/Rendering/HairFix.HairDraw.cs` | 1,918 | `HairFix` (`partial`) | HAR/原版/机械体发型绘制（支持 HAR 相对 `relScale`/`relOffFrac` 与 `HairDef.modExtensions` 偏移/显式 `frontHairPath`/`backHairPath` 补偿）、零分配 5 字段 `LoadHairLayerDef`、缓存 `TopPartLookup` 与 O(1) `GetGrayTwin` 的 `RedrawAboveHair`/`DeferTopPart`、按需诊断 `DrawHairGear`、`ComputeFit`/`WantGrayNow`/`SkipPart` |
| `Source/Rendering/HairFix.Hooks.cs` | 546 | `HairFix` (`partial`) | 主 Harmony 绘制编排回调：`Prefix`（帧首 VRAM 清理与悬空栈防护）/`Postfix`（清空 `curWidget` 等强引用）、`PartPrefix`/`PartPostfix`、`HeadOverlayPrefix` |
| `Source/Rendering/MissingPartRuntime.cs` | 434 | `MissingPartRuntime` | 头部缺失白色轮廓剪影缓存（带 `TrimCachesIfNeeded` VRAM 封顶）、`SafePixels` `isReadable` 快路径与 `PartMissingMeta` 统一缓存 |
| `Source/Rendering/BoneOrganRuntime.cs` | 569 | `BoneOrganRuntime` | 骨骼/器官反射桥接、视图模式前置早退、`vanillaBoneCache`/`vanillaOrganCache` 缓存与植入骨骼/器官叠加绘制 |
| `Source/Rendering/DecorPartRuntime.cs` | 440 | `DecorPartRuntime` | 装饰贴纸/虚拟部位注册补救（`AddPartPrefix`）、`HumanlikeDoll.headPart` 早期防覆盖守卫（`InstallHeadPartGuard`/`RepairHumanlikeHeadParts`）、三视图隔离与自定义 Tooltip（Repaint 消费后释放 `hoverCtx` 强引用） |
| `Source/Rendering/PartTuningAndAutoCorrect.cs` | 317 | `PartTuning`, `AutoCorrect` | 单部位微调绘制缓存（监听 `HairTuning.Version`，封顶 512 小人，灰度件继承基础部位参数）与 Follow 部位一次性对齐矫正 |

### 1.4 `Source/Diagnostics/`（2 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Diagnostics/DbgFile.cs` | 166 | `Dolls.DbgFile` | 独立调试日志通道 `Config/NHTCD_Debug.log`（8 MB 滚动、16 MB 上限、缓冲批量写盘；`DebugOn` 关时零开销） |
| `Source/Diagnostics/Diag.cs` | 203 | `NHTCD_Diag` | `[StaticConstructorOnStartup]` 诊断 dump（仅 `Dolls.DebugOn` 开启时运行） |

### 1.5 `Source/RjwLayoutPatch/`（独立内置补丁，单独编译为 `NHT_RJW_LayoutPatch.dll`）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/RjwLayoutPatch/LayoutPatch.cs` | 730 | `NHTRJWLayoutPatch.LayoutPatch` | 独立反射补丁（零编译期耦合）：动态适配 `Nice Health Tab - RJW Genitalia` 1.2.0 在 LFS 等非原生尺寸娃娃列下的面板/按钮/肛门窗排版，在 `DollWidget.Draw` 补挂 `DollStateApplier.Prefix(Pawn)`，并在 `DollRenderer.DrawDoll` 按 `rjwHairOverChest` 调整胸部/乳头图层 |
| `Source/RjwLayoutPatch/build.ps1` | 66 | — | 独立双版本构建脚本（`-Target 1.6\|1.7\|all`、`-OutDir`），产出 `1.6/1.7/Assemblies/NHT_RJW_LayoutPatch.dll` |

---

## 2. 全部 Harmony 补丁总表（4 个 Harmony 实例）

### 2.1 `ShaderLoadGuard`（仅 1.7，`atian.nht.customdolls.shaderguard`）与 `HeadPartGuard`（1.6/1.7，`atian.nht.customdolls.headguard`）
- `CustomDollsMod` 构造函数安装：
  - `ShaderLoadGuard`（仅 1.7）→ Prefix `Verse.ShaderTypeDef.get_Shader`：仅在 `LongEventHandler` 加载期接管，加载后零开销 `return true`。
  - `DecorPartRuntime.InstallHeadPartGuard`（1.6/1.7）→ Prefix/Postfix `NiceHealthTab.HumanlikeDoll.AddPart(DollBodyPart)`：早于上游 `Assets` 静态构造执行，保护娃娃合法 `headPart`（含 XML 显式指定）不被 `defName` 恰好含 `"Head"` 的子部位（如龙鳞/耳朵/光环）或 `_NHTCD_Gray` 灰件覆盖。

### 2.2 `Bootstrap`（主实例，`atian.nht.customdolls`，`[StaticConstructorOnStartup]`）

| 上游目标方法 | 补丁回调类与方法 | 职责 |
|---|---|---|
| `DollRenderContext.GetMainDoll(...)` | `Bootstrap.GetMainDollPostfix` | 按规则与 `DollScopeExtension` 替换自定义种族娃娃 |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(...)` | `Bootstrap.BodyAliasPrefix` | `BodyAliasDef` 附加形态映射到主形态 |
| `DollDrawer.GetXenotype(Pawn)` | `Bootstrap.GetXenotypePrefix` | 异种识别兼容 |
| `BodyPartIndexesRemap.Solve(Pawn)` | `Bootstrap.SolvePostfix` | 补全 64 号之后自定义部位索引重映射 |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | `Bootstrap.WindowWidthForPostfix` | 为配置了自定义娃娃的非类人/机械体放宽宽度 |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | `Bootstrap.NonHumanlikeToHideDollTranspiler` | 仅放行有自定义娃娃的非类人单位 |
| `UIRethemed.InspectorTabs.TabColumnDef.ShowsFor(Pawn)`（检测到 LFS 时） | `Bootstrap.LfsTabColumnShowsForPostfix` | 在 LFS 健康面板中为有自定义娃娃的非类人/机械体放行 `NiceHealthTab_Body` 列（尊重 LFS `failed`/`TurnedOff`） |
| `DollPartRenderer/DollDrawer.IsApparelCoversPart` & `CalcArmorCover` | `Bootstrap.ApparelNullGuard*Prefix` | 对 `pawn.apparel == null` 做空指针保护 |
| `Doll.GetOutlineRect(Rect)` | `Bootstrap.GetOutlineRectPostfix` | 应用 `DollOutlineExtension` 轮廓偏移缩放 |
| `DollWidget.DrawMainDoll` | `HairFix.Prefix` / `HairFix.Postfix` | 主绘制帧上下文建立、前后发与置顶部位绘制 |
| NHT 汇编内所有 `DrawDoll` | `HandOverrideRuntime.DrawDollPrefix` / `DrawDollPostfix` | 改写并还原手/脚局部娃娃 `bodyPartId` |
| NHT 汇编内所有 `DrawPart` | `HairFix.PartPrefix` / `HairFix.PartPostfix` | 编排变体/手部/着色/Halo/缺失/骨骼器官/装饰/眼部与发型插层 |
| NHT 汇编内所有 `get_ShowEyes` | `EyeDisplayRuntime.ShowEyesPostfix` | 强制显示眼睛支持 |
| NHT 汇编内所有含 `Draw` + `Hair` 的方法 | `HairFix.HairDrawPrefix` | 按开关拦截原版白发避免重叠 |
| `DollPartRenderer.DrawHeadOverlay` | `HairFix.HeadOverlayPrefix` | 拦截头部缺失剪影与头饰冲突 |
| `DollWidget.DrawTooltips`、`Doll.AddPart(DollBodyPart)` & `HumanlikeDoll.AddPart(DollBodyPart)` | `DecorPartRuntime.DrawTooltipsPrefix` / `AddPartPrefix` | 装饰部位悬停提示与注册补救（`DebugOn` 时额外挂接 `Bootstrap.Tooltip*Diag*`） |

### 2.3 `HitboxOffsetBootstrap`（`NHT_CustomDolls.HitboxOffset`，`[StaticConstructorOnStartup]`）
- `HitboxOffsetPatch.Prefix`/`Finalizer`（挂接 `DollDrawer`/`DollPartRenderer.DrawPart` 全重载，`HigherThanNormal`，异常时亦保证出栈还原防全局 `GenUI.ContractedBy` 污染）+ `HitboxOffsetPatch.ContractedPostfix`（`Verse.GenUI.ContractedBy`）。
- `ArmorIconOffsetPatch.PrefixRenderer`/`PostfixRenderer` & `PrefixDrawer`/`PostfixDrawer`（检测宿主原生未读 `notifyPosition` 时启用）。

### 2.4 `NHTRJWLayoutPatch.LayoutPatch`（独立 DLL `NHT_RJW_LayoutPatch.dll`，`atian.nht.rjw.layoutpatch`，`[StaticConstructorOnStartup]`）
- 仅在检测到 `zoc2k.nicehealthtab.rjwgenitalia` 且通过 1.2.0 版本自检后安装：
  - `NHTRJWGenitalia.PanelRenderer` 的 `PanelOf`/`ButtonOf`（Postfix）与 `DrawAnusWindow`/`DrawPanel`/`DrawButton`/`AnusPlacement`（Prefix）：按 `rjwLayoutAdapt` 动态缩放/重排面板、按钮与肛门窗（同时检测到 LFS InspectorTabs + RJW Genitalia 时由 `Bootstrap` 自动开启）。
  - `NiceHealthTab.DollWidget.Draw`（Prefix `WidgetDrawPrefix`）：在 LFS 等绕过 `HealthCardUtility.DrawPawnHealthCard` 的自绘列上补调 `DollStateApplier.Prefix(Pawn)`。
  - `NiceHealthTab.DollRenderer.DrawDoll`（Prefix `DollDrawPrefix`）：按 `rjwHairOverChest` 将胸部/乳头移至头发层之下（10/11）或恢复原模组顺序。

---

## 3. 热路径缓存与性能设计要点

健康面板打开期间绘制函数以 **60–144+ Hz** 触发（每帧 Layout + Repaint）：
- **零热路径反射与零 `AllDefs` 迭代器**：全部热路径直访 `DollBodyPartDef`/`HumanlikeDoll` 强类型字段或使用静态缓存反射句柄，全库统一改用 `DefDatabase<T>.AllDefsListForReading` 索引循环。
- **值类型复合键与零分配容器**：`TextureEffects`（`TintTexKey`/`RotTexKey`）、`HairFix`（`PawnAddonStateSig`/`AddonSetCacheKey`/`AddonPathKey`）、`PartTintAndFollowRuntime`（`TintPartKey`/`AddonFollowKey`/`HaloMatchKey`/`BaseAddonHintKey`）、`Dolls` (`HandOverrideKey`/`RacePartKey`/`RaceBodyKey`)、`Desat` (`DesatPartKey`) 及备份结构（`ColorVariantBackup`/`HandOvBackup`）均使用 `struct` 避免装箱与字符串分配；共享只读 `EmptyAddonSet` 与静态 `aboveQueue`/`singleRectBuf`。
- **版本号驱动失效与帧边界显存回收**：`HairTuning`、`Desat`、`PartTuning`（封顶 512 小人）、`Dolls.Pick` 与 `HairFix.UseFit` 均按帧/版本号失效；`TextureEffects.TrimCachesIfNeeded()` 与 `MissingPartRuntime.TrimCachesIfNeeded()` 仅在 `HairFix.Prefix` 帧首安全 `Destroy` 超限运行时 `Texture2D`（`tintTexCache` 512、`grayHairCache`/`rotCache`/`addonCropCache`/`silOutlineCache` 256）。
