# NHT_CustomDollTest — AI Agent Operational Guidelines (`AGENTS.en.md`)

> Language: [简体中文](AGENTS.md) | **English**
> Scope: `c:/Misaki/Game/RimCrow/mods/NHT_CustomDollTest` (`atian.nht.customdollsTest`, `Nice Health Tab` Custom Race Dolls mod + local visual Anatomy Editor).
> This is the English mirror of [AGENTS.md](AGENTS.md) for all AI Agents (Antigravity / Codex / Cursor / Claude Code, etc.).

---

## 1. Zero-Waste Reading Rule & Bounded Traversal Fallback

To avoid wasting context tokens, **NEVER** start with blind recursive traversals over the repository, `Editor/js/` (52 modules), `Source/` (35 modules), `Patches/`, `Textures/`, or `Editor/canvases/`; **NEVER** read the 3.31 MB `Editor/data/nht-imgs.json` or unrelated modules sequentially.

**Standard 3-Step Code Lookup Escalation:**
1. **Consult structural docs first**: Use `1.1 Anatomy Editor Structural Docs` (`Editor/docs/`) or `1.2 Mod-Side Structural Docs` (`Source/docs/`) below to locate the exact file, symbol, and line range.
2. **Run targeted searches next**: If a symbol is not listed explicitly, narrow down via targeted keyword/symbol/localization-key/Def searches (`Select-String`, `rimarcho:search_files`, `rimarcho:read_source`).
3. **Bounded traversal as a last-resort fallback**: **Only after structural docs and multiple targeted search strategies fail to locate the target code may you fall back to directory traversal.** Scope the traversal to relevant source directories and **always exclude bulk personal/asset directories** (`Editor/canvases/`, `Editor/assets/`, `Editor/history/`, `Textures/`, and skip `Editor/data/nht-imgs.json`). If traversal uncovers undocumented entry points or structures, backfill the structural docs per Section 4.4.

### 1.1 Anatomy Editor Structural Docs Routing (Read Before Touching `Editor/`)

Docs hub: [Editor/docs/README.md](Editor/docs/README.md) (English Overview: [Editor/docs/en/README.md](Editor/docs/en/README.md) ｜ 中文总览: [Editor/docs/zh/README.md](Editor/docs/zh/README.md))

| Task Domain | Read This Structural Doc First (Locate Exact File & Exports Before Reading Source) |
|---|---|
| HTML skeleton, DOM anchors, SVG icons, CSS layers, cascade, or `z-index` | [Editor/docs/en/01-html-and-css.md](Editor/docs/en/01-html-and-css.md) |
| Built-in vanilla data schema, global state `S`/`RT`, i18n, texture cache, geometry/hitboxes, undo history | [Editor/docs/en/02-data-and-core.md](Editor/docs/en/02-data-and-core.md) |
| Canvas/part model, 64-slot table, Skeleton 2, template sources, body scopes, hair, color variants, gene baking, rotation bake & validation | [Editor/docs/en/03-domain-modules.md](Editor/docs/en/03-domain-modules.md) |
| Per-canvas `canvases/` persistence, project IO, asset store, `Textures/Custom` crop/gray/mask/cleanup, XML patch export, race import, Git sync | [Editor/docs/en/04-services-and-io.md](Editor/docs/en/04-services-and-io.md) |
| Panel rendering, stage, detail windows, alpha pixel hit-test, pointer/keyboard interaction, 384 `[data-act]` action registry | [Editor/docs/en/05-ui-and-events.md](Editor/docs/en/05-ui-and-events.md) |
| `NHT-Anatomy-Editor.exe` WebView2 host bridge (`HostApi.cs`) & all 41 `serve.ps1` HTTP routes | [Editor/docs/en/06-host-and-server.md](Editor/docs/en/06-host-and-server.md) |

### 1.2 Mod-Side Structural Docs Routing (Read Before Touching `Source/`, `Defs/`, `Patches/`, `Languages/`)

Docs hub: [Source/docs/README.md](Source/docs/README.md) (English Overview: [Source/docs/en/README.md](Source/docs/en/README.md) ｜ 中文总览: [Source/docs/zh/README.md](Source/docs/zh/README.md))

