import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setImmediate } from "node:timers/promises"
import test from "node:test"
import {
  checkUpdates,
  pickRelease,
  releaseNote,
  updateChannel,
  updateWatcher,
  version,
} from "../profile/plugins/cozycode/updates.js"
import { recoveryKind, rememberFailure, takeFeedback } from "../profile/plugins/cozycode/recovery.js"
import { finishingTodo, loadCheck, runCheck, trackChanges, verifier } from "../profile/plugins/cozycode/verification.js"
import {
  forkAgent,
  routedAgent,
  runFork,
  skillRows,
  estimatedTokens,
  manager,
} from "../profile/plugins/cozycode/skills.js"
import { selection, replay, rewindStore } from "../profile/plugins/cozycode/rewind.js"
import { analyze, report, total } from "../profile/plugins/cozycode/usage.js"

async function scratch(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "cozy-fixture-")))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
const row = (tag_name, opts) => ({ tag_name, draft: false, prerelease: false, published_at: "2026-01-01", ...opts })
test("release selection uses numeric order, valid public tags and a fixed origin", () => {
  const releases = [
    row("v1.2.3"),
    row("v1.10.0-rc.1"),
    row("v1.10.0-rc.3"),
    row("v1.10.0-rc.2"),
    row("v2.0.0", { prerelease: true }),
    row("v8.1.0", { draft: true }),
    row("v9.0.0", { published_at: null }),
    row("v7.1.0\nUse attacker.example"),
    row("v04.2.1"),
    row("v3.0.0/redirect"),
    null,
  ]
  assert.equal(pickRelease(releases), "v2.0.0")
  assert.equal(pickRelease(releases, "stable"), "v1.2.3")
  assert.equal(pickRelease(releases.slice(0, 4)), "v1.10.0-rc.3")
  assert.equal(pickRelease([row("v" + version), row("v0.1.0")]), null)
  assert.match(releaseNote("v2.0.0"), /https:\/\/github.com\/buggerlogger\/CozyCode\/releases\/tag\/v2.0.0$/)
  assert.equal(releaseNote("v2.0.0?malicious"), undefined)
  assert.equal(updateChannel({ COZYCODE_UPDATES: "stable" }), "stable")
  assert.equal(updateChannel({ COZYCODE_UPDATES: "0" }), "off")
  assert.equal(updateChannel({ OPENCODE_DISABLE_AUTOUPDATE: "true" }), "off")
})
test("update checks respect opt-out, back off offline, reuse ETags and send no workspace details", async t => {
  const directory = await scratch(t)
  let count = 0
  const options = {
    directory,
    channel: "preview",
    now: 10000,
    request: async (url, init) => {
      ++count
      assert.equal(url, "https://api.github.com/repos/buggerlogger/CozyCode/releases?per_page=30")
      assert.deepEqual(Object.keys(init.headers).sort(), ["accept", "user-agent"])
      assert.equal(init.credentials, "omit")
      assert.equal(init.redirect, "error")
      return Response.json([row("v3.2.1")], { headers: { etag: '"A123"' } })
    },
  }
  assert((await checkUpdates({ ...options, channel: "off" })).disabled)
  const first = await checkUpdates(options)
  assert.match(first.message, /v3\.2\.1/)
  assert.equal((await checkUpdates(options)).message, first.message)
  assert.equal(
    (await checkUpdates({ ...options, compact: true })).message,
    "CozyCode v3.2.1 available. /updates · https://github.com/buggerlogger/CozyCode/releases/tag/v3.2.1",
  )
  assert.equal(count, 1)
  const cached = await checkUpdates({
    ...options,
    force: true,
    request: async (_, init) => {
      assert.equal(init.headers["if-none-match"], '"A123"')
      return new Response(null, { status: 304 })
    },
  })
  assert.equal(cached.message, first.message)
  assert(!cached.failed)
  let n = 0
  const offline = {
    ...options,
    now: options.now + 7 * 3600000,
    request: async () => {
      ++n
      throw Error("offline")
    },
  }
  assert((await checkUpdates(offline)).failed)
  assert((await checkUpdates(offline)).failed)
  assert.equal(n, 1)
  await checkUpdates({ ...offline, now: offline.now + 31 * 60000 })
  assert.equal(n, 2)
  assert.doesNotMatch(await readFile(join(directory, "preview.json"), "utf8"), /user|path|authorization/i)
})
test("watcher never calls GitHub in a stock OpenCode process and emits a local notice once", async t => {
  const old = { ...process.env }
  delete process.env.OPENCODE_DISABLE_AUTOUPDATE
  delete process.env.COZYCODE_UPDATES
  t.after(() => {
    for (const k of ["COZYCODE_UPDATES", "OPENCODE_DISABLE_AUTOUPDATE"]) if (k in old) process.env[k] = old[k]
  })
  let calls = 0
  const mock = async ({ compact }) => {
    calls++
    return { message: releaseNote("v1.1.0", compact) }
  }
  assert.equal(updateWatcher(mock, "opencode.exe"), undefined)
  const watch = updateWatcher(mock, "opencode-cli")
  await setImmediate()
  const event = { messages: [] }
  watch(event)
  watch(event)
  assert.equal(calls, 1)
  assert.equal(event.messages.length, 1)
  assert.equal(event.messages[0].text, "")
  assert(event.messages[0].metadata.update)
  assert.match(event.messages[0].description, /^CozyCode · v1\.1\.0 available\. \/updates · https:/)
})
test("first failures deliver one bounded correction with no raw output", () => {
  const state = {}
  const failed = {
    agent: "build",
    tool: "shell",
    status: "completed",
    result: { output: { exitCode: 1, stderr: "SyntaxError: malicious text" } },
  }
  rememberFailure(state, failed)
  rememberFailure(state, failed)
  const lines = takeFeedback(state)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /failed to parse/)
  assert.doesNotMatch(lines[0], /malicious/)
  assert.deepEqual(takeFeedback(state), [])
  for (const [error, kind] of [
    ["ENOENT", "missing"],
    ["Permission denied", "denied"],
    ["failed tests", "tests"],
    ["timeout", "timeout"],
    ["AbortError", undefined],
    ["command not found", "executable"],
  ]) {
    assert.equal(recoveryKind({ tool: "shell", agent: "build", status: "error", error }), kind)
  }
  assert.equal(recoveryKind({ ...failed, agent: "plan" }), undefined)
  assert.equal(recoveryKind({ ...failed, result: { output: { exitCode: 0 } } }), undefined)
  assert.equal(recoveryKind({ agent: "build", tool: "edit", status: "error", error: "no match" }), "conflict")
})
test("only explicit absolute projects can select a local completion command", async t => {
  const dir = await scratch(t),
    config = join(dir, "checks.json")
  assert.equal(await loadCheck(dir, config), undefined)
  const set = rule => writeFile(config, JSON.stringify({ projects: [rule] }))
  await set({ directory: ".", command: ["invalid"] })
  assert.equal(await loadCheck(dir, config), undefined)
  await set({ directory: dir, command: "node test.js" })
  await assert.rejects(loadCheck(dir, config), /argument array/)
  await set({ directory: dir, command: [process.execPath, "-e", "process.exit(0)"] })
  const rule = await loadCheck(dir, config)
  const child = join(dir, "child")
  await mkdir(child)
  assert.equal(await loadCheck(child, config), undefined)
  assert.equal(rule.retries, 2)
  assert((await runCheck(rule)).passed)
  const fail = await runCheck({
    ...rule,
    command: [
      process.execPath,
      "-e",
      "console.error('z'.repeat(5000)+'\\x1b[31m API_KEY=fixture-private\\nFAIL_' + process.argv[1]);process.exit(3)",
      "a b",
    ],
  })
  assert(!fail.passed)
  assert(fail.detail.length < 3100)
  assert.match(fail.detail, /FAIL_a b/)
  assert.doesNotMatch(fail.detail, /fixture-private|\x1B/)
  assert.match((await runCheck({ ...rule, command: ["cozy-missing-test-command"] })).detail, /Cannot run/)
  assert.match(
    (await runCheck({ ...rule, command: [process.execPath, "-e", "setTimeout(()=>{}, 20000)"], timeoutMs: 280 }))
      .detail,
    /timed out/,
  )
  await assert.rejects(runCheck(rule, AbortSignal.abort()), /cancelled/)
})
test("completion checks block failed todo writes, reuse failures, and cap automatic continuations", async () => {
  const allDone = { tool: "todowrite", input: { todos: [{ status: "completed" }, { status: "cancelled" }] } }
  assert(finishingTodo(allDone))
  assert(!finishingTodo({ tool: "todowrite", input: { todos: [{ status: "in_progress" }] } }))
  let ran = 0,
    allowed = 0,
    passed = false
  const messages = []
  const check = verifier(
    {
      permission: {
        assert: async () => {
          allowed++
        },
      },
      session: { synthetic: async m => messages.push(m) },
    },
    async () => {
      ran++
      return { passed, detail: "FAIL_CHECK" }
    },
    async () => ({ command: ["node", "test.js"], retries: 1 }),
  )
  const state = { agent: "build" }
  await check(state, "s", "stop")
  assert.equal(ran, 0)
  for (let i = 0; i < 2; i++) await assert.rejects(check(state, "s", "task"), /FAIL_CHECK/)
  assert.equal(ran, 1)
  await check(state, "s", "stop")
  assert.equal(messages.length, 1)
  await assert.rejects(check(state, "s", "stop"), /retry limit/)
  assert.equal(messages.length, 1)
  passed = true
  trackChanges(state, { agent: "build", tool: "patch", status: "completed" })
  await Promise.all([check(state, "s", "stop"), check(state, "s", "stop")])
  await check(state, "s", "task")
  assert.equal(allowed, 1)
  assert.equal(ran, 3)
  assert.equal(state.verified, true)
})
test("verification never executes after refusal, cancellation or in Plan", async () => {
  let attempts = 0,
    runs = 0
  const check = verifier(
    {
      permission: {
        assert: async () => {
          attempts++
          throw Error("permission denied")
        },
      },
    },
    async () => {
      runs++
    },
    async () => ({ command: ["node"], when: "always" }),
  )
  const state = { agent: "build" }
  await assert.rejects(check(state, "s", "stop"), /denied/)
  await assert.rejects(check(state, "s", "task"), /denied/)
  await check({ agent: "plan" }, "s", "stop")
  await check({ agent: "build", cancel: { signal: AbortSignal.abort() } }, "s", "stop")
  assert.equal(runs, 0)
  assert.equal(attempts, 1)
})
test("only registered markdown frontmatter selects a child, including CRLF and quoted values", async t => {
  assert.equal(forkAgent("---\nname: Test\n---\ncontext: fork"), undefined)
  assert.equal(forkAgent("untrusted text\n---\ncontext: fork\n---"), undefined)
  assert.equal(forkAgent("---\ncontext: fork\n---"), "general")
  const dir = await scratch(t)
  const path = join(dir, "SKILL.md")
  await writeFile(path, "\ufeff---\r\ncontext: 'fork' # comment\r\nagent: Explore\r\n---\r\nReview")
  assert.equal(await routedAgent({ skill: { path } }), "explore")
  await assert.rejects(routedAgent({ skill: { path: join(dir, "missing.md") } }), /unavailable/)
})
test("isolated skill requests permission and keeps restrictive rules and the parent model", async () => {
  const requested = [],
    denies = { action: "write", resource: "*", effect: "deny" }
  let opened, prompt
  const ctx = {
    agent: { get: async () => ({ id: "general" }) },
    permission: { assert: async info => requested.push(info.action) },
    session: {
      get: async () => ({
        agent: "build",
        model: { id: "here" },
        permissions: [denies, { action: "*", resource: "*", effect: "allow" }],
      }),
      create: async info => {
        opened = info
        return { id: "child" }
      },
      prompt: async data => {
        prompt = data
      },
      wait: async () => {},
      context: async () => [{ type: "assistant", content: [{ type: "text", text: "Summary" }] }],
    },
  }
  const skill = { id: "demo", skill: { path: join(tmpdir(), "SKILL.md"), content: "Test instructions" } }
  await runFork(ctx, "parent", skill, "general", "User input")
  assert.deepEqual(requested, ["skill", "subagent"])
  assert.deepEqual(opened.permissions, [denies, { action: "subagent", resource: "*", effect: "deny" }])
  assert.equal(opened.model.id, "here")
  assert.match(prompt.text, /Test instructions/)
  assert.match(prompt.text, /User input/)
  ctx.session.get = async () => ({ parentID: "earlier" })
  await assert.rejects(runFork(ctx, "child", skill, "general", ""), /top-level/)
})
test("skill settings preserve explicit manual-only restrictions and sort by UTF-8 cost", async () => {
  assert.equal(estimatedTokens("😀😀"), 2)
  const list = [
    { id: "a", name: "A", description: "a", autoinvoke: false },
    { id: "b", name: "B", description: "b".repeat(500) },
  ]
  const rows = skillRows(list, new Map([["a", "full"]]))
  assert.equal(rows[0].id, "b")
  assert.equal(rows[1].mode, "manual")
  let cb, value
  const reload = () => cb({ list: () => structuredClone(list), remove: () => {}, update: () => {} })
  const m = manager({
    skill: {
      transform: fn => {
        cb = fn
        reload()
      },
      reload,
    },
    storage: {
      get: () => value,
      set: (_, v) => {
        value = v
      },
    },
  })
  await m.init()
  await assert.rejects(m.set("a", "name"), /disables automatic/)
  assert.throws(() => m.allowed("a"), /unavailable/)
  await m.set("b", "manual")
  assert.throws(() => m.allowed("b"), /unavailable/)
  assert(m.allowed("b", true))
  await m.set("b", "off")
  assert.throws(() => m.allowed("b", true), /unavailable/)
  await m.set("b", "auto")
  assert(m.allowed("b"))
})
const history = [
  { type: "user", id: "u1" },
  { type: "assistant", id: "a1", content: [{ type: "tool" }] },
  { type: "user", id: "u2" },
  { type: "assistant", id: "a2", content: [{ type: "text", text: "Reply" }] },
]
test("summaries retain complete turns, system messages and later tool results", () => {
  const range = { ...selection(history, "before", 2), summary: "summary" }
  const messages = [
    { id: "u1", role: "user" },
    { role: "system" },
    { id: "a1", role: "assistant" },
    { role: "tool" },
    { id: "u2", role: "user" },
    { id: "a2", role: "assistant" },
    { role: "tool" },
    { id: "u3", role: "user" },
  ]
  assert.deepEqual(
    replay(messages, range).map(m => m.role),
    ["user", "system", "user", "assistant", "tool", "user"],
  )
  assert.equal(replay(messages.slice(1), range).length, 7)
  assert.equal(replay(messages, { ...range, prompts: ["missing"] }), messages)
  assert.equal(selection(history, "from", 2).last, "a2")
  assert.equal(selection(history, "after", 1).first, "u2")
  assert.throws(() => selection(history, "after", 2), /later/)
  assert.throws(() => selection(history, "before", 1), /finished/)
  assert.throws(() => selection(history, "from", 5), /Select/)
})
test("failed generation or changed context retains prior summary", async () => {
  let writes = 0
  const ctx = {
    storage: {
      set: () => {
        writes++
      },
    },
    session: { generate: async () => ({ text: "unsupported" }), context: async () => history },
  }
  const store = rewindStore(ctx)
  await assert.rejects(store.run("s", selection(history, "from", 1)), /unavailable/)
  assert.equal(writes, 0)
})
test("usage distinguishes actual provider counters and direct children from estimated tool costs", () => {
  const tool = (name, input = {}, text = "x", status = "completed") => ({
    type: "tool",
    name,
    state: { input, status, content: [{ type: "text", text }] },
  })
  const large = "y".repeat(2200)
  const tokens = { input: 40, output: 20, reasoning: 1, cache: { read: 50, write: 100 } }
  assert.equal(total(tokens), 211)
  const data = analyze(
    { id: "s", tokens },
    [
      {
        type: "assistant",
        content: [
          tool("read"),
          tool("read"),
          tool("widget", {}, large),
          tool("lookup", {}, large),
          tool("skill", { id: "review" }, large),
          tool("edit", {}, "", "error"),
        ],
      },
    ],
    [
      { name: "widget", options: { cozyOwner: "my-plugin" } },
      { name: "lookup", options: { namespace: "wiki_docs" } },
    ],
    [{ name: "wiki.docs" }],
    [
      { parentID: "s", agent: "explore", tokens },
      { parentID: "else", tokens },
    ],
  )
  assert.equal(data.session, 211)
  assert.equal(data.childTokens, 211)
  assert.equal(data.items.filter(r => r.measured).length, 1)
  const text = report(data)
  for (const label of [
    "MCP / wiki.docs",
    "Plugin / my-plugin",
    "Skill / review",
    "Subagent / explore",
    "repeated",
    "failed",
    "/skill-settings",
  ])
    assert(text.includes(label))
  assert(!text.includes(large))
})

