# NHT_CustomDollTest — AI 应用操作规范（AGENTS.md）

> 语言切换：**简体中文** | [English](AGENTS.en.md)
> 适用范围：`c:/Misaki/Game/RimCrow/mods/NHT_CustomDollTest`（`atian.nht.customdollsTest`，`Nice Health Tab` 自定义种族娃娃扩展模组 + 本地可视化解剖编辑器）。
> 本文件为最高优先级工作区常驻规范，面向所有 AI Agent（Antigravity / Codex / Cursor / Claude Code 等）。

---

## 1. 零浪费阅读铁律与受控兜底遍历

为避免无意义地消耗 Token，**严禁一上来就对仓库、`Editor/js/`（52 个模块）、`Source/`（35 个模块）、`Patches/`、`Textures/` 或 `Editor/canvases/` 执行盲目递归遍历**；**禁止**通读 3.31 MB 的 `Editor/data/nht-imgs.json` 或逐个打开无关模块。

**标准代码定位顺序（三步升级）：**
1. **先查结构文档路由**：优先查下表 `1.1 编辑器结构文档`（`Editor/docs/`）或 `1.2 模组侧结构文档`（`Source/docs/`）定位目标文件、导出符号与行号区间；
2. **再做定向检索**：若文档未直接列出具体符号，优先用关键字/符号/本地化键/Def 名做定向搜索（如 `Select-String`、`rimarcho:search_files`、`rimarcho:read_source`）；
3. **穷尽定向查找后的受控遍历兜底**：**仅当依次尝试结构文档定位与多种定向检索后仍未找到目标代码时，允许回退到目录遍历**。兜底遍历须限定到相关代码子目录，且**始终排除大体积个人/素材目录**（`Editor/canvases/`、`Editor/assets/`、`Editor/history/`、`Textures/`，并跳过 `Editor/data/nht-imgs.json`）；若因此发现文档遗漏的新入口或结构，须按第 4.4 条及时回填文档。

### 1.1 编辑器结构文档直达路由（修改 `Editor/` 前必读对应单份文档）

编辑器总入口：[Editor/docs/README.md](Editor/docs/README.md)（中文总览：[Editor/docs/zh/README.md](Editor/docs/zh/README.md) ｜ English：[Editor/docs/en/README.md](Editor/docs/en/README.md)）

| 任务涉及领域 | 先读结构文档（定位到具体文件与导出符号后再读源码） |
|---|---|
| 页面骨架、DOM 锚点、SVG 图标、CSS 样式、级联或 `z-index` | [Editor/docs/zh/01-html-and-css.md](Editor/docs/zh/01-html-and-css.md) |
| 内置原版数据 Schema、全局状态 `S`/`RT`、i18n、贴图缓存、几何与命中框、撤销栈 | [Editor/docs/zh/02-data-and-core.md](Editor/docs/zh/02-data-and-core.md) |
| 画布/部位模型、64 槽位对照、第二套骨骼、来源模板、适用体型、发型、颜色异种、基因烘焙、旋转烘焙与校验 | [Editor/docs/zh/03-domain-modules.md](Editor/docs/zh/03-domain-modules.md) |
| 分文件保存 `canvases/`、项目 IO、素材存储、`Textures/Custom` 裁剪/灰度/蒙版/清理、XML 补丁导出、种族导入、Git 同步 | [Editor/docs/zh/04-services-and-io.md](Editor/docs/zh/04-services-and-io.md) |
| 面板渲染、舞台、细节小窗、Alpha 穿透命中、拖拽/快捷键、384 个 `[data-act]` 动作注册表 | [Editor/docs/zh/05-ui-and-events.md](Editor/docs/zh/05-ui-and-events.md) |
| `NHT-Anatomy-Editor.exe` WebView2 宿主桥（`HostApi.cs`）与 `serve.ps1` 全部 41 个 HTTP 接口 | [Editor/docs/zh/06-host-and-server.md](Editor/docs/zh/06-host-and-server.md) |

### 1.2 模组侧结构文档直达路由（修改 `Source/`、`Defs/`、`Patches/`、`Languages/` 前必读）

模组侧总入口：[Source/docs/README.md](Source/docs/README.md)（中文总览：[Source/docs/zh/README.md](Source/docs/zh/README.md) ｜ English：[Source/docs/en/README.md](Source/docs/en/README.md)）

