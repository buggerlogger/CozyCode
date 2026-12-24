#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('Install','Verify','Uninstall')][string]$Mode = 'Install',
    [switch]$NoPath,
    [string]$TestHome
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$version = '0.2.1'
$source = [IO.Path]::GetFullPath($PSScriptRoot)
if ($env:OS -ne 'Windows_NT' -or !$env:PROCESSOR_ARCHITECTURE) { throw 'This release is for Windows x64.' }
if (!$TestHome) {
    if (![Environment]::Is64BitOperatingSystem) { throw 'A 64-bit system is required.' }
    $userRoot = [IO.Path]::GetFullPath($env:USERPROFILE)
    $appDir = Join-Path $env:LOCALAPPDATA 'Programs\CozyCode'
    $startMenu = [Environment]::GetFolderPath('Programs')
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    $config = Join-Path $userRoot '.config\opencode'
    if ($env:XDG_CONFIG_HOME) { $config = Join-Path $env:XDG_CONFIG_HOME 'opencode' }
    if ($env:OPENCODE_CONFIG_DIR) { $config = $env:OPENCODE_CONFIG_DIR }
} else {
    $userRoot = (Get-Item -LiteralPath $TestHome -Force).FullName
    $testParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    if ([IO.Path]::GetDirectoryName($userRoot) -ne $testParent -or
        [IO.Path]::GetFileName($userRoot) -notmatch '^cozy-install-[0-9a-f]{32}$') { throw 'Invalid installer test directory.' }
    $appDir = Join-Path $userRoot 'Local\Programs\CozyCode'
    $startMenu = Join-Path $userRoot 'Start Menu'
    $desktop = Join-Path $userRoot 'Desktop'
    $config = Join-Path $userRoot '.config\opencode'
    $NoPath = $true
}
$binDir = Join-Path $userRoot '.local\bin'
$plugin = Join-Path $config 'plugins\cozycode'
$stateFile = Join-Path $appDir 'Installed.json'
$gui = Join-Path $appDir 'CozyCode.exe'
$cli = Join-Path $binDir 'cozycode.exe'
$links = @((Join-Path $desktop 'CozyCode.lnk'), (Join-Path $startMenu 'CozyCode.lnk'))

