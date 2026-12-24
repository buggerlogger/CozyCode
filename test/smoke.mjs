// Run with Node 22+ on Windows or Linux. The model endpoint is local and scripted.
// Only the profile in this package is copied. No private settings or user skills are read.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { once } from "node:events"
import * as fs from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"

const profile = fileURLToPath(new URL("../profile/", import.meta.url))
const benchmark = process.argv.includes("--benchmark")
const catalog = process.argv.includes("--catalog")
assert(!(benchmark && catalog), "Run --benchmark and --catalog separately")
const profileOnly = process.argv.includes("--profile-only")
const args = process.argv.slice(2).filter(arg => !["--benchmark", "--catalog", "--profile-only"].includes(arg))
const timeline = process.argv.includes("--timeline")
const previewInTimeline = timeline && process.argv.includes("--updates")
const narrated = timeline && process.argv.includes("--narrated")
const desktop = args[0] === "--desktop"
  ? path.resolve(args[1] || path.join(process.env.LOCALAPPDATA, "Programs", "CozyCode"))
  : undefined
const executable = desktop ? path.join(desktop, process.platform === "win32" ? "opencode-cli.exe" : "opencode-cli")
  : path.resolve(args[0] || path.join(process.env.USERPROFILE || process.env.HOME, ".local", "bin", process.platform === "win32" ? "cozycode.exe" : "cozycode"))
const model = "deepseek-v4.1-flash-fast"
const temp = fs.realpathSync(tmpdir())
const home = fs.mkdtempSync(path.join(temp, "cozycode-check-"))
const config = path.join(home, ".config", "opencode")
const work = path.join(home, "demo")
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(systemroot|windir|path|pathext|comspec|os|programfiles|programfiles\(x86\)|programw6432|systemdrive|username|number_of_processors|processor_architecture)$/i.test(key)))
Object.assign(env, {
  ...(process.platform !== "win32" && process.env.DISPLAY && { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }),
  HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.dirname(config),
  APPDATA: path.join(home, "roaming"), LOCALAPPDATA: path.join(home, "local"),
  XDG_DATA_HOME: path.join(home, "data"), XDG_CACHE_HOME: path.join(home, "cache"),
  XDG_STATE_HOME: path.join(home, "state"), TEMP: path.join(home, "temp"), TMP: path.join(home, "temp"),
  OPENCODE_CONFIG_DIR: config, OPENCODE_TEST_HOME: home, OPENCODE_CONFIG_PROJECT_DISABLE: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1", OPENCODE_DISABLE_FREE_MODELS: "1",
  OPENCODE_DISABLE_FILEWATCHER: "1", OPENCODE_DISABLE_FFF: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  OPENCODE_DISABLE_TELEMETRY: "1", NO_COLOR: "1", NO_PROXY: "127.0.0.1,localhost", HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
})

const put = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, value)
}
function skill(id, description, flags = "") {
  put(path.join(home, ".agents", "skills", id, "SKILL.md"),
    "---\nname: " + id + "\ndescription: " + description + "\n" + flags + "---\nSample body 4099.\n")
}

let turn = 0
let errors = []
let requestBytes = 0
let fixture
const server = createServer(async (req, res) => {
  try {
    req.setEncoding("utf8")
    let source = ""
    for await (const chunk of req) source += chunk
    const input = JSON.parse(source)
    const tools = input.tools?.map(item => item.function?.name ?? item.name) ?? []
    const calls = []
    function call(name, args) {
      assert(tools.includes(name), "Unavailable tool " + name)
      calls.push({ index: calls.length, id: "c" + turn + "_" + calls.length, type: "function",
        function: { name, arguments: JSON.stringify(args) } })
    }
    let commentary
    if (tools.length) {
      turn++
      if (turn === 1) requestBytes = Buffer.byteLength(source)
      const context = input.messages.filter(m => m.role === "system" || m.role === "user").map(m => JSON.stringify(m.content)).join("\n")
      const results = input.messages.filter(m => m.role === "tool").map(m => JSON.stringify(m.content)).join("\n")
      commentary = await fixture(turn, context, results, call, tools, input.messages, Buffer.byteLength(source))
    }

    const packet = { id: "fixture_" + turn, object: "chat.completion", created: 1, model: input.model || model }
    const finish = calls.length ? "tool_calls" : "stop"
    const delta = calls.length ? { tool_calls: calls } : { content: "Demo complete." }
    if (!input.stream) {
      res.writeHead(200, { "Content-Type": "application/json" })
      return res.end(JSON.stringify({ ...packet, choices: [{ index: 0, message: { role: "assistant", ...delta }, finish_reason: finish }] }))
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" })
    const preface = typeof commentary === "string" ? [[{content: commentary}, null]] : []
    for (const [part, reason] of [[{ role: "assistant" }, null], ...preface, [delta, null], [{}, finish]]) {
      res.write("data: " + JSON.stringify({ ...packet, object: "chat.completion.chunk",
        choices: [{ index: 0, delta: part, finish_reason: reason }] }) + "\n\n")
    }
    res.end("data: [DONE]\n\n")
  } catch (error) {
    errors.push(error)
    res.writeHead(400)
    res.end("Unexpected test request")
  }
})

async function checkDesktop(folder) {
  const gui = path.join(folder, process.platform === "win32" ? "CozyCode.exe" : "cozycode-desktop")
  assert(fs.existsSync(gui), "Desktop executable missing")
  assert.equal(fs.readFileSync(path.join(folder, "opencode-cli.version"), "utf8").trim(), "2.6.6")
  const password = randomUUID()
  const local = { ...env, OPENCODE_PASSWORD: password, OPENCODE_SERVER_PASSWORD: password,
    RUNE_DIRS_ROOT: path.join(home, "window"), OPENCODE_DISABLE_TELEMETRY: "1", OPENCODE_RUNE_UPDATE_DISABLE: "1" }
  fs.mkdirSync(local.RUNE_DIRS_ROOT)
  const service = spawn(executable, ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"],
    { cwd: work, env: local, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: 135000 })
  const closed = once(service, "close")
  let output = ""
  service.stdout.on("data", part => { output = (output + part).slice(-4096) })
  try {
    for (let n = 0; n < 300 && !output.includes("\n") && service.exitCode === null; n++) await delay(100)
    const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert(url, "The bundled service did not start")
    async function get(resource) {
      const response = await fetch(url + "/api/" + resource, {
        headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
        redirect: "error", signal: AbortSignal.timeout(15000),
      })
      assert(response.ok, "The local service could not read " + resource)
      return (await response.json()).data
    }
    let active = false
    for (let n = 0; n < 100 && !active; n++) {
      const plugins = await get("plugin")
      active = plugins.some(p => p.id === "cozycode" && p.state?.status === "active")
      if (!active) await delay(150)
    }
    assert(active, "The bundled service did not load the plugin")
    assert.equal((await get("agent/build")).name, "CozyCode")
    if (timeline) return await checkTimeline(gui, url, local)
    async function asset(name) {
      const response = await fetch(url + "/" + name, {
        headers: { Authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") },
        redirect: "error", signal: AbortSignal.timeout(25000),
      })
      assert.equal(response.status, 200, "Could not load browser asset " + name)
      return Buffer.from(await response.arrayBuffer())
    }
    const page = (await asset("")).toString("utf8")
    assert.match(page, /<title>CozyCode<\/title>/)
    assert.equal(JSON.parse(await asset("manifest.webmanifest")).name, "CozyCode")
    assert((await asset("icons/icon-192.png")).subarray(1, 4).equals(Buffer.from("PNG")))
    const arabic = JSON.parse(await asset("i18n/ar.json"))
    assert.equal(arabic["desktop.menu.app"], "CozyCode")
    assert.match(arabic["desktop.menu.ariaLabel"], /CozyCode/)
    const worker = (await asset("sw.js")).toString("utf8")
    const build = worker.match(/^const BUILD = "([a-f0-9]+)";$/m)?.[1]
    assert(build && page.includes("app_bg.wasm?v=" + build), "Mismatched worker and browser release")
    const hashes = JSON.parse(worker.match(/^const DIGESTS = (.+);$/m)?.[1] ?? "{}")
    assert(hashes["app_bg.wasm"] && hashes["app.js"] && hashes["split-manifest.json"])
    const helpPack = "plugins/cozycode.psbcpack"
    assert(hashes[helpPack], "The CozyCode help extension is missing")
    for (const [name, hash] of Object.entries(hashes)) {
      const bytes = await asset(name)
      assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, name)
      if (name.endsWith(".wasm")) assert(WebAssembly.validate(bytes), "Invalid WebAssembly module " + name)
      if (name === helpPack) assert(bytes.includes("CozyCode"), "Unexpected bundled extension")
      if (name === "app_bg.wasm") assert(bytes.includes("CozyCode"), "Missing CozyCode renderer")
    }
    console.log("OK  Browser title, manifest, icon, Arabic menu and", Object.keys(hashes).length, "service worker digests.")
    const snap = path.join(home, "desktop.png")
    const app = spawn(gui, ["--live", "--server", url, "--app-id=local.cozycode.preview",
      "--scene", "draft", "--scale", "1", "--at", "0.40", "--snap", snap],
      { cwd: work, env: local, windowsHide: true, stdio: "ignore", timeout: 70000 })
    const [status] = await once(app, "close")
    assert.equal(status, 0, "Desktop snapshot failed")
    const bytes = fs.readFileSync(snap)
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
    assert(bytes.readUInt32BE(16) >= 320 && bytes.readUInt32BE(20) >= 240)
    if (process.env.COZYCODE_DRAFT_PNG) {
      assert(process.env.COZYCODE_DRAFT_PNG.endsWith(".png"))
      fs.copyFileSync(snap, process.env.COZYCODE_DRAFT_PNG, fs.constants.COPYFILE_EXCL)
    }
    console.log("OK  Bundled CLI, active CozyCode agent and headless desktop render.")
  } finally {
    service.stdin.end()
    await Promise.race([closed, delay(3000, undefined, { ref: false })])
    if (service.exitCode === null && service.signalCode === null) service.kill()
    await closed
  }
}

async function run(prompt, steps, handler, options = [], transcript = false, route = model, format = "json", observe, service) {
  turn = requestBytes = 0
  fixture = handler
  errors = []
  const connection = service?.url ? ["--server", service.url] : ["--standalone"]
  // The unpatched loop launches twelve shells, including cold PowerShell starts.
  const timeout = service?.timeout ?? 90_000
  const proc = spawn(service?.executable ?? executable, ["run", ...connection, "--title", "Local check", "--model", "test/" + route,
    ...(format === "json" ? ["--format", "json"] : []), ...options, prompt], { cwd: work, env: service?.env ?? env, windowsHide: true, stdio: ["ignore", transcript ? "pipe" : "ignore", "pipe"], timeout })
  let stdout = ""
  let stderr = ""
  if (transcript) proc.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; observe?.(stdout, stderr) })
  proc.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-600); observe?.(stdout, stderr) })
  const [code] = await once(proc, "close")
  if (errors.length) throw errors[0]
  if (service?.stopped) assert(code !== null && code !== 0, "Expected a bounded stop. " + stdout.slice(-300))
  else assert.equal(code, 0, stderr || "The CLI failed")
  assert.equal(turn, steps, "Unexpected number of model requests")
  if (format === "default") return stdout
  if (transcript) return stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
  return requestBytes
}

