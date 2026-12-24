# What changes inside CozyCode?

Suppose you ask the assistant to change one endpoint. A good run reads the route and its contract together, identifies the discrepancy, changes one string and checks the result. A poor run creates a helper script, struggles with shell quoting, then tries to read a file that was never saved. CozyCode targets the second pattern.

## What the harness controls

The harness assembles instructions, selects available tools, carries results into the next request and shows the work on screen. The selected model chooses actions and writes the answer. This comparison covers observable behavior. It does not claim access to any model's private reasoning.

[OpenCode](https://github.com/anomalyco/opencode) publishes its [session runner](https://github.com/anomalyco/opencode/blob/bd15a6c20e7fc1af357e209f5627f184e644c40c/packages/core/src/session/runner/llm.ts), [tool guidance](https://github.com/anomalyco/opencode/blob/bd15a6c20e7fc1af357e209f5627f184e644c40c/packages/core/src/session/system-prompt.ts) and [session hook API](https://github.com/anomalyco/opencode/blob/bd15a6c20e7fc1af357e209f5627f184e644c40c/packages/plugin/src/promise/session.ts). The [public Claude Code repository](https://github.com/anthropics/claude-code/tree/c0b4966359f4063b7c3fbf190e8fa3aa31c10c60) includes examples, scripts and release information. It did not expose a complete comparable runtime in the tree reviewed. The Claude Code column uses Anthropic's documentation.

| Decision | Stock OpenCode 2.6.6 | Claude Code | CozyCode 0.2.1 |
|---|---|---|---|
| Choosing the next step | The session runner sends context to a selected model, runs calls and continues from their results. | Anthropic describes [gathering context, taking action and checking the result](https://code.claude.com/docs/en/how-claude-code-works). | The Build agent emphasizes collecting just enough evidence, making focused edits and checking them. |
| Finding and editing code | Already supports direct file tools, concurrent independent calls, shell and Code Mode. Available tools vary with the model. | The [tools reference](https://code.claude.com/docs/en/tools-reference) describes Read, Glob, Grep, Edit, Write and shell tools. | Shorter descriptions for known tools and a bounded intervention before likely throwaway writes. The model still chooses calls. |
| Recovering from errors | Tool results and errors go back to the model. | The [documented loop](https://code.claude.com/docs/en/how-claude-code-works) uses new evidence to choose what to try next. [Hooks](https://code.claude.com/docs/en/hooks) can also intervene. | Classifies the first failure and adds corrective guidance. The [lookup guard](../profile/plugins/cozycode/guard.js) skips repeated requests for a known missing path and stops persistent loops. Tracks skipped writes to prevent follow-up calls against a file that was never saved. |
| Visible work | Commentary depends on the model. The default Compact desktop timeline groups most notices. | The user can observe actions, interrupt work and redirect the agent. | Requests short explanations during substantial tasks. Shows local fallback notices in Compact when the model stays silent. The bundled runner also covers slow starts. |
| Spending context | Includes skill guidance, tool descriptions and results. | Claude Code supports [skills](https://code.claude.com/docs/en/skills) and [usage inspection](https://code.claude.com/docs/en/costs). | Compacts large personal catalogs, shortens exact repeats and lets Code Mode discover some management tools on demand. |

Claude Code inspired the workflow. CozyCode runs on OpenCode and contains no Anthropic runtime. [The benchmark](../bench/RESULTS.md) compares two OpenCode builds with matched models. It cannot rank Claude Code.

## Seven workflows in v0.2.0

The following comparison pairs public behavior with the local implementation. [Examples and limits](WORKFLOWS.md) explain how to try each one. For the release-to-release comparison, [v0.1.0](https://github.com/buggerlogger/CozyCode/tree/v0.1.0) already had live progress, helper detection and repeated-read compression.

| Workflow | Claude Code reference | How CozyCode implements it |
|---|---|---|
| First failure | [PostToolUseFailure](https://code.claude.com/docs/en/hooks#posttoolusefailure) can send guidance back after a tool error. | [Recovery](../profile/plugins/cozycode/recovery.js) classifies failures and returns fixed hints for the next step. It also handles shell exit codes and recognizes permission refusals. |
| Completion | [Stop](https://code.claude.com/docs/en/hooks#stop) and [TaskCompleted](https://code.claude.com/docs/en/hooks#taskcompleted) can block completion. | [Verification](../profile/plugins/cozycode/verification.js) gates Build at idle and when the optional task tool closes the list. A failing user-configured command returns a diagnostic and limits automatic retries. |
| Approval | [Plan review](https://code.claude.com/docs/en/permission-modes#review-and-approve-a-plan) offers approval and revision choices. | [Session forms](../profile/plugins/cozycode/commands.js) bind approval to the latest proposal. A user can edit, request another draft or reject it. Approval switches to Build and submits the reviewed text. |
| Skill isolation | [Forked skills](https://code.claude.com/docs/en/skills#run-skills-in-a-subagent) use a separate conversation. | [Skill routing](../profile/plugins/cozycode/skills.js) creates a linked child with the current task. Its final response returns through OpenCode's subagent result event. |
| Selective summaries | [Checkpointing](https://code.claude.com/docs/en/checkpointing) offers summaries on either side of a selected point. | [Rewind](../profile/plugins/cozycode/rewind.js) anchors a summary to complete turns and replays it while those message IDs exist. Restoring removes the summary. Files remain unchanged. |
| Skill visibility | [Skill overrides](https://code.claude.com/docs/en/skills#override-skill-visibility-from-settings) control discoverability. | The [skill manager](../profile/plugins/cozycode/skills.js) sorts by estimated listing cost, keeps an original default and supports full, name-only, manual and disabled modes per workspace. |
| Usage | [Usage reporting](https://code.claude.com/docs/en/costs#using-the-usage-command) helps identify expensive parts of a session. | [Usage analysis](../profile/plugins/cozycode/usage.js) separates recorded session and child counters from approximate text attribution and offers specific suggestions. |

These are targeted OpenCode integrations. The plugin does not execute Claude Code hook files, import its private state or implement its entire permission system. The [service tests](../test/service.mjs) exercise the observable behavior with a temporary project, a scripted model and a local MCP server.

## Follow one edit

1. The [profile plug-in](../profile/plugins/cozycode/index.js) registers hooks and gives the standard Build agent the CozyCode display name. The internal ID stays `build`. Plan and custom agents retain their own names.
2. The default prompt and [tool descriptions](../profile/plugins/cozycode/tools.js) encourage a direct operation. Description replacements require a SHA-256 match against known upstream text. A changed description keeps its original wording. Schemas and execution rules stay with the host.
3. After a batch of operations, [progress.js](../profile/plugins/cozycode/progress.js) counts observed successes and failures. Two parallel reads can produce **CozyCode · Read routes.ts and endpoints.md.** This is a local status line. The model may separately explain what it found. A successful command only means exit code zero.
4. The plug-in sends a display notice before the next step. The compiled runner omits the tagged, empty notice during replay. The profile also filters these notices in the normal context, generation and compaction hooks for stock compatibility. There is no model call to write the status.
5. A fresh read after an edit reaches the model in full. The final answer comes from the model. A read-back alone cannot prove the project passes its test suite.

### Progress settings

The standard Build agent combines a batch into one notice. It suppresses repeated phases for 30 seconds and slows down after four updates. Routine summaries have a budget of eight per five-minute window. A new problem, successful test run or confirmed replacement can still appear. [Progress and recovery](WORKFLOWS.md#progress-during-a-turn) describes the opening notice and the rules for failed lookups. It may show up to two short, ordinary filenames. It omits full paths, command contents, search terms and outputs. English and Arabic prompts have local summaries. A quiet request such as “return only the answer” skips the notices. This heuristic does not constrain model text.

In a new PowerShell session, set `$env:COZYCODE_PROGRESS = 'off'` and launch `cozycode --standalone` to suppress local notices. An existing service keeps the environment it started with. The desktop Quiet and Messages Only presets hide standard progress notices. In non-interactive plain mode progress goes to stderr. In JSON mode look for `{"type":"progress","text":"…"}` events among the usual step, tool and text events.

### Avoiding disposable files

The profile looks at short `write` calls and single-file add patches. A new `tmp_check.py` or short `_probe.py` with a print call may receive a one-time warning. For an ambiguous prompt this covers up to three distinct paths. Naming a required script helps the model distinguish deliverables. Existing files in the working folder root, source directories and normal program entry points have exceptions. Common English and Arabic requests to avoid temporary files keep blocking likely root-level helpers across retries.

A skipped write produces no file. The profile can remind the model of that fact and intercept a read or edit of the same missing path in the working folder root. It also detects two identical failed calls or two shell errors and asks the model to reconsider. These are heuristics. The helper detector leaves shell commands and mixed patches to the host. A separate check handles repeated missing-path lookups. Existing permission decisions continue to apply.

### Limiting repeated context

- Each permitted read, glob or grep still executes. The outgoing request can use a short reference for an unchanged plain-text result of at least 2,048 characters, with the same arguments and tool. The original remains in the transcript. A changed result, edit, error, unrelated tool or new prompt breaks the match. The search window is bounded to recent messages.
- [Catalog routing](../profile/plugins/cozycode/catalog.js) applies to eligible personal skills from `~/.agents/skills` and `~/.claude/skills`. The threshold is 24,000 description characters. Matching IDs keep details within a 4,000-character allowance. Other entries use an ID list. Project skills, explicit automatic-invocation choices and built-in guidance keep their normal presentation.
- Above 8,192 characters of eligible IDs, Build may offer `cozycode_skill_search`. It only searches IDs present in the original allowed catalog and checks permissions again before returning them. The normal skill tool still loads instructions. When search is unavailable, the compact list stays inline. Name the desired skill if automatic discovery misses it.
- In the compiled client, the Code Mode catalog leaves worktree and session move signatures available through search. A specialized operation may need an extra lookup. This tradeoff can increase tokens on some tasks.
