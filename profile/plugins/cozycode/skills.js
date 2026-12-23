import { open } from "node:fs/promises"
import { basename, dirname, isAbsolute } from "node:path"
import { createHash } from "node:crypto"

export const modes = ["auto", "full", "name", "manual", "off"]
export const labels = ["Default", "Full description", "Name only", "Manual only", "Disabled"]
export const estimatedTokens = text => Math.ceil(Buffer.byteLength(text || "", "utf8") / 4)

export function skillRows(list, settings) {
  return list
    .map(skill => {
      const { id, description, name } = skill
      const current = settings.get(id) || "auto"
      const mode = skill.autoinvoke === false && ["full", "name"].includes(current) ? "manual" : current
      const tokens = estimatedTokens([id, name, description].join("\n"))
      return { skill, id, name, mode, tokens, locked: skill.autoinvoke === false }
    })
    .sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id))
}

export function manager(ctx) {
  const workspace = createHash("sha256")
    .update(ctx.location?.directory || "")
    .digest("hex")
  const key = "skills-" + workspace
  let rows = new Map(),
    settings = new Map(),
    registration
  const update = editor => {
    const next = skillRows(editor.list(), settings)
    rows = new Map(next.map(item => [item.id, item]))
    for (const { id, mode } of next) {
      if (mode === "off") editor.remove(id)
      if (mode === "manual")
        editor.update(id, item => {
          item.autoinvoke = false
        })
      if (mode === "name")
        editor.update(id, item => {
          // Keep the ID discoverable but omit costly descriptions. The
          // autoinvoke flag exempts this explicit choice from auto-routing.
          item.autoinvoke = true
          item.name = id
          item.description = ""
        })
      if (mode === "full")
        editor.update(id, item => {
          item.autoinvoke = true
        })
    }
  }
  async function init() {
    registration ??= (async () => {
      const entries = await ctx.storage?.get(key)
      if (Array.isArray(entries))
        settings = new Map(
          entries.filter(pair => Array.isArray(pair) && typeof pair[0] === "string" && modes.includes(pair[1])),
        )
      await ctx.skill.transform(update)
    })()
    await registration
  }
  return {
    init,
    rows: () => [...rows.values()],
    get: id => rows.get(id),
    async set(id, mode) {
      const row = rows.get(id)
      if (!row || !modes.includes(mode)) throw new Error("Choose an existing skill and visibility setting.")
      if (row.locked && (mode === "full" || mode === "name"))
        throw new Error("This skill disables automatic invocation.")
      const previous = settings
      const next = new Map(settings)
      if (mode === "auto") next.delete(id)
      else next.set(id, mode)
      await ctx.storage.set(key, [...next])
      settings = next
      try {
        await ctx.skill.reload()
      } catch (error) {
        settings = previous
        await ctx.storage.set(key, [...previous])
        await ctx.skill.reload()
        throw error
      }
    },
    allowed(id, manual = false) {
      const row = rows.get(id)
      if (row?.mode === "off" || (!manual && (row?.mode === "manual" || row?.locked)))
        throw new Error("Skill unavailable in this mode.")
      return row
    },
  }
}

// Parse only the two routing fields, only in local Markdown frontmatter.
// A claim in a skill body or an MCP response cannot select an agent.
export function forkAgent(source) {
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?$/m.exec(source)
  if (!front || front.index !== 0) return
  const field = key =>
    new RegExp("^" + key + ":[ \\t]*[\"']?([\\w.-]+)[\"']?[ \\t]*(?:#.*)?\\r?$", "m").exec(front[1])?.[1]
  if (field("context") !== "fork") return
  const agent = field("agent") || "general"
  if (/^general-purpose$/i.test(agent)) return "general"
  if (/^(general|explore)$/i.test(agent)) return agent.toLowerCase()
  return agent
}

export async function routedAgent(row) {
  const file = row?.skill?.path
  if (!file || !isAbsolute(file) || !/\.md$/i.test(basename(file))) return
  // Only inspect an already registered file. Read the header, never the
  // rest of an unrelated file if a stale registration was repointed.
  const handle = await open(file, "r").catch(() => {
    throw new Error("Skill file unavailable. Reload the skill registry and retry.")
  })
  try {
    // Read only through the frontmatter. A large description may span
    // several blocks, and the routing fields are legal at either end.
    const buf = Buffer.alloc(16384)
    const decoder = new TextDecoder()
    const limit = (1 << 20) + Buffer.byteLength(row.skill.description ?? "")
    let header = "",
      offset = 0
    while (offset < limit) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset)
      if (!bytesRead) return forkAgent(header + decoder.decode())
      const start = Math.max(0, header.lastIndexOf("\n"))
      header += decoder.decode(buf.subarray(0, bytesRead), { stream: true })
      offset += bytesRead
      if (header.includes("\n") && !/^\uFEFF?---[ \t]*\r?\n/.test(header)) return
      if (/\n---[ \t]*\r?\n/.test(header.slice(start))) return forkAgent(header)
    }
    throw new Error("Skill header is too long to determine its execution context safely.")
  } finally {
    await handle.close()
  }
}

export function assistantText(messages) {
  return (
    messages
      .findLast(m => m.type === "assistant" && m.content?.some(p => p.type === "text" && p.text?.trim()))
      ?.content.filter(p => p.type === "text")
      .map(p => p.text)
      .join("\n")
      .trim() ?? ""
  )
}

export async function runFork(ctx, parentID, row, agent, args, prepared, signal) {
  const parent = await ctx.session.get({ sessionID: parentID })
  if (parent.parentID || (parent.agent && parent.agent !== "build"))
    throw new Error("Isolated skills require a top-level Build session.")
  const found = await ctx.agent.get({ agentID: agent })
  const target = found?.data ?? found
  if (!target?.id || target.mode === "primary") throw new Error("The selected skill agent is unavailable.")
  const source = { sessionID: parentID, agent: "build" }
  if (!prepared) await ctx.permission.assert({ ...source, action: "skill", resources: [row.id] })
  await ctx.permission.assert({ ...source, action: "subagent", resources: [agent] })
  if (signal?.aborted) throw new Error("Isolated skill cancelled.")
  const body = prepared || row.skill.content
  if (!body?.trim()) throw new Error("Empty skill instructions.")
  const child = await ctx.session.create({
    parentID,
    agent,
    model: target.model ?? parent.model,
    title: "Skill · " + row.id,
    metadata: { cozySkill: row.id },
    permissions: [
      ...(parent.permissions ?? []).filter(rule => rule.effect !== "allow"),
      { action: "subagent", resource: "*", effect: "deny" },
    ],
  })
  const sessionID = child.id
  const cancel = () => {
    void ctx.session.interrupt({ sessionID }).catch(() => {})
  }
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    if (signal?.aborted) throw new Error("Isolated skill cancelled.")
    const text = [
      "Run this skill in isolation. Return a concise summary of findings, changes, tests and limitations.",
      "Skill directory: " + dirname(row.skill.path),
      body,
      args ? "User arguments:\n" + args : "",
    ].join("\n\n")
    await ctx.session.prompt({ sessionID, text })
    await ctx.session.wait({ sessionID })
    const history = await ctx.session.context({ sessionID })
    const latest = history.findLast(m => m.type === "assistant")
    if (signal?.aborted || latest?.error || !latest || latest.content?.some(p => p.type === "tool")) {
      throw new Error("The isolated skill did not finish successfully.")
    }
    const summary = assistantText([latest])
    if (!summary) throw new Error("The isolated skill returned no text.")
    return { sessionID }
  } finally {
    signal?.removeEventListener("abort", cancel)
  }
}
