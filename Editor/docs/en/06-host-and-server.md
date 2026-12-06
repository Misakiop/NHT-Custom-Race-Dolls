# 06 · Desktop Host (`host/`) & Local HTTP Server (`serve.ps1`)

> Back to: [Overview](README.md) | Language: [简体中文](../zh/06-host-and-server.md)

The editor supports two launch modes, both serving `http://127.0.0.1:<port>/anatomy-editor.html`:
1. **Desktop Host Mode (Recommended)**: Launching `Editor/NHT-Anatomy-Editor.exe` (built from `Editor/host/*.cs`) spawns a hidden `serve.ps1 -NoBrowser` process, embeds the UI in a DPI-aware WinForms WebView2 window, injects the native COM bridge `window.chrome.webview.hostObjects.nht`, and runs live filesystem watchers.
2. **Browser Mode**: Running `Editor/启动编辑器.bat` (or `serve.ps1` directly) opens the local URL in the default web browser.

---

## 1. WebView2 Desktop Host (`Editor/host/`)

| File | Lines | Responsibility |
|---|---:|---|
| [host/Program.cs](../../host/Program.cs) | 158 | Picks a free port in `8765–8785`, launches hidden `serve.ps1 -NoBrowser -Port <p>`, creates a `1500×950` DPI-aware WebView2 WinForms shell, injects `NhtHostApi` as `"nht"`, maps virtual hosts `mod.local` (mod root) and `history.local` (`Editor/history`), handles `'restart'` web messages, and terminates the child server tree (`taskkill /T /F`) on close |
| [host/HostApi.cs](../../host/HostApi.cs) | 390 | `[ComVisible(true)]` class `NhtHostApi` exposed to JS via `RT.HOST` for direct disk IO, ZIP creation, cleanup, and file watching |
| [host/Cleanup.cs](../../host/Cleanup.cs) | 331 | `CleanupService` scanning `Editor/canvases/*.json`, `Patches`, and `Defs` for `Custom/` references, computing unreferenced texture candidates, creating SHA-256 backup manifests, diffing backups, and restoring selected files |
| [host/app.manifest](../../host/app.manifest) & `app.ico` | — | Windows Per-Monitor DPI manifest and application icon |

### 1.1 `NhtHostApi` COM Bridge Surface (`window.chrome.webview.hostObjects.nht`)

| Group | Methods | Description |
|---|---|---|
| **Textures & Dirs** | `CustomDirs()`, `ListTextures()`, `ReadTexture(key)`, `WriteTexture(key, base64)` | Enumerates and reads/writes `Textures/Custom/*.png` (guarded by `SafeKey` path-traversal checks) |
| **Canvases** | `ListCanvases()`, `ReadCanvas(rel)`, `SaveCanvas(doll, name, json)`, `SaveCanvasRel(rel, text)`, `DeleteCanvas(rel)` | Direct filesystem access to `Editor/canvases/` JSON files and `index.json` |
| **Assets & Project** | `SaveAsset(key, base64)`, `SaveProject(body)` | Writes `Editor/assets/` files and `Editor/nht-project.js` |
| **Patches & ZIP** | `SavePatch(name, xml)`, `PatchExists(name)`, `MakeModZip(aboutXml)`, `MakeModZipWithPubId(aboutXml, pubId)` | Writes `Patches/*.xml` (retaining last 3 backups in `history/Patches/<race>/`); packages clean mod ZIPs from official folders (`About/Assemblies/Defs/Languages/Patches/Textures/Sounds`) |
| **Cleanup** | `CleanupScan(includeGray, keepUncat)`, `CleanupApply(...)`, `CleanupList()`, `CleanupDiff(name)`, `CleanupRestoreSelected(name, pathsPipe)` | Delegates texture cleanup and selective restore to `CleanupService` |
| **Baseline & Watch** | `ReadBaseline()`, `SaveBaseline(json)`, `ModRoot()`, `StartWatch()` | Reads/writes `Editor/canvas-baseline.json`; watches `Textures/Custom`, `Editor/canvases`, and `Patches`, posting debounced (400 ms) `'files-changed'` messages to the page |

---

## 2. Local HTTP Server (`Editor/serve.ps1`)

