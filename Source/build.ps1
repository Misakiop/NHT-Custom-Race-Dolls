param([string]$OutDir = '')
# Build NHT_CustomDolls.dll (Harmony + mod settings) against RimWorld 1.7 / NHT.
$ErrorActionPreference = 'Stop'

$mod      = Split-Path -Parent $PSScriptRoot   # 模组根目录（文件夹改名也不影响）
if (-not (Test-Path (Join-Path $mod "About"))) { $mod = "C:\Misaki\Game\RimWorld\Mods\CreatMods\NHT_CustomDollTest" }
$rw       = @(
  "C:\Misaki\Game\RimWorld\GameVersion\RimWorld-v1.7.5000",
  "C:\Misaki\Game\RimWorld\RimWorld-v1.7.5000"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $rw) { throw "RimWorld 1.7 reference folder not found" }
$ws       = "C:\Program Files (x86)\Steam\steamapps\workshop\content\294100"
$nht      = Join-Path $ws "3328729902\1.7\Assemblies\NiceHediffTab.dll"
$harmony  = Join-Path $ws "1127530465\Dependencies\0Harmony.dll"
$milky    = Join-Path $ws "3328729902\1.7\Assemblies\MilkyWay.dll"
$net      = "C:\Program Files\dotnet\shared\Microsoft.NETCore.App\10.0.10"
$csc      = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

# 1.7 build -> mod\1.7\Assemblies (LoadFolders.xml picks this folder on 1.7; the 1.6
# build lives in mod\1.6\Assemblies and is produced by build-1.6.ps1).
$out = if ($OutDir) { $OutDir } else { Join-Path $mod "1.7\Assemblies" }
New-Item -ItemType Directory -Force -Path $out | Out-Null

$refs = @(
  (Join-Path $rw "Assembly-CSharp.dll"),
  $milky,
  (Join-Path $rw "UnityStubs.dll"),
  $harmony,
  $nht,
  (Join-Path $net "System.Runtime.dll"),
  (Join-Path $net "System.Collections.dll"),
  (Join-Path $net "System.Private.CoreLib.dll")
)

$srcRoot = Join-Path $mod "Source"
$srcs = Get-ChildItem $srcRoot -Filter *.cs -Recurse -File |
  Where-Object {
    $rel = $_.FullName.Substring($srcRoot.Length).TrimStart('\', '/')
    $rel -notmatch '^(bin|obj|build\w*|docs|RjwLayoutPatch)[\\/]'
  } |
  Sort-Object FullName |
  ForEach-Object { $_.FullName }

$args = @('/nologo', '/nostdlib+', '/target:library', '/langversion:5', '/optimize+',
          "/out:$out\NHT_CustomDolls.dll")
foreach ($r in $refs) { $args += "/r:$r" }
$args += $srcs

& $csc @args 2>&1 | Where-Object { $_ -notmatch 'CS1685' }
if ($LASTEXITCODE -ne 0) { throw "compile failed ($LASTEXITCODE)" }
Write-Host "built: $((Get-Item "$out\NHT_CustomDolls.dll").Length) bytes"

