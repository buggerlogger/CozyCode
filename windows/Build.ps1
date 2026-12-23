#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Output,
    [ValidateRange(1,32)][int]$Jobs = 2,
    [switch]$PrepareOnly,
    [switch]$Headless,
    [string]$LocalSource
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetDirectoryName($PSScriptRoot)
$revision = 'bd15a6c20e7fc1af357e209f5627f184e644c40c'
$upstream = 'https://github.com/anomalyco/opencode.git'
$root = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $root) { throw 'Choose an unused output folder.' }
if ($LocalSource) {
    $upstream = (Get-Item -LiteralPath $LocalSource).FullName
    if ((git -C $upstream rev-parse 'v2.6.6^{commit}') -ne $revision) { throw 'Check the OpenCode tag in the local clone.' }
}
function Assert-CozySuccess([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed with exit code $LASTEXITCODE" }
}
function Assert-CozyFresh([string]$Path) {
    $absolute = [IO.Path]::GetFullPath($Path)
    if (!$absolute.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $absolute)) {
        throw "Choose an empty target inside the build directory. $Path"
    }
    $parent = [IO.Path]::GetDirectoryName($absolute)
    while ($parent.Length -ge $root.Length) {
        $item = Get-Item -LiteralPath $parent -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Check linked build directory.' }
        if ($parent -eq $root) { break }
        $parent = [IO.Path]::GetDirectoryName($parent)
    }
}
if (!$IsWindows -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'Build this preview on Windows x64.' }
$src = Join-Path $root 'opencode'
$patch = Join-Path $repo 'patches\opencode-2.6.6.patch'
$desktop = Join-Path $src 'packages\desktop'
if (!$PrepareOnly -and (bun --version) -ne '1.4.4') { throw 'Use Bun 1.4.4.' }
[void][IO.Directory]::CreateDirectory($root)
Assert-CozyFresh $src
if ($LocalSource) {
    # A detached worktree also supports sparse, shallow and partial source clones.
    git -C $upstream -c core.longpaths=true worktree add --no-checkout --detach $src $revision
} else {
    git -c core.longpaths=true clone --depth 1 --filter=blob:none --no-checkout --branch v2.6.6 $upstream $src
}
Assert-CozySuccess 'Clone'
Push-Location -LiteralPath $src
try {
    if ((git rev-parse HEAD) -ne $revision) { throw 'Unexpected OpenCode commit.' }
    if (!$LocalSource) { git config core.longpaths true }
    $parts = @(
        '.github'
        'packages/ai'
        'packages/cli-rs'
        'packages/cli/bin'
        'packages/cli/script'
        'packages/cli/src'
        'packages/client'
        'packages/codemode'
        'packages/core/script'
        'packages/core/src'
        'packages/data'
        'packages/desktop'
        'packages/effect-drizzle-sqlite'
        'packages/http-recorder'
        'packages/httpapi-codegen'
        'packages/identity'
        'packages/latex'
        'packages/locale'
        'packages/merman'
        'packages/nav-menus'
        'packages/plugin-browser'
        'packages/plugin/src'
        'packages/plugins'
        'packages/process-daemon'
        'packages/protocol'
        'packages/schema/src'
        'packages/script'
        'packages/sdk'
        'packages/server'
        'packages/session-ui'
        'packages/simulation'
        'packages/theme'
        'packages/tui/src'
        'packages/ui'
        'packages/util'
        'patches'
        'script'
        'services/data'
        'services/files'
        'services/legacy'
        'services/site/src/docs/content/build/plugins'
        'services/site/src/docs/en'
        'services/update'
    )
    git -c core.longpaths=true sparse-checkout set --cone $parts
    Assert-CozySuccess 'Sparse checkout'
    git -c core.longpaths=true checkout --detach $revision
    Assert-CozySuccess 'Checkout'
    git -c core.longpaths=true apply --check --whitespace=error-all $patch
    Assert-CozySuccess 'Patch check'
    git -c core.longpaths=true apply $patch
    Assert-CozySuccess 'Apply patch'
    Copy-Item -LiteralPath (Join-Path $repo 'profile\plugins\cozycode\updates.js') -Destination (Join-Path $src 'packages\cli\src\cozy-updates.js')
    Write-Host "Prepared OpenCode $revision with the CozyCode patch."
    if ($PrepareOnly) { return }
    bun install --filter '@opencode/cli' --ignore-scripts --frozen-lockfile --linker isolated --no-progress --network-concurrency 10
    Assert-CozySuccess 'Bun dependencies'
    $env:OPENCODE_CHANNEL = 'latest'
    $env:OPENCODE_VERSION = '2.6.6'
    $cliDir = Join-Path $src 'packages\cli'
    if (!$Headless) {
        Set-Location -LiteralPath $desktop
        $env:OPENCODE_RUNE_WINDOW_TITLE = 'CozyCode'
        $env:OPENCODE_RUNE_VERSION = $env:OPENCODE_VERSION
        $env:OPENCODE_RUNE_BUILD_CHANNEL = 'stable'
        $env:OPENCODE_RUNE_BUNDLE_ID = 'local.cozycode.app'
        $env:OPENCODE_RUNE_URL_SCHEME = 'cozycode'
        $env:OPENCODE_RUNE_COMMIT = $revision
        $env:OPENCODE_RUNE_PACKAGED = '1'
        $env:CARGO_BUILD_JOBS = [string]$Jobs
        $env:BINARYEN_CORES = [string]$Jobs
        $env:WASM_OPT = (Get-Command wasm-opt.exe).Source
        $env:CARGO_TARGET_DIR = Join-Path $root 'web-target'
        $env:OPENCODE_WEB_DIR = Join-Path $root 'site'
        Assert-CozyFresh $env:OPENCODE_WEB_DIR
        Assert-CozyFresh ($env:OPENCODE_WEB_DIR + '.next')
        pwsh -NoProfile -File .\scripts\web.ps1 -NoServe -Out $env:OPENCODE_WEB_DIR
        Assert-CozySuccess 'Web client'
        $env:CARGO_TARGET_DIR = Join-Path $root 'native'
        $env:CARGO_PROFILE_RELEASE_QUICK_OPT_LEVEL = '2'
        $env:GHOSTTY_VT_CACHE_DIR = Join-Path $root 'ghostty'
        $flags = @('-C','target-feature=+crt-static','-C','link-arg=/NODEFAULTLIB:libucrt.lib','-C','link-arg=/DEFAULTLIB:ucrt.lib')
        if ($env:CARGO_HOME) { $flags += "--remap-path-prefix=$env:CARGO_HOME=/cargo" }
        if ($env:RUSTUP_HOME) { $flags += "--remap-path-prefix=$env:RUSTUP_HOME=/rustup" }
        $env:CARGO_ENCODED_RUSTFLAGS = ($flags + @("--remap-path-prefix=$root=/cozy","--remap-path-prefix=$env:USERPROFILE=/home")) -join [char]0x1f
        cargo build --locked --profile release-quick -p opencode-desktop --bin opencode-desktop -j $Jobs
        Assert-CozySuccess 'Desktop'
        $gui = Join-Path $env:CARGO_TARGET_DIR 'release-quick\opencode-desktop.exe'
    }
    Set-Location -LiteralPath $cliDir
    Assert-CozyFresh (Join-Path $cliDir 'dist-cozy')
    $options = @('--single','--skip-install','--outdir=dist-cozy')
    if ($Headless) { $options += '--skip-web-ui' }
    bun run script/build.ts $options
    Assert-CozySuccess 'CLI'
    $cli = Join-Path $cliDir 'dist-cozy\cli-windows-x64\bin\opencode.exe'
    Set-Location -LiteralPath $repo
    if ($Headless) {
        [IO.File]::Copy($cli,(Join-Path $root 'cozycode.exe'),$false)
        Write-Host 'CLI built. Copy the profile plug-in as described in README.md.'
        return
    }
    $folder = Join-Path $root 'CozyCode-v0.2.0-windows-x64'
    & (Join-Path $PSScriptRoot 'Package.ps1') -CliExe $cli -DesktopExe $gui -DesktopNotices (Join-Path $desktop 'THIRD_PARTY_NOTICES.md') -Folder $folder
    Write-Host "Built $folder.zip"
} finally { Pop-Location }