| Task Domain | Read This Structural Doc First (Locate Exact Layer, File, Class, or XML Contract Before Reading Source) |
|---|---|
| Mod & 6-layer `Source/` topology, `LoadFolders.xml` 1.6/1.7 dual-version loading, boot & render lifecycle | [Source/docs/en/README.md](Source/docs/en/README.md) |
| `Source/Defs/` (13 public `Def`s, 9 `DefModExtension`s), `Defs/`, `Patches/nht-*.xml`, and `Languages/` localization | [Source/docs/en/01-defs-and-xml-contract.md](Source/docs/en/01-defs-and-xml-contract.md) |
| `Source/Core/`, `Patches/`, `Rendering/` (`HairFix` 4 partials + 10 decoupled runtimes), `Diagnostics/`, `RjwLayoutPatch/` & complete Harmony patch inventory | [Source/docs/en/02-runtime-and-harmony.md](Source/docs/en/02-runtime-and-harmony.md) |
| `Source/UI/` (`DollSettingsUI`/`NhtUi`/`HairAdjustWindow`/`HairWarnWindow`), recursive `build-1.6.ps1`/`build.ps1` & `/langversion:5` | [Source/docs/en/03-settings-ui-and-build.md](Source/docs/en/03-settings-ui-and-build.md) |

> **`Source/` 6-Layer + Standalone Patch Quick Links (35 + 1 `.cs` files)**: `Core/`(6) · `Defs/`(4) · `Patches/`(5, incl. [Bootstrap.cs](Source/Patches/Bootstrap.cs) & [ShaderLoadGuard.cs](Source/Patches/ShaderLoadGuard.cs)) · `Rendering/`(14) · `UI/`(4, incl. [DollSettingsUI.cs](Source/UI/DollSettingsUI.cs)) · `Diagnostics/`(2) · [build-1.6.ps1](Source/build-1.6.ps1) / [build.ps1](Source/build.ps1) · standalone built-in patch `RjwLayoutPatch/` ([LayoutPatch.cs](Source/RjwLayoutPatch/LayoutPatch.cs) + [build.ps1](Source/RjwLayoutPatch/build.ps1))

---

## 2. RimArcho, RimArcho MCP & `rimworld-probe` Skill Mandate

RimArcho is installed locally (`C:\Misaki\Game\RimArcho`, running `archo.exe mcp --tools all` with all 50 MCP tools), and its probe skill is synced into [`.agents/skills/rimworld-probe/SKILL.md`](.agents/skills/rimworld-probe/SKILL.md). Read **[`.agents/references/rimarcho-guide.en.md`](.agents/references/rimarcho-guide.en.md)** on demand for the full offline reference and tool catalog.

### Mandatory Rules
1. **Prefer `rimarcho` MCP for all game-side work**: Use `rimarcho` MCP tools for `Player.log` analysis, error attribution, Def/Patch conflict checks, Harmony patch inspection, decompiling vanilla/mod assemblies, mod list inspection, or test runs — never guess or manually grep 10,000-line raw logs.
2. **Start with `status`, diagnose with `guide(topic="diagnose")`**: Call `rimarcho:status` first on game tasks. For errors/crashes, read `rimarcho:guide(topic="diagnose")`, then call `analyze_log` → `analyze_log(cluster="E<n>")`. **Never blame a `patcher`, `mentioned` mod, or framework (Harmony/HugsLib/VEF)** without direct source/file evidence.
3. **Avoid 24 KB truncation**: Every `rimarcho` response caps at 24 KB. Always narrow with `mod=`, `target=`, `cluster=`, or `pattern=` instead of `all=true`; query exact tool parameters via `rimarcho:guide(topic="<tool>")`.
4. **Use `rimworld-probe` Skill for in-game confirmation**: Whenever static code/log reading cannot settle a cause or a fix requires live in-game behavioral/visual confirmation, activate [`.agents/skills/rimworld-probe/SKILL.md`](.agents/skills/rimworld-probe/SKILL.md) (create sandbox **outside** game & mod folders, run smoke test first, read `[Probe]` logs + screenshots, clean up **only** with `node scripts/probe.mjs clean`; local `.NET SDK` lives at `C:\Users\atian\.dotnet` — prepend it to `PATH` and set `DOTNET_ROOT` before running `probe.mjs build`).
5. **Never edit Steam Workshop folders in place**: To modify or test a third-party Workshop mod, always `pin_mod` first, edit the locked copy, and verify with `test_run`.
6. **Confirm before destructive MCP tools**: Before invoking `save_loadout`, `launch_game`, `manage_plans`, `manage_packs`, `manage_saves`, `manage_library`, `manage_subscriptions`, `manage_textures`, `manage_looks`, `manage_hidden`, `resolve_identity`, `repair_links`, `maintenance`, `publish_mod`, `set_mod_settings`, or `set_player_data`, **present the dry-run (where available) and obtain explicit user approval**.

