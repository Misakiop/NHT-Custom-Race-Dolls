# RimArcho AI Operational Reference (On-Demand)

> Language: [简体中文](rimarcho-guide.md) | **English**
> Read on demand when performing **RimWorld log diagnostics, Def/Patch/Harmony static checks, source decompilation, mod list management, or sandbox test runs**. Indexed by [AGENTS.en.md](../../AGENTS.en.md) / [AGENTS.md](../../AGENTS.md).
> Sources: Local `C:\Misaki\Game\RimArcho\README.md`, `rimarcho` MCP `instructions.md`, and `guide` (`diagnose` / `errors` / `plans` / `rebuild`). For any single tool's full schema and examples, call `rimarcho:guide(topic="<tool>")`.

---

## 1. RimArcho & Archo Monitor Fundamentals

- **Single Source of Truth**: RimArcho's desktop app, TUI, CLI (`archo`), and MCP server (`archo mcp --tools all`) inspect the exact same RimWorld installation: all mod instances, named mod lists (Plans; one active), merged Defs, simulated PatchOperations, assembly Harmony patches, clustered `Player.log` errors, and decompiled C# source.
- **Archo Monitor (In-Game Companion Mod)**: Loads alongside the mod list with negligible overhead and alters no gameplay. It records critical evidence missing from plain `Player.log` — the active XML file and Def at error time, which mod owns each stack frame and Harmony patch, and error counts after log writing stops. `analyze_log` consumes these logs automatically.
- **Reference Tokens & 24 KB Cap**:
  - Outline references (`#id`, `L#id`, `pkg:<packageId>`, `ws:<workshopId>`, `def:Type/name`, `p:<hex>`, `log:E<n>`, `r:<n>`, `pattern:<id>`) pass directly between MCP tools.
  - **24 KB output cap**: Always narrow queries via `mod=`, `target=`, `cluster=`, or `pattern=` instead of `all=true`.
  - Pass `env` or `game_version` when targeting another installation or game version.

---

## 2. RimArcho MCP 50-Tool Categorized Reference

> Local `mcp_config.json` launches `archo.exe mcp --tools all` (all 50 tools enabled). Tools marked **⚠️ Destructive** write game/mod files, start the game, or are hard to undo — **always show the dry-run (if available) and ask for explicit user approval first**.

| Category | Tools | Typical Use |
|---|---|---|
| **Overview & Help** | `status`, `guide`, `scan` | Session opener; look up workflow or single-tool docs via `guide(topic=...)`; incremental `scan` after filesystem changes |
| **Log Attribution & History** | `analyze_log`, `list_changes`, `list_operations`, `plan_history` | Cluster `Player.log` (or pasted `text=`); trace regressions via mod changes, plan diffs, and file operation logs |
| **Static Analysis & Source** | `find_mods`, `get_mod`, `get_description`, `get_def`, `get_patches`, `get_harmony`, `explain_relation`, `list_problems`, `search_files`, `read_source` | Inspect mod instance/path/`build:`, merged Defs, failed patches (`failed=true`), Harmony targets, and decompiled vanilla (`game=true`) or mod C# |
| **Saves & Inventory** | `list_saves`, `get_save`, `get_mod_settings`, `list_library`, `list_looks`, `estimate_memory`, `check_links`, `preview_uninstall` | Compare save mod lists, inspect mod settings/copies/texture overrides, estimate RAM/VRAM |
| **Safe Editing & Test Runs** | `edit_loadout`, `pin_mod`, `unpin_mod`, `test_run`, `manage_rules`, `ignore_problem`, `mute_version_warnings`, `exchange_list`, `draft_feedback` | Edit current plan in memory (undoable via `checkout`, touches no game files); `pin_mod` before editing Workshop copies; sandboxed `test_run` |
| **⚠️ Destructive (Ask First)** | `save_loadout`, `launch_game`, `manage_plans`, `manage_packs`, `manage_saves`, `manage_library`, `manage_subscriptions`, `manage_textures`, `manage_looks`, `manage_hidden`, `resolve_identity`, `repair_links`, `maintenance`, `publish_mod`, `set_mod_settings`, `set_player_data` | Write `ModsConfig.xml`, launch game, convert/revert DDS textures, edit mod settings, move/download/publish mods |

---

## 3. Standard Diagnosis Workflow (`guide topic=diagnose`)

Follow this evidence-based 6-step pipeline for every error or crash — never guess:

1. **Start from the error cluster**: Call `analyze_log(text=...)` for pasted logs or `analyze_log` for `Player.log`, then `analyze_log(cluster="E<n>")`.
   - Respect candidate roles: `source` (own code/data caused it), `list-modifier` (mutates an enumerated comp list), `patcher` (merely patches a frame), `dependency` (missing/disabled prerequisite), `mentioned` (in message or lower frame), `listed` (patches a caller; not a candidate).
   - **Rule**: Never name a `patcher`, `mentioned` mod, or framework (Harmony / HugsLib / VEF) as the cause without further source/file evidence. If no source evidence exists, report **undecided**.
   - **Check callers**: When an exception throws inside vanilla or another mod's method, compare what the caller passes against the callee's vanilla contract (`read_source(game=true, type=..., all=true)`).
