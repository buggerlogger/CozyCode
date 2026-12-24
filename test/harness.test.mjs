import test from "node:test"
import assert from "node:assert/strict"
import { progressFor, completed, announce, hideNotices } from "../profile/plugins/cozycode/progress.js"
import { shortenTools } from "../profile/plugins/cozycode/tools.js"
import plugin from "../profile/plugins/cozycode/index.js"
import { tasks } from "../bench/fixtures.mjs"

const batch = (state, time, ...events) => {
  for (const event of events) completed(state, { agent: "build", status: "completed", codemode: false, ...event })
  const messages = []
  announce(state, { first: false, messages }, time)
  return messages
}
const read = path => ({ tool: "read", input: { path } })

test("parallel reads emit a single empty, tagged notice", () => {
  const turn = progressFor("Read the notes", "on")
  assert.deepEqual(batch(turn, 50_000, read("src/a.ts"), read("dir\\b.ts")), [{
    text: "", description: "CozyCode · Read a.ts and b.ts.", metadata: { source: "cozycode", notice: "progress" },
  }])
  assert.deepEqual(batch(turn, 51_000, read("more.ts")), [])
  assert.equal(batch(turn, 52_000, { tool: "edit" }).length, 1)
  assert.match(batch(turn, 53_000, read("a.ts"))[0].description, /after the edit/)
})

test("progress excludes arguments, sensitive names, directories and control characters", () => {
  for (const path of ["folder/secret.json", ".env", "credentials.txt", "log\nline.txt", "file\u001b[31m.md", "private/token.txt", "folder/"]) {
    const [item] = batch(progressFor("Look up a value", "on"), 1, read(path))
    assert.equal(item.description, "CozyCode · Finished reading.")
  }
})

test("errors and running commands do not claim success", () => {
  const state = progressFor("Test", "on")
  const shell = code => ({ tool: "shell", result: { output: { exitCode: code } } })
  assert.deepEqual(batch(state, 10, shell(undefined)), [])
  assert.match(batch(state, 20, shell(2))[0].description, /failed/)
  assert.match(batch(state, 30, shell(0))[0].description, /Ran 1 shell command/)
  assert.match(batch(state, 40, { ...read("a.ts"), status: "error" })[0].description, /failed/)
  assert.deepEqual(batch(state, 50, { tool: "read", agent: "plan" }, { tool: "grep", codemode: true }), [])
})

test("quiet output, Arabic feedback and the rolling update limit", () => {
  for (const prompt of ["Return only the answer", "Only the answer", "Output only JSON", "No progress", "افحص بدون شرح", "النتيجة بس"]) {
    assert.equal(progressFor(prompt, "on"), undefined)
  }
  assert(progressFor("Only read these files", "on"))
  assert.equal(progressFor("Read", "off"), undefined)
  const state = progressFor("اقرأ الإعدادات", "on")
  assert.match(batch(state, 1, read("file.rs"))[0].description, /قرأت/)
  for (let n = 1; n <= 7; n++) assert.equal(batch(state, n * 35_000, read("file.rs")).length, 1)
  assert.deepEqual(batch(state, 280_000, read("file.rs")), [])
  assert.equal(batch(state, 305_000, read("file.rs")).length, 1)
})

test("other messages survive progress filtering, including user text that mimics a notice", () => {
  const metadata = { source: "cozycode", notice: "progress" }
  const notice = { role: "user", metadata, content: [{ type: "text", text: "" }] }
  const valid = [{ role: "user", content: "CozyCode · Read a.ts." },
    { ...notice, role: "assistant" }, { ...notice, content: [{ type: "image" }] },
    { ...notice, content: "Keep this" }, { ...notice, metadata: { notice: "other" } }]
  const request = { messages: [notice, ...valid, { ...notice, content: "" }] }
  hideNotices(request)
  assert.deepEqual(request.messages, valid)
})

test("custom tools and provider overrides stay intact", () => {
  const custom = { read: { description: "Project-specific guidance", input: { type: "object" } },
    extra: { description: "An extra tool" } }
  const original = structuredClone(custom)
  shortenTools(custom)
  assert.deepEqual(custom, original)
})

