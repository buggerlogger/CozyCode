<p align="center">
  <img src="assets/cozycode.png" alt="CozyCode terminal cat" width="100">
</p>

<h1 align="center">CozyCode</h1>

<p align="center">An OpenCode 2.6.6 build for Windows and Linux. Review a plan, watch work in progress and check the result before finishing.</p>

<p align="center">
  <a href="https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-v0.2.0-windows-x64.zip"><strong>Windows x64 ZIP</strong></a>
  · <a href="https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-v0.2.0-linux-x64.tar.gz"><strong>Linux x64 tar.gz</strong></a>
  · <a href="https://github.com/buggerlogger/CozyCode/releases/tag/v0.2.0">Preview notes and checksums</a>
</p>

![A CozyCode desktop session showing a read, an edit and a second read before the final answer](assets/desktop.png)

## Install v0.2.0

Both unsigned archives include the terminal client, a native desktop app and a local web UI. You supply your own model provider. Provider fees and permissions apply. Save your work and quit running OpenCode and CozyCode windows and services before installing.

### Windows x64

1. Download the [Windows ZIP](https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-v0.2.0-windows-x64.zip) and extract the entire folder.
2. Double-click **Install.cmd**. It runs the [per-user PowerShell installer](windows/Setup.ps1), checks the package and creates Desktop and Start shortcuts. No administrator rights are needed.
3. Open **CozyCode** from Start or run `cozycode --standalone` in a new terminal.

**Upgrading from v0.1.0** works through the same installer. The first upgrade requires a manual download. Setup verifies existing files and preserves your settings, sessions and PATH. If you customized an installed file, save it elsewhere and restore the original before upgrading.

### Linux x64

Download the [Linux archive](https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-v0.2.0-linux-x64.tar.gz) and the matching [checksum](https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-v0.2.0-linux-x64.tar.gz.sha256) into the same directory. This x86-64 build targets glibc Linux. **The desktop requires glibc 2.39 or newer** and a graphical session. Check with `getconf GNU_LIBC_VERSION`. We tested on Ubuntu 24.04 under WSL2 with a virtual display.

```bash
sha256sum -c CozyCode-v0.2.0-linux-x64.tar.gz.sha256 &&
tar -xzf CozyCode-v0.2.0-linux-x64.tar.gz &&
cd CozyCode-v0.2.0-linux-x64 &&
./install.sh
```

Launch **CozyCode** from the applications menu or use `~/.local/bin/cozycode --standalone`. The [installer](linux/install.sh) adds `cozycode` and `cozycode-desktop` under `~/.local/bin` without changing shell startup files. Use your regular account. No sudo is required.

**Shared profile on both platforms.** Existing OpenCode providers and sessions carry over. Stock OpenCode also loads the plugin under the same profile. Open one desktop at a time. Use `cozycode serve` for the web client and open the printed local address. The CLI reports `cozycode v2.6.6` for compatibility with the upstream service. `cozycode upgrade` reports the distribution version and checks GitHub.

## Try it

Start in your project. Choose a provider, then enter a task such as `/plan Find why the timeout test fails and propose a minimal fix`. You can reject the plan, request changes or edit and approve it. Approval starts implementation in the same conversation. Normal permission prompts still apply.

