# How to reproduce the benchmark

Start with the [measured token report](RESULTS.md) or inspect the [request-level data](results.json). The live suite uses real provider usage. The scripted suite measures bytes and exercises timing without using a key. You can download the [interactive benchmark](https://github.com/buggerlogger/CozyCode/releases/download/v0.2.0/CozyCode-benchmark.html) and open it locally to filter by model, task and token type. It contains all its data and makes no network requests.

## Measured build

The 0.2.0 comparison ran a Windows CLI candidate with [profile revision 1ec9a8a](https://github.com/buggerlogger/CozyCode/tree/1ec9a8a831cca23c38bc0c8fe0ebfd8a07269fc0/profile/plugins/cozycode). The live runs used only read, grep, glob and edit. A later stress test exposed a limit on long Markdown skill headers. The shipped plugin reads those headers in blocks and includes later display changes to plan review and `/usage`. Both CLIs were rebuilt with a shorter in-session update notice. Updates were disabled during the benchmark. The file hashes in `results.json` identify the measured builds. None of the 16 measured runs invoked the skill tool. These results describe the measured revision and exclude new verification commands, child sessions and selective summaries.

The report checker verifies the recorded profile using Git blobs at the measured commit. Use a clone containing that commit to reproduce `--check`. The previous [0.1.0 results](https://github.com/buggerlogger/CozyCode/blob/v0.1.0/bench/RESULTS.md) remain available at their release tag.

## Matched setup

- The reference is the official [OpenCode 2.6.6 Windows x64 archive](https://github.com/anomalyco/opencode/releases/download/v2.6.6/opencode-windows-x64.zip). The tested ZIP SHA-256 was `27c459b7507a9d1c9177130113ddfc030dd2002a6377492a619eb0d8719bed02`. Executable hashes appear in the result file. The profile fingerprint hashes the sorted lines of a SHA-256 manifest of the plug-in files. The [runner](run.mjs) defines the exact format.
- Both sides run in standalone mode with an explicit session title. That excludes automatic title generation from the counts. Every trial gets a new home, workspace, configuration, database and local endpoint. The stock side has the same benchmark guard as CozyCode. Only the CozyCode side gets the [profile](../profile/plugins/cozycode) and patched binary.
- The same prompt runs in two profiles. **Clean** has no extra personal skills. **Catalog** adds 72 unrelated publishing skills to deliberately cross the compaction threshold. Both profiles keep the built-in skills.
- A lookup asks for the current release label, with a historical copy as a distractor. The checker requires the current label first, the current relative source path, real tool evidence and unchanged files. An accurate discussion of the archive is allowed.
- The edit asks for a single route change. The checker compares every file byte against the expected workspace, verifies the reported path and checks for separate read, edit and read-back steps. The model can read the source and contract together. A passing result requires both reads before the edit.
- Both sides receive the same restricted set of read, glob, grep and skill tools, plus edit for the edit task. The [guard](guard.mjs) restricts paths to the fixture. The model cannot run a shell, browse the web, spawn an agent or create a scratch script during this suite. The separate [smoke tests](../test/smoke.mjs) exercise helper writes and failures.
- A local relay replaces the temporary home with a fixed alias, limits requests and forwards the synthetic task to the configured HTTPS endpoint. Each request asks for temperature 0, low reasoning effort, up to 1,024 completion tokens and streamed usage. Providers may implement these controls differently. Calls stop after seven steps per run. The client gets a random local credential.
- The live report counts all input and output tokens reported by the endpoint, including cached input. Cost depends on billing rules. The experiment does not capture hidden model reasoning or publish chat transcripts. Optional usage details can be absent.
- The runner timestamps complete CLI JSON events. An early update is a local progress notice or a nonempty model text event before the final text event. The one-second check distinguishes clearly separated events from output delivered in one chunk. The CLI test cannot measure the first streamed word on a desktop. Local workload and network delay affect the timings.
- This is a small, controlled comparison. Repeated calls may benefit from caching. Task order alternates to reduce order effects. The suite does not guarantee that all real projects will use fewer tokens. A request cap, missing usage or API failure leaves an incomplete file that the report generator rejects.

## Offline checks

On Windows with Node 22.14 or newer, extract both releases and set the two binary paths. The CozyCode sidecar is the same program as the installed CLI.

```powershell
$stock = 'C:\tools\stock\opencode.exe'
$cozy = 'C:\tools\CozyCode\app\opencode-cli.exe'
npm test
node bench/scripted.mjs $stock $cozy
node test/smoke.mjs $cozy --recovery
node test/smoke.mjs $cozy --loop-benchmark $stock
node test/smoke.mjs $cozy
node test/smoke.mjs --catalog $cozy
node test/smoke.mjs --benchmark $cozy
```

The local model stub drives identical operations with the same final result. The console reports serialized request **bytes**. The separate `--benchmark` case uses an exaggerated catalog of 810 visible entries to exercise search and permissions. Its byte reduction is not a token or billing estimate.

### Failed path replay

The Windows v0.2.1 check used the same local provider, disposable project, absolute path and command sequence on both clients. The fixture asks for a real folder named `Studio Library`, then drops the first word in each attempted lookup. Its twelve variants use different quoting, flags, joins and PowerShell commands. The provider intentionally ignores corrections. The stock run ends with a scripted response after all twelve attempts. CozyCode stops the turn when three attempts at the same target have been skipped.

| Windows x64 | Provider requests | Shell processes | Skipped retries | Total request bytes |
|---|---:|---:|---:|---:|
| OpenCode 2.6.6 | 13 | 12 | 0 | 343,658 |
| CozyCode 0.2.1 | 4 | 1 | 3 | 71,947 |

Neither run solves the task. This test measures how much work a repeated failure can consume. Paths and diagnostic text affect byte counts. The separate `--recovery` check follows the suggestion, confirms the correct file's contents, rules out a decoy and tests a denied read. It also checks a slow first response, a quiet request and public updates between tool calls.

### Live progress check

On Windows we ran the [edit fixture](fixtures.mjs) once per model through an OpenAI-compatible provider with the v0.2.1 package and a clean profile. Each run read both source and contract, changed only the readiness route, read it back and returned the right path. The runner verified every byte. Counts include cached and generated tokens reported by the provider.

| Model | Requests | Reported tokens | First update | Final text | Model text before the answer | Local notices |
|---|---:|---:|---:|---:|---|---:|
| DeepSeek v4.1 Flash Fast | 4 | 8,899 | 9.5 s | 24.7 s | Opening and finding | 2 |
| MiniMax M3.1 Flash | 4 | 9,169 | 10.0 s | 121.3 s | Opening | 3 |

Both first updates came from the local timer. Times include process startup and measure complete CLI events. The three-second timer begins when the model step starts. Startup, machine load and provider latency vary. These two runs have no stock control and cannot establish savings. The paired token study in [RESULTS.md](RESULTS.md) covers the earlier candidate.

### What the offline suite measured on the Windows v0.2.1 CLI

These are **request bytes**, summed across the fixed sequence. Both clients made the same tool calls, produced identical files and passed the same checks. They used the same number of requests for each task. The [live report](RESULTS.md) shows how model choices can change that picture.

| Profile | Task | Requests per build | OpenCode bytes | CozyCode bytes |
|---|---|---:|---:|---:|
| Clean | Lookup | 2 | 13,584 | 12,733 |
| Clean | Edit and verify | 4 | 37,439 | 32,496 |
| 72 extra skills | Lookup | 2 | 88,572 | 15,783 |
| 72 extra skills | Edit and verify | 4 | 187,415 | 38,596 |

The separate 810-entry test used 1,774,026 bytes with descriptions, 224,655 with inline IDs and 71,987 with search on demand. It varied the plug-in mode on the same executable. It makes no requests to an external provider.

## Live run

This sends synthetic messages to your provider and may incur charges. Use an OpenAI-compatible base URL that supports streamed chat completions, tools and usage totals. The model IDs must be available on your account. The default live run writes progress after every trial and refuses to overwrite an existing file.

```powershell
$env:COZY_BENCH_URL = 'https://your-provider.example/v1'
$env:COZY_BENCH_MODELS = 'deepseek-v4.1-flash-fast,minimax-m3.1-flash'
$credential = Read-Host 'API key' -AsSecureString
try {
    $env:COZY_BENCH_KEY = [System.Net.NetworkCredential]::new('', $credential).Password
    node bench/live.mjs $stock $cozy .\local-results.private.json
} finally {
    Remove-Item Env:COZY_BENCH_KEY -ErrorAction SilentlyContinue
    $credential.Dispose()
}
```

Use `COZY_BENCH_REPEAT` for 1–5 repetitions. `COZY_BENCH_TOKENS` defaults to 350000 reported tokens across the process. The relay checks the balance before each request. The last call can exceed the limit. This is a soft stop, not a provider spending limit.

The report generator uses `bench/results.json`. To reproduce the published report, run `node bench/report.mjs --check`. Build a self-contained HTML viewer with `node bench/view.mjs .\CozyCode-benchmark.html`. Pick an unused output path. To produce a new report in your own copy, first save the original data and replace it with your complete run, then run `node bench/report.mjs`. All comparable pairs including quality failures must be present. Never commit a key or private configuration.
