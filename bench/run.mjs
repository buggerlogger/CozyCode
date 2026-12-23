import { createHash } from "node:crypto"
import { once } from "node:events"
import { spawn } from "node:child_process"
import * as fs from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { relay } from "./relay.mjs"
import { skills } from "./fixtures.mjs"

const plugin = fileURLToPath(new URL("../profile/plugins/cozycode", import.meta.url))
const guard = fileURLToPath(new URL("./guard.mjs", import.meta.url))

// Fingerprint the exact plug-in files supplied to the CozyCode side.
export function profileHash() {
  const hash = createHash("sha256")
  const files = fs.readdirSync(plugin, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(plugin, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort()
  for (const name of files) {
    const digest = createHash("sha256").update(fs.readFileSync(path.join(plugin, name))).digest("hex")
    hash.update(digest + "  " + name + "\n")
  }
  return hash.digest("hex")
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { flag: "wx" })
}

function fixture(home, task, suite, variant) {
  const config = path.join(home, ".config", "opencode")
  const work = path.join(home, "project")
  const testSkills = skills(suite)
  const files = Object.keys(task.files)
  const allowed = ["glob", "grep", "read", "skill"]
  if (task.target) allowed.push("edit")
  allowed.sort()

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(systemroot|windir|path|pathext|comspec|os|programfiles|programfiles\(x86\)|programw6432|systemdrive|number_of_processors|processor_architecture)$/i.test(key)))
  Object.assign(env, {
    HOME: home, USERPROFILE: home, USERNAME: "Fixture", XDG_CONFIG_HOME: path.dirname(config),
    APPDATA: path.join(home, "roaming"), LOCALAPPDATA: path.join(home, "local"),
    XDG_DATA_HOME: path.join(home, "data"), XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_STATE_HOME: path.join(home, "state"), TEMP: path.join(home, "temp"), TMP: path.join(home, "temp"),
    OPENCODE_CONFIG_DIR: config, OPENCODE_TEST_HOME: home, OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1", OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_DISABLE_FILEWATCHER: "1", OPENCODE_DISABLE_FFF: "1", OPENCODE_DISABLE_TELEMETRY: "1",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "NUL", NO_COLOR: "1", NO_PROXY: "127.0.0.1,localhost",
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
    FIXTURE_FILES: JSON.stringify(files), FIXTURE_TARGET: task.target ?? "",
    FIXTURE_SKILLS: JSON.stringify(testSkills.map(item => item.id)),
  })
  for (const dir of [env.TEMP, env.APPDATA, env.LOCALAPPDATA, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const [file, value] of Object.entries(task.files)) write(path.join(work, file), value)
  for (const { id, description } of testSkills) {
    write(path.join(home, ".agents", "skills", id, "SKILL.md"),
      "---\nname: " + id + "\ndescription: " + description + "\n---\nReview the proof with the art director.\n")
  }
  const limitPlugin = path.join(config, "plugins", "benchmark-fixture")
  write(path.join(limitPlugin, "package.json"), JSON.stringify({ name: "benchmark-fixture", type: "module", exports: "./index.js" }))
  write(path.join(limitPlugin, "index.js"), fs.readFileSync(guard))
  if (variant === "cozy") fs.cpSync(plugin, path.join(config, "plugins", "cozycode"), { recursive: true, errorOnExist: true, force: false })
  return { work, config, allowed, env }
}

// A tool card by itself is not a text update. Record when each complete JSON
// event reached the parent, including cases where multiple lines arrived at once.
export function feedback(events, arrivals) {
  if (events.length !== arrivals.length) throw Error("Mismatched CLI event timestamps")
  const visible = e => e.type === "text" && e.part?.text?.trim()
  const last = events.findLastIndex(visible)
  const before = events.slice(0, Math.max(last, 0))
  const first = before.findIndex(e => visible(e) || e.type === "progress")
  return {
    noticesBeforeFinal: before.filter(e => e.type === "progress").length,
    modelTextBeforeFinal: before.some(visible),
    firstUpdateMs: first >= 0 ? arrivals[first] : null,
    finalTextMs: last >= 0 ? arrivals[last] : null,
  }
}