[serve.ps1](../../serve.ps1) is a self-contained PowerShell 5.1 `TcpListener` HTTP server requiring **no admin privileges and no `http.sys` registration**. It spawns a watchdog job to auto-exit if its parent `.exe` dies, and moves any loose game-generated `body-map*.json` or `hair-map.js` files into `Editor/meta/`.

### 2.1 Static File Serving & ETag Caching

- `/` routes to `/anatomy-editor.html`; directory traversal and `.git/` access return `403 Forbidden`.
- MIME map covers `.html/.htm`, `.js/.mjs` (`application/javascript; charset=utf-8`), `.css`, `.json`, `.md`, `.png/.jpg/.jpeg/.gif/.webp/.svg/.ico`, `.xml`, and `.txt`.
- **`Send-StaticFile` ETag / `304 Not Modified`**:
  - Computes a strong `ETag` from file byte length + `LastWriteTimeUtc.Ticks`;
  - Sends `Cache-Control: no-cache` + `ETag` (removing the former per-response `Clear-Site-Data: "cache"` cache-nuke);
  - Returns `304 Not Modified` with 0 body bytes (skipping `ReadAllBytes`) whenever `If-None-Match` matches — keeping warm reloads of the 3.31 MB `data/nht-imgs.json` and 52 ES Modules instantaneous while always picking up code edits on refresh.
- All `/__*` API routes continue sending `Cache-Control: no-store`.

### 2.2 Complete HTTP API Route Table (41 Endpoints)

| Category | Route(s) | Method | Purpose |
|---|---|---|---|
| **Generic Save** | `/__save?to=project\|patch\|texture\|asset\|lang` | `POST` | Saves project (`nht-project.js` + 5 rolling snapshots), patches (3 rolling backups), textures (with `NHTCD_Gray` directory case sync), assets, or merged `Languages/<lang>/Keyed/*.xml` |
| **Canvas Store** | `/__canvas-list`, `/__canvas-get?rel=`, `/__canvas-put?rel=`, `/__canvas-del?rel=` | `GET` / `POST` | Lists, reads, writes, and deletes per-canvas JSON files and `index.json` under `Editor/canvases/` |
| **Textures & Dirs** | `/__tex?key=`, `/__tex-exists?key=`, `/__texindex`, `/__assetindex` | `GET` | Serves live `Textures/Custom/*.png`, existence probes, and full texture/asset indices |
| | `/__customdirs`, `/__custommkdir`, `/__customrename`, `/__customdelete`, `/__customdelfile`, `/__custommove` | `GET` / `POST` | Creates/renames/deletes `Textures/Custom/` category folders and moves/deletes texture PNGs |
| | `/__gray` | `GET` / `POST` | Server-side grayscale texture generation into `Textures/Custom/NHTCD_Gray/...` |
| **Patch Management** | `/__patch-exists?name=`, `/__patch-list`, `/__patch-delete` | `GET` / `POST` | Checks/lists `Patches/*.xml` and deletes unused `nht-*.xml` with automatic backup |
| **Texture Cleanup** | `/__cleanup-scan`, `/__cleanup-apply`, `/__cleanup-list`, `/__cleanup-diff`, `/__cleanup-backup-tex`, `/__cleanup-restore`, `/__cleanup-restore-selected` | `GET` / `POST` | Scans unreferenced custom PNGs, backs up & removes them, previews backups, diffs, and restores |
| **History & Meta** | `/__history`, `/__history-file?name=`, `/__self`, `/__about`, `/__pickdir` | `GET` | Lists/fetches the last 5 project snapshots, reads mod folder identity & `About.xml`, or opens a native folder picker |
| **Clean Mod ZIP** | `/__modzip?about=&pubid=` | `GET` | Excludes dev folders (`Editor/Source/tools/_*/.*`) and builds an on-the-fly release ZIP with optional `About.xml` and `PublishedFileId.txt` overrides |
| **Git Integration** | `/__git`, `/__gitpush`, `/__gitpull`, `/__gitchanges`, `/__gitcanvases`, `/__gitinfo`, `/__gitremote`, `/__gitsetremote` | `GET` / `POST` | UTF-8-safe local `git.exe` wrapper with network timeouts: status, changed files, selective commit & push, auto-stash pull/merge, last-3-commit canvas bookmarks, and remote URL management |
