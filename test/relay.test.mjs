import test from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import { relay } from "../bench/relay.mjs"

const home = path.join(process.cwd(), "fake-benchmark-home")
const model = "test-model"
const baseURL = "https://example.invalid/v1"
const apiKey = "dummy-upstream-credential"
const allowed = ["read"]
const usage = {
  prompt_tokens: 110, completion_tokens: 11, total_tokens: 121,
  prompt_tokens_details: { cached_tokens: 90 },
  completion_tokens_details: { reasoning_tokens: 3 },
}

function stream(value, end = true) {
  const bytes = Buffer.from('data: {"choices":[],"label":"café"}\r\n\r\ndata: ' +
    JSON.stringify({ usage: value }) + "\n\n" + (end ? "data: [DONE]\r\n\r\n" : ""))
  const body = new ReadableStream({
    start(controller) {
      // Split UTF-8, field names, numbers and the final delimiter.
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } })
}

async function open(t, mockUpstream, limit = 121) {
  const client = globalThis.fetch
  const request = t.mock.method(globalThis, "fetch", mockUpstream)
  const budget = { left: limit }
  const server = await relay({ home, baseURL, apiKey, model, allowed, maxSteps: 2, budget })
  t.after(() => server.stop())
  const post = async (changes = {}, key = server.settings.apiKey) => {
    const response = await client(server.settings.baseURL + "/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Read " + home }], tools: [{ function: { name: "read" } }],
        model, stream: true, ...changes,
      }),
    })
    await response.text()
    return response.status
  }
  return { server, budget, post, request }
}

test("only the proxy sees the test credential, usage is counted once and the budget stops the next call", async t => {
  const { server, budget, post, request } = await open(t, () => stream(usage))
  assert.notEqual(server.settings.apiKey, apiKey)
  assert.equal(await post({}, "wrong"), 403)
  assert.equal(request.mock.callCount(), 0)
  assert.equal(await post(), 200)
  server.check()
  const [url, opts] = request.mock.calls[0].arguments
  assert.equal(url.href, baseURL + "/chat/completions")
  assert.equal(opts.redirect, "error")
  assert.equal(opts.headers.Authorization, "Bearer " + apiKey)
  const sent = JSON.parse(opts.body)
  assert.equal(sent.messages[0].content, "Read C:\\cozy-bench")
  assert.equal(sent.temperature, 0)
  assert.equal(sent.stream_options.include_usage, true)
  assert.equal(opts.body.includes(server.settings.apiKey), false)
  assert.equal(opts.body.includes(apiKey), false)
  assert.equal(server.calls.length, 1)
  const { ms, bytes, ...counts } = server.calls[0]
  assert(ms >= 0 && bytes === Buffer.byteLength(opts.body))
  assert.deepEqual(counts, { input: 110, output: 11, total: 121, cached: 90, reasoning: 3 })
  assert.equal(budget.left, 0)
  assert.equal(await post(), 400)
  assert.equal(request.mock.callCount(), 1)
})

for (const [name, answer] of [
  ["wrong total", () => stream({ ...usage, total_tokens: 124 })],
  ["impossible cache count", () => stream({ ...usage, prompt_cache_hit_tokens: 333, prompt_tokens_details: null })],
  ["missing usage", () => stream(null)],
  ["incomplete stream", () => stream(usage, false)],
]) {
  test("reject " + name + " without writing a result", async t => {
    const { server, post } = await open(t, answer)
    await post()
    assert.throws(() => server.check(), /Inconsistent provider|Missing provider/)
    assert.equal(server.calls.length, 0)
  })
}

for (const [name, changes] of [
  ["extra tools", { tools: [{ function: { name: "shell" } }] }],
  ["local notice", { messages: [{ role: "user", content: "CozyCode · Read a.ts." }] }],
  ["empty synthetic turn", { messages: [{ role: "user", content: "Check" }, { role: "user", content: "" }] }],
  ["unredacted test key", { messages: [{ role: "user", content: apiKey }] }],
]) {
  test("block " + name + " before an upstream call", async t => {
    const { request, server, post } = await open(t, () => stream(usage))
    assert.equal(await post(changes), 400)
    assert.throws(() => server.check())
    assert.equal(request.mock.callCount(), 0)
  })
}
