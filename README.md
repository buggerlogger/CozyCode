<p align="center">
  <img src="assets/cozycode.png" alt="CozyCode terminal cat" width="100">
</p>

<h1 align="center">CozyCode</h1>

<p align="center">A Windows build of OpenCode that shows progress as it works and carries less repeated text into model requests.</p>

<p align="center">
  <a href="https://github.com/buggerlogger/CozyCode/releases/download/v0.1.0/CozyCode-v0.1.0-windows-x64.zip"><strong>Download for Windows x64</strong></a>
  · <a href="bench/RESULTS.md">See the token results</a>
  · <a href="docs/HARNESS.md">Compare the harnesses</a>
  · <a href="docs/BUILD.md">Build from source</a>
</p>

![CozyCode working on a two-file example before the final answer](assets/desktop.png)

## Install in three steps

1. Download the [Windows ZIP](https://github.com/buggerlogger/CozyCode/releases/download/v0.1.0/CozyCode-v0.1.0-windows-x64.zip) and extract the whole folder. The [release](https://github.com/buggerlogger/CozyCode/releases/tag/v0.1.0) includes a SHA-256 checksum.
2. Double-click **Install.cmd**. It verifies the bundled files and adds Desktop and Start menu shortcuts. This unsigned preview runs a local PowerShell installer as the current user. The installer uses a process-only execution policy. You can inspect [Setup.ps1](windows/Setup.ps1) before installing.
3. Finish any active OpenCode work, quit its desktop window and open **CozyCode** from Start. Select your usual provider and model. Existing OpenCode settings and sessions carry over.

**Shared profile.** The plug-in also loads in stock OpenCode under the same user profile. The installer leaves your provider file, project rules and history in place. If the older service is still running, finish other sessions before running `cozycode reload`. The desktop builds share a local service and session store. Open one desktop at a time.

### Terminal and browser

Open a new terminal in a project and try one of these commands.

```powershell
cozycode --version
cozycode --standalone
cozycode serve
```

The first prints `cozycode v2.6.6`, the compatible upstream version for CozyCode 0.1.0. The second starts the terminal UI with a fresh local server. The third prints the local browser URL. Enter `/cozycode` for help.

Use the **CozyCode** agent for changes and **Plan** for exploration. For example, ask the agent to find where the timeout is defined, change it to 20 seconds and run the relevant test.

## What changes

| Where | Stock OpenCode 2.6.6 | CozyCode |
|---|---|---|
| During work | Model commentary and tool activity | Short local summaries after tool batches, plus a prompt to explain important findings before editing |
| One-off scripts | The model chooses between direct tools, shell and file writes | Extra checks for likely disposable helpers and attempts to use a file that was never written |
| Repeated reads | Tool results travel with the conversation | Compares exact large repeats in the same turn. The original remains in the transcript |
| Long skill lists | Visible skill descriptions enter context | Keeps relevant details, lists IDs or provides on-demand search for a large personal catalog |
| Tool context | Standard tool guidance and signatures | Shorter descriptions for recognized tools and on-demand lookup of some management signatures |
| Updates | Upstream distribution channels | Manual CozyCode releases to keep the patch in place |

The model still chooses the tools. Existing permissions apply. For a script you want to keep, ask for the file by name. The helper detector is a heuristic and cannot prevent every unnecessary file.

### Progress you can see

A two-file edit can produce these updates before the final reply.

```text
CozyCode · Read routes.ts and endpoints.md.
CozyCode · Applied an edit.
CozyCode · Read routes.ts after the edit.
```

These are local status lines. They need no extra model request. Plain CLI progress goes to stderr. JSON mode emits `progress` events. Ask for “only the answer” to suppress local updates or set `COZYCODE_PROGRESS=off` before starting the local service. The [harness guide](docs/HARNESS.md) covers grouping, privacy, English and Arabic feedback and the limits of each change.

## Token benchmark

CozyCode used **14.9% fewer tokens on a clean profile** (32,060 vs 37,687) and **76.3% fewer with 72 extra skills** (34,498 vs 145,637). The comparison used DeepSeek and MiniMax with provider-reported usage. Both builds passed all eight tasks.

CozyCode used fewer tokens in seven of eight pairs. The clean DeepSeek lookup was the exception. CozyCode made one extra request and used 7,920 tokens against OpenCode’s 6,144, an increase of 28.9%.

All eight CozyCode runs showed a local update or model text at least one second before the final CLI text event. Four of eight OpenCode runs did. Tool icons alone did not count.

![Paired token totals for the clean profile and the catalog stress test](assets/token-summary.svg)

The test uses a lookup and a verified one-line edit in synthetic projects. Each task ran once per model, profile and build. The stress profile deliberately adds unrelated personal skills. Counts include cached input and all generated tokens reported by the provider. The results depend on your model, available tools and skill catalog. They do not predict cost or speed.

[Download the interactive report](https://github.com/buggerlogger/CozyCode/releases/download/v0.1.0/CozyCode-benchmark.html) · [All pairs and task checks](bench/RESULTS.md) · [Per-request data](bench/results.json) · [Reproduce the tests](bench/README.md)

## Quick fixes

- **Only tool icons appear.** Select the CozyCode agent and the Compact view. Quiet and Messages Only hide progress. A short answer without tools may have no intermediate step.
- **The old app name still appears.** Quit the previous desktop after saving your work, then open CozyCode from Start. Try `cozycode --standalone` to confirm the new terminal build is available.
- **The installer stops on an existing file.** It protects modified files. Back up your changes and resolve the reported conflict before trying again.
- **No model is selected.** Connect your own provider in the app. Keep the credential in your private configuration. Never paste it into an issue or a benchmark report.

## Manage or remove

- **Verify files** with `powershell.exe -NoProfile -File .\Setup.ps1 -Mode Verify` from the extracted folder.
- **Uninstall** by quitting the app and its local service, then double-clicking **Uninstall.cmd** in the release folder or `%LOCALAPPDATA%\Programs\CozyCode`. The uninstaller checks file hashes and stops on modified files.
- **Plug-in only** for a compatible OpenCode 2.6.6 setup. Copy [profile/plugins/cozycode](profile/plugins/cozycode) into your OpenCode `plugins` directory as a new `cozycode` folder, then restart the service. Remove that folder to undo a manual install. The full build supplies the branding, Compact timeline change and CLI progress events.
- **Install locations** include `%LOCALAPPDATA%\Programs\CozyCode`, `%USERPROFILE%\.local\bin\cozycode.exe` and the OpenCode configuration directory. The installer adds the bin directory to the user PATH only if needed. `Setup.ps1 -NoPath` skips that step. Redirections outside your Windows profile and linked install directories are unsupported in this preview.

## Credits

CozyCode is an independent [MIT-licensed](LICENSE) customization of [OpenCode](https://github.com/anomalyco/opencode/tree/bd15a6c20e7fc1af357e209f5627f184e644c40c). The workflow draws on the [public Claude Code documentation](https://code.claude.com/docs/en/how-claude-code-works). No Anthropic runtime, model access or API credentials are included. Provider charges may apply.
