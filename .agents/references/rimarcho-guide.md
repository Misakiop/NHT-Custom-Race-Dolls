# RimArcho AI 操作参考手册（按需阅读）

> 语言切换：**简体中文** | [English](rimarcho-guide.en.md)
> 本文档供 AI Agent 在执行 **RimWorld 日志诊断、Def/Patch/Harmony 静态检查、源码反编译、Mod 列表管理与沙盒试运行** 时按需查阅，由根目录 [AGENTS.md](../../AGENTS.md) 索引引用。
> 信息来源：本机 `C:\Misaki\Game\RimArcho\README.zh-CN.md`、`rimarcho` MCP `instructions.md` 与 `guide`（`diagnose` / `errors` / `plans` / `rebuild`）。单工具完整参数请直接调用 `rimarcho:guide(topic="<tool>")`。

---

## 1. RimArcho 与 Archo Monitor 核心机制

- **统一事实源**：RimArcho 的桌面端、TUI、CLI（`archo`）与 MCP 服务（`archo mcp --tools all`）读取同一套安装数据：所有 Mod 实例、方案（Plans，含当前方案）、合并后的 Def、模拟 PatchOperation、程序集 Harmony 补丁、归因后的 `Player.log` 错误簇及反编译 C# 源码。
- **Archo Monitor（游戏内辅助 Mod）**：自动随列表加载，不改动游戏玩法，几乎零开销。它会记录 `Player.log` 无法体现的关键证据——报错当下正在加载的 XML 文件与 Def、调用栈上各方法与 Harmony 补丁归属的 Mod、以及日志停止写入后的新增报错计数。`analyze_log` 会自动结合其日志归因。
- **引用语法与结果截断**：
  - 工具返回的大纲文本中的引用标记可直接传给其他工具：`#id`、`L#id`、`pkg:<packageId>`、`ws:<workshopId>`、`def:Type/name`、`p:<hex>`、`log:E<n>`、`r:<n>`、`pattern:<id>`。
  - **单次输出上限 24 KB**：必须通过 `mod=`、`target=`、`cluster=`、`pattern=` 窄化查询，避免传 `all=true` 导致结果被截断。
  - 需要切换游戏环境或版本分析时，可传 `env` 或 `game_version` 参数。

---

## 2. RimArcho MCP 50 工具分类速查

> 本机 `mcp_config.json` 已以 `archo.exe mcp --tools all` 启动全部 50 个工具。标有 **⚠️ 破坏性** 的工具会写盘、启动游戏或难以撤销，**调用前必须先展示 dry-run（若有）并征得用户明确同意**。

| 分类 | 工具清单 | 典型用途 |
|---|---|---|
| **总览与帮助** | `status`、`guide`、`scan` | 会话起手查全局状态；`guide(topic=...)` 查工作流或单工具参数；增删 Mod 文件后执行增量 `scan` |
| **日志归因与历史** | `analyze_log`、`list_changes`、`list_operations`、`plan_history` | 聚类分析 `Player.log`（或 `text=` 粘贴日志）；排查“之前正常现在坏了”时的 Mod 变更与操作记录 |
| **静态分析与读源码** | `find_mods`、`get_mod`、`get_description`、`get_def`、`get_patches`、`get_harmony`、`explain_relation`、`list_problems`、`search_files`、`read_source` | 查 Mod 实例/路径/`build:` 信息、查合并后 Def、查失败 Patch（`failed=true`）、查目标方法 Harmony 补丁、反编译原版（`game=true`）或 Mod DLL 源码 |
| **存档与配置读取** | `list_saves`、`get_save`、`get_mod_settings`、`list_library`、`list_looks`、`estimate_memory`、`check_links`、`preview_uninstall` | 对比存档 Mod 差异、查 Mod 设置、盘点本地 Mod 副本、检查贴图覆盖、估算内存/显存占用 |
| **安全编辑与试运行** | `edit_loadout`、`pin_mod`、`unpin_mod`、`test_run`、`manage_rules`、`ignore_problem`、`mute_version_warnings`、`exchange_list`、`draft_feedback` | 编辑当前方案（不写游戏文件，可 `checkout` 回退）；`pin_mod` 锁定工坊 Mod 副本以便安全修改；`test_run` 隔离试运行并收集错误 |
| **⚠️ 破坏性工具（须先确认）** | `save_loadout`、`launch_game`、`manage_plans`、`manage_packs`、`manage_saves`、`manage_library`、`manage_subscriptions`、`manage_textures`、`manage_looks`、`manage_hidden`、`resolve_identity`、`repair_links`、`maintenance`、`publish_mod`、`set_mod_settings`、`set_player_data` | 写 `ModsConfig.xml`、启动游戏、转换/撤回 DDS 贴图、修改 Mod 配置、移动/下载/发布 Mod 等 |