| 任务涉及领域 | 先读结构文档（定位到具体子目录、文件、类或 XML 契约后再读源码） |
|---|---|
| 模组与 `Source/` 6 层目录拓扑、`LoadFolders.xml` 1.6/1.7 双版本加载、启动与渲染生命周期 | [Source/docs/zh/README.md](Source/docs/zh/README.md) |
| `Source/Defs/`（13 个 `public` `Def`、9 个 `DefModExtension`）、`Defs/`、`Patches/nht-*.xml` 与 `Languages/` 双语体系 | [Source/docs/zh/01-defs-and-xml-contract.md](Source/docs/zh/01-defs-and-xml-contract.md) |
| `Source/Core/`、`Patches/`、`Rendering/`（`HairFix` 4 分片 + 10 个独立运行时类）、`Diagnostics/`、`RjwLayoutPatch/` 与全部 Harmony 补丁总表 | [Source/docs/zh/02-runtime-and-harmony.md](Source/docs/zh/02-runtime-and-harmony.md) |
| `Source/UI/`（`DollSettingsUI`/`NhtUi`/`HairAdjustWindow`/`HairWarnWindow`）、`build-1.6.ps1`/`build.ps1` 递归构建与 `/langversion:5` | [Source/docs/zh/03-settings-ui-and-build.md](Source/docs/zh/03-settings-ui-and-build.md) |

> **`Source/` 六层 + 独立补丁速查（35 + 1 个 `.cs`）**：`Core/`(6) · `Defs/`(4) · `Patches/`(5，含 [Bootstrap.cs](Source/Patches/Bootstrap.cs) 与 [ShaderLoadGuard.cs](Source/Patches/ShaderLoadGuard.cs)) · `Rendering/`(14) · `UI/`(4，含 [DollSettingsUI.cs](Source/UI/DollSettingsUI.cs)) · `Diagnostics/`(2) · [build-1.6.ps1](Source/build-1.6.ps1) / [build.ps1](Source/build.ps1) · 独立内置补丁 `RjwLayoutPatch/`([LayoutPatch.cs](Source/RjwLayoutPatch/LayoutPatch.cs) + [build.ps1](Source/RjwLayoutPatch/build.ps1))

---

## 2. RimArcho、RimArcho MCP 与 `rimworld-probe` Skill 强制规范

本机已安装 RimArcho（`C:\Misaki\Game\RimArcho`，`archo.exe mcp --tools all` 已启用全部 50 个 MCP 工具），且内置探针技能已同步至工作区 [`.agents/skills/rimworld-probe/SKILL.md`](.agents/skills/rimworld-probe/SKILL.md)。完整离线速查与工具分类见 **[`.agents/references/rimarcho-guide.md`](.agents/references/rimarcho-guide.md)**（需要时按需读取）。

### 强制规则
1. **游戏侧问题优先走 `rimarcho` MCP**：涉及 `Player.log` 分析、报错归因、Def/Patch 冲突、Harmony 补丁链、反编译原版/上游 Mod 源码、Mod 列表检查或游戏试运行时，**优先使用 `rimarcho` MCP 工具**，不得手翻万行原始日志或凭空猜测。
2. **先 `status`、查错先 `diagnose`**：首次处理游戏侧问题先调 `rimarcho:status`；分析报错/崩溃前先读 `rimarcho:guide(topic="diagnose")`，随后 `analyze_log` → `analyze_log(cluster="E<n>")`。无源码/文件实证时，**严禁将 `patcher`、`mentioned` 或基础框架（Harmony/HugsLib/VEF）判为元凶**。
3. **防止 24 KB 截断**：`rimarcho` 工具单次输出上限 24 KB，查询必须传 `mod=`、`target=`、`cluster=`、`pattern=` 窄化范围，禁止盲传 `all=true`；具体工具参数用 `rimarcho:guide(topic="<tool>")` 现查。
4. **实机复现与验收使用 `rimworld-probe` Skill**：当静态读码与日志无法定案，或需要真实进入游戏验证视觉/行为修复时，加载工作区技能 [`.agents/skills/rimworld-probe/SKILL.md`](.agents/skills/rimworld-probe/SKILL.md)（按其流程在游戏和模组目录**之外**建沙盒、先跑 smoke test、读 `[Probe]` 日志与截图、清理**只能**用 `node scripts/probe.mjs clean`；本机 `.NET SDK` 位于 `C:\Users\atian\.dotnet`，执行 `probe.mjs build` 前将其加入 `PATH` 并设 `DOTNET_ROOT`）。
5. **严禁直接改动 Steam 工坊目录**：如需修改或测试第三方工坊 Mod，必须先 `pin_mod` 生成锁定副本，改副本后用 `test_run` 验证。
6. **破坏性 MCP 工具先预览再获批**：调用 `save_loadout`、`launch_game`、`manage_plans`、`manage_packs`、`manage_saves`、`manage_library`、`manage_subscriptions`、`manage_textures`、`manage_looks`、`manage_hidden`、`resolve_identity`、`repair_links`、`maintenance`、`publish_mod`、`set_mod_settings`、`set_player_data` 前，**必须先展示 dry-run（若有）并取得用户明确同意**。