---

## 3. Performance & Optimization Red Lines

### 3.1 In-Game C# Hot Paths (`OnGUI` / `DoWindowContents` / `DrawPart` / Harmony)
When the Health tab is open, render hooks run at **60–144+ Hz** (twice per frame: Layout + Repaint):
- **Zero per-frame GC allocations**: Never use LINQ (`Where`/`Select`/`ToList`), `new List/Dictionary`, `Regex`, or unguarded string formatting/concatenation on hot paths.
- **No per-frame reflection**: Cache all `AccessTools.Field`/`Method`/`TypeByName` lookups in `static readonly` fields.
- **Cache textures and lookups**: Load textures strictly via `CachedTex`/caches; never call `ContentFinder.Get`, `GetPixels`, `EncodeToPNG`, or disk IO per frame. Cache `Pawn`/`BodyPartRecord` lookups safely (`Dictionary`/`ConditionalWeakTable`) without leaking references.
- **Cheap early-outs first**: Evaluate simple booleans and `null` checks before complex branches.
- **Zero-cost debug logging when disabled**: Always guard `Diag`/`DbgFile` message construction behind the debug toggle.
- **Load-phase safety**: Never trigger `ContentFinder` or upstream NHT `Assets` static constructors prematurely during `ThingDef.PostLoad` (preserve [ShaderLoadGuard.cs](Source/Patches/ShaderLoadGuard.cs) semantics).

### 3.2 Editor Frontend (`Editor/js/` & `Editor/serve.ps1`)
- **No full DOM rebuilds on high-frequency input**: During `pointermove`, `wheel`, and `input`, use in-place DOM/transform updates (`paintPart`, `syncNums`, `syncHairSwitches`); never call `renderAll()` or rebuild the part tree/inspector per move.
- **Preserve zero-build 5-layer ESM boundaries**: Never re-inline JS, CSS, or base64 blobs into [Editor/anatomy-editor.html](Editor/anatomy-editor.html); avoid top-level DOM side effects (place inside `bind*Events()`) and runtime monkey-patching; store shared mutable runtime state in `RT` (`js/core/state.js`).
- **Keep static asset caching fast**: Keep `ETag` + `304 Not Modified` in `Editor/serve.ps1`; never reintroduce per-response `Clear-Site-Data: "cache"`.
- **Keep single-canvas saves incremental**: `Ctrl+S` (Save Canvas) must only write the active canvas JSON and update `index.json` incrementally via `mergeCanvasEntryInIndex` — never rewrite untouched canvases.

### 3.3 XML Patches & Textures
- Keep `Patches/*.xml` XPaths targeted (e.g., `Defs/NiceHealthTab.DollDef[defName="..."]`); avoid full-database `//*` wildcard scans.
- Avoid leaving unreferenced oversized PNGs in `Textures/Custom/`; for VRAM optimization, suggest RimArcho's DDS workflow (`manage_textures`).

---

## 4. C# Compilation, Dual-Version & Localization Constraints

1. **`/langversion:5` Syntax Hard Limit (Common Pitfall!)**:
   - Both `Source/build.ps1` and `Source/build-1.6.ps1` compile with `csc.exe /langversion:5`.
   - **Never use C# 6+ syntax**: No `?.`, `??=`, `$""` interpolation, `nameof()`, expression-bodied members `=>`, `out var`, pattern matching, tuples, or `ref`-returning `AccessTools.FieldRef<T, V>` (fails with `CS0648`).
   - **Never use `HashSet<T>` on 1.7**: `build.ps1` references both `System.Core.dll` and .NET 10 `System.Private.CoreLib.dll`, causing `CS0433` ambiguity on `HashSet<T>`; always use `Dictionary<T, bool>` instead.
