# 02 — 运行时子系统与 Harmony 补丁总览

> 语言切换：**简体中文** | [English](../en/02-runtime-and-harmony.md) · [返回总览](README.md)

本文件为模组端全部非 UI 运行时模块的直达索引（`Source/Core/`、`Source/Patches/`、`Source/Rendering/`、`Source/Diagnostics/`）以及 3 套 Harmony 补丁总表。修改逻辑时直接打开对应小文件，无需扫描全局。

---

## 1. 核心、补丁、渲染与诊断模块清单

### 1.1 `Source/Core/`（6 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Core/CustomDollsMod.cs` | 38 | `CustomDollsMod` | `Verse.Mod` 入口；在 `#if !NHT_16` 下于构造函数最早期安装 `ShaderLoadGuard`；委托 `DollSettingsUI.Draw` |
| `Source/Core/CustomDollsSettings.cs` | 293 | `CustomDollsSettings` | 全部持久化 `ModSettings` 字段与 `ExposeData()` |
| `Source/Core/DollsRegistry.cs` | 712 | `Dolls` (`partial`) | 按种族聚合 `HumanlikeDoll` 索引、选娃规则求值、`ApplyHairColorModeDefaults`、`RaceAliasDef` 映射、`LogDebug`/`LogDebugFile` 入口 |
| `Source/Core/HairTuning.cs` | 326 | `HairTuning` | 玩家游戏内发型/部位微调存储（`key|scale|ox|oy`），带递增 `Version` 供绘制缓存失效 |
| `Source/Core/DesatCache.cs` | 184 | `Desat` | 运行期贴图灰度化与部位色彩控制判定 |
| `Source/Core/NhtL10n.cs` | 75 | `NhtL10n` | `DesatPartsDef.parts` 中文部位名 → 英文查表翻译 |

### 1.2 `Source/Patches/`（5 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Patches/Bootstrap.cs` | 675 | `Bootstrap` (`partial`, `[StaticConstructorOnStartup]`) | 主 Harmony 补丁装配器、版本横幅日志、选娃/体型别名/异种/非类人放行/护甲空保护/轮廓偏移/Tooltip 诊断及设置重置入口 |
| `Source/Patches/BodyPartRemapPatch.cs` | 636 | `Bootstrap` (`partial`) | `SolvePostfix`、`BuildRemap`、`BuildEditorExactRemap`、`NHT_SLOT_*` 槽位映射与 `PartKey` |
| `Source/Patches/ShaderLoadGuard.cs` | 106 | `ShaderLoadGuard` | **仅 1.7**：`Mod` 构造期接管加载窗口内的 `ShaderTypeDef.get_Shader`，防上游 NHT `Assets` 在 `PostLoad` 抢跑 |
| `Source/Patches/HitboxOffsetPatch.cs` | 287 | `HitboxOffsetBootstrap`, `HitboxOffsetPatch`, `HitboxOffsetContext`, `PartDrawState` | 第二套 `[StaticConstructorOnStartup]`；应用 `HitboxRectExtension`/`HitboxOffsetExtension` 与 `PartTuning` 瞬时写入/还原 |
| `Source/Patches/ArmorIconOffsetPatch.cs` | 211 | `ArmorIconOffsetPatch` | 按 `notifyPosition` 偏移 `ArmorCoverToDraw` 护甲图标（检测到宿主已原生读取则自动跳过） |

