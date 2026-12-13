# 03 · 业务领域层（`js/domain/`）结构文档

> 返回：[中文总览](README.md) | 切换语言：[English Version](../en/03-domain-modules.md)

`Editor/js/domain/` 包含 **10 个核心业务模块**，集中封装娃娃解剖编辑器的全部领域规则、状态演算与跨画布映射算法。

---

## 模块总览

| 模块 | 行数 | 导出数 | 核心领域职责 |
|---|---:|---:|---|
| [domain/model.js](../../js/domain/model.js) | 522 | 15 | 部位与画布构造、RJW 层管理、数据规范化与历史兼容迁移 |
| [domain/part-actions.js](../../js/domain/part-actions.js) | 671 | 29 | 选中/切换画布、部位增删复制镜像拆卸、部位树分组排序、装饰件与缺失隐藏规则、我的素材目录记录 |
| [domain/body-map.js](../../js/domain/body-map.js) | 756 | 25 | NHT 64 标准槽位映射、游戏 `body-map-*.json` 读取与纠偏、`defName` 净化生成 |
| [domain/skeleton2.js](../../js/domain/skeleton2.js) | 315 | 14 | 第二套骨骼（14 根完整骨骼模板）的槽位解析、套用、同步与清除 |
| [domain/template-source.js](../../js/domain/template-source.js) | 514 | 8 | 来源画布系统（将体型/器官/骨骼分类设为来源模板并跨种族套用） |
| [domain/canvas-scope.js](../../js/domain/canvas-scope.js) | 586 | 27 | 适用体型范围、默认画布优先级、完整复制、形态/种族别名与显示框↔导出 Y 偏移换算 |
| [domain/hair.js](../../js/domain/hair.js) | 1,427 | 58 | HAR 头发与原版 HairDef 规则、多组合卡 `hairSets`、后层/侧层/呆毛智能配对与参考发型 |
| [domain/variant.js](../../js/domain/variant.js) | 1,069 | 33 | 颜色异种状态、基因矩阵演算、异种专属部位与几何覆盖、异种灰度与贴图路径迁移 |
| [domain/gene-bake.js](../../js/domain/gene-bake.js) | 1,002 | 13 | HAR `bodyAddons` 多层合成烘焙、发光层 bloom 生成、`follow` 部位扫描与基因外观批量生成 |
| [domain/validation.js](../../js/domain/validation.js) | 1,063 | 15 | 旋转烘焙 `bakeRotation`、超出画布检测、基准线对比、画布健康度 `canvasHealth` 与 HAR 徽标 |

---

## 各模块详解

### 1. `domain/model.js` — 画布与部位模型
- **核心构造与查询**：`makePart`、`canvasFromBodytype`、`activeCanvas`（只读预览态优先返回 `S.preview.canvas`）、`byUid`（支持常规部位与异种专属部位）、`selPart`、`isDetached`。
- **RJW 生殖层管理**：`rjwSourceDoll`、`ensureRJW`、`removeRJW`、`rjwDefOfPart`、`isRjwBodyPartDef`、`setCanvasRJW`。
- **数据规范化与迁移**：
  - `normalizeCanvas(c)`：补齐缺失字段、校验 `hbox`、迁移旧版参数、规范 `bodyScopes` 与异种记录；
  - `migrateModPaths`：模组目录重命名时自动修正保存路径前缀；
  - `pruneGlowLayers` / `migrateVanillaFitStop`：清理历史废弃配置；
  - `applyProject(proj)` / `seedProject()`：加载已有项目或基于 5 套原版 `bodytypes` 初始化基线工程。

### 2. `domain/part-actions.js` — 部位操作与分组规则
- **部位树分组**：`KGROUPS`（`body` / `organ` / `bone` / `eye` / `decor` / `custom`）、`groupOf`、`setPartGroup`、`sortTree`、`movePartTo`。
- **装饰件与种族部位有效性**：`raceBodyPartSet`、`isDecorPart`、`decorFollowBidOf`（装饰件绑定跟随受伤部位）、`missingHideBidOf`（部位缺失联动隐藏）、`decorModeOf`、`applyRaceBodyPartValidity`（标红当前种族 BodyDef 中不存在的部位）。
- **核心编辑命令**：`select`、`switchCanvas`、`revealKindLayers`、`addPart`、`addAsset`、`addEmptyPart`、`assignAssetTo`、`addPreset`、`detachPart`、`reattachPart`、`deletePart`、`duplicatePart`、`mirrorPart`。
- **我的素材多级导入目录**：`registerCustomAsset`、`restoreCustomAssets`、`ensureMineImportDirs`、`recordMineImportTarget`、`collectMineImportFolders`、`resolveMineCanonicalPath`、`refreshMineDiskFolders`、`addAssetFiles`。

