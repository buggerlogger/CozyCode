# Working with CozyCode 0.2.1

Use a running CozyCode client connected to its own service. The commands below are interactive session commands. Ordinary `cozycode run --agent plan` calls remain non-interactive. The terminal, desktop and web clients share the same server-side behavior.

## Review a plan

1. Enter `/plan Find why the settings test is failing. Propose a fix and one regression test.`
2. Read the proposal. Choose **Request changes** to send feedback to Plan. A revised proposal opens for review again.
3. Choose **Reject and keep planning** to stop there, or **Approve and build** to inspect and edit the proposed text. Submitting that form starts Build with the approved text.

Use `/plan` without a task to enter Plan or reopen the latest plan. Ordinary agent switching is still available. An approval is tied to the current session and the reviewed reply. Sending another prompt invalidates an outstanding review. Text that says “approved” in a model reply cannot approve a form. Approval grants no new file or shell permissions.

![Plan review on Linux with the revised timeout tests and all three choices](../assets/plan-review.png)

*Linux desktop during a [scripted local session](../test/service.mjs). The revised proposal reflects the user's feedback.*

## Progress during a turn

Build asks the model to explain its first step and share discoveries, problems and changes of direction before the next group of calls. This is public text in the ordinary tool-calling reply. A model can still return only tool calls. The bundled runner shows a local opening line for a silent tool, or a waiting line when the first reply takes more than three seconds. Whichever arrives first uses the opening slot. A model that has already started writing gets no extra introduction.

Local updates carry the **CozyCode ·** prefix. The plugin counts actual shell processes, reports search counts, flags failures and can check whether a short replacement appears in a subsequent read of the same path. Seeing the replacement confirms that text was read back. Run the tests to check the behavior. An ordinary narrated file read needs no extra summary.

Use **Compact** or **Detailed** to see notices in the desktop app. The Quiet and Messages Only presets hide them. Ask for “only the answer” or set `COZYCODE_PROGRESS=off` before starting the service to suppress local updates. This also suppresses the prompt for running commentary. The model still controls its own output. A stock service sharing the profile receives the recovery logic and batch summaries. Use the bundled service for the opening line and the three-second timer.

## Missing paths and retries

Suppose you ask for a report in `C:\demo\Studio Library`. The first shell command tries `C:\demo\ Library` and fails.

1. CozyCode compares the failed literal lookup with the absolute path in your current request. It can identify a missing name prefix before a space when there is one clear match.
2. The model can ask the ordinary `read` tool for an explicit, turn-local reference such as `cozy-request://1` or `cozy-request://1/report.md`. This expands to the path you supplied before the normal permission check. The model can also use the full spelling directly. No shell command is rewritten.
3. The guard skips recognized repeats, including changes to quotes, PowerShell switches, literal joins and some empty filters. For an ordinary missing path without a unique correction, the guard allows one retry before skipping recognized repeats.
4. Three skipped lookups of the same unresolved target stop that turn at the next step boundary. The session remains available. A new prompt starts with a fresh guard. A successful edit or recognized file change permits a fresh probe.

Quote absolute paths when they contain spaces. A reference never comes from a directory listing alone. Ambiguous names, relative paths and complicated shell expressions may need clarification. The checks cover direct reads and a limited set of shell lookups, including nested calls observed in Code Mode. Commands already dispatched together can finish before the first error is known. Other commands and unrecognized failures remain subject to the host’s normal limits.

## Recovery after a tool fails

For the Build agent, the first failure can add short guidance to the next model request. A missing path suggests checking the location, a stale patch suggests reading the affected lines and a parsing error suggests avoiding nested quoting. A rejected operation tells the agent to respect the decision. Several identical failures produce one hint per batch. The classifier uses fixed messages and never promotes tool output into a system instruction. The model still decides how to proceed.

## Completion checks

Checks are **off until configured**. Put `checks.json` in `~/.config/cozycode/` or, with an absolute XDG override, `$XDG_CONFIG_HOME/cozycode/`. On Windows the default is `%USERPROFILE%\.config\cozycode\checks.json`. This location is separate from the shared OpenCode plugin directory.

For example, a developer with two trusted checkouts might use the following configuration.

```json
{
  "projects": [
    {
      "directory": "C:\\dev\\my-app",
      "command": ["node", "--test"],
      "timeoutMs": 60000,
      "retries": 2,
      "when": "changed"
    },
    {
      "directory": "/home/lee/src/my-app",
      "command": ["cargo", "test", "--locked"],
      "timeoutMs": 120000,
      "retries": 1,
      "when": "always"
    }
  ]
}
```

Replace the sample entries with your own absolute, physical project directories. The first exact match wins. A parent directory does not opt its children in. Open the project at the same directory as the entry. `/verify` shows the active policy and last result for this turn.

- **Command** is a nonempty array containing an executable followed by its arguments. The command runs directly in that directory with the user's environment. Pipes and shell expansion require an explicit interpreter. On Windows prefer a real executable such as `node.exe` over a shell shim.
- **When** defaults to `changed`. A completed write, edit, patch, isolated skill or a potentially modifying shell or Code Mode call marks the turn for verification. Even a read-only shell command can trigger a check. `always` includes advice-only Build turns.
- **Timeout** defaults to 60,000 milliseconds and accepts 100 through 600,000. A timeout fails the check.
- **Retries** defaults to 2 and accepts 0 through 5. This bounds automatic continuations after a failed turn. Zero reports the first failure immediately. A failure at the limit records a failed session outcome. Earlier assistant text may already be visible while the check runs.

