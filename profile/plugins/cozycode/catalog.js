import { homedir } from "node:os"
import { isAbsolute, join, relative, sep } from "node:path"

// Look at compatibility skills in the user's own folders. Project skills, OpenCode skills,
// and explicit choices about automatic invocation keep the host's default presentation.
const roots = [".agents", ".claude"].map(name => join(homedir(), name, "skills"))
const prefix = "Skills provide specialized instructions and workflows for specific tasks."
const open = "<available_skills>\n"
const close = "\n</available_skills>"
const entry = "  <skill>\n    <id>"
const descriptionBudget = 24_000
const detailedBudget = 4_000

function personal(file) {
  if (typeof file !== "string" || !isAbsolute(file)) return false
  return roots.some(root => {
    const rest = relative(root, file)
    return rest && rest !== ".." && !rest.startsWith(".." + sep) && !isAbsolute(rest)
  })
}

export function eligible(editor) {
  const rows = new Map()
  for (const { id, name, autoinvoke, description, path } of editor.list()) {
    if (autoinvoke !== undefined || !description || !personal(path)) continue
    if (!/^[\w.:-]+$/.test(id)) continue
    const line = id + "</id>\n    <name>" + name + "</name>\n    <description>" +
      description + "</description>\n  </skill>"
    rows.set(id, { id, name, description, line })
  }
  return rows
}

const ignore = new Set("about after all also and are before change check could file files find first for from help how into make notes only please read result show task that the then this use using verify want what when where which with would your".split(" "))

// Rank a few full entries by the first request. A stable prefix keeps follow-up cache hits.
function terms(messages) {
  const first = messages.find(m => m.role === "user")
  const text = first?.content?.find?.(part => part.type === "text")?.text ?? ""
  return new Set((text.slice(0, 2048).toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(t => !ignore.has(t)))
}

// OpenCode can keep the original catalog for prompt caching and send revocations
// as separate system updates. An update can only subtract from the initial set.
// A replacement is authoritative on its own, so retire the entire old index.
function retired(messages) {
  const ids = new Set()
  for (const message of messages) {
    if (message.role !== "system" || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part.type !== "text") continue
      if (part.text.includes("Skill guidance is no longer available.") ||
          part.text.includes("This list supersedes the previous available skills list.")) return null
      const removed = /^The following skill IDs are no longer available and must not be used: (.+)\.$/gm
      for (const match of part.text.matchAll(removed)) {
        for (const id of match[1].split(", ")) ids.add(id)
      }
    }
  }
  return ids
}

function shorten(source, rows, messages, offer) {
  const start = source.indexOf(open, source.indexOf(prefix))
  const end = source.indexOf(close, start)
  if (start < 0 || end < 0 || !source.startsWith(entry, start + open.length)) return source
  const lines = source.slice(start + open.length + entry.length, end).split("\n" + entry)
  const personal = []
  let size = 0
  for (const line of lines) {
    const id = line.slice(0, line.indexOf("</id>"))
    const item = rows.get(id)
    if (item?.line !== line) continue
    personal.push(item.id)
    size += item.description.length
  }
  if (size <= descriptionBudget) return source

  const removed = retired(messages)
  const visible = removed ? personal.filter(id => !removed.has(id)) : []
  const wanted = terms(messages)
  const scores = visible.map(id => ({
    id, score: id.toLowerCase().split(/[.:-]/).filter(t => wanted.has(t)).length,
  })).filter(item => item.score > 0).sort((a, b) => b.score - a.score)
  let remaining = detailedBudget
  const brief = new Set(visible)
  for (const { id } of scores) {
    const cost = rows.get(id).line.length + entry.length
    if (cost > remaining) continue
    remaining -= cost
    brief.delete(id)
  }

  // Rebuild solely from rows already released by the host's permission filter. A full
  // match is required, so a denied, stale, or manually hidden skill cannot be added.
  const body = lines.filter(line => {
    const id = line.slice(0, line.indexOf("</id>"))
    return rows.get(id)?.line !== line || (removed && !removed.has(id) && !brief.has(id))
  }).map(line => entry + line)
  if (offer && needsSearch(brief)) {
    offer(visible)
    const related = scores.filter(item => brief.has(item.id)).slice(0, 8).map(item => item.id)
    body.push(brief.size + " more personal skills are indexed. Use " + searchName +
      " for specialized tasks when the ID is unknown. Use skill to load a known ID." +
      (related.length ? "\nRelated IDs include " + related.join(", ") + "." : ""))
  } else if (brief.size) {
    body.push("Additional personal skill IDs. Load a matching ID with the skill tool only when relevant:\n" + [...brief].join(", "))
  }
  return source.slice(0, start + open.length) + body.join("\n") + source.slice(end)
}