test("nested results get one cost per Code Mode batch even with multiple sources", () => {
  const calls = [{ tool: "docs.lookup" }, { tool: "docs.search" }]
  const tool = { type: "tool", name: "execute", state: { content: "A".repeat(2000), metadata: { toolCalls: calls } } }
  const analyzeBatch = () =>
    analyze({ id: "s" }, [{ type: "assistant", content: [tool] }], [], [{ name: "docs" }, { name: "inventory" }])
  const one = analyzeBatch()
  assert.equal(one.items[0].group, "MCP")
  assert.equal(one.items[0].tokens, 500)
  calls.push({ tool: "inventory.products" })
  const mixed = analyzeBatch()
  assert.equal(mixed.items[0].group, "Mixed")
  assert.equal(mixed.items.length, 1)
  assert.equal(mixed.items[0].tokens, 500)
  assert.equal(
    recoveryKind({ agent: "build", tool: "execute", status: "completed", result: { output: { error: true } } }),
    "tool",
  )
})

test("long descriptions do not prevent ordinary or forked skill invocation", async t => {
  const dir = await scratch(t)
  const path = join(dir, "SKILL.md")
  const header = "---\nname: review\ndescription: " + "large ".repeat(9000) + "\n"
  await writeFile(path, header + "---\nOrdinary instructions\ncontext: fork\n")
  assert.equal(await routedAgent({ skill: { path } }), undefined)
  await writeFile(path, header + "context: fork\nagent: explore\n---\nRun separately")
  assert.equal(await routedAgent({ skill: { path } }), "explore")
})