### 3. `domain/body-map.js` — NHT 槽位对照与 `defName` 规范
- **64 标准槽位体系**：`HUMAN_PARTS`、`HUMAN_SLOTS`、`NHT_SLOT_DEFS` 与游戏侧 DLL 的 `NHT_SLOT_DEFS` 保持完全一致；自定义种族多余部位统一自 `64` 起分配。
- **对照表与自动纠偏**：
  - `loadBodyMap` / `loadRaceRemaps`：从 `Editor/meta/body-map-<BodyDef>.json` 读取游戏端写出的权威对照表；
  - `nhtSlotMap`、`migrateRaceBids`、`fixBidsWithMap`、`applyBodyMapFix`、`remapFromBodyParts`、`raceBodyRemap`、`ensureRaceRemap`：幂等将“BodyDef 原始下标”迁移至“NHT 槽位号”；
  - `syncBodyPartsFromGame` / `rebuildBodyParts` / `reimportRaceBodyParts`：同步 64+ 扩展部位以启用游戏内悬停文字。
- **RimWorld 安全 `defName`**：`safeDefName`、`defNameSlug`（中文转稳定 `uXXXX` 编码）、`partDefName`、`defNameFor`、`exportBid`、`bodyPartList`、`bidLabel`。

### 4. `domain/skeleton2.js` — 第二套骨骼系统（14 根骨骼）
- 以 `SKEL2_SRC_DOLL`（Milian 源头画布的 14 根完整骨骼：`SKEL2_BONES`）为母版，按解剖学键匹配目标种族画布骨骼槽位（过滤翅膀/尾巴/耳/角等附肢骨）。
- 提供 `skel2Source`、`skel2State`、`skel2ResolveSlot`、`applySkel2`（保留原有 3 根基础骨骼原图以便还原，并物化其余 11 根）、`syncSkel2FromSource`、`clearSkel2`、`setCanvasSkel2`。

### 5. `domain/template-source.js` — 来源画布系统（Template Source）
- 允许将任意画布的 `body` / `organ` / `bone` 分类标记为模板来源（`TPL_CATS`），跨画布按解剖学键与左右配对规则自动对齐套用。
- 核心算法：`tplPartAnatomy`（兼容中英文名、缩写 `LClavicle/LHA/LFE` 与机械体/合成体 BodyDef）、`tplAnnotatedParts`、`tplResolveTargetBoneBid`、`applyTemplateSource`、`clearTemplateSource`、`modalTplPick`。

### 6. `domain/canvas-scope.js` — 适用体型、别名、画布注入与显示框换算
- **适用体型与默认胜出者**：`NHT_BODY_SCOPES`（`Male`/`Female`/`Fat`/`Hulk`/`Kid`）、`normalizeBodyScopes`、`resolveRaceScopeWinners`、`toggleCanvasDefault`、`duplicateFullCanvas`。
- **选择画布注入与贴图路径复用（`texRef`）**：`modalCanvasInject`、`renderCanvasInjectList`、`injectFromCanvas`（将另一张画布的部位、布局/轮廓、发型参数与异种变体注入当前画布，自动按 BodyPartDef / 左右侧 / 标准解剖学槽位映射，目标 BodyDef 不存在的部位标记 `injectMissing`/`raceOff` 沿用原有标红关闭与还原逻辑）；`duplicateFullCanvas`、`canvasFormDupDo` 与 `injectFromCanvas` 会为部位与异种记录写入 `texRef: { img, gray }`，只要未手动修改贴图就始终沿用复制源的贴图与灰度路径、不重复保存。
- **形态与种族别名弹窗**：`canvasAliasModal/Do`、`canvasRaceAliasModal/Do`、`canvasFormDupModal/Do`、`bindCanvasScopeEvents`（监听 BodyDef 下拉切换与注入弹窗过滤/选项）。
- **显示高度 ↔ 导出 Y 偏移唯一换算口径**：基准 `DISPLAY_BASE_H = 890`、比例 `DISPLAY_EXPORT_SCALE = 1.259`，导出 `displayHeightFromOffset`、`displayOffsetFromHeight`、`displayApplyHeight`、`displayApplyOffset`、`syncDisplayConversionRows`、`normalizeBox`、`syncDisplayBox`、`placeDisplayBox`。