2. **Always Build Both 1.6 and 1.7**:
   - After any `Source/**/*.cs` change, **the matching dual-version scripts must pass with 0 errors** (main scripts recursively scan `Source/` while excluding `bin`/`obj`/`build*`/`docs`/`RjwLayoutPatch`):
     - 1.6 (Mono, defines `NHT_16`, excludes `ShaderLoadGuard.cs`): `powershell -ExecutionPolicy Bypass -File Source\build-1.6.ps1` → `1.6\Assemblies\NHT_CustomDolls.dll`
     - 1.7 (Waylith): `powershell -ExecutionPolicy Bypass -File Source\build.ps1` → `1.7\Assemblies\NHT_CustomDolls.dll`
     - Standalone built-in patch (when editing `Source/RjwLayoutPatch/LayoutPatch.cs`): `powershell -ExecutionPolicy Bypass -File Source\RjwLayoutPatch\build.ps1` → `1.6\Assemblies\NHT_RJW_LayoutPatch.dll` and `1.7\Assemblies\NHT_RJW_LayoutPatch.dll` (supports `-Target 1.6|1.7|all` and `-OutDir`)
   - **Distinction vs third-party mods**: This mod has no `.csproj` and builds via the two scripts above; when rebuilding a **third-party `.csproj` mod**, follow RimArcho `guide(topic="rebuild")` using `C:\Users\atian\.dotnet\dotnet.exe build`.
   - **DLL lock protection**: While RimWorld is running, `1.7/Assemblies/NHT_CustomDolls.dll` is locked; pass `-OutDir <temp>` to verify compilation, then write the final DLL after the game closes.
3. **100% Bilingual Localization Parity**:
   - Any added, renamed, or removed `NHTCD_*` key in `DollSettingsUI.cs` or C# must be mirrored identically in [Languages/ChineseSimplified/Keyed/NHTCD.xml](Languages/ChineseSimplified/Keyed/NHTCD.xml) and [Languages/English/Keyed/NHTCD.xml](Languages/English/Keyed/NHTCD.xml), with XML validity and 100% key parity verified.
4. **Mandatory Structural Doc & AI Guideline Backfill**:
   - Whenever a change adds or restructures **new directories, files/modules, top-level C# classes or runtime subsystems, Harmony patch installers, custom `Def`/`DefModExtension` types, `serve.ps1`/`HostApi` endpoints, settings sections, or build/performance/safety constraints**, you **must backfill the corresponding docs before handoff** (never leave docs out of sync with code):
     - Mod-side structural changes → update both `Source/docs/zh/` and `Source/docs/en/`;
     - Editor-side structural changes → update both `Editor/docs/zh/` and `Editor/docs/en/`;
     - Directory topology, routing tables, build/runtime red lines, or AI workflow rules → update [AGENTS.md](AGENTS.md), [AGENTS.en.md](AGENTS.en.md), and [Editor/ui/file-notes.html](Editor/ui/file-notes.html).

---

## 5. Data Safety & Pre-Handoff Verification Checklist

### Data Safety Red Lines
- Never modify or commit personal runtime/canvas data unless explicitly requested: `Editor/canvases/*.json`, `Editor/nht-project.js`, `Editor/assets/`, `Editor/history/`, `Editor/meta/`, `Textures/Custom/`. Always revert any transient canvas/baseline changes produced during automated browser tests.
- Never package dev/AI files (`AGENTS*.md`, `CLAUDE.md`, `.agents/`, `Source/`) into player release ZIPs (guarded in `Editor/serve.ps1` `/__modzip` and `HostApi.cs`).

### Tiered Verification Before Handoff
- **C# changes**: `build-1.6.ps1` + `build.ps1` both 0 errors + hot-path zero-GC review + (when needed) `rimarcho:test_run` or `rimworld-probe`.
- **Editor JS / CSS changes**: `node --check --input-type=module` on all touched modules + import/export & unbound-identifier audit + live `serve.ps1` browser check (0 Console Errors, 0 4xx/5xx, revert test side-effects).
- **XML / Localization changes**: XML parse check 0 errors + bilingual `NHTCD_*` 100% key match + `rimarcho:get_patches(failed=true)` static verification when applicable.
- **Structural additions / refactors**: Backfilled `Source/docs/` or `Editor/docs/` (bilingual), `AGENTS.md`/`AGENTS.en.md`, and `Editor/ui/file-notes.html` per Section 4.4, with 0 broken relative links.