2. **Verify instance state**: Call `get_mod` to confirm `#id`, enabled status, load position, disk path, and alternate copies.
3. **Branch by failure class**:
   - **XML** (PatchOperation failure, missing cross-ref, bad parent/malformed XML): Call `get_patches(failed=true)`, `get_def`, `search_files`. Reason codes: `target-inactive` / `target-missing` / `unguarded-optional` (optional compat patch for inactive mod, usually harmless), `target-later` (load order), `stale-name` / `node-absent` (outdated patch while target is active), `folder-inactive` (`LoadFolders` gate), `wrong-version-route` (mod layout bug).
   - **Material / Icon** (`_MainTex`, `ResolveIcon`): Check XML first (`search_files` for `uiIconColor` lacking `uiIconPath`/`texPath`). Ignore `Material 'SolidColorMat-…'` (known runtime noise).
   - **Assembly / Tick crash**: Call `get_harmony(target=<method>)` for patched frames, then `read_source(type=<patch class>)`. For `Collection was modified`, check `list-modifier` candidates first, else `read_source(search="AllComps.Remove(", scope="active")`. When a patch uses `TargetMethod()`, call `get_harmony(mod=<ref>)` and inspect the patch class directly.
   - **Assembly load failure** (`ReflectionTypeLoadException`, `TypeLoadException`, static ctor errors): Identify the mod shipping the failing DLL/type; namespace `Harmony` (0Harmony 1.x) indicates a Harmony 1 build, not a missing dependency.
   - **Mixed**: Verify XML loaded cleanly (`get_patches(failed=true)`) before blaming C#.
4. **Static overview**: Use `list_problems` for full dependency/incompatibility/load-order/override/Harmony conflict picture; use `explain_relation` for a mod pair.
5. **Structured report**: State failure stage, class (XML/Assembly/Mixed), exact mod instance & path, file+line or class+method, root cause, role of each named mod (cause / dependency / observer), and minimal fix. When mod A breaks a precondition and mod B throws, report both and both fix locations.
6. **Regression check**: If it previously worked, call `list_changes`, `plan_history(action="diff")`, and `list_operations`.

---

## 4. Common Error Patterns (`guide topic=errors`)

- **Save loading (~21%, `pattern:g:save.*`)**: Stale references from mods added/removed mid-save; check with `get_save` — do not disable healthy mods for it.
- **Config error (~9%, `g:xml.config-error`)**: Check `get_def` for definer + patchers; usually harmless.
- **Missing assets (~5%, `g:asset.*`)**: Verify with `search_files` (inactive mod/DLC or path case mismatch); textures no installed mod ships cannot be pinned on a mod.
- **Assembly loading (~4%, `g:asm.*`)**: Missing/misordered dependency or cross-version build (e.g., 1.6 Mono loading a 1.7 `System.Private.CoreLib` DLL); fix by enabling/updating/rebuilding, never XML.
- **Known noise (`g:noise.*`)**: `SolidColorMat-*`, translation count notices, HugsLib log-uploader errors, and Harmony IL dumps.

---

## 5. Plans, Editing Third-Party Mods & Rebuilds (`plans` / `rebuild`)

- **Never edit Workshop folders directly**: Steam overwrites them. Always `pin_mod` → edit locked copy → verify via `test_run`.
- **Rebuilding third-party `.csproj` mods (distinct from this mod!)**:
  - **This mod (`NHT_CustomDollTest`)** ships no `.csproj` and builds with `Source/build-1.6.ps1` + `Source/build.ps1` (see [AGENTS.en.md](../../AGENTS.en.md)).
  - **Third-party `.csproj` mods** (`get_mod` shows a `build:` block, especially with `Krafs.Publicizer` / `Publicize`): **Build only via `dotnet restore` + `dotnet build -c Release`, never manual `csc`** (plain `csc` drops verification-skip metadata and causes `FieldAccessException` / `MethodAccessException` on private members). Prefer a small standalone Harmony patch mod when feasible, and always validate rebuilt DLLs with `test_run` + `analyze_log`.

---

## 6. Using & Syncing the `rimworld-probe` Skill

- **When to activate**: Activate [`.agents/skills/rimworld-probe/SKILL.md`](../skills/rimworld-probe/SKILL.md) whenever static analysis and existing logs cannot conclusively prove a bug/conflict or when an in-game visual/behavioral fix must be confirmed live.
- **Key safety rules**:
  - Place `<work>` **outside** game and mod directories; delete sandboxes **only** via `node scripts/probe.mjs clean --work <work>` (never recursive delete, which can follow Windows junctions into real game files).
  - Run the unchanged Harmony-only smoke test first (`[Probe] RESULT smoke ok ...`); reflect into tested mods (`AccessTools.TypeByName`, `Call`, `Get`, `Set`) rather than referencing their DLLs directly.
  - Build separately for 1.6 (Unity) and 1.7 (Waylith).
- **Re-sync after upgrading RimArcho**:
  ```powershell
  Copy-Item -Path "C:\Misaki\Game\RimArcho\skills\rimworld-probe\*" `
            -Destination ".\.agents\skills\rimworld-probe" -Recurse -Force
  ```