test("session changes isolate progress, and every request path omits empty notices", async () => {
  const hooks = {}, tools = {}
  await plugin.setup({
    agent: { transform: callback => callback({ get: () => undefined }) },
    session: { hook: (name, handler) => { hooks[name] = handler } },
    skill: { transform: callback => { callback({ list: () => [] }); return Promise.resolve() } },
    tool: { hook: (name, handler) => { tools[name] = handler } },
  })
  const start = sessionID => hooks.prompt({ sessionID, prompt: { text: "Read project files" } })
  await start("one")
  await start("two")
  await tools["execute.after"]({ agent: "build", codemode: false, sessionID: "one", status: "completed", ...read("test.ts") })
  const event = { first: false, sessionID: "two", messages: [] }
  await hooks["experimental.step"](event)
  assert.equal(event.messages.length, 0)
  await hooks["experimental.step"]({ ...event, sessionID: "one" })
  assert.equal(event.messages.length, 1)
  const { metadata } = event.messages[0]
  for (const name of ["context", "generate", "compaction"]) {
    const request = { sessionID: "one", agent: "build", tools: {}, system: [], messages: [
      { role: "user", content: "Read project files" }, { role: "user", metadata, content: [] },
    ] }
    await hooks[name](request)
    assert.equal(request.messages.length, 1)
  }
})

test("feedback times distinguish visible updates, batched events and tool-only output", async () => {
  const { feedback } = await import("../bench/run.mjs")
  const tool = { type: "tool_use" }
  const local = { type: "progress" }
  const message = { type: "text", part: { text: "Done" } }
  const blank = { type: "text", part: { text: " " } }
  assert.deepEqual(feedback([tool, blank, message], [1, 2, 3]), {
    noticesBeforeFinal: 0, modelTextBeforeFinal: false, firstUpdateMs: null, finalTextMs: 3,
  })
  assert.deepEqual(feedback([tool, local, message, tool, message], [1, 5, 7, 10, 2100]), {
    noticesBeforeFinal: 1, modelTextBeforeFinal: true, firstUpdateMs: 5, finalTextMs: 2100,
  })
  assert.deepEqual(feedback([local, message], [500, 500]), {
    noticesBeforeFinal: 1, modelTextBeforeFinal: false, firstUpdateMs: 500, finalTextMs: 500,
  })
  assert.equal(feedback([tool, local], [1, 2]).finalTextMs, null)
  assert.throws(() => feedback([message], []))
})

test("benchmark requires the current label first and accepts a historical explanation", () => {
  assert(tasks[0].answer("CRANE-731 (config/channels.json). ROOK-302 is historical."))
  assert(!tasks[0].answer("ROOK-302 (archive/channels.json). CRANE-731 is from config/channels.json."))
  assert(!tasks[0].answer("CRANE-731 (archive/channels.json)"))
  assert(!tasks[0].answer("CRANE-731"))
})

test("reports include regressions and failures and reject incomplete or duplicated pairs", async () => {
  const { report } = await import("../bench/report.mjs")
  const { suites, skills } = await import("../bench/fixtures.mjs")
  const entries = skills("catalog")
  const data = {
    format: 1, date: "2000-01-01", repeats: 1, models: ["unit-test"], maxSteps: 1,
    profileSHA256: "2".repeat(64),
    binaries: { stock: { sha256: "0".repeat(64) }, cozy: { sha256: "1".repeat(64) } },
    personalSkills: entries.length, descriptionCharacters: entries.reduce((n, item) => n + item.description.length, 0),
    runs: [],
  }
  for (const suite of suites) for (const { id } of tasks) for (const variant of ["stock", "cozy"]) {
    const input = variant === "cozy" ? 110 : 100
    const pass = variant === "stock"
    data.runs.push({ repeat: 1, model: "unit-test", suite, task: id, variant, pass,
      noticesBeforeFinal: 0, modelTextBeforeFinal: false, firstUpdateMs: null, finalTextMs: 60, wallMs: 62,
      tools: [], toolErrors: 0, checks: { files: true, answer: pass, sequence: true },
      calls: [{ input, output: 0, total: input }] })
  }
  assert.match(report(data), /\+10\.0%/)
  assert.match(report(data), /yes \/ no/)
  const last = data.runs.pop()
  assert.throws(() => report(data), /partial set/)
  data.runs.push(last, last)
  assert.throws(() => report(data), /Duplicate/)
})
