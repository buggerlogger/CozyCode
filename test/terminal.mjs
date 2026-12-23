// Exercise OpenTUI through a Linux pseudoterminal without a model or an API key.
import { spawn } from "node:child_process"
import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import { join, resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { stripVTControlCharacters } from "node:util"
import { version } from "../profile/plugins/cozycode/updates.js"

assert.equal(process.platform, "linux", "The terminal test requires util-linux script")
const binary = resolve(process.argv[2])
const home = fs.mkdtempSync("/tmp/cozy-tty-")
const config = join(home, ".config/opencode")
const cache = join(home, "cache")
const cwd = join(home, "project")
let child, closed
try {
  for (const dir of [cwd, config, join(cache, "cozycode")]) fs.mkdirSync(dir, { recursive: true })
  fs.cpSync(new URL("../profile/", import.meta.url), config, { recursive: true })
  fs.writeFileSync(join(cache, "cozycode/preview.json"), JSON.stringify({ version, time: Date.now(), tag: "v77.3.1" }))
  child = spawn("script", ["-qefc", 'stty rows 46 cols 148; exec "$COZY_TEST_CLI" --standalone', "/dev/null"], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 90000,
    env: {
      HOME: home,
      TERM: "xterm-256color",
      PATH: process.env.PATH,
      LANG: "C.UTF-8",
      COZY_TEST_CLI: binary,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_CACHE_HOME: cache,
      XDG_DATA_HOME: join(home, "data"),
      XDG_STATE_HOME: join(home, "state"),
      OPENCODE_CONFIG_DIR: config,
      OPENCODE_TEST_HOME: home,
      OPENCODE_CONFIG_PROJECT_DISABLE: "1",
      OPENCODE_DISABLE_MODELS_FETCH: "1",
      OPENCODE_DISABLE_FILEWATCHER: "1",
      OPENCODE_DISABLE_FFF: "1",
      OPENCODE_DISABLE_FREE_MODELS: "1",
      OPENCODE_DISABLE_TELEMETRY: "1",
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost",
    },
  })
  closed = once(child, "close")
  let text = ""
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding("utf8").on("data", chunk => {
      text = (text + stripVTControlCharacters(chunk)).slice(-120000)
    })
  async function expect(value) {
    for (let i = 0; i < 150 && child.exitCode === null; i++) {
      if (text.includes(value)) return
      await delay(100)
    }
    throw Error("Missing " + value + " in terminal. Last output " + text.replace(/\s+/g, " ").slice(-360))
  }
  await expect("CozyCode update")
  await expect("v77.3.1")
  await expect("/updates")
  await expect("Ask anything")
  for (const [command, description] of [
    ["usage", "Inspect recorded tokens"],
    ["provider-usage", "View provider usage"],
    ["skill-settings", "Sort skills by estimated tokens"],
    ["plan", "Plan a task"],
    ["rewind", "Summarize selected turns"],
    ["verify", "Inspect the completion check"],
    ["updates", "Check for newer CozyCode"],
  ]) {
    text = ""
    child.stdin.write("/" + command)
    await expect(description)
    child.stdin.write("\x15")
    await delay(350)
  }
  child.stdin.write("/cozycode")
  await expect("About CozyCode")
  child.stdin.write("\r")
  await expect("Plan changes")
  console.log("OK  TUI update toast, command descriptions, provider usage separation and help")
} finally {
  if (child && child.exitCode === null) {
    child.stdin.write("\x03\x03")
    const kill = setTimeout(() => child.kill(), 4000)
    try {
      await closed
    } finally {
      clearTimeout(kill)
    }
  }
  fs.rmSync(home, { recursive: true, force: true })
}