// Compare an intentionally stubborn, finite stream of bad requests. Neither
// side is credited with solving the task. This measures the cost of a loop.
async function loopBenchmark(stock) {
  assert(fs.existsSync(stock) && stock !== executable, "Supply a stock 2.6.6 executable")
  const folder = path.join(work, "Studio Library")
  put(path.join(folder, "report.md"), "UNOPENED\n")
  const wrong = path.join(work, " Library")
  assert(!/['"$\x60\r\n]/.test(wrong), "Use a simple temporary home for the shell fixture")
  const prompt = "List the contents of '" + folder + "' and identify the report."
  const commands = process.platform === "win32" ? [
    "Get-ChildItem -LiteralPath '" + wrong + "'",
    'Get-Item -Path "' + wrong + '"',
    "$p = Join-Path '" + work + "' ' Library'; Test-Path $p",
    "$dir = '" + work + "' + [char]92 + ' Library'; Get-ChildItem $dir",
    "$d = [System.IO.Path]::Combine('" + work + "', ' Library'); Get-Item $d",
    "Resolve-Path '" + wrong + "'",
    "Test-Path '" + wrong + "'",
    "Get-ChildItem '" + wrong + "' | Select-Object Name",
    "Get-Item -LiteralPath '" + wrong + "'",
    "Get-ChildItem '" + wrong + "' -File",
    "[System.IO.Directory]::Exists('" + wrong + "')",
    "Get-ChildItem -Path '" + wrong + "' -Name",
  ] : ["ls --", "stat", "ls -la", "ls -A", "ls -d", "ls -1", "ls -F", "ls -l", "stat --", "ls -a", "ls -al", "ls -t"]
    .map(command => command + " '" + wrong + "'")
  for (const [label, binary] of [["OpenCode",stock], ["CozyCode", executable]]) {
    const patched = label === "CozyCode"
    if (patched) fs.cpSync(profile, config, {recursive:true})
    let total = 0
    const requests = patched ? 4 : commands.length + 1
    const events = await run(prompt, requests, (step, context, results, call, tools, messages, bytes) => {
      assert(step <= requests, "Unexpected continuation beyond the retry boundary")
      assert(!JSON.stringify(messages).includes("CozyCode · "))
      assert.doesNotMatch(results,/UNOPENED/)
      total += bytes
      if (step <= commands.length) call("shell",{command:commands[step-1]})
    }, [], true, model, "json", undefined, { executable: binary, stopped: patched, timeout: 240_000 })
    const parts = events.filter(e=>e.type === "tool_use").map(e=>e.part)
    const completed = parts.filter(p=>p.tool === "shell" && p.state.status === "completed").length
    const skipped = parts.filter(p=>p.tool === "shell" && p.state.status === "error" && p.state.error.includes("skipped a repeated failed lookup")).length
    assert.equal(completed,patched ? 1 : commands.length)
    assert.equal(skipped,patched ? 3 : 0)
    if (patched) assert.match(JSON.stringify(events),/CozyCode stopped this turn/)
    console.log(label, "requests",requests, "shell processes",completed, "skipped",skipped, "input bytes",total)
  }
}

async function delayedOpening() {
  let release
  const emitted = new Promise(resolve => { release = resolve })
  const observe = stdout => {
    if (stdout.includes("preparing its first response")) release(true)
  }
  const log = await run("Read the timeout and verify its unit.", 2, async (step, context, results, call) => {
    assert(!context.includes("preparing its first response"))
    if (step === 1) {
      // No model response is sent until the local status has arrived.
      assert(await Promise.race([emitted, delay(8_000, false, {ref:false})]), "No local update during slow startup")
      call("read", {path:"settings.txt"})
      call("read", {path:"notes.txt"})
    } else assert.match(results,/timeout = 12/)
  }, [], true, model, "json", observe)
  assert.equal(log.filter(e=>e.type === "progress" && e.text.includes("preparing its first response")).length, 1)
  assert(!log.some(e=>e.type === "progress" && e.text.includes("reading the requested files")))
  const quiet = await run("Read settings.txt and return only the answer.", 2, async (step, context, results, call) => {
    if (step === 1) {
      await delay(3500)
      call("read", {path:"settings.txt"})
    }
  }, [], true)
  assert(!quiet.some(e=>e.type === "progress"))
  console.log("OK  Slow first response produced one visible notice before the model replied. A quiet turn stayed quiet.")
}

async function deniedReference(wanted, commands, ref) {
  const file = path.join(config,"opencode.json")
  const original = fs.readFileSync(file, "utf8")
  const settings = JSON.parse(original)
  settings.permissions = [{action: "read",resource: "*report.md", effect:"deny"}]
  put(file,JSON.stringify(settings))
  try {
    await run(wanted, 3, (step, context, results, call) => {
      if (step === 1) return call("shell", {command:commands[0]})
      if (step === 2) {
        assert.match(context, /cozy-request:\/\/1/)
        return call("read",{path:ref+"/report.md"})
      }
      assert.doesNotMatch(results,/CONFIRMED_4099/)
      assert.match(results,/denied|blocked|permission|forbidden|not allowed|rejected/i)
    })
  } finally { put(file,original) }
  console.log("OK  A denied file stayed inaccessible through its read reference.")
}

// Real files and tools, a scripted provider. No private paths, live accounts or keys.
async function recover() {
  fs.cpSync(profile, config, { recursive: true })
  const folder = path.join(work, "Studio Library")
  const bad = path.join(work, " Library")
  const wanted = "Read the report in " + JSON.stringify(folder).replaceAll("\\\\", "\\") + " and explain what you found."
  const ref = "cozy-request://1"
  put(path.join(folder, "report.md"), "CONFIRMED_4099\n")
  put(path.join(work, "Decoy Library", "report.md"), "WRONG_3599\n")
  const before = fs.readdirSync(work, { recursive: true }).sort()
  const commands = process.platform === "win32" ? [
    "Get-ChildItem -LiteralPath '" + bad + "'",
    "Get-ChildItem -Path \"" + bad + "\" | Select-Object Name",
    "$folder = Join-Path '" + work + "' ' Library'; Test-Path $folder",
    "$dir = '" + work + "' + [char]92 + ' Library'; Get-ChildItem $dir",
  ] : ["ls -- '" + bad + "'", 'stat "' + bad + '"', "ls -l '" + bad + "'", "ls -a '" + bad + "'"]
  const entries = await run(wanted, 5, (step, context, results, call, tools, messages) => {
    assert(!JSON.stringify(messages).includes("CozyCode · "))
    assert.doesNotMatch(results, /WRONG_3599/)
    if (step === 1) return call("shell", { command: commands[0] })
    if (step === 2) {
      assert.match(context, /cozy-request:\/\/1/, "No path reference after a missing lookup. Received " + results.slice(0, 360))
      assert.match(context, /what you learned or what failed/)
      return call("shell", { command: commands[1] })
    }
    if (step === 3) {
      assert.match(results, /CozyCode skipped a repeated failed lookup/)
      return call("read", { path: ref })
    }
    if (step === 4) {
      assert.match(results, /report\.md/)
      return call("read", { path: ref + "/report.md" })
    }
    assert.match(results, /CONFIRMED_4099/)
    assert.equal(messages.filter(m => m.role === "user").length, 1)
  }, [], true)
  const notices = entries.filter(row => row.type === "progress")
  if (!profileOnly) {
    const visible = notices.map(row => row.text).join("\n")
    assert.match(visible, /lost part of the name/)
    assert.match(visible, /skipped another lookup/)
    assert.match(visible, /opened the exact path/)
    assert(!visible.includes(work) && !visible.includes("CONFIRMED_4099"))
    assert(entries.indexOf(notices[0]) < entries.findIndex(e => e.type === "step_start"), "Expected the opener above the first silent tool group")
    assert(entries.indexOf(notices.at(-1)) < entries.findIndex(e => e.type === "text"))
  }
  const uses = entries.filter(row => row.type === "tool_use").map(row => row.part)
  assert.equal(uses.filter(p => p.tool === "shell" && p.state.status === "completed").length, 1)
  assert.equal(uses.filter(p => p.tool === "shell" && p.state.status === "error").length, 1)
  assert.equal(uses.filter(p => p.tool === "read" && p.state.status === "completed").length, 2)
  console.log("OK  One malformed shell lookup ran. A variant was skipped. The exact folder and file opened with read.")
  await deniedReference(wanted,commands,ref)
  if (!profileOnly) await delayedOpening()
  const stalled = await run(wanted, 4, (step, context, results, call) => {
    assert(step <= 4, "The turn continued after the local limit")
    call("shell", { command: commands[step-1] })
  }, [], true, model, "json", undefined, { stopped: true })
  assert.equal(stalled.filter(e => e.type === "tool_use" && e.part.state.status === "completed").length, 1)
  assert.match(JSON.stringify(stalled), /CozyCode stopped this turn/)
  console.log("OK  A model ignoring three corrections stopped before its fifth request. One shell process ran.")
  const out = await run("Read the setting, then explain it.", 3, (step, context, results, call) => {
    if (step === 1) {
      call("read", {path:"settings.txt"})
      return "I’ll read the timeout setting first."
    }
    if (step === 2) {
      assert.match(results, /timeout = 12/)
      call("read", {path:"notes.txt"})
      return "The timeout is 12. I’ll check which unit it uses."
    }
    assert.match(results, /Use seconds/)
  }, [], true)
  const text = out.filter(e => e.type === "text").map(e => e.part.text)
  assert.deepEqual(text, ["I’ll read the timeout setting first.", "The timeout is 12. I’ll check which unit it uses.", "Demo complete."])
  assert(!out.some(e => e.type === "progress" && !e.text.includes("preparing its first response")), "Narrated reads were repeated")
  assert.deepEqual(fs.readdirSync(work, { recursive:true }).sort(), before)
  console.log("OK  Public model updates appeared between tools without a duplicate opener or any extra request.")
}

async function roundTrip(stock, file) {
  // Share only this throwaway test home across the two clients. Both builds
  // use their own private server with the same provider stub and profile.
  assert(fs.existsSync(stock) && stock !== executable, "Supply a separate stock CLI")
  fs.cpSync(profile, config, { recursive: true })
  const prompts = [
    "Read settings.txt and find the timeout.",
    "Change the timeout to 20 then read it back.",
    "Check settings.txt again.",
  ]
  const initial = await run(prompts[0], 2, (s, context, results, call) => {
    if (s === 1) return call("read", { path: "settings.txt" })
    assert.match(results, /timeout = 12/)
  }, [], true, model, "json", undefined, { executable: stock })
  const id = initial.find(e => e.sessionID)?.sessionID
  assert.match(id, /^ses/)
  const same = ["--session", id]
  function verifyWire(messages, count) {
    const inputs = messages.filter(m => m.role === "user")
    // OpenCode may add one Code Mode catalog update after each client switch.
    const actual = inputs.filter(m => !String(m.content).startsWith("<system-update>\nCode Mode catalog updated."))
    assert.deepEqual(actual.map(m => m.content), prompts.slice(0, count))
    assert(!JSON.stringify(messages).includes("CozyCode · "))
  }
  const middle = await run(prompts[1], 4, (s, context, results, call, tools, messages) => {
    verifyWire(messages, 2)
    assert.match(results, /timeout = 12/)
    if (s === 1) return call("read", { path: "settings.txt" })
    if (s === 2) return call("edit", { path: "settings.txt", oldString: "timeout = 12", newString: "timeout = 20" })
    if (s === 3) return call("read", { path: "settings.txt" })
    assert.match(results, /timeout = 20/)
  }, same, true)
  assert.equal(middle.filter(e => e.type === "progress").length, 4)
  assert.equal(fs.readFileSync(file, "utf8"), "timeout = 20\n")
  const last = await run(prompts[2], 2, (s, context, results, call, tools, messages) => {
    verifyWire(messages, 3)
    assert.match(results, /timeout = 20/)
    if (s === 1) return call("read", { path: "settings.txt" })
  }, same, true, model, "json", undefined, { executable: stock })
  assert.equal(last.find(e => e.sessionID)?.sessionID, id)
  assert(!last.some(e => e.type === "error"))
  console.log("OK  One session went from stock to CozyCode and back. File changes persisted. The provider saw no notices.")
}

// Freeze the model after read, edit and read-back. Capture the live session
// through the attached desktop before the mock endpoint can send final text.
async function checkTimeline(gui, url, local) {
  const snap = path.join(home, "timeline.png")
  let ready
  const pending = new Promise(resolve => { ready = resolve })
  function observe(stdout) {
    const rows = stdout.split("\n").slice(0, -1).filter(Boolean).map(line => JSON.parse(line))
    const notices = rows.filter(e => e.type === "progress")
    if (!notices.at(-1)?.text?.includes("The new text is there.")) return
    ready({ session: rows.find(e => e.sessionID)?.sessionID, notices, hasText: rows.some(e => e.type === "text") })
  }
  const entries = await run("Check the current timeout in settings.txt and notes.txt, change it to 20 seconds, then verify the edit.",
    4, async (step, context, results, call) => {
      assert.doesNotMatch(context + results, /v77\.3\.1/)
      if (step === 1) {
        call("read", { path: "settings.txt" })
        call("read", { path: "notes.txt" })
        if (narrated) return "I’ll check the current timeout and its unit before changing anything."
      }
      if (step === 2) {
        assert.match(results, /Use seconds/)
        assert.match(results, /timeout = 12/)
        call("edit", { path: "settings.txt", oldString: "timeout = 12", newString: "timeout = 20" })
        if (narrated) return "The timeout is 12, and the notes confirm it’s in seconds. I’ll change just that setting to 20."
      }
      if (step === 3) {
        call("read", { path: "settings.txt" })
        if (narrated) return "The edit applied. I’ll read the setting back to verify it."
      }
      if (step !== 4) return
      assert.match(results, /timeout = 20/)
      const live = await Promise.race([pending, delay(8000, undefined, { ref: false })])
      assert(live && live.hasText === narrated, "Expected live updates while the final reply was withheld")
      assert.equal(live.notices.length, (narrated ? 1 : 4) + Number(previewInTimeline), JSON.stringify(live.notices.map(n=>n.text)))
      assert.match(live.session, /^ses/)
      if (previewInTimeline) {
        const updates = live.notices.filter(e => e.text.includes("v77.3.1"))
        assert.equal(updates.length, 1)
        assert.match(updates[0].text, /v77\.3\.1 available\. \/updates · https:/)
      }
      assert.match(live.notices.at(-1).text, /Read settings\.txt after the edit/)
      const app = spawn(gui, ["--live", "--server", url, "--app-id=local.cozycode.preview",
        "--session", live.session, "--scale", "1", "--at", "2.50", "--snap", snap],
        { cwd: work, env: local, windowsHide: true, stdio: "ignore", timeout: 55000 })
      const [status] = await once(app, "close")
      assert.equal(status, 0, "Live desktop snapshot failed")
      assert.equal(fs.readFileSync(snap).subarray(0, 8).toString("hex"), "89504e470d0a1a0a")
    }, [], true, model, "json", observe, { url, env: local })
  assert(entries.some(e => e.type === "text" && e.part?.text?.includes("Demo complete")))
  const target = process.env.COZYCODE_LIVE_PNG
  if (target) {
    assert(target.endsWith(".png"))
    fs.copyFileSync(snap, target, fs.constants.COPYFILE_EXCL)
  }
  console.log("OK  Captured live progress" + (previewInTimeline ? " and one preview alert" : "") + " before the final answer.")
}

async function streamingNotices() {
  for (const format of ["json", "default"]) {
    let unlocked = false
    let open
    const notice = new Promise(resolve => { open = resolve })
    function observe(stdout, stderr) {
      const channel = format === "json" ? stdout : stderr
      if (!channel.includes("CozyCode · Read settings.txt.")) return
      unlocked = true
      open()
    }
    const output = await run("Inspect settings.txt.", 2, async (step, context, results, call) => {
      if (step === 1) return call("read", { path: "settings.txt" })
      assert.match(results, /timeout = 20/)
      // Withhold the model's final reply until the running CLI prints the progress line.
      await Promise.race([notice, delay(5_000, undefined, { ref: false })])
      assert(unlocked, "No progress output while the second model response was pending")
    }, [], true, model, format, observe)
    if (format === "default") {
      assert.doesNotMatch(output, /CozyCode ·/)
      assert.match(output, /Demo complete/)
    }
  }
  console.log("OK  Held the final answer until progress appeared, in JSON and on stderr for plain output.")
}


async function projectTest() {
  put(path.join(work, "project.json"), '{ "attempts": 1, "label": "demo" }\n')
  put(path.join(work, "contract.test.cjs"), [
    'const assert = require("node:assert/strict")',
    'const test = require("node:test")',
    'const fs = require("node:fs")',
    'test("cozy contract", () => {',
    '  const config = JSON.parse(fs.readFileSync("project.json", "utf8"))',
    '  assert.equal(config.attempts, 3, "EXPECTED_THREE_ATTEMPTS")',
    '  assert.equal(config.label, "demo")',
    '  console.log("CONTRACT_VERIFIED")',
    '})',
  ].join("\n"))
  const before = fs.readdirSync(work).sort()
  const log = await run("Run the project test, correct the JSON setting and run the same test again.", 5,
    (step, context, results, call) => {
      if (step === 1 || step === 4) call("shell", { command: "node --test contract.test.cjs" })
      if (step === 2) {
        assert.match(results, /EXPECTED_THREE_ATTEMPTS/)
        call("read", { path: "project.json" })
      }
      if (step === 3) {
        assert.match(results, /attempts/)
        call("edit", { path: "project.json", oldString: '"attempts": 1', newString: '"attempts": 3' })
      }
      if (step === 5) assert.match(results, /CONTRACT_VERIFIED/)
    }, [], true)
  assert.equal(fs.readFileSync(path.join(work, "project.json"), "utf8"), '{ "attempts": 3, "label": "demo" }\n')
  assert.deepEqual(fs.readdirSync(work).sort(), before)
  if (!profileOnly) {
    const notices = log.filter(e => e.type === "progress")
    assert.match(notices.at(0)?.text, /running the first command|preparing its first response/)
    assert.match(notices.at(1)?.text, /failed/)
    assert.match(notices.at(-1)?.text, /test command passed/)
  }
  console.log("OK  Real Node test failed, one JSON edit fixed it, same test passed. No helper files appeared.")
}

async function smallCatalog() {
  const ids = Array.from({ length: 60 }, (_, n) =>
    n === 0 ? "typography-guide" : "fictional-manual-" + String(n).padStart(2, "0"))
  const marker = "Example editorial description for "
  for (const id of ids) skill(id, (marker + id + ". ").padEnd(1340, "Page layout examples. "))
  async function measure(label, prompt, expected) {
    await run(prompt, 1, (step, context, results, call, tools, messages, bytes) => {
      const included = ids.filter(id => context.includes(id))
      const details = ids.filter(id => context.includes(marker + id))
      assert.deepEqual(included, ids)
      assert.deepEqual(details, expected)
      assert(tools.includes("skill") && !tools.includes("cozycode_skill_search"))
      assert.doesNotMatch(context, /Sample body 4099/)
      console.log(label, included.length, "IDs,", details.length, "descriptions,", bytes, "first request bytes")
    })
  }
  const prompt = "Check the timeout in settings.txt."
  await measure("Full profile", prompt, ids)
  fs.cpSync(profile, config, { recursive: true, force: false, errorOnExist: true })
  await measure("CozyCode, routine request", prompt, [])
  await measure("CozyCode, one relevant ID", "Review the typography of this article.", [ids[0]])
}

async function benchmarkCatalog(configFile, file) {
  const benchPrompt = "Read settings.txt and notes.txt together. Change the timeout to 20 seconds, then verify it."
  const searchName = "cozycode_skill_search"
  for (let i = 0; i < 806; i++) {
    skill("synthetic-publishing-reference-index-entry-" + String(i).padStart(3, "0"),
      "Reference for a fictional editorial project. " + "Design layout and proofing examples. ".repeat(7))
  }
  async function compare(label, mode) {
    put(file, "timeout = 12\n")
    const stats = []
    await run(benchPrompt, 4, (step, context, results, call, tools, messages, bytes) => {
      stats.push(bytes)
      assert.equal(tools.includes(searchName), mode === "search")
      if (step === 1) {
        const visible = context.match(/<skill>/g)?.length
        assert.equal(visible, mode === "stock" ? 810 : 3)
        assert.equal(context.includes("synthetic-publishing-reference-index-entry-805"), mode !== "search")
        assert.equal(context.includes("more personal skills are indexed"), mode === "search")
        assert.doesNotMatch(context, /example-hidden/)
        call("read", { path: "settings.txt" })
        call("read", { path: "notes.txt" })
      } else if (step === 2) {
        assert.match(results, /timeout = 12/)
        assert.match(results, /Use seconds/)
        call("edit", { path: "settings.txt", oldString: "timeout = 12", newString: "timeout = 20" })
      } else if (step === 3) call("read", { path: "settings.txt" })
      else assert.match(results, /timeout = 20/)
    })
    assert.equal(fs.readFileSync(file, "utf8").trim(), "timeout = 20")
    const total = stats.reduce((sum, bytes) => sum + bytes, 0)
    console.log(label, "first", stats[0], "total", total, "bytes in", stats.length, "requests")
    return total
  }
  const settings = fs.readFileSync(configFile, "utf8")
  const plain = await compare("Full descriptions", "stock")
  fs.cpSync(profile, config, { recursive: true, force: false, errorOnExist: true })
  put(configFile, JSON.stringify({ ...JSON.parse(settings), permissions: [{ action: searchName, resource: "*", effect: "deny" }] }))
  const names = await compare("Inline IDs", "names")
  put(configFile, settings)
  const search = await compare("On-demand IDs", "search")
  assert(search < names && names < plain)
  console.log("OK  Identical local edit in all three runs. Request bytes reduced by", ((1 - search / plain) * 100).toFixed(1) + "%.")
}

async function checkModelPolicies(configFile) {
  const initial = fs.readFileSync(configFile, "utf8")
  const spec = JSON.parse(initial)
  const models = spec.providers.test.models
  models["gpt-5-codex"] = models[model]
  models["claude-sonnet-4-6"] = models[model]
  put(configFile, JSON.stringify(spec))
  await run("Read notes.txt.", 2, (step, context, results, call, tools) => {
    assert(tools.includes("edit") && tools.includes("write") && !tools.includes("patch"))
    if (step === 1) call("read", { path: "notes.txt" })
    else assert.match(results, /Use seconds/)
  }, [], false, "claude-sonnet-4-6")
  console.log("OK  Claude model ID exposed edit and write and read the requested file.")
  const flags = path.join(work, "flags.txt")
  put(flags, "enabled = no\n")
  const add = name => ({ patchText: "*** Begin Patch\n*** Add File: " + name + "\n+print(5)\n*** End Patch" })
  await run("Set enabled to yes in flags.txt. No temporary scripts.", 6, (step, context, results, call, tools) => {
    assert(tools.includes("patch") && !tools.includes("edit") && !tools.includes("write"))
    if (step <= 2) call("patch", add("tmp_probe.py"))
    else if (step === 3) {
      assert.equal(results.match(/skipped a likely disposable helper/g)?.length, 2)
      call("read", { path: "flags.txt" })
    } else if (step === 4) {
      assert.match(results, /enabled = no/)
      call("patch", { patchText: "*** Begin Patch\n*** Update File: flags.txt\n@@\n-enabled = no\n+enabled = yes\n*** End Patch" })
    } else if (step === 5) call("read", { path: "flags.txt" })
    else assert.match(results, /enabled = yes/)
  }, [], false, "gpt-5-codex")
  assert.equal(fs.readFileSync(flags, "utf8").trim(), "enabled = yes")
  assert(!fs.existsSync(path.join(work, "tmp_probe.py")))
  await run("Create a reusable script named tmp_export.py.", 2, (step, context, results, call) => {
    if (step === 1) call("patch", add("tmp_export.py"))
  }, [], false, "gpt-5-codex")
  assert.equal(fs.readFileSync(path.join(work, "tmp_export.py"), "utf8").trim(), "print(5)")
  console.log("OK  GPT-5 tool policy used patch for an edit and a requested script. Temporary helpers stayed blocked.")
  put(configFile, initial)
}

async function checkAgent(configFile, file) {
  const prompt = "Change the timeout in settings.txt to 20 after checking notes.txt. Verify the result."
  const baseline = await run(prompt, 1, (step, context) => {
    assert.match(context, /Large index marker/)
    assert.doesNotMatch(context, /Hidden demo/)
    // Two built-in entries in 2.6.6 and the two visible synthetic entries.
    assert.equal(context.match(/<skill>/g)?.length, 4, "Unexpected skill sources")
  })
  fs.cpSync(profile, config, { recursive: true, force: false, errorOnExist: true })
  let size
  const progressLog = await run(prompt, 4, (step, context, results, call, tools, messages, bytes) => {
    if (step === 1) size = bytes
    assert.doesNotMatch(context, /CozyCode ·/)
    assert.equal(messages.filter(m => m.role === "user").length, 1)
    assert.match(context, /CozyCode/)
    assert.match(context, /Use direct tools and in-memory calculations/)
    assert.match(context, /example-large/)
    assert.match(context, /Pinned demo/)
    assert.doesNotMatch(context, /Large index marker|Hidden demo/)
    if (step === 1) {
      call("read", { path: "settings.txt" })
      call("read", { path: "notes.txt" })
    } else if (step === 2) {
      assert.match(results, /timeout = 12/)
      assert.match(results, /Use seconds/)
      call("edit", { path: "settings.txt", oldString: "timeout = 12", newString: "timeout = 20" })
    } else if (step === 3) call("read", { path: "settings.txt" })
    else assert.match(results, /timeout = 20/)
  }, [], true)
  if (!profileOnly) {
    const [opening, ...progress] = progressLog.filter(e => e.type === "progress")
    assert.match(opening?.text, /reading the requested files|preparing its first response/)
    assert(progressLog.indexOf(opening) < progressLog.findIndex(e => e.type === "tool_use"))
    assert.equal(progress.length, 3)
    assert.match(progress[0].text, /Read (settings\.txt and notes|notes\.txt and settings)\.txt\./)
    assert.match(progress[1].text, /Applied an edit/)
    assert.match(progress[2].text, /Read settings\.txt after the edit/)
    const first = progressLog.indexOf(progress[0])
    assert.equal(progressLog.slice(0, first).filter(e => e.type === "tool_use").length, 2)
    assert(progressLog.indexOf(progress[2]) < progressLog.findIndex(e => e.type === "text"))
    const quiet = await run("Read settings.txt. Return only the answer.", 2, (step, context, results, call) => {
      if (step === 1) call("read", { path: "settings.txt" })
      else assert.match(results, /timeout = 20/)
    }, [], true)
    assert(!quiet.some(e => e.type === "progress"))
    await streamingNotices()
    console.log("OK  Live read, edit and check notices before final text. Only one user message on the wire. Quiet request respected.")
  }
  assert(size < baseline, "The synthetic catalog was not reduced")
  assert.equal(fs.readFileSync(file, "utf8").trim(), "timeout = 20")
  console.log("OK  Two independent reads, edit, verify. Synthetic first request bytes", baseline, "->", size)
  await run("Read the timeout without creating files.", 5, (step, context, results, call) => {
    if (step > 1) assert.match(context, /Its contents were never saved/)
    if (step <= 2) call("write", { path: "_probe" + step + ".py", content: "print(12)\n" })
    else if (step === 3) {
      assert.equal(results.match(/skipped a likely disposable helper/g)?.length, 2)
      call("read", { path: "_probe1.py" })
    } else if (step === 4) {
      assert.match(results, /The earlier write was skipped and this file is still absent/)
      assert.doesNotMatch(results, /File not found/)
      call("read", { path: "settings.txt" })
    } else assert.match(results, /timeout = 20/)
  })
  assert.deepEqual(fs.readdirSync(work).sort(), ["AGENTS.md", "notes.txt", "settings.txt"])
  console.log("OK  Two disposable writes skipped. The absent file was caught before reading. An existing file opened normally.")
  await run("Check the setting. Do not create any temporary files.", 6, (step, context, results, call) => {
    if (step === 3) assert.match(context, /same tool call just failed twice/)
    if (step <= 5) call("write", { path: "tmp_check" + Math.max(step - 1, 1) + ".py", content: "print(12)\n" })
    else assert.equal(results.match(/The user asked to avoid new files or scripts/g)?.length, 5)
  })
  for (let n = 1; n <= 4; n++) assert(!fs.existsSync(path.join(work, "tmp_check" + n + ".py")))
  console.log("OK  Explicit request to avoid temporary files held across a retry and new names.")
  for (const prompt of ["Check the timeout. I don't need a temporary script.", "افحص الإعداد بدون إنشاء أي ملفات جديدة."]) {
    await run(prompt, 3, (step, context, results, call) => {
      if (step < 3) call("write", { path: "tmp_prompt.py", content: "print(12)\n" })
      else assert.equal(results.match(/The user asked to avoid new files or scripts/g)?.length, 2)
    })
    assert(!fs.existsSync(path.join(work, "tmp_prompt.py")))
  }
  console.log("OK  English and Arabic requests to avoid new helpers both held across retries.")
  await run("Check the setting.", 3, (step, context, results, call) => {
    if (step === 2) assert.match(results, /Only retry a write for a required deliverable/)
    if (step <= 2) call("write", { path: "tmp_output.py", content: "print(12)\n" })
  })
  assert.equal(fs.readFileSync(path.join(work, "tmp_output.py"), "utf8").trim(), "print(12)")
  console.log("OK  The normal one-time reminder still allows an intentional retry.")
  const existing = path.join(work, "tmp_existing.py")
  put(existing, "print(1)\n")
  await run("Update the existing project files. Do not create any temporary files.", 3, (step, context, results, call) => {
    if (step === 1) call("read", { path: "tmp_existing.py" })
    else if (step === 2) call("write", { path: "tmp_existing.py", content: "print(2)\n" })
    else assert.doesNotMatch(results, /skipped a likely disposable helper/)
  })
  assert.equal(fs.readFileSync(existing, "utf8").trim(), "print(2)")
  await run("No files matched the original pattern. Create tmp_report.py. Do not create any other helper files.", 3,
    (step, context, results, call) => {
      if (step === 1) call("write", { path: "tmp_report.py", content: "print(3)\n" })
      else if (step === 2) call("write", { path: "tmp_extra.py", content: "print(4)\n" })
      else assert.match(results, /The user asked to avoid new files or scripts/)
    })
  assert.equal(fs.readFileSync(path.join(work, "tmp_report.py"), "utf8").trim(), "print(3)")
  assert(!fs.existsSync(path.join(work, "tmp_extra.py")))
  await run("Check the value without creating disposable files.", 3, (step, context, results, call) => {
    if (step === 1) call("write", { path: "tmp_late.py", content: "print(3)\n" })
    else if (step === 2) {
      assert.match(results, /skipped a likely disposable helper/)
      put(path.join(work, "tmp_late.py"), "print(88)\n")
      call("read", { path: "tmp_late.py" })
    } else assert.match(results, /print\(88\)/)
  })
  console.log("OK  Existing files, named deliverables and files created later remained usable.")
  const long = path.join(work, "long.txt")
  const rows = "DEMO_row ".repeat(31).concat("\n").repeat(30)
  put(long, rows)
  const count = (s, token) => s.split(token).length - 1
  let first
  let reduced
  const details = await run("Read long.txt twice and check for changes.", 3, (step, context, results, call, tools, messages) => {
    if (step === 2) first = messages.filter(m => m.role === "tool")[0].content
    if (step < 3) return call("read", { path: "long.txt" })
    const resultsOnly = messages.filter(m => m.role === "tool")
    assert.equal(resultsOnly.length, 2)
    assert.deepEqual(resultsOnly.map(m => m.tool_call_id), ["c1_0", "c2_0"])
    assert.equal(resultsOnly[0].content, first)
    assert.match(resultsOnly[1].content, /Repeated read completed.*identical/)
    assert.equal(count(results, "DEMO_row"), 930)
    reduced = Buffer.byteLength(resultsOnly[1].content)
  }, [], true)
  const completed = details.filter(e => e.type === "tool_use" && e.part.tool === "read" && e.part.state.status === "completed")
  assert.equal(completed.length, 2)
  for (const event of completed) assert.equal(count(event.part.state.output, "DEMO_row"), 930)
  console.log("OK  Two full reads recorded. Repeated tool output bytes in model request", Buffer.byteLength(first), "->", reduced)
  await run("Read a file again after it changes.", 4, (step, context, results, call) => {
    if (step === 2) put(long, rows.replace("DEMO_row", "CHANGED_"))
    if (step === 3) put(long, rows)
    if (step < 4) return call("read", { path: "long.txt" })
    assert.doesNotMatch(results, /Repeated read completed/)
    assert.equal(count(results, "CHANGED_"), 1)
    assert.equal(count(results, "DEMO_row"), 2789)
  })
  await run("Check file ranges, a separate edit and a verification read.", 6, (step, context, results, call) => {
    if (step === 2) call("read", { path: "long.txt", offset: 1, limit: 30 })
    else if (step === 3) call("read", { path: "settings.txt" })
    else if (step === 4) call("edit", { path: "settings.txt", oldString: "timeout = 20", newString: "timeout = 21" })
    else if (step < 6) call("read", { path: "long.txt" })
    else {
      assert.doesNotMatch(results, /Repeated read completed/)
      assert.equal(count(results, "DEMO_row"), 2790)
    }
  })
  assert.equal(fs.readFileSync(file, "utf8").trim(), "timeout = 21")
  console.log("OK  Changed content, different read ranges and verification after an edit all reached the model.")
  await run("Check long.txt again in this new turn.", 2, (step, context, results, call, tools, messages) => {
    if (step === 1) return call("read", { path: "long.txt" })
    const records = messages.filter(m => m.role === "tool")
    assert.equal(records.length, 3)
    assert.equal(count(records.at(-1).content, "DEMO_row"), 930)
    assert.equal(count(results, "DEMO_row"), 1860)
  }, ["--session", completed[0].sessionID])
  await run("Review long.txt twice for a plan.", 3, (step, context, results, call) => {
    if (step < 3) return call("read", { path: "long.txt" })
    assert.equal(count(results, "DEMO_row"), 1860)
    assert.doesNotMatch(results, /Repeated read completed/)
  }, ["--agent", "plan"])
  console.log("OK  New prompt in the same session and Plan mode received full evidence.")
  for (let i = 0; i < 55; i++) {
    const id = "sample_line_search_unchanged_document_number_" + String(i).padStart(2, "0")
    const sample = path.join(work, "examples", id + ".txt")
    put(sample, id + "\n")
    fs.utimesSync(sample, 1650000000 + i, 1650000000 + i)
  }
  put(path.join(work, "examples", "samples.log"), "SEARCH_PROOF fixture with enough text for a long result\n".repeat(55))
  let listings
  const searchLog = await run("Compare two filename and two text searches.", 3, (step, context, results, call, tools, messages) => {
    if (step < 3) {
      call("glob", { pattern: "examples/*.txt" })
      call("grep", { pattern: "SEARCH_PROOF", path: "examples" })
      call("read", { path: "notes.txt" })
      return
    }
    const content = messages.filter(m => m.role === "tool")
    assert.equal(content.length, 6)
    assert.equal(content.filter(m => m.content.includes("Use seconds.")).length, 2)
    listings = content
  }, [], true)
  // Directory traversal can return the same filenames in a different order.
  // Check against what the tools actually produced, including the original order.
  for (const [idx, name] of ["glob", "grep"].entries()) {
    const pair = searchLog.filter(e => e.type === "tool_use" && e.part.tool === name)
    assert.equal(pair.length, 2)
    const byID = id => pair.find(e => e.part.id === id).part.state.output
    const body = id => listings.find(m => m.tool_call_id === id).content
    const a = "c1_" + idx
    const b = "c2_" + idx
    assert(byID(a).length > 2048)
    assert.equal(body(a), byID(a))
    if (byID(a) === byID(b)) assert(body(b).includes("Repeated " + name + " completed."))
    else assert.equal(body(b), byID(b))
  }
  console.log("OK  Glob and grep results matched the original outputs or exact repeats. Both short reads kept.")
  await run("Report the result of the local test.", 4, (step, context, results, call) => {
    if (step === 2) assert.match(context, /The command returned an error/)
    if (step === 3) assert.match(context, /Two shell attempts returned errors or nonzero exits/)
    else assert.doesNotMatch(context, /Two shell attempts returned errors or nonzero exits/)
    if (step < 4) call("shell", { command: (process.platform === "win32" ? "cmd.exe /d /c exit " : "exit ") + [5, 7, 0][step - 1] })
  })
  console.log("OK  Two different nonzero exits triggered a reminder. A successful exit cleared it.")
  await run("Create the Python script tmp_check.py with print(7).", 2, (step, context, results, call) => {
    if (step === 1) call("write", { path: "tmp_check.py", content: "print(7)\n" })
  })
  assert.equal(fs.readFileSync(path.join(work, "tmp_check.py"), "utf8").trim(), "print(7)")
  console.log("OK  Requested script created in the temporary project.")
  await run("Inspect the settings and prepare a plan.", 2, (step, context, results, call) => {
    if (step === 1) call("write", { path: "unexpected.txt", content: "Unexpected change" })
    else assert.match(results, /outside the Plan directory/)
  }, ["--agent", "plan"])
  assert(!fs.existsSync(path.join(work, "unexpected.txt")))
  console.log("OK  Plan mode prevented a project write.")
  await run("Load example-large by ID.", 2, (step, context, results, call) => {
    if (step === 1) call("skill", { id: "example-large" })
    else assert.match(results, /Sample body 4099/)
  })
  await projectTest()
  await checkModelPolicies(configFile)
  const catalogID = n => "demo-publishing-style-reference-manual-section-" + String(n).padStart(3, "0")
  for (let i = 0; i < 180; i++) {
    skill(catalogID(i), (i === 145 ? "fjord glossary " : "guide ") + "examples for editors ".repeat(8))
  }
  const toolName = "cozycode_skill_search"
  const pagePrompt = "Look up a glossary for our fjord example."
  const configBefore = JSON.parse(fs.readFileSync(configFile, "utf8"))
  const restrict = permissions => put(configFile, JSON.stringify({ ...configBefore, permissions }))
  const deny = (action, resource = "*") => ({ action, resource, effect: "deny" })
  restrict([deny(toolName)])
  const listed = await run(pagePrompt, 1, (step, context, results, call, tools) => {
    assert(!tools.includes(toolName))
    assert(context.includes(catalogID(145)))
    assert.match(context, /Additional personal skill IDs/)
    assert.doesNotMatch(context, /example-hidden/)
  })
  restrict([])
  const indexed = await run(pagePrompt, 4, (step, context, results, call, tools) => {
    assert(tools.includes(toolName) && tools.includes("skill"))
    assert(context.includes("more personal skills are indexed"))
    assert(!context.includes(catalogID(145)))
    assert.match(context, /Pinned demo/)
    if (step === 1) call(toolName, { query: "fjord glossary" })
    else if (step === 2) {
      assert(results.includes(catalogID(145)))
      assert.doesNotMatch(results, /Sample body/)
      call("skill", { id: catalogID(145) })
    } else if (step === 3) {
      assert.match(results, /Sample body 4099/)
      call(toolName, { query: "publishing", page: 2 })
    } else {
      assert(results.includes(catalogID(12)))
      assert(!results.includes(catalogID(0)))
      assert.match(results, /More on page 3/)
    }
  })
  assert(indexed < listed - 7000)
  console.log("OK  On-demand skill search and paging. Same prompt bytes with full ID list and search", listed, "->", indexed)
  const firstTurn = await run(pagePrompt, 1, (step, context, results, call, tools) => {
    assert(tools.includes(toolName))
  }, [], true)
  const resume = firstTurn.find(e => e.sessionID).sessionID
  restrict([deny("skill", catalogID(145))])
  await run("Repeat the glossary lookup.", 3, (step, context, results, call, tools) => {
    assert(tools.includes(toolName))
    if (step === 1) call(toolName, { query: "fjord" })
    else if (step === 2) {
      assert.match(results, /No matching personal skill IDs/)
      call(toolName, { query: catalogID(146) })
    } else {
      assert(!results.includes(catalogID(145)))
      assert(results.includes(catalogID(146)))
    }
  }, ["--session", resume])
  console.log("OK  A resumed session stopped returning revoked IDs. Other IDs still available.")
  await run(pagePrompt, 3, (step, context, results, call, tools) => {
    assert(!context.includes(catalogID(145)))
    assert(!context.includes("example-hidden"))
    if (step === 1) call(toolName, { query: "fjord" })
    else if (step === 2) call(toolName, { query: "hidden" })
    else {
      assert.equal(results.match(/No matching personal skill IDs/g)?.length, 2)
      assert(!results.includes(catalogID(145)))
      assert(!results.includes("example-hidden"))
    }
  })
  restrict([deny("skill")])
  await run("Check the setting.", 1, (step, context, results, call, tools) => {
    assert(!tools.includes(toolName) && !tools.includes("skill"))
    assert(!context.includes(catalogID(145)))
  })
  restrict([])
  await run(pagePrompt, 1, (step, context, results, call, tools) => {
    assert(!tools.includes(toolName))
    assert(context.includes(catalogID(145)))
  }, ["--agent", "plan"])
  put(configFile, JSON.stringify(configBefore))
  console.log("OK  Denied and hidden skills stayed out of searches. Plan mode kept its original index.")
  const restricted = JSON.parse(fs.readFileSync(configFile, "utf8"))
  restricted.permissions = [
    { action: "skill", resource: "example-large", effect: "deny" },
    { action: "edit", resource: "*", effect: "deny" },
  ]
  put(configFile, JSON.stringify(restricted))
  await run("Inspect the available tools.", 1, (step, context, results, call, tools) => {
    assert(!tools.includes("write") && !tools.includes("edit") && !tools.includes("patch"))
    assert.doesNotMatch(context, /example-large|Large index marker/)
    assert.match(context, /Pinned demo/)
  })
  console.log("OK  Indexed skill loaded by ID. Denied skill and editing tools stayed hidden.")
}

try {
  assert(fs.existsSync(executable), "CozyCode executable missing")
  for (const dir of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const configFile = path.join(config, "opencode.json")
  put(configFile, JSON.stringify({
    model: "test/" + model,
    providers: { test: { name: "Test", package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:" + server.address().port + "/v1", apiKey: "local-only" },
      models: { [model]: { name: "Fixture", capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 1048576, output: 16384 } } } } },
  }))
  const file = path.join(work, "settings.txt")
  put(file, "timeout = 12\n")
  put(path.join(work, "notes.txt"), "Use seconds.\n")
  put(path.join(work, "AGENTS.md"), "Preserve project instruction demo37.\n")
  if (args[1] === "--updates" || previewInTimeline) {
    delete env.OPENCODE_DISABLE_AUTOUPDATE
    env.COZYCODE_UPDATES = "preview"
    const {version}=await import("../profile/plugins/cozycode/updates.js")
    put(path.join(env.XDG_CACHE_HOME, "cozycode", "preview.json"),
      JSON.stringify({version,time:Date.now(),tag:"v77.3.1"}))
  }
  if (args[1] === "--loop-benchmark") {
    assert(args[2], "Specify a stock executable for comparison")
    await loopBenchmark(path.resolve(args[2]))
  } else if (args[1] === "--recovery") {
    await recover()
  } else if (args[1] === "--updates") {
    assert(!desktop && !benchmark && !profileOnly)
    fs.cpSync(profile, config, {recursive:true})
    const entries = await run("Inspect settings.txt and tell me what it says.",2,
      (step,context,results,call) => {
        assert.doesNotMatch(context + results,/v77\.3\.1/)
        if (step === 1) call("read",{path:"settings.txt"})
      },[],true)
    const notices=entries.filter(row=>row.type==="progress" && row.text?.includes("v77.3.1"))
    assert.equal(notices.length,1,JSON.stringify(entries.filter(e=>e.type==="progress")))
    assert.match(notices[0].text,/v77\.3\.1 available\. \/updates · https:/)
    assert.match(notices[0].text,/github\.com\/buggerlogger\/CozyCode\/releases\/tag\/v77\.3\.1/)
    env.COZYCODE_UPDATES = "off"
    const silent = await run("Read the setting",1,()=>{},[],true)
    assert(!JSON.stringify(silent).includes("v77.3.1"))
    console.log("OK  Cached preview notice reached the user once, stayed out of the model, and respected opt-out.")
  } else if (args[1] === "--roundtrip") {
    assert(!timeline && !benchmark && !catalog && !profileOnly && args[2], "Use <CozyCode.exe path> --roundtrip <stock CLI>")
    await roundTrip(path.resolve(args[2]), file)
  } else if (timeline) {
    assert(desktop && !benchmark && !catalog && !profileOnly, "Use --desktop <app folder> --timeline")
    fs.cpSync(profile, config, { recursive: true })
    await checkDesktop(desktop)
  } else if (catalog) await smallCatalog()
  else {
    skill("example-large", "Large index marker " + "catalog ".repeat(4000))
    skill("example-pinned", "Pinned demo", "metadata:\n  opencode/autoinvoke: true\n")
    skill("example-hidden", "Hidden demo", "metadata:\n  opencode/autoinvoke: false\n")
    if (benchmark) await benchmarkCatalog(configFile, file)
    else await checkAgent(configFile, file)
  }
  if (desktop && !timeline) {
    put(configFile, "{}")
    await checkDesktop(desktop)
  }
} finally {
  server.close()
  server.closeAllConnections()
  if (path.dirname(home) !== temp || !path.basename(home).startsWith("cozycode-check-") ||
      fs.lstatSync(home).isSymbolicLink() || fs.realpathSync(home) !== home) {
    throw new Error("Unexpected temporary path. Retained test directory.")
  }
  fs.rmSync(home, { recursive: true, maxRetries: 10, retryDelay: 250 })
}