### 1.3 `Source/Rendering/`（14 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Rendering/DollPartReflection.cs` | 201 | `DollPartReflection` | 共享的 `DollBodyPartDef` 反射字段缓存与通用参数解析（`TexFieldOf`/`DefNameOf`/`PartDefOfArgs`/`DollOfArgs`/`LayerOfArg`） |
| `Source/Rendering/TextureEffects.cs` | 392 | `TextureEffects` | 统一贴图缓存与像素管线（`CachedTex`、`GrayHairTex`、`TintedTexture`、`RotateTexture`、`AlphaBBox`、`CropToAlphaBBox`、`AddonMaskOf`、`AddonDirectionFallback`） |
| `Source/Rendering/EyeDisplayRuntime.cs` | 112 | `EyeDisplayRuntime` | `DollScopeExtension.alwaysShowEyes` 控制（`ShowEyesPostfix`）与 `DollEye` 缺贴图兜底 |
| `Source/Rendering/HandOverrideRuntime.cs` | 250 | `HandOverrideRuntime` | `NhtHandPartOverride` 手/脚局部娃娃覆盖及 `DrawDollPrefix`/`DrawDollPostfix` 钩子 |
| `Source/Rendering/ColorVariantRuntime.cs` | 444 | `ColorVariantRuntime` | `ColorVariantDef` / `VariantOnlyExtension` 条件匹配、贴图/坐标替换与 HAR 尾巴左右镜像 |
| `Source/Rendering/PartTintAndFollowRuntime.cs` | 816 | `PartTintAndFollowRuntime` | `HairTintDef`/`SkinTintDef` 动态染色、`AddonFollowDef`（Halo）活体跟随与静态灰化 |
| `Source/Rendering/HairFix.State.cs` | 158 | `HairFix` (`partial`) | 主绘制帧上下文（`CurPawn`/`CurWidget`/`CurRect`）、`AddonSet`/`AddonMeta`、`HairTintOff*`、`WantGrayHair`、`ResetDiag` |
| `Source/Rendering/HairFix.HarAddons.cs` | 1,119 | `HairFix` (`partial`) | `HairFitDef` 加载、HAR `AlienSettings`/`InitAddons`/`FindAlienComp`/`AddonVariantsOf`、自动位置修正与头顶参考点 |
| `Source/Rendering/HairFix.HairDraw.cs` | 1,822 | `HairFix` (`partial`) | HAR/原版/机械体发型绘制、`HairLayerDef`、`HairDrawPrefix`、`RedrawAboveHair`、`DrawHairGear`、`ComputeFit`/`WantGrayNow`/`SkipPart` |
| `Source/Rendering/HairFix.Hooks.cs` | 539 | `HairFix` (`partial`) | 主 Harmony 绘制编排回调：`Prefix`/`Postfix`、`PartPrefix`/`PartPostfix`、`HeadOverlayPrefix`、头部缺失剪影与自定义部位分发 |
| `Source/Rendering/MissingPartRuntime.cs` | 380 | `MissingPartRuntime` | 头部缺失白色轮廓剪影缓存（`silOutlineCache`）与 `PartMissingExtension` 隐藏联动 |
| `Source/Rendering/BoneOrganRuntime.cs` | 553 | `BoneOrganRuntime` | 骨骼/器官反射桥接与原版/自定义植入骨骼/器官在身体视图的叠加绘制 |
| `Source/Rendering/DecorPartRuntime.cs` | 301 | `DecorPartRuntime` | 装饰贴纸/虚拟部位注册补救（`AddPartPrefix`）、三视图隔离与自定义 Tooltip（`DrawTooltipsPrefix`） |
| `Source/Rendering/PartTuningAndAutoCorrect.cs` | 308 | `PartTuning`, `AutoCorrect` | 单部位微调绘制缓存（监听 `HairTuning.Version`，灰度件继承基础部位参数）与 Follow 部位一次性对齐矫正 |

### 1.4 `Source/Diagnostics/`（2 个文件）
| 文件 | 行数 | 核心类型 | 职责 |
|---|---:|---|---|
| `Source/Diagnostics/DbgFile.cs` | 166 | `Dolls.DbgFile` | 独立调试日志通道 `Config/NHTCD_Debug.log`（8 MB 滚动、16 MB 上限、缓冲批量写盘；`DebugOn` 关时零开销） |
| `Source/Diagnostics/Diag.cs` | 203 | `NHTCD_Diag` | `[StaticConstructorOnStartup]` 诊断 dump（仅 `Dolls.DebugOn` 开启时运行） |

---

## 2. 全部 Harmony 补丁总表（3 个 Harmony 实例）

### 2.1 `ShaderLoadGuard`（仅 1.7，`atian.nht.customdolls.shaderguard`）
- `CustomDollsMod` 构造函数安装 → Prefix `Verse.ShaderTypeDef.get_Shader`：仅在 `LongEventHandler` 加载期接管，加载后零开销 `return true`。

### 2.2 `Bootstrap`（主实例，`atian.nht.customdolls`，`[StaticConstructorOnStartup]`）