---

## 3. 标准诊断工作流（`guide topic=diagnose` 精要）

遇到游戏红字报错、补丁失败或崩溃时，**严格按以下 6 步取证，禁止凭猜测归因**：

1. **从错误簇出发**：用户贴了日志就调 `analyze_log(text=...)`，否则直接 `analyze_log` → 对目标簇调 `analyze_log(cluster="E<n>")`。
   - 严格区分候选角色：`source`（自身代码/数据引发）、`list-modifier`（改动遍历中的 comp 列表）、`patcher`（仅在栈帧挂了 Harmony 补丁）、`dependency`（缺失/未启用前置）、`mentioned`（仅在文本或底层栈出现）、`listed`（仅补丁了调用方，非候选）。
   - **铁律**：无进一步源码/文件证据时，**绝不把 `patcher`、`mentioned` 或基础框架（Harmony / HugsLib / VEF）判为元凶**；无任何源码/Def 指向时应坦诚结论为 **未定（undecided）**。
   - **不要轻易豁免调用方**：当异常抛在原版或他方代码内部时，需比对调用方传入的参数与被调方原版契约（`read_source(game=true, type=..., all=true)`）。
2. **确认实例状态**：用 `get_mod` 核实精确实例 `#id`、是否启用、加载序号、磁盘路径及同源多副本。
3. **按故障类型分流取证**：
   - **XML 故障**（PatchOperation 失败、交叉引用缺失、父 Def 缺失/重复）：调 `get_patches(failed=true)`、`get_def`、`search_files`。重点区分原因码：`target-inactive` / `target-missing` / `unguarded-optional`（未启用目标 Mod 的兼容补丁，通常无害）、`target-later`（加载顺序问题）、`stale-name` / `node-absent`（目标已启用但补丁过时）、`folder-inactive`（LoadFolders 未触发）、`wrong-version-route`（自身目录布局错误）。
   - **材质/图标故障**（`_MainTex`、`ResolveIcon`）：先查 XML（`search_files` 查有 `uiIconColor` 但缺 `uiIconPath`/`texPath`）；注意 `Material 'SolidColorMat-…'` 属于已知噪音，无对应 Def。
   - **C# 异常 / Tick 崩溃**：对每个被补丁栈帧调 `get_harmony(target=...)` → `read_source(type=...)`。遇到 `Collection was modified` 时优先看簇内 `list-modifier`，若为空则全局搜索 `read_source(search="AllComps.Remove(", scope="active")`；若目标由 `TargetMethod()` 动态选择，改调 `get_harmony(mod=...)` 并读补丁类源码。
   - **程序集加载故障**（`ReflectionTypeLoadException`、`TypeLoadException`、静态构造失败）：看消息点名的 DLL/类型以及哪个已启用 Mod 加载了它；命名空间 `Harmony`（0Harmony 1.x）说明是旧版编译产物，并非缺前置。
   - **混合故障**：先查 `get_patches(failed=true)` 确认 XML 侧已正确加载，再查 C#。