# Installed paths are determined here, never taken from a downloaded manifest.
$files = [ordered]@{
    'app/CozyCode.exe' = $gui
    'app/opencode-cli.exe' = Join-Path $appDir 'opencode-cli.exe'
    'app/opencode-cli.version' = Join-Path $appDir 'opencode-cli.version'
    'app/THIRD_PARTY_NOTICES.md' = Join-Path $appDir 'THIRD_PARTY_NOTICES.md'
    'LICENSE' = Join-Path $appDir 'LICENSE'
    'Start-here.txt' = Join-Path $appDir 'Start-here.txt'
    'Setup.ps1' = Join-Path $appDir 'Setup.ps1'
    'Uninstall.cmd' = Join-Path $appDir 'Uninstall.cmd'
    'bin' = $cli
}
foreach ($rel in @('index.js','catalog.js','progress.js','tools.js','tui.js','package.json','gui/init.js','gui/plugin.toml')) {
    $files.Add("profile/plugins/cozycode/$rel", (Join-Path $plugin $rel))
}
$legacyKeys = @($files.Keys)
foreach ($rel in @('commands.js','skills.js','rewind.js','recovery.js','verification.js','usage.js','updates.js')) {
    $files.Add("profile/plugins/cozycode/$rel", (Join-Path $plugin $rel))
}
$previewKeys = @($files.Keys)
$files.Add('profile/plugins/cozycode/guard.js', (Join-Path $plugin 'guard.js'))
function Confirm-CozyPath([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    if (!$full.StartsWith($userRoot + '\',[StringComparison]::OrdinalIgnoreCase)) {
        throw "This installer only manages files in the current profile. Check $Path"
    }
    $current = $full
    while ($current.Length -ge $userRoot.Length) {
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Check this linked destination before installing or removing CozyCode. $current"
        }
        if ($current -eq $userRoot) { break }
        $current = [IO.Path]::GetDirectoryName($current)
    }
}
function Get-CozyHash([string]$File) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash.ToLowerInvariant()
}
function Test-CozyLink([string]$Path) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    $link = $shell.CreateShortcut($Path)
    return ($link.TargetPath -eq $gui -and !$link.Arguments)
}
function Test-CozyBin([string]$Entry) {
    [Environment]::ExpandEnvironmentVariables($Entry.Trim().Trim('"')).TrimEnd('\') -eq $binDir
}
function Update-CozyPath([bool]$Remove) {
    if ($TestHome -or $NoPath) { return $false }
    $user = $shell.Environment('USER')
    $raw = [string]$user.Item('Path')
    if (!$Remove) {
        $found = @(($raw + ';' + $env:Path).Split(';') | Where-Object { Test-CozyBin $_ })
        if ($found.Count) { return $false }
        $next = if ($raw.Length) { $raw + ';' + $binDir } else { $binDir }
        if ($next.Length -gt 32000) { throw 'User PATH is too long. Use -NoPath.' }
        $user.Item('Path') = $next
    } else {
        # Remove only the exact entry added by this installer.
        $parts = [Collections.Generic.List[string]]::new()
        $parts.AddRange([string[]]$raw.Split(';'))
        if (!$parts.Remove($binDir)) { return $false }
        if (!$parts.Count) { $user.Remove('Path') } else { $user.Item('Path') = $parts -join ';' }
    }
    return $true
}
function Get-CozyPayload {
    $hashes = @{}
    foreach ($line in Get-Content -LiteralPath (Join-Path $source 'SHA256SUMS')) {
        if ($line -notmatch '^([a-f0-9]{64})  ([a-zA-Z0-9_./-]+)$' -or $hashes.ContainsKey($Matches[2])) {
            throw 'Malformed release manifest.'
        }
        $hashes.Add($Matches[2], $Matches[1])
    }
    $selected = [ordered]@{}
    foreach ($key in $files.Keys) {
        $rel = if ($key -eq 'bin') { 'app/opencode-cli.exe' } else { $key }
        $file = Join-Path $source $rel
        if (!$hashes.ContainsKey($rel) -or (Get-CozyHash $file) -ne $hashes[$rel]) {
            throw "Release file missing or changed. $rel"
        }
        $selected.Add($key, $hashes[$rel])
    }
    return $selected
}
function Assert-CozyClosed($Replacement = $null) {
    foreach ($key in @('app/CozyCode.exe', 'bin', 'app/opencode-cli.exe')) {
        # The verified renderer can be shared by two previews. Only request
        # an exclusive handle for an executable this operation will change.
        if ($Replacement -and $installed.files.$key -eq $Replacement[$key]) { continue }
        $exe = $files[$key]
        if (!(Test-Path -LiteralPath $exe)) { continue }
        try { [IO.File]::Open($exe,'Open','ReadWrite','None').Dispose() }
        catch { throw 'Quit CozyCode and its local service before changing the installation.' }
    }
}
# Upgrade only the files from the validated old layout. Stage and verify every
# new byte beside its destination. Replace the manifest last and retain per-file
# backups until every replacement succeeds. Shortcuts and PATH stay in place.
function Update-CozyInstall {
    $selected = Get-CozyPayload
    Assert-CozyClosed $selected
    $pending = [Collections.Generic.List[object]]::new()
    $applied = [Collections.Generic.Stack[object]]::new()
    $suffix = '.cozy-' + [guid]::NewGuid().ToString('N')
    try {
        foreach ($key in (@($files.Keys) + 'Installed.json')) {
            $manifest = $key -eq 'Installed.json'
            $to = if ($manifest) { $stateFile } else { $files[$key] }
            $exists = $manifest -or $legacyKeys -contains $key
            if (!$manifest -and $exists -and $installed.files.$key -eq $selected[$key]) { continue }
            Confirm-CozyPath $to
            $step = [pscustomobject]@{ Path=$to; New=$to+$suffix; Old=$to+$suffix+'.old'; Replace=$exists }
            if ($manifest) {
                $json = [ordered]@{ version=$version; addedPath=$installed.addedPath; files=$selected } | ConvertTo-Json -Depth 3
                $stream = [IO.File]::Open($step.New,'CreateNew','Write','None')
                $pending.Add($step)
                try {
                    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
                    $stream.Write($bytes, 0, $bytes.Length)
                } finally { $stream.Dispose() }
            } else {
                $rel = if ($key -eq 'bin') { 'app/opencode-cli.exe' } else { $key }
                [IO.File]::Copy((Join-Path $source $rel), $step.New, $false)
                $pending.Add($step)
                if ((Get-CozyHash $step.New) -ne $selected[$key]) { throw "Copy verification failed. $key" }
            }
        }
        foreach ($step in $pending) {
            Confirm-CozyPath $step.Path
            if ($step.Replace) { [IO.File]::Replace($step.New, $step.Path, $step.Old) }
            else { [IO.File]::Move($step.New, $step.Path) }
            $applied.Push($step)
        }
    } catch {
        while ($applied.Count) {
            $step = $applied.Pop()
            try {
                Confirm-CozyPath $step.Path
                if ($step.Replace) { [IO.File]::Replace($step.Old, $step.Path, $step.New) }
                else { [IO.File]::Delete($step.Path) }
            } catch { Write-Warning "Could not undo change at $($step.Path). Check $($step.Old)." }
        }
        throw
    } finally {
        foreach ($step in $pending) { [IO.File]::Delete($step.New) }
    }
    foreach ($step in $applied) { if ($step.Replace) { [IO.File]::Delete($step.Old) } }
    Write-Host "Updated CozyCode from $($installed.version) to $version. Settings and sessions are unchanged."
    Write-Host "Reopen CozyCode after finishing any active sessions to use the new service."
}
foreach ($file in @($files.Values) + $links + @($stateFile)) { Confirm-CozyPath $file }
$shell = New-Object -ComObject WScript.Shell

if (Test-Path -LiteralPath $stateFile -PathType Leaf) {
    $installed = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
    $upgrade = $Mode -eq 'Install' -and $installed.version -in @('0.1.0','0.2.0')
    if ($installed.version -eq '0.2.0') { $legacyKeys = $previewKeys }
    if ((!$upgrade -and $installed.version -ne $version) -or $installed.addedPath -isnot [bool]) {
        throw 'Check the existing CozyCode version before continuing.'
    }
    foreach ($key in $files.Keys) {
        $path = $files[$key]
        if ($upgrade -and $legacyKeys -notcontains $key) {
            if (Test-Path -LiteralPath $path) { throw "Refusing to overwrite $path" }
            continue
        }
        $hash = $installed.files.$key
        if ($hash -notmatch '^[0-9a-f]{64}$') { throw 'Unexpected installation manifest.' }
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
            if ($Mode -eq 'Uninstall') { continue }
            throw "Missing installation file. $path"
        }
        if ((Get-CozyHash $path) -ne $hash) { throw "Preserved modified file. Back it up and restore the original first. $path" }
    }
    foreach ($file in $links) {
        if ($Mode -eq 'Uninstall' -and !(Test-Path -LiteralPath $file)) { continue }
        if (!(Test-CozyLink $file)) { throw "Check the shortcut. $file" }
    }
    if ($upgrade) { Update-CozyInstall; return }
    if ($Mode -ne 'Uninstall') {
        Write-Host "Verified CozyCode $version, $($files.Count) files and two shortcuts."
        return
    }
    Assert-CozyClosed
    foreach ($path in $links + @($files.Values)) {
        Confirm-CozyPath $path
        if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
    }
    if ($installed.addedPath) { [void](Update-CozyPath $true) }
    Remove-Item -LiteralPath $stateFile -Force
    foreach ($folder in @((Join-Path $plugin 'gui'), $plugin, $appDir)) {
        Confirm-CozyPath $folder
        if ((Test-Path -LiteralPath $folder -PathType Container) -and !(Get-ChildItem -LiteralPath $folder -Force)) {
            [IO.Directory]::Delete($folder, $false)
        }
    }
    Write-Host 'CozyCode removed. Your OpenCode settings and session history are unchanged.'
    return
}
if ($Mode -ne 'Install') { throw 'No CozyCode installation manifest found.' }

