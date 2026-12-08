param(
  [ValidateSet('1.6', '1.7', 'all')]
  [string]$Target = 'all',
  [string]$OutDir = ''
)
# Build standalone NHT_RJW_LayoutPatch.dll for RimWorld 1.6 (Mono) and/or 1.7 (Waylith).
$ErrorActionPreference = 'Stop'

$srcDir = $PSScriptRoot
$mod    = Split-Path -Parent (Split-Path -Parent $srcDir)
if (-not (Test-Path (Join-Path $mod "About"))) { $mod = "C:\Misaki\Game\RimWorld\Mods\CreatMods\NHT_CustomDollTest" }
$csc    = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$srcs   = Get-ChildItem $srcDir -Filter *.cs -File | Sort-Object FullName | ForEach-Object { $_.FullName }

function Build-16([string]$outPath) {
  $rw  = @(
    "C:\Misaki\Game\RimWorld\GameVersion\RimWorld1.6",
    "C:\Misaki\Game\RimWorld\RimWorld1.6"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $rw) { throw "RimWorld 1.6 folder not found" }
  $mg  = Join-Path $rw "RimWorldWin64_Data\Managed"
  $harmony = @(
    (Join-Path $rw "Mods\2009463077\Current\Assemblies\0Harmony.dll"),
    (Join-Path $rw "Mods\_Link_2009463077\1.6\Assemblies\0Harmony.dll"),
    (Join-Path $rw "Mods\_Link_1127530465\1.6\Assemblies\0Harmony.dll"),
    "C:\Program Files (x86)\Steam\steamapps\workshop\content\294100\2009463077\Current\Assemblies\0Harmony.dll",
    "C:\Program Files (x86)\Steam\steamapps\workshop\content\294100\1127530465\Dependencies\0Harmony.dll"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $harmony) { throw "1.6 0Harmony.dll not found" }

  New-Item -ItemType Directory -Force -Path $outPath | Out-Null
  $refs = @(
    (Join-Path $mg "mscorlib.dll"),
    (Join-Path $mg "System.dll"),
    (Join-Path $mg "System.Core.dll"),
    (Join-Path $mg "netstandard.dll"),
    (Join-Path $mg "Assembly-CSharp.dll"),
    (Join-Path $mg "UnityEngine.CoreModule.dll"),
    $harmony
  )
  $a = @('/nologo', '/noconfig', '/nostdlib+', '/target:library', '/langversion:5', '/optimize+',
         "/out:$outPath\NHT_RJW_LayoutPatch.dll")
  foreach ($r in $refs) { $a += "/r:$r" }
  $a += $srcs
  & $csc @a 2>&1 | Where-Object { $_ -notmatch 'CS1685' }
  if ($LASTEXITCODE -ne 0) { throw "1.6 compile failed ($LASTEXITCODE)" }
  Write-Host "built 1.6: $((Get-Item "$outPath\NHT_RJW_LayoutPatch.dll").Length) bytes -> $outPath\NHT_RJW_LayoutPatch.dll"
}

function Build-17([string]$outPath) {
  $rw      = @(
    "C:\Misaki\Game\RimWorld\GameVersion\RimWorld-v1.7.5000",
    "C:\Misaki\Game\RimWorld\RimWorld-v1.7.5000"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $rw) { throw "RimWorld 1.7 reference folder not found" }
  $ws      = "C:\Program Files (x86)\Steam\steamapps\workshop\content\294100"
  $harmony = Join-Path $ws "1127530465\Dependencies\0Harmony.dll"
  $net     = "C:\Program Files\dotnet\shared\Microsoft.NETCore.App\10.0.10"

  New-Item -ItemType Directory -Force -Path $outPath | Out-Null
  $refs = @(
    (Join-Path $rw "Assembly-CSharp.dll"),
    (Join-Path $rw "UnityStubs.dll"),
    $harmony,
    (Join-Path $net "System.Runtime.dll"),
    (Join-Path $net "System.Collections.dll"),
    (Join-Path $net "System.Private.CoreLib.dll")
  )
  $a = @('/nologo', '/nostdlib+', '/target:library', '/langversion:5', '/optimize+',
         "/out:$outPath\NHT_RJW_LayoutPatch.dll")
  foreach ($r in $refs) { $a += "/r:$r" }
  $a += $srcs
  & $csc @a 2>&1 | Where-Object { $_ -notmatch 'CS1685' }
  if ($LASTEXITCODE -ne 0) { throw "1.7 compile failed ($LASTEXITCODE)" }
  Write-Host "built 1.7: $((Get-Item "$outPath\NHT_RJW_LayoutPatch.dll").Length) bytes -> $outPath\NHT_RJW_LayoutPatch.dll"
}

if ($Target -eq '1.6' -or $Target -eq 'all') {
  $out16 = if ($OutDir) { if ($Target -eq 'all') { Join-Path $OutDir "1.6" } else { $OutDir } } else { Join-Path $mod "1.6\Assemblies" }
  Build-16 $out16
}
if ($Target -eq '1.7' -or $Target -eq 'all') {
  $out17 = if ($OutDir) { if ($Target -eq 'all') { Join-Path $OutDir "1.7" } else { $OutDir } } else { Join-Path $mod "1.7\Assemblies" }
  Build-17 $out17
}
