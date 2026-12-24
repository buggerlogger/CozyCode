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
    # Reconstruct the v0.1.0 layout and ownership manifest inside the test home.
    # Change an old payload file to make sure an upgrade really replaces it.
    $stateFile = Join-Path $app 'Installed.json'
    $installed = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    $installed.version = '0.1.0'
    $plugin = [IO.Path]::GetDirectoryName($profilePlugin)
    foreach ($rel in @('commands.js','skills.js','rewind.js','recovery.js','guard.js','verification.js','usage.js','updates.js')) {
        $installed.files.PSObject.Properties.Remove("profile/plugins/cozycode/$rel")
        Remove-Item -LiteralPath (Join-Path $plugin $rel)
    }
    $sidecar = Join-Path $app 'opencode-cli.exe'
    foreach ($old in @($command, $sidecar)) { [IO.File]::WriteAllText($old,'previous CLI') }
    $installed.files.bin = (Get-FileHash -LiteralPath $command).Hash.ToLowerInvariant()
    $installed.files.'app/opencode-cli.exe' = $installed.files.bin
    [IO.File]::WriteAllText($profilePlugin,'// previous version')
    $installed.files.'profile/plugins/cozycode/index.js' = (Get-FileHash -LiteralPath $profilePlugin).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($stateFile, ($installed | ConvertTo-Json -Depth 4))
    $collision = Join-Path $plugin 'commands.js'
    [IO.File]::WriteAllText($collision,'// belongs to someone else')
    Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Refusing to overwrite*'
    if ([IO.File]::ReadAllText($collision) -ne '// belongs to someone else') { throw 'Upgrade overwrote a local file.' }
    Remove-Item -LiteralPath $collision
    $locked = [IO.File]::Open($command,'Open','Read','Read')
    try { Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Quit CozyCode*' }
    finally { $locked.Dispose() }
    # Lock a later file. Both newly replaced executables must roll back if
    # the installer cannot finish swapping the plugin.
    $locked = [IO.File]::Open($profilePlugin, 'Open', 'Read', 'Read')
    try { Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Replace*' }
    finally { $locked.Dispose() }
    foreach ($old in @($command,$sidecar)) {
        if ([IO.File]::ReadAllText($old) -ne 'previous CLI') { throw 'Incomplete CLI rollback.' }
    }
    if ((Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json).version -ne '0.1.0') { throw 'Upgrade changed the manifest on failure.' }
    if (Get-ChildItem -LiteralPath $test -Recurse -Filter '*.cozy-*') { throw 'Staging files left behind.' }
    if ([IO.File]::ReadAllText($profilePlugin) -ne '// previous version') { throw 'Failed upgrade wrote a file.' }
    & $script -Mode Install -TestHome $test
    & $script -Mode Verify -TestHome $test
    if (!(Test-Path -LiteralPath $collision) -or [IO.File]::ReadAllText($profilePlugin) -eq '// previous version') {
        throw 'Upgrade did not replace the old profile.'
    }
    # The next preview already owned the workflow modules, but not guard.js.
    $installed = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    $installed.version = '0.2.0'
    $installed.files.PSObject.Properties.Remove('profile/plugins/cozycode/guard.js')
    $guard = Join-Path $plugin 'guard.js'
    $prior = Join-Path $plugin 'recovery.js'
    [IO.File]::WriteAllText($prior,'// 0.2.0 recovery module')
    $installed.files.'profile/plugins/cozycode/recovery.js' = (Get-FileHash -LiteralPath $prior).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($stateFile, ($installed | ConvertTo-Json -Depth 4))
    Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Refusing to overwrite*'
    Remove-Item -LiteralPath $guard
    [IO.File]::AppendAllText($prior,'// customized')
    Assert-CozyFailure { & $script -Mode Install -TestHome $test } '*Preserved modified file*'
    [IO.File]::WriteAllText($prior,'// 0.2.0 recovery module')
    $unchanged = [IO.File]::Open((Join-Path $app 'CozyCode.exe'),'Open','Read','Read')
    try { & $script -Mode Install -TestHome $test }
    finally { $unchanged.Dispose() }
    & $script -Mode Verify -TestHome $test
    if (!(Test-Path -LiteralPath $guard) -or [IO.File]::ReadAllText($prior) -eq '// 0.2.0 recovery module') {
        throw 'Missing 0.2.0 upgrade.'
    }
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
    Write-Host 'OK  Install, repeat install, v0.1.0 and v0.2.0 upgrades, rollback, locks, integrity, shortcut targets, collision and removal checks.'
} finally {
    Assert-CozyTemp
    if (Get-ChildItem -LiteralPath $test -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
        throw 'Unexpected linked item in installer test directory.'
    }
    Remove-Item -LiteralPath $test -Force -Recurse
}
