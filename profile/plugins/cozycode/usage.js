import { estimatedTokens } from "./skills.js"

export function total(tokens) {
  return (
    (tokens?.input || 0) +
    (tokens?.output || 0) +
    (tokens?.reasoning || 0) +
    (tokens?.cache?.read || 0) +
    (tokens?.cache?.write || 0)
  )
}
const safe = s =>
  String(s)
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .slice(0, 80)
const size = text => estimatedTokens(typeof text === "string" ? text : JSON.stringify(text) || "")
function resultSize(state) {
  let tokens = size(state.input)
  if (state.status === "error") tokens += size(state.error?.message)
  if (Array.isArray(state.content)) {
    for (const p of state.content) if (p.type === "text") tokens += size(p.text)
  } else if (typeof state.content === "string") tokens += size(state.content)
  return tokens
}

export function analyze(session, history, tools = [], servers = [], children = []) {
  const registry = new Map(tools.map(t => [t.id || t.name, t.options || {}]))
  const mcp = new Map(servers.map(s => [s.name.replace(/[^a-zA-Z0-9_-]/g, "_"), s.name]))
  const rows = new Map(),
    seen = new Set()
  let retries = 0,
    duplicate = 0,
    childTokens = 0
  function add(group, name, count, measured = false) {
    const key = group + "/" + safe(name)
    const row = rows.get(key) ?? { group, name: safe(name), tokens: 0, calls: 0, measured }
    row.calls++
    row.tokens += count
    rows.set(key, row)
  }
  function source(name, input) {
    const meta = registry.get(name) ?? registry.get(name.replaceAll(".", "_")) ?? {}
    const owner = meta.cozyOwner
    if (name === "skill") return ["Skill", input?.id || "unknown"]
    const namespace = meta.namespace ?? (name.includes(".") ? name.split(".")[0] : undefined)
    if (namespace && (mcp.has(namespace) || owner === "opencode.tool.mcp"))
      return ["MCP", mcp.get(namespace) || namespace]
    if (owner && !owner.startsWith("opencode.")) return ["Plugin", owner]
    if (name.startsWith("cozycode_")) return ["Plugin", "cozycode"]
    return ["Tool", name]
  }
  let nested = false
  for (const message of history) {
    if (message.type === "skill") add("Skill", message.skill, size(message.text))
    if (message.type === "user") {
      seen.clear()
      for (const skill of message.skills || []) add("Skill", skill.id, size(skill.text))
    }
    if (message.type !== "assistant") continue
    for (const p of message.content || []) {
      if (p.type !== "tool" || !p.state) continue
      const { state, name } = p
      const tokens = resultSize(state)
      const inner =
        name === "execute" && Array.isArray(state.metadata?.toolCalls)
          ? state.metadata.toolCalls.filter(item => typeof item?.tool === "string")
          : []
      if (inner.length) {
        // A Code Mode result is a single piece of text. Never charge it once
        // per nested call or invent per-tool shares for a mixed batch.
        nested = true
        const owners = new Map()
        for (const call of inner) {
          const pair = source(call.tool, call.input)
          owners.set(pair.join(" / "), pair)
        }
        if (owners.size === 1) {
          const [group, label] = owners.values().next().value
          add(group, label, tokens)
        } else add("Mixed", [...owners.keys()].join(", "), tokens)
      } else {
        const [group, label] = source(name, state.input)
        add(group, label, tokens)
      }
      if (
        state.status === "error" ||
        state.metadata?.error === true ||
        (name === "shell" && state.metadata?.exitCode > 0)
      )
        retries++
      if (["read", "grep", "glob"].includes(name)) {
        const key = name + JSON.stringify(state.input)
        if (seen.has(key)) duplicate++
        seen.add(key)
      } else seen.clear()
    }
  }
  for (const child of children) {
    if (child.parentID !== session.id) continue
    const amount = total(child.tokens)
    childTokens += amount
    add("Subagent", child.metadata?.cozySkill || child.agent || "child", amount, true)
  }
  const items = [...rows.values()].sort((a, b) => b.tokens - a.tokens)
  const tips = []
  if (duplicate)
    tips.push(
      duplicate +
        (duplicate === 1 ? " repeated lookup." : " repeated lookups.") +
        " Reuse the earlier result if the inputs are unchanged.",
    )
  if (retries)
    tips.push(
      retries + (retries === 1 ? " failed call." : " failed calls.") + " Check the first error before retrying.",
    )
  if (items.some(r => r.group === "Skill" && r.tokens >= 500))
    tips.push("Review long skill descriptions with /skill-settings and use manual mode for rare skills.")
  if (items.some(r => r.group === "MCP" && r.tokens >= 500))
    tips.push("Ask the MCP server for fewer fields or a smaller page.")
  if (items.some(r => r.group === "Plugin" && r.tokens >= 500))
    tips.push("Review high-volume plugin results and disable unused plugins.")
  if (childTokens > 0) tips.push("Each child has its own model requests. Reserve isolation for substantial tasks.")
  if (turns(history) > 4 || items.some(r => !r.measured && r.tokens >= 2000))
    tips.push("Use /rewind to summarize completed work while keeping recent turns.")
  if (!tips.length) tips.push("No strong waste signal in this active history.")
  return { session: total(session.tokens), cache: session.tokens?.cache?.read || 0, childTokens, nested, items, tips }
}

function turns(history) {
  return history.filter(item => item.type === "user").length
}
const format = n => n.toLocaleString("en-US")
export function report(data) {
  return [
    "Session · " + format(data.session) + " recorded tokens, including " + format(data.cache) + " cache reads",
    "Direct children · " + format(data.childTokens) + " recorded separately",
    "",
    ...data.items
      .slice(0, 18)
      .map(
        item =>
          (item.measured ? "" : "~") +
          format(item.tokens) +
          "  ·  " +
          item.group +
          " / " +
          item.name +
          "  ×" +
          item.calls,
      ),
    ...(data.items.length > 18 ? ["Plus " + (data.items.length - 18) + " smaller entries"] : []),
    "",
    "~ estimates active skill and tool text at four UTF-8 bytes per token. Counts exclude media, hidden instructions and replays. Do not add estimates to recorded totals.",
    "",
    ...(data.nested
      ? ["Code Mode counts each batch once. A single source includes the wrapper. Mixed results stay together.", ""]
      : []),
    ...data.tips.map(t => "• " + t),
  ].join("\n")
}

export async function usageReport(ctx, sessionID) {
  const session = await ctx.session.get({ sessionID })
  const [history, tools, servers] = await Promise.all([
    ctx.session.context({ sessionID }),
    ctx.tool.list(),
    ctx.mcp.list(),
  ])
  const children = []
  let cursor
  do {
    const page = await ctx.session.list({ parentID: sessionID, limit: 100, cursor })
    children.push(...page.data)
    cursor = page.cursor?.next
  } while (cursor && children.length < 1000)
  return (
    report(analyze(session, history, tools, servers.data, children)) +
    (cursor ? "\nChild list capped at 1,000 sessions." : "")
  )
}
