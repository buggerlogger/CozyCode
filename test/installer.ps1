#requires -Version 5.1
[CmdletBinding()]
param([string]$Bundle)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetDirectoryName($PSScriptRoot)
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$testName = 'cozy-install-' + [guid]::NewGuid().ToString('N')
$test = Join-Path $temp $testName
[void](New-Item -ItemType Directory -Path $test)

function Assert-CozyFailure([scriptblock]$Block,[string]$Expected) {
    try { & $Block } catch {
        if ($_.Exception.Message -notlike $Expected) { throw }
        return
    }
    throw "Expected installer refusal matching $Expected"
}
function Assert-CozyTemp {
    $item = Get-Item -LiteralPath $test -Force
    if ($item.FullName -cne (Join-Path $temp $testName) -or $item.Name -notmatch '^cozy-install-[a-f0-9]{32}$' -or
        ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Temporary installer path changed.' }
}
try {
    Assert-CozyTemp
    if (!$Bundle) {
        $Bundle = Join-Path $test 'mock package'
        $stub = Join-Path $repo 'LICENSE'
        & (Join-Path $repo 'windows\Package.ps1') -DesktopExe $stub -CliExe $stub -DesktopNotices $stub -Folder $Bundle -SkipZip
    }
    $script = Join-Path $Bundle 'Setup.ps1'
    $config = Join-Path $test '.config\opencode'
    $userSettings = Join-Path $config 'opencode.json'
    $userRules = Join-Path $config 'AGENTS.md'
    $app = Join-Path $test 'Local\Programs\CozyCode'
    $command = Join-Path $test '.local\bin\cozycode.exe'
    $profilePlugin = Join-Path $config 'plugins\cozycode\index.js'
    $other = Join-Path $app 'keep-this.txt'
    $pathBefore = [Environment]::GetEnvironmentVariable('Path','User')
    [void][IO.Directory]::CreateDirectory($config)
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($command))
    [IO.File]::WriteAllText($userSettings, '{}')
    [IO.File]::WriteAllText($userRules, 'Keep these instructions')
    [IO.File]::WriteAllText($command, 'Existing file')
    Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Refusing to overwrite*'
    if ((Test-Path -LiteralPath $app) -or [IO.File]::ReadAllText($command) -ne 'Existing file') { throw 'Collision changed files.' }
    Remove-Item -LiteralPath $command
    & $script -Mode Install -TestHome $test
    & $script -Mode Verify -TestHome $test
    & $script -Mode Install -TestHome $test
    if ((Get-FileHash -LiteralPath $command).Hash -ne (Get-FileHash -LiteralPath (Join-Path $Bundle 'app\opencode-cli.exe')).Hash) { throw 'Unexpected CLI.' }
    $saved = [IO.File]::ReadAllBytes($profilePlugin)
    [IO.File]::AppendAllText($profilePlugin,'// local change')
    Assert-CozyFailure { & $script -Mode Uninstall -TestHome $test } '*Preserved modified file*'
    if (!(Test-Path -LiteralPath $command)) { throw 'The uninstall check modified the installation.' }
    [IO.File]::WriteAllBytes($profilePlugin,$saved)
    [IO.File]::WriteAllText($other,'Keep me')
    & (Join-Path $app 'Setup.ps1') -Mode Uninstall -TestHome $test
    foreach ($file in @($command, $profilePlugin, (Join-Path $test 'Desktop\CozyCode.lnk'), (Join-Path $test 'Start Menu\CozyCode.lnk'), (Join-Path $app 'Installed.json'))) {
        if (Test-Path -LiteralPath $file) { throw "Uninstall left a file. $file" }
    }
    if ([IO.File]::ReadAllText($userSettings) -ne '{}' -or [IO.File]::ReadAllText($userRules) -ne 'Keep these instructions' -or
        [IO.File]::ReadAllText($other) -ne 'Keep me' -or $pathBefore -ne [Environment]::GetEnvironmentVariable('Path','User')) {
        throw 'An unrelated file or PATH changed.'
    }
    if ($Bundle -eq (Join-Path $test 'mock package')) {
        Remove-Item -LiteralPath $other
        [IO.File]::AppendAllText((Join-Path $Bundle 'app\CozyCode.exe'), 'bad input')
        Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Release file missing or changed*'
        if (Test-Path -LiteralPath $command) { throw 'Installed from an invalid package.' }
    }
    Write-Host 'OK  Install, repeat install, integrity, shortcut targets, collision and removal checks.'
} finally {
    Assert-CozyTemp
    if (Get-ChildItem -LiteralPath $test -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'Unexpected linked item in installer test directory.'
    }
    Remove-Item -LiteralPath $test -Force -Recurse
}