| 上游目标方法 | 补丁回调类与方法 | 职责 |
|---|---|---|
| `DollRenderContext.GetMainDoll(...)` | `Bootstrap.GetMainDollPostfix` | 按规则与 `DollScopeExtension` 替换自定义种族娃娃 |
| `DollManager<HumanlikeDoll\|HandDoll\|FeetDoll>.GetDoll(...)` | `Bootstrap.BodyAliasPrefix` | `BodyAliasDef` 附加形态映射到主形态 |
| `DollDrawer.GetXenotype(Pawn)` | `Bootstrap.GetXenotypePrefix` | 异种识别兼容 |
| `BodyPartIndexesRemap.Solve(Pawn)` | `Bootstrap.SolvePostfix` | 补全 64 号之后自定义部位索引重映射 |
| `NewTabViewRenderer.WindowWidthFor(Pawn)` | `Bootstrap.WindowWidthForPostfix` | 为配置了自定义娃娃的非类人/机械体放宽宽度 |
| `NewTabViewRenderer.DrawWindow` & `Patches+DrawHediffListing_Patch.Prefix` | `Bootstrap.NonHumanlikeToHideDollTranspiler` | 仅放行有自定义娃娃的非类人单位 |
| `DollPartRenderer/DollDrawer.IsApparelCoversPart` & `CalcArmorCover` | `Bootstrap.ApparelNullGuard*Prefix` | 对 `pawn.apparel == null` 做空指针保护 |
| `Doll.GetOutlineRect(Rect)` | `Bootstrap.GetOutlineRectPostfix` | 应用 `DollOutlineExtension` 轮廓偏移缩放 |
| `DollWidget.DrawMainDoll` | `HairFix.Prefix` / `HairFix.Postfix` | 主绘制帧上下文建立、前后发与置顶部位绘制 |
| NHT 汇编内所有 `DrawDoll` | `HandOverrideRuntime.DrawDollPrefix` / `DrawDollPostfix` | 改写并还原手/脚局部娃娃 `bodyPartId` |
| NHT 汇编内所有 `DrawPart` | `HairFix.PartPrefix` / `HairFix.PartPostfix` | 编排变体/手部/着色/Halo/缺失/骨骼器官/装饰/眼部与发型插层 |
| NHT 汇编内所有 `get_ShowEyes` | `EyeDisplayRuntime.ShowEyesPostfix` | 强制显示眼睛支持 |
| NHT 汇编内所有含 `Draw` + `Hair` 的方法 | `HairFix.HairDrawPrefix` | 按开关拦截原版白发避免重叠 |
| `DollPartRenderer.DrawHeadOverlay` | `HairFix.HeadOverlayPrefix` | 拦截头部缺失剪影与头饰冲突 |
| `DollWidget.DrawTooltips` & `Doll.AddPart` | `DecorPartRuntime.DrawTooltipsPrefix` / `AddPartPrefix` | 装饰部位悬停提示与注册补救（`DebugOn` 时额外挂接 `Bootstrap.Tooltip*Diag*`） |

### 2.3 `HitboxOffsetBootstrap`（`NHT_CustomDolls.HitboxOffset`，`[StaticConstructorOnStartup]`）
- `HitboxOffsetPatch.Prefix`/`Postfix`（挂接 `DollDrawer`/`DollPartRenderer.DrawPart` 全重载，`HigherThanNormal`）+ `HitboxOffsetPatch.ContractedPostfix`（`Verse.GenUI.ContractedBy`）。
- `ArmorIconOffsetPatch.PrefixRenderer`/`PostfixRenderer` & `PrefixDrawer`/`PostfixDrawer`（检测宿主原生未读 `notifyPosition` 时启用）。

---

## 3. 热路径缓存与性能设计要点

健康面板打开期间绘制函数以 **60–144+ Hz** 触发（每帧 Layout + Repaint）：
- **零热路径反射**：`DollPartReflection`、`ShaderLoadGuard`、`BoneOrganRuntime`、`DecorPartRuntime`、`PartTuning`、`AutoCorrect`、`HitboxOffsetPatch`、`NHTCD_Diag` 全部静态缓存反射句柄。
- **值类型复合键**：`TextureEffects`（`TintTexKey`/`RotTexKey`）与 `PartTintAndFollowRuntime`（`TintPartKey`/`HaloMatchKey`）均使用实现 `IEquatable<T>` 的 `struct` 避免装箱与字符串分配。
- **版本号驱动失效**：`PartTuning` 监听 `HairTuning.Version`；关闭 `Dolls.DebugOn` 时 `DbgFile` 与 `NHTCD_Diag` 零开销早退。