---

## 3. 性能与优化红线（所有改动必守）

### 3.1 游戏端 C# 热路径（`OnGUI` / `DoWindowContents` / `DrawPart` / Harmony）
健康面板打开期间绘制函数会以 **60–144+ Hz** 触发（每帧 Layout + Repaint 两次）：
- **零每帧堆分配（Zero per-frame GC）**：热路径中严禁使用 LINQ（`Where`/`Select`/`ToList`）、严禁 `new List/Dictionary`、严禁 `Regex`、严禁在无开关保护下做字符串拼接或格式化。
- **严禁热路径反射**：`AccessTools.Field`/`Method`/`TypeByName` 一律缓存为 `static readonly`，不在绘制/Tick 中重复查找。
- **贴图与查询必须缓存**：贴图统一走 `CachedTex` / 缓存字典，禁止每帧调 `ContentFinder.Get`、`GetPixels`、`EncodeToPNG` 或磁盘 IO；按 `Pawn`/`BodyPartRecord` 的热点查询使用字典或 `ConditionalWeakTable` 缓存并做好防泄漏。
- **低成本早退优先**：先判定最便宜的布尔开关与 `null` 检查，再进入复杂分支。
- **调试日志零开销**：所有 `Diag` / `DbgFile` 日志必须先判断调试开关再构造消息字符串。
- **加载期安全**：不得在 `ThingDef.PostLoad` 期间提前触发 `ContentFinder` 或上游 NHT `Assets` 静态构造（保持 [ShaderLoadGuard.cs](Source/Patches/ShaderLoadGuard.cs) 语义）。

### 3.2 编辑器前端（`Editor/js/` & `Editor/serve.ps1`）
- **高频交互禁止全量重建**：`pointermove`、`wheel`、`input` 期间只允许就地更新 DOM/transform（`paintPart`、`syncNums`、`syncHairSwitches`），严禁触发 `renderAll()` 或重建整棵部位树/属性面板。
- **保持零构建五层 ESM 边界**：严禁把 JS、CSS 或 base64 数据重新内联回 [Editor/anatomy-editor.html](Editor/anatomy-editor.html)；禁止新增顶层 DOM 副作用（统一进 `bind*Events()`）和运行时函数猴子补丁；跨模块可变状态统一放 `RT`（`js/core/state.js`）。
- **保持静态资源缓存性能**：`Editor/serve.ps1` 静态文件必须维持 `ETag` + `304 Not Modified`，严禁恢复每请求发送 `Clear-Site-Data: "cache"`。
- **单画布保存必须增量**：`Ctrl+S`（保存画布）只落盘当前画布 JSON 并通过 `mergeCanvasEntryInIndex` 增量更新 `index.json`，禁止重写未修改画布。

### 3.3 XML 补丁与贴图资源
- `Patches/*.xml` 的 XPath 必须精确指向目标 Def（如 `Defs/NiceHealthTab.DollDef[defName="..."]`），禁止 `//*` 全库通配扫描。
- 避免向 `Textures/Custom/` 写入未引用的冗余大 PNG；涉及显存优化时可结合 RimArcho `manage_textures`（DDS）方案提示用户。

---

## 4. C# 编译、双版本兼容与本地化硬约束

1. **`/langversion:5` 语法红线（极高频踩坑！）**：
   - 本模组 `Source/build.ps1` 与 `Source/build-1.6.ps1` 均使用 `csc.exe /langversion:5`。
   - **严禁使用 C# 6+ 语法**：禁用 `?.`、`??=`、`$""` 字符串插值、`nameof()`、表达式体成员 `=>`、`out var`、模式匹配、`tuple`、以及返回 `ref` 的 `AccessTools.FieldRef<T, V>`（会触发 `CS0648`）。
   - **1.7 严禁使用 `HashSet<T>`**：`build.ps1` 同时引用 `System.Core.dll` 与 .NET 10 `System.Private.CoreLib.dll`，使用 `HashSet<T>` 会触发 `CS0433` 冲突，请统一用 `Dictionary<T, bool>` 替代。
