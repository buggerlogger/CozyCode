import { createServer } from "node:http"
import { once } from "node:events"
import { randomUUID } from "node:crypto"
import { basename, sep } from "node:path"

function usageOf(value) {
  const { prompt_tokens: input, completion_tokens: output, total_tokens: total } = value
  const cached = value.prompt_tokens_details?.cached_tokens ?? value.prompt_cache_hit_tokens ?? null
  const reasoning = value.completion_tokens_details?.reasoning_tokens ?? null
  if (![input, output, total].every(n => Number.isSafeInteger(n) && n >= 0) ||
      input === 0 || input + output !== total ||
      (cached !== null && (!Number.isSafeInteger(cached) || cached < 0 || cached > input)) ||
      (reasoning !== null && (!Number.isSafeInteger(reasoning) || reasoning < 0 || reasoning > output))) {
    throw Error("Inconsistent provider usage")
  }
  return { input, output, total, cached, reasoning }
}

// Do not send local usernames, random temp paths, or the loopback credential.
// Only normalize the temporary home. All binaries see identical synthetic data.
function normalize(body, home, localKey, remoteKey) {
  const payload = JSON.stringify(body, (_, value) => {
    if (typeof value !== "string") return value
    return value.replaceAll(home, "C:\\cozy-bench")
      .replaceAll(home.replaceAll("\\", "/"), "C:/cozy-bench")
      .replaceAll(home.replaceAll("\\", "\\\\"), "C:\\\\cozy-bench")
  })
  const lower = payload.toLowerCase().replaceAll("\\", "/").replace(/\/+/g, "/")
  const privateNames = [localKey, remoteKey, basename(home), process.env.USERPROFILE, process.env.HOME]
  if (privateNames.some(name => name && name.length >= 4 && lower.includes(name.toLowerCase().split(sep).join("/"))) ||
      lower.includes("/users/") || lower.includes("/home/")) throw Error("A local identifier survived normalization")
  return payload
}

// The real credential lives in this parent process. The CLI receives a single-use
// local endpoint and a random loopback key, never the provider secret or URL.
export async function relay({ home, baseURL, apiKey, model, allowed, maxSteps, budget, scripted }) {
  const url = scripted ? null : new URL(baseURL.replace(/\/+$/, "") + "/chat/completions")
  if (url && (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)) {
    throw Error("Use an HTTPS API base URL without embedded credentials, query or fragment")
  }

  const localKey = randomUUID()
  const calls = []
  let failure
  let running = false
  const controller = new AbortController()
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions" ||
        req.headers.authorization !== "Bearer " + localKey) {
      res.writeHead(403).end()
      return
    }
    if (running || failure || calls.length >= maxSteps || budget.left <= 0) {
      failure ??= "Request limit reached, concurrent request or exhausted budget"
      res.writeHead(400).end()
      return
    }
    running = true
    const started = Date.now()
    try {
      req.setEncoding("utf8")
      let source = ""
      for await (const part of req) {
        source += part
        if (source.length > 150_000) throw Error("Exceeded fixture size limit")
      }
      const body = JSON.parse(source)
      const tools = body.tools?.map(t => t.function?.name).sort()
      if (!body.stream || body.model !== model || !Array.isArray(body.messages) ||
          JSON.stringify(tools) !== JSON.stringify(allowed)) throw Error("Unexpected model, tools or request type")
      if (body.messages.some(m => m.role === "user" && !m.content) ||
          body.messages.filter(m => m.role === "user").length !== 1 ||
          source.includes("CozyCode · ")) throw Error("Progress leaked into a provider request")
      if (scripted) {
        const bytes = Buffer.byteLength(normalize(body, home, localKey, apiKey))
        scripted(body, calls.length, res)
        calls.push({ bytes })
        return
      }

      // Both sides use the same generation parameters. Set the field expected
      // by the OpenAI-compatible endpoint and request authoritative token usage.
      delete body.max_completion_tokens
      body.max_tokens = 1024
      body.temperature = 0
      body.reasoning_effort = "low"
      body.stream_options = { include_usage: true }
      const payload = normalize(body, home, localKey, apiKey)
      const upstream = await fetch(url, {
        method: "POST", redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
        body: payload,
      })
      if (!upstream.ok || !upstream.headers.get("content-type")?.includes("text/event-stream")) {
        await upstream.body?.cancel()
        throw Error("Provider returned HTTP " + upstream.status + " or a non-streaming body")
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" })
      let pending = ""
      let usage
      const decoder = new TextDecoder()
      let ended = false
      for await (const chunk of upstream.body) {
        const piece = decoder.decode(chunk, { stream: true })
        pending += piece
        const lines = pending.split(/\r?\n/)
        pending = lines.pop()
        for (const line of lines) {
          if (!line.startsWith("data:")) continue
          const data = line.slice(5).trim()
          if (!data) continue
          if (data === "[DONE]") { ended = true; continue }
          const packet = JSON.parse(data)
          if (packet.error) throw Error("Provider reported a stream error")
          if (packet.usage?.total_tokens) usage = usageOf(packet.usage)
        }
        res.write(piece)
      }
      if (!usage || !ended) throw Error("Missing provider token totals or incomplete response")
      budget.left -= usage.total
      calls.push({ ...usage, bytes: Buffer.byteLength(payload), ms: Date.now() - started })
      running = false
      res.end()
    } catch (error) {
      const safe = /^(Unexpected model|Progress leaked|Exceeded fixture|Provider returned HTTP|Provider reported|Inconsistent provider|Missing provider|A local identifier)/
      failure = safe.test(error.message) ? error.message : "Benchmark relay error"
      if (!res.headersSent) res.writeHead(400)
      res.end()
    } finally {
      running = false
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    settings: { baseURL: "http://127.0.0.1:" + server.address().port + "/v1", apiKey: localKey },
    calls,
    check() {
      if (failure) throw Error(failure)
      if (!calls.length) throw Error("No model requests were observed")
    },
    stop() {
      controller.abort()
      server.close()
      server.closeAllConnections()
    },
  }
}
