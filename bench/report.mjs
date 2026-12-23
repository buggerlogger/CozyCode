import assert from "node:assert/strict"
import * as fs from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { suites, tasks, skills } from "./fixtures.mjs"

const variants = ["stock", "cozy"]
const names = { stock: "OpenCode", cozy: "CozyCode" }
const titles = { clean: "Clean profile", catalog: "Large personal catalog" }
const number = n => n.toLocaleString("en-US")
const sum = (items, pick) => items.reduce((n, item) => n + pick(item), 0)
const signed = n => (n > 0 ? "+" : "") + n.toFixed(1) + "%"
const change = pair => signed(100 * (pair.cozy.total / pair.stock.total - 1))
const print = values => "| " + values.join(" | ") + " |"
const code = value => String.fromCharCode(96) + value + String.fromCharCode(96)

function validate(data) {
  assert.equal(data.format, 1)
  if (data.cozyVersion !== undefined) assert.match(data.cozyVersion, /^\d+\.\d+\.\d+$/)
  if (data.profileCommit !== undefined) assert.match(data.profileCommit, /^[0-9a-f]{40}$/)
  assert.equal(data.personalSkills, skills("catalog").length)
  assert.equal(data.descriptionCharacters, sum(skills("catalog"), s => s.description.length))
  assert(Number.isInteger(data.repeats) && data.repeats > 0)
  assert.match(data.date, /^\d{4}-\d{2}-\d{2}$/)
  assert(data.models.length > 0 && data.models.every(m => /^[\w.-]+$/.test(m)))
  assert.equal(new Set(data.models).size, data.models.length)
  for (const id of variants) assert.match(data.binaries[id].sha256, /^[a-f0-9]{64}$/)
  assert.match(data.profileSHA256, /^[a-f0-9]{64}$/)
  const expected = new Set()
  for (const model of data.models) for (const suite of suites) for (const task of tasks) {
    for (let repeat = 1; repeat <= data.repeats; repeat++) for (const id of variants) {
      expected.add(JSON.stringify([model, suite, task.id, repeat, id]))
    }
  }
  for (const r of data.runs) {
    assert(expected.delete(JSON.stringify([r.model, r.suite, r.task, r.repeat, r.variant])), "Duplicate or unexpected run")
    assert(r.calls.length > 0 && r.calls.length <= data.maxSteps)
    assert([r.pass, ...Object.values(r.checks), r.modelTextBeforeFinal].every(b => typeof b === "boolean"))
    assert.equal(r.pass, r.checks.files && r.checks.answer && r.checks.sequence)
    assert(Number.isSafeInteger(r.noticesBeforeFinal) && r.noticesBeforeFinal >= 0)
    assert(Number.isSafeInteger(r.wallMs) && r.wallMs >= 0)
    assert(r.finalTextMs === null ? !r.pass : Number.isSafeInteger(r.finalTextMs) && r.finalTextMs >= 0 && r.finalTextMs <= r.wallMs)
    if (r.modelTextBeforeFinal || r.noticesBeforeFinal > 0) {
      assert(Number.isSafeInteger(r.firstUpdateMs) && r.firstUpdateMs >= 0)
      assert(r.finalTextMs !== null && r.firstUpdateMs <= r.finalTextMs)
    } else assert.equal(r.firstUpdateMs, null)
    for (const call of r.calls) {
      assert([call.total, call.input, call.output].every(n => Number.isSafeInteger(n) && n >= 0))
      assert(call.input > 0)
      assert.equal(call.input + call.output, call.total)
    }
  }
  assert.equal(expected.size, 0, "Cannot publish a partial set of pairs")
}

function aggregate(rows) {
  const calls = rows.flatMap(r => r.calls)
  return {
    n: rows.length, pass: rows.filter(r => r.pass).length, requests: calls.length,
    input: sum(calls, c => c.input), output: sum(calls, c => c.output), total: sum(calls, c => c.total),
    tools: sum(rows, r => r.tools.length), errors: sum(rows, r => r.toolErrors),
    first: sum(rows, r => r.calls[0].input),
    feedback: rows.filter(r => r.firstUpdateMs !== null).length,
    seconds: rows.filter(r => r.firstUpdateMs !== null && r.finalTextMs - r.firstUpdateMs >= 1000).length,
    notices: rows.filter(r => r.noticesBeforeFinal > 0).length,
    early: rows.filter(r => r.modelTextBeforeFinal).length,
  }
}