2. **1.6 + 1.7 双版本必须同步构建**：
   - 修改 `Source/**/*.cs` 后，**必须同时跑通对应双版本脚本**（主脚本均自动递归扫描 `Source/` 并排除 `bin`/`obj`/`build*`/`docs`/`RjwLayoutPatch`）：
     - 1.6（Mono，定义 `NHT_16` 并自动排除 `ShaderLoadGuard.cs`）：`powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` → 输出 `1.6\Assemblies\NHT_CustomDolls.dll`
     - 1.7（Waylith）：`powershell -ExecutionPolicy Bypass -File Source\build.ps1` → 输出 `1.7\Assemblies\NHT_CustomDolls.dll`
     - 独立内置补丁（修改 `Source/RjwLayoutPatch/LayoutPatch.cs` 时）：`powershell -ExecutionPolicy Bypass -File Source\RjwLayoutPatch\build.ps1` → 同时输出 `1.6\Assemblies\NHT_RJW_LayoutPatch.dll` 与 `1.7\Assemblies\NHT_RJW_LayoutPatch.dll`（支持 `-Target 1.6|1.7|all` 与 `-OutDir`）
   - **与第三方 Mod 区分**：本模组无 `.csproj`，用上述两脚本构建；若重编**第三方带 `.csproj` 的 Mod**，遵循 RimArcho `guide(topic="rebuild")` 使用 `C:\Users\atian\.dotnet\dotnet.exe build`。
   - **DLL 占用保护**：游戏运行时 `1.7/Assemblies/NHT_CustomDolls.dll` 被进程锁定，可先传 `-OutDir <临时目录>` 验证编译，待用户关闭游戏后再写入正式目录。
3. **中英双语本地化 100% 同步**：
   - 凡在 `DollSettingsUI.cs` 或 C# 中增删改 `NHTCD_*` 键，必须同步修改 [Languages/ChineseSimplified/Keyed/NHTCD.xml](Languages/ChineseSimplified/Keyed/NHTCD.xml) 与 [Languages/English/Keyed/NHTCD.xml](Languages/English/Keyed/NHTCD.xml)，并校验 XML 合法性与双语键集合完全一致。
4. **新结构强制回填（结构文档 + AI 操作规范同步）**：
   - 凡新改动引入或调整了**新目录、新文件/模块、新顶层 C# 类或运行时子系统、新 Harmony 补丁入口、新自定义 `Def`/`DefModExtension`、新 `serve.ps1`/`HostApi` 接口、新设置分区，或新构建/性能/安全约束**，必须在交付前同步回填对应文档，严禁“只改代码不更新文档”：
     - 模组侧结构变动 → 同步更新 `Source/docs/zh/` 与 `Source/docs/en/`；
     - 编辑器侧结构变动 → 同步更新 `Editor/docs/zh/` 与 `Editor/docs/en/`；
     - 涉及目录拓扑、路由入口、编译/运行时红线或 AI 工作流规则 → 同步更新 [AGENTS.md](AGENTS.md)、[AGENTS.en.md](AGENTS.en.md) 与 [Editor/ui/file-notes.html](Editor/ui/file-notes.html)。

---

## 5. 数据安全边界与交付前验证清单

### 数据安全红线
- 未经用户明确指示，**禁止改动或提交**用户个人运行/画布数据：`Editor/canvases/*.json`、`Editor/nht-project.js`、`Editor/assets/`、`Editor/history/`、`Editor/meta/`、`Textures/Custom/`。自动化浏览器测试产生的临时画布/基准文件变更必须在收尾前还原。
- 禁止把开发/AI 规范文件（`AGENTS*.md`、`CLAUDE.md`、`.agents/`、`Source/`）打入玩家发布包（已由 `Editor/serve.ps1` `/__modzip` 与 `HostApi.cs` 过滤保护）。

### 交付前分级验证
- **改 C#**：`build-1.6.ps1` + `build.ps1` 均 0 错误 + 热路径零每帧分配自检 +（必要时）`rimarcho:test_run` 或 `rimworld-probe` 实机验证。
- **改编辑器 JS / CSS**：`node --check --input-type=module` 全量通过 + 导入/导出及未绑定引用检查 + 本地 `serve.ps1` 浏览器实机验证（0 Console Error、0 4xx/5xx、还原测试副作用）。
- **改 XML / 本地化**：XML 解析校验 0 错误 + 双语 `NHTCD_*` 键名 100% 命中 + 必要时 `rimarcho:get_patches(failed=true)` 静态复核。
- **新增/调整项目结构**：已按第 4.4 条同步回填 `Source/docs/` 或 `Editor/docs/`（中英双语）、`AGENTS.md`/`AGENTS.en.md` 与 `Editor/ui/file-notes.html`，且相对链接校验 0 断链。
