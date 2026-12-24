# Build CozyCode from source

The repository contains the profile, tests, installer, original artwork and a [binary-safe Git patch](../patches/opencode-2.6.6.patch). Each build script fetches [OpenCode 2.6.6](https://github.com/anomalyco/opencode/commit/bd15a6c20e7fc1af357e209f5627f184e644c40c) and verifies commit `bd15a6c20e7fc1af357e209f5627f184e644c40c`. You can examine the modifications without installing anything.

## Windows tools

Use a new PowerShell 7 process on Windows x64. Start in the root of this repository. Install Git, Bun 1.4.4 and Node.js 22.14 or newer. The complete build also uses the MSVC C++ tools, a Windows SDK, Rustup with Rust 1.99.1 for MSVC, the wasm32 target, wasm-bindgen CLI 0.2.129 and Binaryen's wasm-opt. The browser release was built with Binaryen 134.a. Put the tools on PATH.

```powershell
rustup target add wasm32-unknown-unknown --toolchain 1.99.1
cargo install wasm-bindgen-cli --version 0.2.129 --locked
bun --version
wasm-bindgen --version
wasm-opt --version
```

Use a short, unused output directory. The compiler may embed absolute source paths, so use a neutral directory if you distribute your build. The desktop and web compilation can take hours. Plan for several gigabytes of build artifacts and dependency downloads. On a machine with limited memory use `-Jobs 1`.

## Choose a Windows target

Each command below starts a fresh checkout. Choose a new directory when switching targets.

```powershell
# Fetch, verify and apply the patch for inspection
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-review -PrepareOnly

# Compile a terminal-only binary without Rust or browser assets
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-cli -Headless

# Compile the web renderer, Windows desktop app and CLI, then package the installer
pwsh -NoProfile -File .\windows\Build.ps1 -Output D:\cozy-release -Jobs 2
```

The full build writes `CozyCode-v0.2.1-windows-x64.zip`, an adjacent checksum file and the unpacked directory. The CLI inside the desktop folder retains the filename `opencode-cli.exe` for the local service. The installer copies it to `~\.local\bin\cozycode.exe`. The public release number is 0.2.1. The CLI reports `cozycode v2.6.6` to retain the upstream service version.

Use `-LocalSource C:\path\to\opencode` to reuse a Git clone containing the original tag. This option adds a detached worktree in the output folder. It leaves the source branch and working files intact. A partial clone may still download missing Git objects.

The terminal component normally obtains the pinned Zig compiler. If extraction times out, set `ZIG` to the full path of Zig 0.17.0 after verifying its archive against `packages/desktop/crates/terminal/build_support.rs`. When available, the web script accepts `RUNE_CLI` for the pinned Rune splitter, and `MERMAID_WASM`, `SPELL_WASM` and `TERMINAL_WASM` for the three independent guest modules. The original Windows build reused those three guest modules from the matching upstream release and compiled the main WebAssembly app from the patched tree. Source builds may regenerate the guests.

## Verify

```powershell
$bundle = 'D:\cozy-release\CozyCode-v0.2.1-windows-x64'
npm test
node test/service.mjs "$bundle\app\opencode-cli.exe"
node test/smoke.mjs "$bundle\app\opencode-cli.exe" --updates
node test/smoke.mjs "$bundle\app\opencode-cli.exe" --recovery
node test/smoke.mjs --desktop "$bundle\app"
$env:COZYCODE_LIVE_PNG = "$env:TEMP\CozyCode-live.png"
node test/smoke.mjs --desktop "$bundle\app" --timeline
Remove-Item Env:COZYCODE_LIVE_PNG
node test/smoke.mjs --desktop "$bundle\app" --timeline --narrated
powershell.exe -NoProfile -File .\test\installer.ps1 -Bundle $bundle
node bench/report.mjs --check
```

The installer test uses a fresh temporary home, checks shortcut targets, repeats installation, changes a plug-in file to test the uninstall guard, restores the test copy and removes the app. It does not edit the user's PATH. Run it without `-Bundle` to use inert test files and also exercise a corrupt package.

The local CLI smoke test uses synthetic files and scripted responses over loopback. It delays a reply until live progress is visible. It also covers agent selection, tool-policy differences, retry behavior, helper-file handling, skill permissions, revocation, catalog search and repeated lookups. The desktop option checks the bundled local service, browser assets, WebAssembly, menu translation and a headless window render. The separate `--timeline` test connects the CLI and desktop to the same loopback service. The mock endpoint withholds the final reply while the desktop takes a snapshot. Use an unused PNG path in the example and inspect the image for the read, edit and read-back updates while the agent is still working. Without the environment variable the snapshot stays in the temporary test home. See [benchmark instructions](../bench/README.md) for the separate provider test.

### Check shared sessions

Run `node test/smoke.mjs "$bundle\app\opencode-cli.exe" --roundtrip "C:\tools\stock\opencode.exe"` to create a throwaway session, change one setting with CozyCode and resume it in stock OpenCode. The test checks all three prompts, the saved change and the absence of local status lines in the provider request. Switching clients may add a Code Mode catalog update to model context. The release benchmarks use fresh sessions.

## Native Linux x64

The Linux build uses Bash, Git, Bun 1.4.4 and GNU utilities. Build on an x86-64 glibc distribution. The preview was compiled and tested under Ubuntu 24.04 in WSL2 using Xvfb for desktop tests. The packaged Linux desktop requires glibc 2.39 or newer. The highest glibc symbol version imported by the Linux CLI is 2.17. Older distributions have not been tested. Use a Linux filesystem for the build directory. Install the development libraries for the native desktop and terminal first.

```bash
sudo apt-get update
sudo apt-get install -y build-essential clang cmake pkg-config nasm binutils git curl ca-certificates \
  unzip xz-utils zstd libfontconfig1-dev libxkbcommon-dev libwayland-dev libx11-dev libxcb1-dev \
  libdbus-1-dev libudev-dev libssl-dev libasound2-dev libxi-dev libxext-dev libxrandr-dev \
  libxcursor-dev libxfixes-dev libxkbcommon-x11-dev libegl1-mesa-dev libgl1-mesa-dev libvulkan-dev
```

Install the same Rust 1.99.1 toolchain for Linux. A source build of the web client uses PowerShell 7, the wasm32 target, wasm-bindgen CLI 0.2.129 and Binaryen as described above. The native build can use a local verified Zig 0.17.0 executable through `ZIG`. The terminal build script also has a verified download path. For low memory, set `COZYCODE_JOBS=1`.

Run one of these commands at the repository root with an unused output directory.

```bash
bash linux/build.sh "$HOME/cozy-review" --prepare-only
bash linux/build.sh "$HOME/cozy-cli" --headless
bash linux/build.sh "$HOME/cozy-release"
```

The first prepares and checks the patch. The second builds a terminal-only executable without the native or web renderers. The last command builds the web client, Rust desktop, CLI and a `CozyCode-v0.2.1-linux-x64.tar.gz` archive with a separate SHA-256 file. To clone locally, set `COZYCODE_LOCAL_SOURCE` to an existing repository with the upstream tag. To reuse verified web assets from the same desktop sources, set `OPENCODE_WEB_DIR` to the directory containing the built `index.html`. Leave it unset to rebuild the web client.

### Terminal-only builds

The headless commands compile the executable only. To test all the features, copy the entire [cozycode plugin directory](../profile/plugins/cozycode) to `plugins/cozycode` inside a **new** profile directory and set `OPENCODE_CONFIG_DIR` to that directory. Use a separate test account or a clean home to avoid loading a second copy from your usual profile. Keep the executable named `cozycode` or `cozycode.exe` to enable release notices.

### Preview provenance

Both command-line executables were rebuilt for 0.2.1 with the new session runner. Both native desktop executables and the embedded web assets came from the previous release. Their sources are unchanged. The package scripts accept existing compiled artifacts independently of the full build scripts. The release is unsigned and builds can differ byte for byte.

### Linux checks

Install Node 22.14 or newer, `util-linux` for `script`, and `xvfb`, `xauth`, `fonts-dejavu-core` and `mesa-vulkan-drivers` for headless graphics tests. Adjust the bundle path to your unpacked directory.

```bash
bundle="$HOME/cozy-release/CozyCode-v0.2.1-linux-x64"
cli="$bundle/app/opencode-cli"
npm test
node test/service.mjs "$cli"
node test/terminal.mjs "$cli"
node test/smoke.mjs "$cli" --recovery
node test/smoke.mjs "$cli" --updates
xvfb-run -a node test/smoke.mjs --desktop "$bundle/app"
xvfb-run -a node test/smoke.mjs --desktop "$bundle/app" --timeline
xvfb-run -a node test/smoke.mjs --desktop "$bundle/app" --timeline --narrated
bash test/installer-linux.sh "$bundle"
```

The `--recovery` test exercises actual shell failures in a disposable directory, including a denied read, a slow first response and a model that ignores feedback. The `--narrated` timeline supplies public text alongside tool calls. Pass a second, extracted v0.2.0 bundle to `test/installer-linux.sh` to exercise a real upgrade and rollback. The service tests use isolated temporary directories, fake credentials and loopback services. They exercise plan revision and approval, skill visibility, before/from/after summaries, isolated runs, direct and nested MCP attribution, failed task closure, test recovery and exhaustion of the retry limit. The notice fixture uses a cached fictional release. The terminal test checks actual command descriptions and the startup toast. The installer tests use private homes. Neither suite updates the running user's installation.

### Reproduce the screenshots

Give the service test an empty output directory using `COZYCODE_FORMS_DIR`. For example, on Linux run `COZYCODE_FORMS_DIR="$HOME/cozy-screens" xvfb-run -a node test/service.mjs "$cli"`. Each screen uses a local model fixture connected to the packaged service. Set `COZYCODE_LIVE_PNG` to an unused PNG path when running the desktop timeline test to capture the progress notices before the final response. Append `--updates` after `--timeline` to test a fictional v77.3.1 notice alongside the progress lines and check that its text stays out of model requests.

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
| [windows](../windows), [linux](../linux) | Build, package, install, verify and uninstall scripts |
| [bench](../bench) | Controlled workloads, provider relay, data and report generator |
| [test](../test) | Local unit, integration and installer checks |
| [assets](../assets) | CozyCode artwork and generated benchmark graphic |

The patch keeps the upstream APIs, storage layout, provider setup and internal identifiers needed by OpenCode. The [MIT license](../LICENSE) retains original notices. Both packages also include the upstream desktop third-party notices.