function compare(rows) {
  return Object.fromEntries(variants.map(id => [id, aggregate(rows.filter(r => r.variant === id))]))
}

export function summarize(data) {
  validate(data)
  return suites.map(suite => ({ suite, ...compare(data.runs.filter(r => r.suite === suite)) }))
}

export function report(data) {
  const pairs = summarize(data)
  const text = [
    "# Token benchmark",
    "",
    "The " + data.date + " run compared OpenCode 2.6.6 with CozyCode " + (data.cozyVersion || "0.1.0") + " on Windows x64. Each pair used the same model, fixture, permissions and prompt. Both sides used a fresh session and the same generation settings. The order alternated.",
    "",
    ...(data.profileCommit ? [
      "Measured [profile revision " + data.profileCommit.slice(0,7) + "](https://github.com/buggerlogger/CozyCode/tree/" + data.profileCommit + "/profile/plugins/cozycode). See the [method](README.md) for differences between the benchmark and the shipped profile.",
      "",
    ] : []),
    "![Provider token counts by profile](../assets/token-summary.svg)",
    "",
    "## Results by profile",
    "",
    "Change is (CozyCode − OpenCode) / OpenCode. Negative values mean fewer tokens. A pass requires correct files, a correct final answer and the required tool evidence. All completed runs count, including failures.",
    "",
    "| Profile | Build | Pass | Requests | Input | Output | Total | Change |",
    "|---|---|---:|---:|---:|---:|---:|---:|",
  ]
  for (const pair of pairs) for (const id of variants) {
    const t = pair[id]
    text.push(print([titles[pair.suite], names[id], t.pass + "/" + t.n, t.requests, number(t.input), number(t.output), number(t.total), id === "cozy" ? change(pair) : "—"]))
  }
  text.push("", "Each model ran each task " + (data.repeats === 1 ? "once" : data.repeats + " times") +
    " per build and profile. The clean profile has no added personal skills. The stress case adds " + data.personalSkills +
    " unrelated, synthetic skills with " + number(data.descriptionCharacters) + " characters of descriptions. The latter is a test of catalog compression. A profile with few skills will behave differently.",
    "", "## First request", "",
    "These are the summed input tokens for just the first request of each run. This separates initial context size from later decisions about tools and retries.", "",
    "| Profile | OpenCode | CozyCode | Change |",
    "|---|---:|---:|---:|")
  for (const { suite, stock, cozy } of pairs) {
    text.push(print([titles[suite], number(stock.first), number(cozy.first), signed(100 * (cozy.first / stock.first - 1))]))
  }
  text.push("", "## Matched pairs", "",
    "| Model | Profile | Task | Run | OpenCode | CozyCode | Change | Pass, stock / Cozy |",
    "|---|---|---|---:|---:|---:|---:|---|")
  for (const model of data.models) for (const suite of suites) for (const task of tasks) {
    for (let repeat = 1; repeat <= data.repeats; repeat++) {
      const rows = data.runs.filter(r => r.model === model && r.suite === suite && r.task === task.id && r.repeat === repeat)
      const pair = compare(rows)
      text.push(print([code(model), suite, task.id, repeat, number(pair.stock.total), number(pair.cozy.total),
        change(pair), variants.map(id => pair[id].pass ? "yes" : "no").join(" / ")]))
    }
  }
  text.push("", "## What happened before the final reply", "",
    "| Build | Runs | Tool calls | Tool errors | Local notices¹ | Earlier model text¹ | Either¹ | ≥1 s early¹ |",
    "|---|---:|---:|---:|---:|---:|---:|---:|")
  const all = compare(data.runs)
  for (const id of variants) {
    const t = all[id]
    text.push(print([names[id], t.n, t.tools, t.errors, t.notices, t.early, t.feedback, t.seconds]))
  }
  text.push("", "¹ Each feedback column counts runs. Local notices describe completed tool activity. Earlier model text is a separate response before the last one. A run can contain both. The last column counts runs where either type arrived at least one second before the final CLI text event. These are complete JSON event arrival times in the test harness. Tool cards, private reasoning and the time to the first streamed token are excluded.",
    "", "## Interpretation", "",
    "- Counts come from the API's streamed usage records. The sum includes cached input and provider-reported completion tokens. It never adds a reasoning breakdown twice. Unreported optional details are null.",
    "- More steps can outweigh a smaller initial request. Different models can select different tools on the same task. Cache discounts and latency vary, so these figures do not predict your bill or response time.",
    "- The benchmark limits operations to fixture reads, searches, skill loading and an edit of the specified file. It does not measure arbitrary shell use, production repositories, or Claude Code performance.",
    "- [Task definitions](fixtures.mjs), [per-request results](results.json), [method and rerun instructions](README.md). The JSON contains no prompts, responses, configuration secrets or local paths.",
    "")
  return text.join("\n")
}

