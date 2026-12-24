import assert from "node:assert/strict"
import path from "node:path"
import { tasks, suites } from "./fixtures.mjs"
import { run } from "./run.mjs"

const [stock, cozy] = process.argv.slice(2)
assert(stock && cozy, "Usage: node bench/scripted.mjs <stock> <cozy>")

function respond(task) {
  return (body, step, res) => {
    const calls = []
    const add = (name, args) => calls.push({ index: calls.length, id: "c" + step + "_" + calls.length, type: "function",
      function: { name, arguments: JSON.stringify(args) } })
    if (task.id === "edit") {
      if (step === 0) {
        add("read", { path: "src/routes.ts" })
        add("read", { path: "docs/endpoints.md" })
      }
      if (step === 1) add("edit", { path: "src/routes.ts", oldString: "/v1/ready", newString: "/health/ready" })
      if (step === 2) add("read", { path: "src/routes.ts" })
    } else if (step === 0) add("read", { path: "config/channels.json" })
    const text = task.id === "edit" ? "Updated to /health/ready." : "CRANE-731 in config/channels.json."
    const delta = calls.length ? { tool_calls: calls } : { content: text }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    for (const [part, reason] of [[{ role: "assistant" }, null], [delta, null], [{}, calls.length ? "tool_calls" : "stop"]]) {
      res.write("data: " + JSON.stringify({ id: "s" + step, object: "chat.completion.chunk", created: 1, model: body.model,
        choices: [{ index: 0, delta: part, finish_reason: reason }] }) + "\n\n")
    }
    res.end("data: [DONE]\n\n")
  }
}

for (const suite of suites) {
  for (const task of tasks) {
    const pair = []
    for (const [variant, binary] of [["stock", stock], ["cozy", cozy]]) {
      const result = await run({ variant, binary: path.resolve(binary), task, suite, model: "deepseek-v4.1-flash-fast",
        budget: { left: 1 }, maxSteps: 6, scripted: respond(task) })
      const bytes = result.calls.reduce((n, c) => n + c.bytes, 0)
      console.log(suite, task.id, variant, result.calls.length, "requests,", bytes, "bytes,", result.noticesBeforeFinal, "progress messages")
      assert(result.pass, "Fixture checks failed " + JSON.stringify(result.checks))
      assert.equal(result.toolErrors, 0)
      assert.equal(result.noticesBeforeFinal, variant === "stock" ? 0 : task.target ? 4 : 2)
      pair.push({ ...result, bytes })
    }
    assert.deepEqual(pair[0].tools, pair[1].tools)
    assert.equal(pair[0].calls.length, pair[1].calls.length)
    assert(pair[1].bytes < pair[0].bytes)
  }
}