export function compact(request, rows, offer) {
  if (!rows.size) return
  request.system = request.system.map(part => {
    if (typeof part.text !== "string" || !part.text.includes(prefix)) return part
    const sources = part.metadata?.experimental?.instructions
    const source = Array.isArray(sources)
      ? sources.find(item => item.key === "core/skill-guidance")?.text
      : part.text
    if (!source?.includes(prefix) || !part.text.includes(source)) return part
    const reduced = shorten(source, rows, request.messages, offer)
    return reduced === source ? part : { ...part, text: part.text.replace(source, () => reduced) }
  })
}

// Optional direct tool for large personal indexes. Only identifiers selected
// from the permission-filtered system message can enter this lookup.
const searchName = "cozycode_skill_search"
const description = "Find visible personal skill IDs by keyword for specialized work. Use skill with an exact ID to load instructions. Skip this for routine work."
const indexLimit = 8192

export function needsSearch(entries) {
  let length = -2
  for (const id of entries.keys()) {
    length += id.length + 2
    if (length > indexLimit) return true
  }
  return false
}

function find(ids, rows, query, page) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return { content: "Enter a keyword or * to list IDs." }
  const pageSize = terms.length === 1 && terms[0] === "*" ? 100 : 12
  const matches = []
  for (const id of ids) {
    const key = id.toLowerCase()
    const record = rows.get(id)
    if (!record) continue
    const notes = (record.name + " " + record.description).toLowerCase()
    if (!terms.every(term => term === "*" || key.includes(term) || notes.includes(term))) continue
    const score = terms.reduce((n, term) => n + (key === term ? 4 : key.includes(term) ? 1 : 0), 0)
    matches.push({ id, score })
  }
  matches.sort((a, b) => b.score - a.score)
  const start = (page - 1) * pageSize
  if (start >= matches.length) return { content: matches.length ? "No results on this page." : "No matching personal skill IDs." }
  const results = matches.slice(start, start + pageSize).map(item => item.id)
  const more = start + pageSize < matches.length ? "\nMore on page " + (page + 1) + "." : ""
  return { ids: results, content: results.join("\n") + more }
}

export async function registerSearch(ctx, turns, currentRows) {
  if (typeof ctx.tool.transform !== "function" || typeof ctx.permission?.assert !== "function") return
  await ctx.tool.transform(editor => {
    if (editor.get(searchName)) return
    editor.add({
      name: searchName,
      description,
      options: { codemode: false },
      input: {
        type: "object", additionalProperties: false, required: ["query"],
        properties: {
          query: { type: "string", minLength: 1, maxLength: 128, description: "Keywords or * to list IDs." },
          page: { type: "integer", minimum: 1, maximum: 10000 },
        },
      },
      async execute(input, call) {
        const { agent, sessionID, messageID, id } = call
        const current = turns.get(sessionID)?.catalog
        const empty = { content: "No personal skill index available for this request." }
        if (!current || agent !== "build" || call.automation || call.codemode) return empty
        const source = { sessionID, agent, source: { type: "tool", messageID, id } }
        await ctx.permission.assert({ action: searchName, resources: ["catalog"], ...source })
        if (current !== turns.get(sessionID)?.catalog || current.rows !== currentRows()) return empty
        const page = find(current.ids, current.rows, input.query, input.page ?? 1)
        // Check the current policy again right before returning IDs. Loading
        // instructions still takes a separate call to the ordinary skill tool.
        if (page.ids) await ctx.permission.assert({ action: "skill", resources: page.ids, ...source })
        if (current !== turns.get(sessionID)?.catalog || current.rows !== currentRows()) return empty
        return { content: page.content }
      },
    })
  })
}

export function route(request, rows, state) {
  if (state) state.catalog = undefined
  const owned = request.tools?.[searchName]?.description === description
  const offer = owned && state && request.agent === "build" && request.tools.skill
  compact(request, rows, offer ? ids => { state.catalog = { ids, rows } } : undefined)
  if (owned && !state?.catalog) delete request.tools[searchName]
}