4. **静态体检**：调 `list_problems` 获取依赖/不兼容/顺序/Def 覆盖/补丁失败/Harmony 冲突全貌；两 Mod 关系用 `explain_relation`。
5. **结构化汇报**：写明失败阶段、分类（XML/Assembly/Mixed）、精确 Mod 实例与路径、文件+行号或类+方法、根因、各相关 Mod 角色（cause / dependency / observer）及最小修复方案。涉及双 Mod 协作触发（A 破坏前置、B 抛出异常）时须两者并列报告。
6. **回归追溯**：若此前正常，调 `list_changes`、`plan_history(action="diff")` 与 `list_operations` 定位变化点。

---

## 4. 常见非核心报错分类（`guide topic=errors` 精要）

- **存档加载（~21%，`pattern:g:save.*`）**：旧存档残留已移除 Mod 的引用，用 `get_save` 对比即可，**不要因此停用正常 Mod**。
- **Config error（~9%，`g:xml.config-error`）**：用 `get_def` 确认定义方与补丁方，通常无害。
- **贴图缺失（~5%，`g:asset.*`）**：用 `search_files` 查路径是否存在或大小写不一致；所有已装 Mod 都不含的贴图不能归咎于某 Mod。
- **程序集加载（~4%，`g:asm.*`）**：查前置是否启用且排在前面、是否存在跨版本（如 1.6 Mono 加载 1.7 `System.Private.CoreLib` DLL）；修法为启用/更新/重编依赖，绝非改 XML。
- **已知噪音（`g:noise.*`）**：`SolidColorMat-*`、翻译错误统计、HugsLib 上传日志失败、Harmony IL dump 等默认可视为噪音。

---

## 5. 方案、修改第三方 Mod 与重编规则（`plans` / `rebuild` 精要）

- **绝对禁止原地修改 Steam 工坊目录**：Steam 自动更新会覆盖改动。修改第三方 Mod 必须先 `pin_mod` 创建锁定副本 → 修改副本 → `test_run` 验证。
- **重编第三方 `.csproj` Mod（与本模组区分！）**：
  - **本模组（`NHT_CustomDollTest`）**无 `.csproj`，使用 `Source/build-1.6.ps1` + `Source/build.ps1`（详见 [AGENTS.md](../../AGENTS.md)）。
  - **第三方带 `.csproj` 的 Mod**（`get_mod` 显示 `build:` 块，尤其是含 `Krafs.Publicizer` / `Publicize` 的项目）：**必须使用 `dotnet restore` + `dotnet build -c Release`，严禁手工 `csc` 绕过**（否则公开私有成员访问会触发 `FieldAccessException` / `MethodAccessException`）。能写成独立轻量 Harmony 补丁 Mod 时，优先于重编原 Mod。
  - 编译通过不等于运行正常：交付前务必执行 `test_run` 并结合 `analyze_log` 检查。

---

## 6. 何时使用 `rimworld-probe` Skill 及升级同步方法

- **激活时机**：当静态读代码与分析现有日志无法定案、或需要对修复结果做**真实进游戏验证（逻辑/UI 截图）**时，激活工作区技能 [`.agents/skills/rimworld-probe/SKILL.md`](../skills/rimworld-probe/SKILL.md)。
- **核心注意事项**：
  - 探针工作目录（`<work>`）必须建在**游戏目录与模组目录之外**；清理时**只能用 `node scripts/probe.mjs clean --work <work>`**，严禁手写递归删除（防止顺着 Windows Junction 误删真实游戏文件）。
  - 先跑通仅含 Harmony 的 smoke test（期望 `[Probe] RESULT smoke ok ...`），再编写 `Scenario.cs`（不直接引用被测 Mod DLL，用 `AccessTools.TypeByName` / `Call` / `Get` / `Set` 反射访问）。
  - 1.6（Unity）与 1.7（Waylith）需分别构建验证。
- **RimArcho 升级后一键同步本工作区技能**：
  ```powershell
  Copy-Item -Path "C:\Misaki\Game\RimArcho\skills\rimworld-probe\*" `
            -Destination ".\.agents\skills\rimworld-probe" -Recurse -Force
  ```
