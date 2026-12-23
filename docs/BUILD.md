# Build CozyCode from source

The repository contains the profile, tests, installer, original artwork and a [binary-safe Git patch](../patches/opencode-2.6.6.patch). The build script fetches [OpenCode 2.6.6](https://github.com/anomalyco/opencode/commit/bd15a6c20e7fc1af357e209f5627f184e644c40c) and verifies commit `bd15a6c20e7fc1af357e209f5627f184e644c40c`. You can examine the modifications without installing anything.

## Tools

Use a new PowerShell 7 process on Windows x64. Start in the root of this repository. Install Git, Bun 1.4.4 and Node.js 22.14 or newer. The complete build also uses the MSVC C++ tools, a Windows SDK, Rustup with Rust 1.99.1 for MSVC, the wasm32 target, wasm-bindgen CLI 0.2.129 and Binaryen's wasm-opt. The browser release was built with Binaryen 134.a. Put the tools on PATH.

```powershell
rustup target add wasm32-unknown-unknown --toolchain 1.99.1
cargo install wasm-bindgen-cli --version 0.2.129 --locked
bun --version
wasm-bindgen --version
wasm-opt --version
```

Use a short, unused output directory. The compiler may embed absolute source paths, so use a neutral directory if you distribute your build. The desktop and web compilation can take hours. Plan for several gigabytes of build artifacts and dependency downloads. On a machine with limited memory use `-Jobs 1`.

## Pick one target

Each command below starts a fresh checkout. Choose a new directory when switching targets.

```powershell
# Fetch, verify and apply the patch for inspection
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-review -PrepareOnly

# Compile a terminal-only binary without Rust or browser assets
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-cli -Headless

# Compile the web renderer, Windows desktop app and CLI, then package the installer
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-release -Jobs 2
```

The full build writes `CozyCode-v0.1.0-windows-x64.zip`, an adjacent checksum file and the unpacked directory. The CLI inside the desktop folder retains the filename `opencode-cli.exe` for the local service. The installer copies it to `~\.local\bin\cozycode.exe`. The public release number is 0.1.0. The CLI reports `cozycode v2.6.6` to retain the upstream service version.

Use `-LocalSource C:\path\to\opencode` to reuse a Git clone containing the original tag. This option adds a detached worktree in the output folder. It leaves the source branch and working files intact. A partial clone may still download missing Git objects.

The terminal component normally obtains the pinned Zig compiler. If extraction times out, set `ZIG` to the full path of Zig 0.17.0 after verifying its archive against `packages/desktop/crates/terminal/build_support.rs`. When available, the web script accepts `RUNE_CLI` for the pinned Rune splitter, and `MERMAID_WASM`, `SPELL_WASM` and `TERMINAL_WASM` for the three independent guest modules. The published build reused those three guest modules from the matching upstream release and compiled the main WebAssembly app from the patched tree. Default source builds may regenerate these guests. No claim of bit-for-bit reproducibility is made.

## Verify

```powershell
$bundle = 'D:\cozy-release\CozyCode-v0.1.0-windows-x64'
node --test test/harness.test.mjs test/relay.test.mjs
node test/smoke.mjs --desktop "$bundle\app"
$env:COZYCODE_LIVE_PNG = "$env:TEMP\CozyCode-live.png"
node test/smoke.mjs --desktop "$bundle\app" --timeline
Remove-Item Env:COZYCODE_LIVE_PNG
powershell.exe -NoProfile -File .\test\installer.ps1 -Bundle $bundle
node bench/report.mjs --check
```

The installer test uses a fresh temporary home, checks shortcut targets, repeats installation, changes a plug-in file to test the uninstall guard, restores the test copy and removes the app. It does not edit the user's PATH. Run it without `-Bundle` to use inert test files and also exercise a corrupt package.

The local CLI smoke test uses synthetic files and scripted responses over loopback. It delays a reply until live progress is visible. It also covers agent selection, tool-policy differences, retry behavior, helper-file handling, skill permissions, revocation, catalog search and repeated lookups. The desktop option checks the bundled local service, browser assets, WebAssembly, menu translation and a headless window render. The separate `--timeline` test connects the CLI and desktop to the same loopback service. The mock endpoint withholds the final reply while the desktop takes a snapshot. Use an unused PNG path in the example and inspect the image for the read, edit and read-back updates while the agent is still working. Without the environment variable the snapshot stays in the temporary test home. See [benchmark instructions](../bench/README.md) for the separate provider test.

### Check shared sessions

Run `node test/smoke.mjs "$bundle\app\opencode-cli.exe" --roundtrip "C:\tools\stock\opencode.exe"` to create a throwaway session, change one setting with CozyCode and resume it in stock OpenCode. The test checks all three prompts, the saved change and the absence of local status lines in the provider request. Switching clients may add a Code Mode catalog update to model context. The release benchmarks use fresh sessions.

### Optional type check

The release build fetches only CLI dependencies. To type-check the TypeScript sources, include the root development dependencies too. From the prepared OpenCode worktree, run the following commands.

```powershell
bun install --filter opencode --filter '@opencode/cli' --ignore-scripts --frozen-lockfile --linker isolated
Push-Location packages\cli
try { bun run typecheck:tsc } finally { Pop-Location }
```

## Source layout

| Folder | Purpose |
|---|---|
| [profile/plugins/cozycode](../profile/plugins/cozycode) | Runtime behavior, progress, context handling and client help |
| [patches](../patches) | Changes to the core session runner, CLI, terminal UI, desktop and WebAssembly app |
| [windows](../windows) | Build, package, install, verify and uninstall scripts |
| [bench](../bench) | Controlled workloads, provider relay, data and report generator |
| [test](../test) | Local unit, integration and installer checks |
| [assets](../assets) | CozyCode artwork and generated benchmark graphic |

The patch keeps the upstream APIs, storage layout, provider setup and internal identifiers needed by OpenCode. The [MIT license](../LICENSE) retains original notices. The Windows package also includes the upstream desktop third-party notices.
