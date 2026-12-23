// Drive the packaged local service through the same API used by both UIs.
// All models, user directories, release data, and project files are fixtures.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import { createServer } from "node:http"
import os from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"

const exe = path.resolve(process.argv[2])
const top = fs.realpathSync(os.tmpdir())
const home = fs.mkdtempSync(path.join(top, "cozy-service-"))
const config = path.join(home, ".config", "opencode"),
  cwd = path.join(home, "demo")
const password = randomUUID()
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) =>
    /^(systemroot|windir|path|pathext|comspec|os|programfiles|programfiles\(x86\)|programw6432|systemdrive|username|number_of_processors|processor_architecture)$/i.test(
      k,
    ),
  ),
)
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: path.dirname(config),
  APPDATA: path.join(home, "roaming"),
  LOCALAPPDATA: path.join(home, "local"),
  XDG_DATA_HOME: path.join(home, "data"),
  XDG_CACHE_HOME: path.join(home, "cache"),
  XDG_STATE_HOME: path.join(home, "state"),
  TMP: path.join(home, "temp"),
  TEMP: path.join(home, "temp"),
  OPENCODE_CONFIG_DIR: config,
  OPENCODE_TEST_HOME: home,
  OPENCODE_CONFIG_PROJECT_DISABLE: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_FREE_MODELS: "1",
  OPENCODE_DISABLE_FILEWATCHER: "1",
  OPENCODE_DISABLE_FFF: "1",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  OPENCODE_PASSWORD: password,
  OPENCODE_SERVER_PASSWORD: password,
  OPENCODE_DISABLE_TELEMETRY: "1",
  NO_COLOR: "1",
  NO_PROXY: "127.0.0.1,localhost",
  HTTP_PROXY: "http://127.0.0.1:1",
  HTTPS_PROXY: "http://127.0.0.1:1",
})
const model = { providerID: "test", id: "deepseek-v4.1-flash-fast" }
function put(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}
function skill(name, description, body, extra = "") {
  put(
    path.join(config, "skills", name, "SKILL.md"),
    "---\nname: " + name + "\ndescription: " + description + "\n" + extra + "---\n" + body + "\n",
  )
}
let requests = [],
  errors = [],
  reply = () => "Ready",
  child,
  output = "",
  stderr = "",
  url,
  closed
const mock = createServer(async (req, res) => {
  try {
    let body = ""
    for await (const chunk of req) body += chunk
    const input = JSON.parse(body)
    const text = input.messages.map(m => JSON.stringify(m.content)).join("\n")
    let next = "Title"
    if (input.tools?.length || text.includes("Summarize these turns")) {
      requests.push({ input, text })
      if (requests.length > 35) throw Error("Unexpected request loop")
      next = await reply(text, requests.length, input)
    }
    const packet = { id: randomUUID(), created: 1, model: input.model }
    const call = typeof next !== "string"
    const finish = call ? "tool_calls" : "stop"
    const msg = call
      ? {
          tool_calls: [
            {
              id: "call" + requests.length,
              index: 0,
              type: "function",
              function: { name: next[0], arguments: JSON.stringify(next[1]) },
            },
          ],
        }
      : { content: next }
    const usage = { prompt_tokens: 120, completion_tokens: 15, total_tokens: 135 }
    if (!input.stream) {
      res.writeHead(200, { "Content-Type": "application/json" })
      return res.end(
        JSON.stringify({
          ...packet,
          object: "chat.completion",
          usage,
          choices: [{ index: 0, message: { role: "assistant", ...msg }, finish_reason: finish }],
        }),
      )
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    for (const [delta, reason] of [
      [{ role: "assistant" }, null],
      [msg, null],
      [{}, finish],
    ]) {
      res.write(
        "data: " +
          JSON.stringify({
            ...packet,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason: reason }],
            ...(reason && { usage }),
          }) +
          "\n\n",
      )
    }
    res.end("data: [DONE]\n\n")
  } catch (error) {
    errors.push(error)
    res.writeHead(400)
    res.end("Invalid fixture request")
  }
})

