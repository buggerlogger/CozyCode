// Usage and cost controls are documented in bench/README.md.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import path from "node:path"
import { tasks, suites, skills } from "./fixtures.mjs"
import { profileHash, run } from "./run.mjs"

const [stock, cozy, destination] = process.argv.slice(2)
const {
  COZY_BENCH_URL: baseURL, COZY_BENCH_KEY: apiKey, COZY_BENCH_MODELS: list,
  COZY_BENCH_REPEAT: repetitions = "1", COZY_BENCH_TOKENS: cap = "350000",
} = process.env
if (!stock || !cozy || !destination || !baseURL || !apiKey || !list) {
  throw Error("Set COZY_BENCH_URL, COZY_BENCH_KEY and COZY_BENCH_MODELS. Supply stock.exe, cozycode.exe and a new results.json path.")
}
delete process.env.COZY_BENCH_KEY
delete process.env.COZY_BENCH_URL
const models = list.split(",").map(id => id.trim())
if (!models.every(id => /^[\w.-]{1,100}$/.test(id)) || new Set(models).size !== models.length) throw Error("Check model IDs")
if (!/^[1-5]$/.test(repetitions) || !/^[1-9]\d{3,6}$/.test(cap)) throw Error("Check repetition count and token budget")
if (fs.existsSync(destination) || !destination.endsWith(".json")) throw Error("Choose a new .json result file")

async function inspect(input, expected) {
  const binary = fs.realpathSync(input)
  const result = spawnSync(binary, ["--version"], { encoding: "utf8", windowsHide: true, timeout: 30_000 })
  if (result.status !== 0 || result.stdout.trim() !== expected) throw Error("Expected " + expected)
  const hash = createHash("sha256")
  for await (const chunk of fs.createReadStream(binary)) hash.update(chunk)
  return { version: expected, sha256: hash.digest("hex") }
}

const config = {
  format: 1, date: new Date().toISOString().slice(0, 10), repeats: Number(repetitions), models,
  binaries: {
    stock: await inspect(stock, "opencode v2.6.6"),
    cozy: await inspect(cozy, "cozycode v2.6.6"),
  },
  profileSHA256: profileHash(),
  cozyVersion: JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version,
  maxSteps: 7, temperature: 0, maxTokens: 1024, effort: "low",
  personalSkills: skills("catalog").length,
  descriptionCharacters: skills("catalog").reduce((n, s) => n + s.description.length, 0),
  usage: "Provider SSE usage, summed over all model requests. Cached input is included.",
  runs: [],
}
const budget = { left: Number(cap) }
function checkpoint(first = false) {
  fs.writeFileSync(destination, JSON.stringify(config, null, 2) + "\n", { flag: first ? "wx" : "w" })
}
checkpoint(true)
let index = 0
for (let repeat = 1; repeat <= config.repeats; repeat++) {
  for (const model of models) {
    for (const suite of suites) {
      for (const task of tasks) {
        const order = ["stock", "cozy"]
        if ((index++ + models.indexOf(model) + repeat - 1 + suites.indexOf(suite)) % 2) order.reverse()
        for (const variant of order) {
          const result = await run({
            variant, binary: path.resolve(variant === "cozy" ? cozy : stock), task, suite, model, baseURL, apiKey,
            budget, maxSteps: config.maxSteps,
          })
          config.runs.push({ repeat, ...result })
          checkpoint()
          const total = result.calls.reduce((n, s) => n + s.total, 0)
          console.log(model, suite, task.id, variant, result.pass ? "PASS" : "FAIL", total, "tokens,",
            result.calls.length, "requests,", result.noticesBeforeFinal, "notices")
        }
      }
    }
  }
}
if (config.runs.some(r => !r.pass)) process.exitCode = 1