# Refuse collisions up front, including existing plug-ins with additional files.
foreach ($file in @($files.Values) + $links + @($stateFile)) {
    if (Test-Path -LiteralPath $file) { throw "Refusing to overwrite $file" }
}
foreach ($folder in @($appDir, $plugin)) {
    if ((Test-Path -LiteralPath $folder) -and (Get-ChildItem -LiteralPath $folder -Force)) {
        throw "An existing directory is not empty. $folder"
    }
}
$selected = Get-CozyPayload
$created = [Collections.Generic.List[string]]::new()
$added = $false
try {
    foreach ($key in $files.Keys) {
        $rel = if ($key -eq 'bin') { 'app/opencode-cli.exe' } else { $key }
        $to = $files[$key]
        Confirm-CozyPath $to
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
        [IO.File]::Copy((Join-Path $source $rel), $to, $false)
        $created.Add($to)
        if ((Get-CozyHash $to) -ne $selected[$key]) { throw "Copy verification failed. $key" }
    }
    foreach ($file in $links) {
        Confirm-CozyPath $file
        if (Test-Path -LiteralPath $file) { throw "Shortcut collision. $file" }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        $link = $shell.CreateShortcut($file)
        $link.TargetPath = $gui
        $link.WorkingDirectory = $userRoot
        $link.IconLocation = $gui + ',0'
        $link.Description = 'CozyCode'
        $link.Save()
        $created.Add($file)
        if (!(Test-CozyLink $file)) { throw 'Could not verify shortcut.' }
    }
    $added = Update-CozyPath $false
    $json = [ordered]@{ version = $version; addedPath = $added; files = $selected } | ConvertTo-Json -Depth 3
    $stream = [IO.File]::Open($stateFile,'CreateNew','Write','None')
    $created.Add($stateFile)
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($json)
        $stream.Write($bytes,0,$bytes.Length)
    } finally { $stream.Dispose() }
} catch {
    if ($added) { [void](Update-CozyPath $true) }
    foreach ($file in $created) {
        Confirm-CozyPath $file
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file -Force }
    }
    throw
}
Write-Host "Installed CozyCode $version for the current user. No administrator access needed."
Write-Host 'Quit any running OpenCode window after saving your work. Open CozyCode from Start.'
Write-Host 'In a new terminal, run cozycode --version or cozycode --standalone.'
Write-Host 'The shared OpenCode profile also loads the plug-in. Read Start-here.txt for details.'