async function api(resource, data) {
  const res = await fetch(url + "/api/" + resource, {
    method: data === undefined ? "GET" : "POST",
    body: data === undefined ? undefined : JSON.stringify(data),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64"),
    },
    signal: AbortSignal.timeout(75000),
    redirect: "error",
  })
  const body = await res.text()
  if (!res.ok) throw Error(resource + " " + res.status + " " + body.slice(0, 600))
  if (!body) return
  const json = JSON.parse(body)
  return json.data ?? json
}
async function until(fn, title) {
  for (let n = 0; n < 150; n++) {
    if (errors.length) throw errors[0]
    const result = await fn()
    if (result) return result
    await delay(160)
  }
  throw Error("Timed out waiting for " + title)
}

const session = (agent = "build", title = "Fixture") =>
  api("session", {
    agent,
    model,
    title,
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
const command = (s, name, text = "") => api("session/" + s.id + "/command", { name, text })
const context = s => api("session/" + s.id + "/context")
const wait = s => api("experimental/session/" + s.id + "/wait", {})
const ask = async (s, text, skills) => {
  await api("session/" + s.id + "/prompt", { text, skills })
  await wait(s)
  if (errors.length) throw errors[0]
}
const form = (s, title) =>
  until(async () => (await api("session/" + s.id + "/form")).find(f => f.title === title), title)
async function snapshot(s, name) {
  const target = process.env.COZYCODE_FORMS_DIR
  if (!target) return
  fs.mkdirSync(target, { recursive: true })
  const temp = path.join(home, name + ".png")
  const root = path.join(home, "renderer-" + name)
  fs.mkdirSync(root)
  const gui = path.join(path.dirname(exe), process.platform === "win32" ? "CozyCode.exe" : "cozycode-desktop")
  const view = spawn(
    gui,
    [
      "--live",
      "--server",
      url,
      "--app-id=local.cozycode.preview",
      "--session",
      s.id,
      "--scale",
      "1",
      "--at",
      "2.50",
      "--snap",
      temp,
    ],
    {
      cwd,
      env: {
        ...env,
        RUNE_DIRS_ROOT: root,
        OPENCODE_RUNE_UPDATE_DISABLE: "1",
        ...(process.platform === "linux" && { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }),
      },
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 55000,
    },
  )
  let error = ""
  view.stderr.on("data", data => {
    error = (error + data).slice(-350)
  })
  const [status] = await once(view, "close")
  assert.equal(status, 0, "Form snapshot failed. " + error)
  assert.equal(fs.readFileSync(temp).subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
  fs.copyFileSync(temp, path.join(target, name + ".png"), fs.constants.COPYFILE_EXCL)
}
const answer = (s, f, value) => api("session/" + s.id + "/form/" + f.id + "/reply", { answer: value })
const confirm = async (s, title) => {
  const f = await form(s, title)
  const content = f.fields[0].description
  await answer(s, f, { close: "close" })
  return content
}
const reset = fn => {
  requests = []
  reply = fn
}

async function plans() {
  const s = await session("build", "Timeout settings")
  const draft = "I’ll add a test for a 20-second timeout and run the settings suite."
  const revisedText =
    "1. Check that the default timeout stays at 12 seconds.\n2. Test a valid override of 20 seconds.\n3. Reject negative timeouts and run the settings suite."
  reset((text, n) => [draft, revisedText][n - 1] ?? "Built the edited plan")
  await command(s, "plan", "Plan a regression test for the timeout setting.")
  const f = await form(s, "Review plan")
  assert.equal(f.fields.find(p => p.key === "plan").default, draft)
  assert.equal((await api("session/" + s.id)).agent, "plan")
  await answer(s, f, { action: "revise", feedback: "Cover the default, an override and an invalid value." })
  const revised = await form(s, "Review plan")
  await snapshot(s, "plan")
  assert.equal(revised.fields.find(p => p.key === "plan").default, revisedText)
  assert(requests.at(-1).text.includes("Cover the default, an override and an invalid value."))
  await answer(s, revised, { action: "stay" })
  await delay(300)
  assert.equal(requests.length, 2)
  await command(s, "plan")
  await answer(s, await form(s, "Review plan"), { action: "approve", plan: "Only implement two tests" })
  await until(() => requests.length >= 3, "approved build")
  await wait(s)
  assert.equal((await api("session/" + s.id)).agent, "build")
  assert(requests.at(-1).text.includes("Only implement two tests"))
  console.log("OK  Review, revise, decline, edit and approve through session forms")
}
async function visibility() {
  const s = await session()
  reset(() => "Hello")
  const change = async mode => {
    await command(s, "skill-settings", "sized")
    const f = await form(s, "Skill visibility")
    if (mode === "name") await snapshot(s, "skills")
    assert.equal(f.fields[0].options[0].value, "sized-large")
    await answer(s, f, { id: "sized-large", mode })
    await confirm(s, "Skill saved")
  }
  for (const mode of ["name", "manual", "off", "full"]) {
    await change(mode)
    const t = await session()
    await ask(t, "Check the visible catalog " + mode)
    const { text } = requests.at(-1)
    assert.equal(text.includes("sized-large"), ["name", "full"].includes(mode), mode)
    assert.equal(text.includes("DETAILED_SKILL_731"), mode === "full", mode)
    if (mode === "manual") {
      await ask(t, "Use this skill", [{ id: "sized-large" }])
      assert(requests.at(-1).text.includes("MANUAL_CONTENT_852"))
    }
    if (mode === "off") assert(!(await api("skill")).some(item => item.id === "sized-large"))
  }
  console.log("OK  Token sort and four visibility modes including manual skill invocation")
}
async function rewind() {
  const s = await session()
  reset((text, n) => (text.includes("Summarize these turns") ? "ABRIDGED_940" : "Reply number " + n))
  await ask(s, "EARLY_541")
  await ask(s, "LATER_371")
  await command(s, "rewind")
  await form(s, "Rewind context")
  await snapshot(s, "rewind")
  await answer(s, await form(s, "Rewind context"), { direction: "before", turn: "2", focus: "Results" })
  await confirm(s, "Context summarized")
  assert(!requests.at(-1).text.includes("LATER_371"))
  assert(requests.at(-1).text.includes("EARLY_541"))
  await ask(s, "AFTER_021")
  assert(requests.at(-1).text.includes("ABRIDGED_940") && requests.at(-1).text.includes("LATER_371"))
  assert(!requests.at(-1).text.includes("EARLY_541"))
  await command(s, "rewind")
  await answer(s, await form(s, "Rewind context"), { direction: "from", turn: "2" })
  await confirm(s, "Context summarized")
  await ask(s, "NEXT_385")
  const body = requests.at(-1).text
  assert(body.includes("EARLY_541") && body.includes("ABRIDGED_940") && body.includes("NEXT_385"))
  assert(!body.includes("LATER_371") && !body.includes("AFTER_021"))
  await command(s, "rewind")
  await answer(s, await form(s, "Rewind context"), { direction: "after", turn: "2" })
  await confirm(s, "Context summarized")
  assert(requests.at(-1).text.includes("AFTER_021"))
  assert(!requests.at(-1).text.includes("LATER_371"))
  await ask(s, "AFTER_REWIND")
  assert(requests.at(-1).text.includes("LATER_371") && requests.at(-1).text.includes("ABRIDGED_940"))
  assert(!requests.at(-1).text.includes("NEXT_385"))
  await command(s, "rewind")
  await answer(s, await form(s, "Rewind context"), { direction: "restore" })
  await confirm(s, "Rewind")
  await ask(s, "RESTORE")
  assert(requests.at(-1).text.includes("LATER_371") && requests.at(-1).text.includes("EARLY_541"))
  console.log("OK  Selective before/from/after summaries, preservation of new turns, restore")
}

async function fork() {
  for (const [manual, id] of [
    [true, "isolated"],
    [false, "isolated"],
    [true, "isolated-explore"],
  ]) {
    const s = await session()
    reset((text, n) => {
      if (text.includes("ISOLATED_BODY_311")) {
        assert(text.includes("Run the analysis"), "Isolated task missing its current instructions")
        assert(!text.includes("PRIVATE_EARLIER_339"), "Parent history leaked to child")
        return "ISOLATED_RESULT_562"
      }
      if (!manual && n === 2) return ["skill", { id }]
      return "Parent reply"
    })
    await ask(s, "PRIVATE_EARLIER_339")
    await ask(s, "Run the analysis", manual ? [{ id }] : undefined)
    const childCalls = requests.filter(r => r.text.includes("ISOLATED_BODY_311"))
    assert.equal(childCalls.length, 1, "Expected one isolated run")
    assert(requests.at(-1).text.includes("ISOLATED_RESULT_562"))
    assert(!requests.at(-1).text.includes("ISOLATED_BODY_311"))
    assert.equal(requests.at(-1).text.split("ISOLATED_RESULT_562").length, 2, "Duplicated result")
    await command(s, "usage")
    const usage = await confirm(s, "Token usage")
    assert(usage.includes("Subagent / " + id))
    console.log("OK  Isolated " + (manual ? "user-selected" : "tool-selected") + " " + id + " skill and usage report")
  }
}
async function nested() {
  const s = await session()
  reset((text, n, input) => {
    if (n === 1) {
      const tool = input.tools.find(t => t.function.name === "execute")
      assert(tool, "Expected the Code Mode tool")
      return ["execute", { code: "return await tools.example_nested.ping({})" }]
    }
    return "Read the result"
  })
  await ask(s, "Read the sample server using Code Mode")
  const content = (await context(s)).flatMap(m => m.content ?? []).find(p => p.name === "execute")
  assert.equal(content.state.metadata.toolCalls[0].tool, "example_nested.ping")
  assert(requests.at(-1).text.includes("MCP_REPLY_094"))
  await command(s, "usage")
  const text = await confirm(s, "Token usage")
  assert.match(text, /MCP \/ example_nested/)
  console.log("OK  Attributed a Code Mode call to a real local MCP server")
}
async function attribution() {
  const s = await session()
  reset((text, n, input) => {
    const tools = input.tools.map(tool => tool.function.name)
    assert(tools.includes("fixture_echo"), "Local plugin discovery")
    assert(tools.includes("example_mcp_ping"), "Local MCP discovery " + tools.join(","))
    assert(!JSON.stringify(input.tools).includes("cozyOwner"), "Tool ownership leaked into API schemas")
    if (n === 1) return ["fixture_echo", {}]
    if (n === 2) return ["example_mcp_ping", {}]
    if (n === 3) return ["skill", { id: "sized-small" }]
    return "Done"
  })
  await ask(s, "Use local fixture tools")
  assert.match(requests.at(-1).text, /PLUGIN_REPLY_830/)
  assert.match(requests.at(-1).text, /MCP_REPLY_094/)
  await command(s, "usage")
  await form(s, "Token usage")
  await snapshot(s, "usage")
  const text = await confirm(s, "Token usage")
  assert.match(text, /Plugin \/ fixture-report/)
  assert.match(text, /MCP \/ example_mcp/)
  assert.match(text, /Skill \/ sized-small/)
  assert.match(text, /540 recorded tokens/)
  assert.match(text, /smaller page/)
  assert(!text.includes("PLUGIN_REPLY_830") && !text.includes("MCP_REPLY_094"))
  console.log("OK  Actual tool, plugin, skill and MCP attribution with provider totals and optimization tips")
}
async function todo() {
  const file = path.join(cwd, "todo.txt")
  put(file, "red\n")
  put(
    path.join(cwd, "test-todo.cjs"),
    "if (require('fs').readFileSync('todo.txt','utf8').trim() !== 'green') { console.error('UNFINISHED_349'); process.exit(3) }",
  )
  put(
    path.join(home, ".config", "cozycode", "checks.json"),
    JSON.stringify({
      projects: [{ directory: fs.realpathSync(cwd), command: [process.execPath, "test-todo.cjs"], retries: 1 }],
    }),
  )
  const s = await session()
  const done = ["todowrite", { todos: [{ content: "Set value", status: "completed" }] }]
  reset((text, n, input) => {
    if (n === 1) {
      assert(
        input.tools.some(t => t.function.name === "todowrite"),
        "No task tool",
      )
      return done
    }
    if (n === 2) {
      assert(text.includes("UNFINISHED_349"))
      return ["read", { path: "todo.txt" }]
    }
    if (n === 3) return ["edit", { path: "todo.txt", oldString: "red", newString: "green" }]
    if (n === 4) return done
    return "Finished after tests"
  })
  await ask(s, "Set the value and complete the task")
  assert.equal(requests.length, 5)
  assert.equal(fs.readFileSync(file, "utf8").trim(), "green")
  const attempts = (await context(s)).flatMap(m => m.content || []).filter(p => p.name === "todowrite")
  assert.deepEqual(
    attempts.map(p => p.state.status),
    ["error", "completed"],
  )
  console.log("OK  Completing a task failed before the fix and succeeded after a real check")
}
async function limits() {
  const log = path.join(cwd, "verification-attempts.txt")
  put(
    path.join(cwd, "always-red.cjs"),
    "require('fs').appendFileSync('verification-attempts.txt','x');console.error('PERSISTENT_FAILURE_831');process.exit(1)",
  )
  put(
    path.join(home, ".config", "cozycode", "checks.json"),
    JSON.stringify({
      projects: [
        { directory: fs.realpathSync(cwd), command: [process.execPath, "always-red.cjs"], retries: 1, when: "always" },
      ],
    }),
  )
  const s = await session()
  reset((text, n) => {
    if (n > 2) throw Error("Exceeded continuation budget")
    if (n === 2) assert(text.includes("PERSISTENT_FAILURE_831"))
    return "Proposed finish"
  })
  await api("session/" + s.id + "/prompt", { text: "Check the status" })
  await wait(s)
  const history = await context(s)
  assert.equal(requests.length, 2)
  assert.equal(fs.readFileSync(log, "utf8"), "xx")
  assert.equal(history.at(-1).outcome, "failed")
  assert.match(history.at(-1).error.message, /retry limit/i)
  console.log("OK  Persistent check failure stops at the retry limit with a visible error")
}
async function checks() {
  const file = path.join(cwd, "contract.txt")
  put(file, "red\n")
  put(
    path.join(cwd, "check.cjs"),
    "if (require('fs').readFileSync('contract.txt','utf8').trim() !== 'green') {console.error('FAIL_CONTRACT_460'); process.exit(2)}",
  )
  put(
    path.join(home, ".config", "cozycode", "checks.json"),
    JSON.stringify({
      projects: [{ directory: fs.realpathSync(cwd), command: [process.execPath, "check.cjs"], retries: 1 }],
    }),
  )
  const s = await session()
  reset((text, n) => {
    if (n === 1) return ["read", { path: "contract.txt" }]
    if (n === 2) return ["edit", { path: "contract.txt", oldString: "red", newString: "blue" }]
    if (n === 3) return "First finish"
    if (n === 4) {
      assert(text.includes("FAIL_CONTRACT_460"))
      return ["edit", { path: "contract.txt", oldString: "blue", newString: "green" }]
    }
    return "Verified finish"
  })
  await ask(s, "Make the contract green")
  assert.equal(fs.readFileSync(file, "utf8").trim(), "green")
  assert.equal(requests.length, 5)
  await command(s, "verify")
  assert.match(await confirm(s, "Completion verification"), /Passed/)
  console.log("OK  Failing real check returned diagnostics and required a verified correction")
}
try {
  mock.listen(0, "127.0.0.1")
  await once(mock, "listening")
  for (const d of [
    cwd,
    env.TEMP,
    env.APPDATA,
    env.LOCALAPPDATA,
    env.XDG_CACHE_HOME,
    env.XDG_DATA_HOME,
    env.XDG_STATE_HOME,
  ])
    fs.mkdirSync(d, { recursive: true })
  fs.cpSync(fileURLToPath(new URL("../profile/", import.meta.url)), config, { recursive: true })
  const mcp = path.join(home, "sample-server.cjs")
  put(
    mcp,
    `const rl = require('node:readline').createInterface({input:process.stdin})
rl.on('line',line=>{
  const {id,method}=JSON.parse(line)
  if (id===undefined) return
  const result=method==='initialize'
    ? {protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'example',version:'1.0.0'}}
    : method==='tools/list'
      ? {tools:[{name:'ping',description:'Local test',inputSchema:{type:'object',properties:{}}}]}
      : method==='tools/call' ? {content:[{type:'text',text:'MCP_REPLY_094 '+ 'y'.repeat(2400)}]} : {}
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
})`,
  )
  put(
    path.join(config, "plugins", "fixture-report", "package.json"),
    JSON.stringify({ name: "fixture-report", version: "0.0.1", type: "module", exports: { ".": "./index.js" } }),
  )
  put(
    path.join(config, "plugins", "fixture-report", "index.js"),
    `export default {
    id:"fixture-report",
    async setup(ctx) {
      await ctx.tool.transform(editor=>editor.add({name:"fixture_echo",description:"An example",
        input:{type:"object",properties:{}}, options:{codemode:false},
        async execute() {return {content:"PLUGIN_REPLY_830 "+ "x".repeat(2200)}}}))
    }
  }`,
  )
  put(
    path.join(config, "opencode.json"),
    JSON.stringify({
      experimental: { todo: true },
      mcp: {
        servers: {
          example_nested: { type: "local", command: [process.execPath, mcp], codemode: true, protocol: "legacy" },
          example_mcp: { type: "local", command: [process.execPath, mcp], codemode: false, protocol: "legacy" },
        },
      },
      model: "test/" + model.id,
      providers: {
        test: {
          name: "Test",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: "http://127.0.0.1:" + mock.address().port + "/v1", apiKey: "fixture" },
          models: {
            [model.id]: {
              name: "Fixture",
              capabilities: { tools: true, input: ["text"], output: ["text"] },
              limit: { context: 1048576, output: 16384 },
            },
          },
        },
      },
    }),
  )
  skill("isolated", "Isolated review", "ISOLATED_BODY_311", "context: fork\nagent: general\n")
  skill("isolated-explore", "Explore in isolation", "ISOLATED_BODY_311", "context: fork\nagent: explore\n")
  skill("sized-large", "DETAILED_SKILL_731 " + "large ".repeat(60), "MANUAL_CONTENT_852")
  skill("sized-small", "Tiny", "Nothing")
  child = spawn(exe, ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 360000,
  })
  closed = once(child, "close")
  child.stdout.on("data", data => {
    output = (output + data).slice(-4096)
  })
  child.stderr.on("data", data => {
    stderr = (stderr + data).slice(-2300)
  })
  url = await until(() => output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0], "startup")
  await until(
    async () => (await api("plugin")).some(p => p.id === "cozycode" && p.state?.status === "active"),
    "plug-in",
  )
  const tests = { plans, visibility, rewind, fork, attribution, nested, todo, checks, limits }
  let failed = false
  for (const name of process.argv.length > 3 ? process.argv.slice(3) : Object.keys(tests)) {
    try {
      await tests[name]()
    } catch (error) {
      failed = true
      console.error(
        name,
        error,
        errors[0] || "",
        "requests",
        requests.length,
        "tail",
        requests.at(-1)?.text.slice(-340),
      )
      errors = []
    }
  }
  if (failed) throw Error("Service tests failed")
} catch (e) {
  console.error(stderr.replaceAll(password, "[private]"))
  throw e
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill()
  if (closed) await closed
  mock.close()
  mock.closeAllConnections()
  if (
    path.dirname(home) !== top ||
    !path.basename(home).startsWith("cozy-service-") ||
    fs.lstatSync(home).isSymbolicLink() ||
    fs.realpathSync(home) !== home
  )
    throw Error("Unexpected temporary path.")
  fs.rmSync(home, { recursive: true, maxRetries: 4, retryDelay: 200 })
}
