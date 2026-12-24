#requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$DesktopExe,
    [Parameter(Mandatory)][string]$CliExe,
    [Parameter(Mandatory)][string]$DesktopNotices,
    [Parameter(Mandatory)][string]$Folder,
    [switch]$SkipZip
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$project = [IO.Path]::GetDirectoryName($PSScriptRoot)
$target = [IO.Path]::GetFullPath($Folder)
$archive = $target + '.zip'
if ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $archive) -or
    (Test-Path -LiteralPath ($archive + '.sha256'))) { throw 'Choose a new staging directory.' }
$inputs = [ordered]@{
    'app/CozyCode.exe' = $DesktopExe
    'app/opencode-cli.exe' = $CliExe
    'app/THIRD_PARTY_NOTICES.md' = $DesktopNotices
    'LICENSE' = Join-Path $project 'LICENSE'
}
foreach ($file in @('Start-here.txt','Install.cmd','Uninstall.cmd','Setup.ps1')) {
    $inputs.Add($file, (Join-Path $PSScriptRoot $file))
}
foreach ($file in @('index.js','catalog.js','progress.js','tools.js','tui.js','commands.js','skills.js','rewind.js','recovery.js','guard.js','verification.js','usage.js','updates.js','package.json','gui/init.js','gui/plugin.toml')) {
    $rel = "profile/plugins/cozycode/$file"
    $inputs.Add($rel, (Join-Path $project $rel))
}
foreach ($file in $inputs.Values) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing package input. $file" }
}
if (!$SkipZip) {
    if ((Get-Item -LiteralPath $CliExe).VersionInfo.ProductName -ne 'CozyCode' -or
        (Get-Item -LiteralPath $DesktopExe).VersionInfo.ProductName -ne 'CozyCode') {
        throw 'Both binaries must be CozyCode builds.'
    }
}
foreach ($item in $inputs.GetEnumerator()) {
    $to = Join-Path $target $item.Key
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
    [IO.File]::Copy((Get-Item -LiteralPath $item.Value).FullName, $to, $false)
}
[IO.File]::WriteAllText((Join-Path $target 'app\opencode-cli.version'), '2.6.6', [Text.Encoding]::ASCII)
$checksums = foreach ($name in (@($inputs.Keys) + @('app/opencode-cli.version') | Sort-Object)) {
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $target $name)).Hash.ToLowerInvariant()
    "$hash  $name"
}
[IO.File]::WriteAllLines((Join-Path $target 'SHA256SUMS'), [string[]]$checksums, [Text.Encoding]::ASCII)
if ($SkipZip) { return }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($target, $archive, [IO.Compression.CompressionLevel]::Optimal, $false)
$sum = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($archive + '.sha256', "$sum  " + [IO.Path]::GetFileName($archive) + [Environment]::NewLine, [Text.Encoding]::ASCII)
Write-Host "Created $archive"
Write-Host "SHA256 $sum"