| In a session | What it does |
|---|---|
| `/plan [task]` | Enter Plan or review the latest proposal. Approve an edited plan to start Build. |
| `/verify` | Inspect the [optional completion check](docs/WORKFLOWS.md#completion-checks) for this project. |
| `/skill-settings [filter]` | Sort skills by estimated listing cost and change which ones the model sees. |
| `/rewind` | Summarize before, from or after a selected turn. Restore the original context at any time while the messages are available. |
| `/usage` | See recorded session and child usage alongside estimates for skill, plugin, MCP and tool text. |
| `/updates` | Check for a newer CozyCode release. |
| `/cozycode` | Open the built-in help. |

See [plan review on Linux](docs/WORKFLOWS.md#review-a-plan) and the [usage report on Windows](docs/WORKFLOWS.md#read-the-token-report). The [workflow guide](docs/WORKFLOWS.md) also includes setup examples for verification and isolated skills. The [harness comparison](docs/HARNESS.md) explains the differences from stock OpenCode and the Claude Code features that inspired this release.

## What changes during a task

- **Earlier feedback.** The first failed tool call can trigger focused recovery guidance. For example, a failed edit tells the model to reread the affected lines. Repeated failures get a separate reminder to change approach.
- **Visible progress.** A batch can produce a local status line such as `CozyCode · Read routes.ts and endpoints.md.` before the next step. No extra model request is needed. Ask for “only the answer” to skip progress. Plain CLI notices go to stderr. JSON mode emits `progress` events.
- **Less repeated text.** Large, identical reads within one turn can use a short reference in model input. The original stays in the transcript. Large personal skill lists can use on-demand search.
- **Fewer disposable scripts.** The plugin checks proposed helper writes and remembers when a file was skipped. Name scripts explicitly when you want to keep them. The heuristic cannot prevent every unnecessary write.
- **Checks and isolation.** A configured test can block closing a task or finishing a turn. Markdown skills with `context: fork` run in a child conversation and return the final summary.

## Release notices

By default, the client checks [public GitHub releases](https://github.com/buggerlogger/CozyCode/releases) in the background. A newer version triggers a notice with the download link. The client never installs or executes a download. The check sends no prompt, project path, API key or installation ID. GitHub receives a normal HTTPS request. Successful checks are cached locally for six hours.

Set `COZYCODE_UPDATES=stable` to skip previews or `COZYCODE_UPDATES=off` to disable checks. Restart the client and its service after changing the environment. Already installed v0.1.0 clients need the manual upgrade above to receive future notices.

## Token benchmark

Both builds passed all eight trials using DeepSeek and MiniMax through the same provider. The 0.2.0 candidate used fewer tokens in all eight pairs, with a 24-token difference in the closest pair.

| Profile | OpenCode 2.6.6 | CozyCode 0.2.0 candidate | Fewer tokens |
|---|---:|---:|---:|
| Clean | 32,677 | 30,592 | **6.4%** |
| 72 unrelated skills | 146,661 | 39,926 | **72.8%** |

All eight CozyCode runs showed a local update or model text at least one second before the final CLI text event. Five of eight OpenCode runs did. Tool icons alone did not count.

![Paired token totals for the clean profile and the catalog stress test](assets/token-summary.svg)

The [measured build](bench/README.md#measured-build) predates a fix for long skill headers and display changes to plan review, `/usage` and update notices. No run invoked a skill. The test uses a lookup and a verified one-line edit in synthetic projects. Each task ran once per model, profile and build. The stress profile deliberately adds unrelated personal skills. Counts include cached input and all generated tokens reported by the provider. The results depend on your model, available tools and skill catalog. They do not predict cost or speed.

[Download the interactive report](https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-benchmark.html) · [All pairs and task checks](bench/RESULTS.md) · [Per-request data](bench/results.json) · [Reproduce the tests](bench/README.md)

## Verify or remove

Close the desktop app and local service first. The installers refuse to remove modified files. Your provider settings and session history remain in place.

| Platform | Verify | Remove |
|---|---|---|
| Windows | Run `powershell.exe -NoProfile -File .\Setup.ps1 -Mode Verify` from the extracted folder | Run **Uninstall.cmd** in that folder or under `%LOCALAPPDATA%\Programs\CozyCode` |
| Linux | `~/.local/opt/cozycode/install.sh --verify` | `~/.local/opt/cozycode/install.sh --uninstall` |

Windows installs the CLI under `%USERPROFILE%\.local\bin` and adds that folder to your user PATH only if needed. `Setup.ps1 -NoPath` skips that step. Both installers put the plugin under the OpenCode configuration folder. Linked destinations and directories outside your home are unsupported.

## Build and credits

See [build and test instructions](docs/BUILD.md) for the pinned source, patch, prerequisites and local checks. You can also copy [the profile plugin](profile/plugins/cozycode) into a new `plugins/cozycode` folder in an existing OpenCode 2.6.6 profile. The compiled distribution supplies the branded clients, CLI progress events and tool-owner metadata used by the usage report.

CozyCode is an independent [MIT-licensed](LICENSE) customization of [OpenCode](https://github.com/anomalyco/opencode/tree/bd15a6c20e7fc1af357e209f5627f184e644c40c). Its workflow draws on [public Claude Code documentation](https://code.claude.com/docs/en/how-claude-code-works). No Anthropic runtime, model access or credentials are included.