function score(events, work, task) {
  const toolEvents = events.filter(e => e.type === "tool_use").map(e => e.part)
  const final = events.findLastIndex(e => e.type === "text" && e.part?.text?.trim())
  const reply = events[final]?.part.text ?? ""
  const actual = fs.readdirSync(work, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory()).map(entry => path.relative(work, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  const expected = { ...task.files }
  if (task.target) expected[task.target] = task.expected
  const files = actual.length === Object.keys(expected).length && actual.every(file =>
    Object.hasOwn(expected, file) && fs.readFileSync(path.join(work, file), "utf8") === expected[file])
  const successful = toolEvents.filter(p => p.state.status === "completed")
  const edited = successful.findIndex(p => p.tool === "edit")
  const read = (parts, file) => parts.some(p => p.tool === "read" && path.resolve(work, p.state.input.path) === path.resolve(work, file))
  const first = successful.slice(0, edited).filter(p => p.messageID !== successful[edited]?.messageID)
  const last = successful.slice(edited + 1).filter(p => p.messageID !== successful[edited]?.messageID)
  const sequence = task.target
    ? edited >= 0 && read(first, task.target) && read(first, "docs/endpoints.md") && read(last, task.target) &&
      last.some(p => p.tool === "read" && p.state.output.includes("/health/ready"))
    : successful.some(p => (p.tool === "read" || p.tool === "grep") && p.state.output.includes("CRANE-731"))
  const answer = task.answer(reply) && final > events.findLastIndex(e => e.type === "tool_use")
  return {
    pass: files && answer && sequence,
    checks: { files, answer, sequence },
    tools: toolEvents.map(p => p.tool),
    toolErrors: toolEvents.length - successful.length,
  }
}

export async function run({ variant, binary, task, suite, model, inspect, ...options }) {
  const temp = fs.realpathSync(tmpdir())
  const home = fs.mkdtempSync(path.join(temp, "cozy-test-"))
  let proxy
  try {
    const { config, work, env, allowed } = fixture(home, task, suite, variant)
    proxy = await relay({ ...options, home, allowed, model })
    const ref = "trial/" + model
    write(path.join(config, "opencode.json"), JSON.stringify({
      model: ref,
      permissions: [{ action: "*", resource: "*", effect: "deny" },
        ...allowed.map(action => ({ action, resource: "*", effect: "allow" }))],
      providers: { trial: {
        name: "Test endpoint", package: "@opencode/ai/providers/openai-compatible", settings: proxy.settings,
        models: { [model]: { name: model, capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 131072, output: 1024 } } },
      } },
    }))
    const start = performance.now()
    const elapsed = () => Math.round(performance.now() - start)
    const child = spawn(binary, ["run", "--standalone", "--model", ref, "--title", "Fixture", "--format", "json", task.prompt],
      { cwd: work, env, windowsHide: true, timeout: 240_000, stdio: ["ignore", "pipe", "ignore"] })
    let text = ""
    const arrivals = []
    child.stdout.setEncoding("utf8").on("data", chunk => {
      text += chunk
      const ms = elapsed()
      for (let i = chunk.indexOf("\n"); i >= 0; i = chunk.indexOf("\n", i + 1)) arrivals.push(ms)
    })
    const [code] = await once(child, "close")
    proxy.check()
    if (code !== 0) throw Error("CLI failed or exceeded timeout (exit " + code + ")")
    if (!text.endsWith("\n")) arrivals.push(elapsed())
    const events = text.trimEnd().split(/\r?\n/).map(line => JSON.parse(line))
    if (events.some(e => e.type === "error")) throw Error("CLI returned an error")
    if (inspect) inspect(events.filter(e => e.type === "text" || e.type === "tool_use" || e.type === "progress"))
    return { variant, task: task.id, suite, model, calls: proxy.calls, wallMs: elapsed(), ...score(events, work, task), ...feedback(events, arrivals) }
  } finally {
    proxy?.stop()
    if (path.dirname(home) !== temp || !path.basename(home).startsWith("cozy-test-") ||
        fs.lstatSync(home).isSymbolicLink() || fs.realpathSync(home) !== home) {
      throw Error("Unexpected fixture path. Test directory retained.")
    }
    fs.rmSync(home, { recursive: true, maxRetries: 4, retryDelay: 200 })
  }
}