export function chart(data) {
  const pairs = summarize(data)
  let y = 82
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 399" role="img" aria-labelledby="title description">',
    '<title id="title">Total tokens by profile</title>',
    '<desc id="description">' + pairs.map(p => titles[p.suite] + " OpenCode " + p.stock.total + ", CozyCode " + p.cozy.total).join(". ") + '.</desc>',
    '<rect width="1100" height="399" rx="24" fill="#211a2c"/>',
    '<g font-family="Segoe UI,Ubuntu,sans-serif" fill="#fff7f0">',
    '<text x="36" y="44" font-size="24" font-weight="700">Total tokens</text>',
    '<text x="1060" y="43" font-size="16" fill="#d5c7dc" text-anchor="end">Provider usage · ' + data.runs.length + ' runs · each profile scaled separately</text>',
  ]
  for (const pair of pairs) {
    const max = Math.max(pair.cozy.total, pair.stock.total)
    svg.push('<text x="36" y="' + y + '" font-size="20" font-weight="600">' + titles[pair.suite] + '</text>')
    svg.push('<text x="1060" y="' + y + '" font-size="20" font-weight="700" text-anchor="end" fill="#ffbd86">' + change(pair) + '</text>')
    for (const id of variants) {
      const row = pair[id]
      y += 39
      const color = id === "cozy" ? "#ffab73" : "#b9a5cd"
      svg.push('<text x="36" y="' + y + '" font-size="18">' + names[id] + '</text>')
      svg.push('<rect x="162" y="' + (y - 17) + '" width="' + (634 * row.total / max).toFixed(1) + '" height="19" rx="5" fill="' + color + '"/>')
      svg.push('<text x="914" y="' + y + '" font-size="18" text-anchor="end">' + number(row.total) + '</text>')
      svg.push('<text x="1060" y="' + y + '" font-size="16" text-anchor="end" fill="#d5c7dc">' + row.pass + '/' + row.n + ' passed</text>')
    }
    y += 61
  }
  svg.push('<text x="36" y="369" font-size="16" fill="#d5c7dc">Clean uses no extra skills. The stress case adds ' + data.personalSkills + ' synthetic personal skills. Totals include cached input.</text>')
  svg.push("</g>", "</svg>", "")
  return svg.join("\n")
}

// Pin old measurements to their actual Git blobs. A later profile edit must
// never be credited with the results of a different build.
function committedProfileHash(revision) {
  assert.match(revision, /^[0-9a-f]{40}$/)
  const root = fileURLToPath(new URL("../", import.meta.url))
  const git = (...args) => execFileSync("git", args, {cwd: root, windowsHide: true})
  const prefix = "profile/plugins/cozycode/"
  const files = git("ls-tree","-rz","--name-only",revision,"--",prefix)
    .toString("utf8").split("\0").filter(Boolean).sort()
  assert(files.length > 0, "Benchmark profile missing. Use a clone with history.")
  const hash = createHash("sha256")
  for (const file of files) {
    assert(file.startsWith(prefix))
    const digest = createHash("sha256").update(git("cat-file","blob",revision+":"+file)).digest("hex")
    hash.update(digest + "  " + file.slice(prefix.length) + "\n")
  }
  return hash.digest("hex")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = JSON.parse(fs.readFileSync(new URL("results.json", import.meta.url), "utf8"))
  const { profileHash } = await import("./run.mjs")
  assert.equal(data.profileCommit ? committedProfileHash(data.profileCommit) : profileHash(), data.profileSHA256, "The measured plugin fingerprint changed")
  for (const [file, source] of [["RESULTS.md", report(data)], ["../assets/token-summary.svg", chart(data)]]) {
    const url = new URL(file, import.meta.url)
    if (process.argv.includes("--check")) assert.equal(fs.readFileSync(url, "utf8").replaceAll("\r\n", "\n"), source)
    else fs.writeFileSync(url, source)
  }
}