The plugin checks shell permission before starting the configured process. It asks the agent to address a failed test with up to 3,000 characters of diagnostics. A pass is reused until another tracked operation. If you enable the upstream `experimental.todo` tool in OpenCode settings, the same check can also block a request to close the entire task list. An already failed task check is reused until a relevant change. The end-of-turn check works independently of this optional tool.

**Use trusted projects and commands.** Tests run local project code with your account's privileges. Output can reach your selected provider. Credentials should never appear in test output. Common secret labels are masked on a best-effort basis. The plugin never searches a repository for an automatic test command. Remove the project's entry to turn checks off for the next prompt.

## Run a skill in a child conversation

A local Markdown skill can request isolation through its initial frontmatter. For example, place the following file in `~/.config/opencode/skills/review-api/SKILL.md`.

```markdown
---
name: review-api
description: Review a proposed public API change.
context: fork
agent: explore
---

Read the files named in the request. Return the compatibility risks and
the smallest test that would catch each risk. Include file and line references.
```

Start in a top-level Build session. Select the skill in the skill picker and include the relevant filenames in your prompt. The same route applies if the model calls the skill tool. The child receives the skill instructions and current request, without the earlier parent conversation. It runs with its own context and the selected agent's model, or the parent model by default. The parent sees the linked child's final response once.

`agent` defaults to `general`. `Explore` and `general-purpose` map to their OpenCode equivalents. A requested agent must support child sessions. Nested delegation is denied. Normal skill and subagent permissions still apply. A child shares the working directory, so isolation separates conversation history only. A child may cost more tokens and may change files if permitted.

## Control skill visibility

Open `/skill-settings` or use `/skill-settings review` to filter by ID. The list is sorted by estimated full listing cost, largest first. Entries are workspace-specific and persist in local plugin storage.

| Mode | Effect on subsequent requests |
|---|---|
| Default | Use normal discovery and CozyCode's automatic catalog handling. |
| Full description | Always include the normal listing for an eligible skill. |
| Name only | Show the skill ID without the description. |
| Manual only | Hide the automatic listing and require explicit selection by the user. |
| Disabled | Remove the skill from the active registry until re-enabled in settings. |

An explicitly manual-only skill cannot be forced into automatic invocation. Hiding a skill cannot retract text sent in earlier messages. Use a fresh conversation to remove that history.

## Summarize part of a conversation

Open `/rewind` and pick a prompt by number. Each selection covers complete turns.

| Choice | With the second turn selected in a four-turn conversation |
|---|---|
| Before | Summarize turn 1 and keep turns 2–4. |
| From | Keep turn 1 and summarize turns 2–4. |
| After | Keep turns 1–2 and summarize turns 3–4. |
| Restore | Remove the selective summary without a model call. |

You can add an optional focus such as “keep the test names and failure details.” Summarizing makes a model request with tools disabled. It replaces any prior selective summary. The active selection uses message IDs, so new prompts stay intact. If the anchors disappear, the plugin leaves the available history alone. The original transcript stays in storage and files are untouched. Native compaction or deletion can limit what remains available to restore. For very short turns a summary may consume more tokens than the original.

## Read the token report

`/usage` shows the recorded session counter and direct child sessions separately. In the terminal `/provider-usage` opens the original provider limits view. The desktop can also show its provider usage option in the command picker. Choose **Inspect recorded tokens and estimated tool context** for the CozyCode report.

A tilde marks an estimate. Skill listings and tool inputs and results use UTF-8 size divided by four. Language, tokenizer, cache reuse and tool formatting affect actual charges. The estimates cover visible active history and can differ from the provider's recorded totals. Never add them to the provider counters. Large tool results, repeated lookups, failures and active child sessions can trigger recommendations.

The report groups direct tools by owner where the running service exposes it. Code Mode batches count once. Calls with one source include the wrapper in that source's estimate. Batches with multiple sources remain together. The display lists the 18 largest rows, reads up to 1,000 direct child sessions and sends no separate model request.

![Windows usage report with separate MCP, plugin and skill estimates and recommendations](../assets/usage.png)

*Windows desktop with synthetic usage data. The local fixture supplies deliberately small provider counters to test that the app keeps estimates separate.*

## Check for an update

The terminal can show a startup toast. The alert puts `/updates` beside the version so you can open the download details even in a narrow window. The service adds a display-only notice to a normal progress-enabled step once a newer version is known. Short or quiet sessions may finish before the background check returns. Use `/updates` in a session or `cozycode upgrade` in a shell for an immediate check. Both leave installation to you.

The default channel includes previews. Set `COZYCODE_UPDATES=stable` for stable releases only, or `COZYCODE_UPDATES=off` for no GitHub checks. `OPENCODE_DISABLE_AUTOUPDATE=1` also disables them. Restart the local service to apply environment changes.

The client asks GitHub for the 30 most recent releases of `buggerlogger/CozyCode`. It ignores drafts, checks version order, and constructs links only under the fixed project release URL. Successful responses are cached for six hours and an offline check backs off for 30 minutes. The cache under `$XDG_CACHE_HOME/cozycode` or `~/.cache/cozycode` holds release metadata, timestamps and an HTTP validator. No registry of users is created. GitHub can see normal connection information including the source IP address. This setting controls the CozyCode release check only.