### 7. `domain/hair.js` — HAR / 原版发型与参考发型系统
- **HAR vs 非 HAR（原版 HairDef）判定**：`isVanillaHairRace`、`detectHarHair`、`loadHairMap`/`applyHairMap`（读取游戏端 `hair-map.js` 权威判定）、`harHairOf`、`hairColorModeDefaultOn`/`hairColorModeOn`。
- **多发型组合卡（`hairSets`）**：支持为同一画布配置多套自定义发型图层组合（`hairSetsOf`/`activeHairSet`/`hairSetEffFit`/`syncHairSetFitLive`/`hairLayersHTML`）并归档至 `Custom/`（`archiveHairTextureToCustom` / `archiveHairSetToCustom` / `importHairLayerFiles`）。
- **多层智能配对**：`findBackHair`（后脑层，结合种族 XML 学到的 `HAIR_BACK_DIRS` 与命名规则）、`findSideHair`（侧层）、`ahogeKeyOf`（呆毛编号配对）。
- **参考发型（仅视觉对齐，不导出）**：`saveRefForCanvas`/`syncRefForCanvas`（按画布独立记忆）、`applyHair`、`setHairZ`、`hairFit`/`saveHairFit`/`nudgeHair`/`resetHairFit`。

### 8. `domain/variant.js` — 颜色异种与专属部位
- **异种状态与基因矩阵**：`variantState`、`sameGeneSet`、`geneCellVariant`、`geneMatrixData`、`presetGenes`、`geneDotColor`、`glowTint`。
- **覆盖记录与专属部位（t52 / t58）**：`variantPartRec`、`variantExtraPart`、`variantExtraAsPart`、`variantExtraParts`、`variantOverCount`、`variantPreviewImage`（兼容基础部位覆盖与异种专属装饰部位）。
- **异种导入与贴图规范化**：`collectVariantSources`（扫描 HAR `<body>` Hediff、Biotech `XenotypeDef`、同身体子型号分叉与外观 `HediffDef`）、`autoGuessAppearanceTextures`、`importVariantFolder`、`saveVariantTexture`、`regenVariantGrays`、`migrateVariantGrays`、`migrateVariantPaths`。

### 9. `domain/gene-bake.js` — 基因外观与 `bodyAddons` 图层烘焙
- 读取种族模组文件夹，解析 `bodyAddons` 多层条件（`bodyTypeMatches`、`addonsForPart`、`addonLayerOptions`、`comboProduct`）。
- 在离屏 Canvas 上执行多层图像叠加（`bakeAddonLayers`）与独立发光柔光层生成（`softGlowTexture`、`ensureEmptyTexture`），输出至 `Textures/Custom/`。
- `scanFollowParts` / `markFollowParts` 自动识别与头部/身体联动的 `follow` 部位；`buildGeneLooks` 为主入口；`bindGeneBakeEvents` 处理基因组合实时切换。

### 10. `domain/validation.js` — 旋转烘焙、基准线与画布健康检查
- **旋转烘焙（`bakeRotation`）**：按部位真实旋转角度将贴图（及伴生蒙版）无变形烘焙为新 PNG，保存到规范的 `Custom/<画布>/` 路径，同步更新尺寸、判定框并归零角度。
- **溢出与全量校验**：`gameCanvasOf`、`overflowParts`、`loadTexIndex`/`texOnDisk`、`validateAll`。
- **基准线与健康度（`canvasHealth`）**：`computeBaseline`/`loadBaseline`/`baselineDiffs` 统计同类画布多数派参数；`canvasHealth` 输出红/黄/信息级问题清单，驱动舞台右上角 `#harBadge` 徽标（`updateHarBadge`）、左侧画布卡片角标（`updateCanvasCardWarn`）与异种色块条（`updateVariantDock`）。
