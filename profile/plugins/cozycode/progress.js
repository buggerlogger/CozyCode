// Summaries are local facts about completed tool calls. Never echo arguments,
// full paths, search patterns, command output or the model's private reasoning.
const quiet = /\b(?:no (?:progress|updates|commentary|chatter|narration)|(?:skip|without) (?:the )?(?:progress|updates|commentary)|(?:return|output|reply with|respond with|print|give me) only\b|only (?:return|output|reply|print|respond|give me|(?:the )?(?:final )?(?:answer|result|json|csv|xml|code))\b|(?:json|csv|xml|answer|result|final|code) only\b|just (?:the )?(?:answer|result|json|code)\b|(?:stay|work) silent(?:ly)?\b)|(?:بدون|من غير)\s+(?:شرح|تحديثات|تعليق)|(?:الإجابة|الاجابة|النتيجة|الرد) (?:فقط|بس)/i

export function progressFor(prompt, mode = process.env.COZYCODE_PROGRESS) {
  if (/^(off|0|false)$/i.test(mode ?? "") || quiet.test(prompt)) return
  return {
    arabic: /[\u0600-\u06ff]/.test(prompt),
    pending: new Map(),
    names: new Set(),
    sent: 0,
    last: 0,
    phase: "",
    edited: false,
  }
}

const groups = new Map([
  ["read", "read"], ["glob", "search"], ["grep", "search"],
  ["edit", "change"], ["write", "change"], ["patch", "change"],
  ["shell", "command"], ["execute", "script"],
])

export function completed(progress, event) {
  if (!progress || event.agent !== "build" || event.codemode || progress.sent >= 8) return
  const group = groups.get(event.tool)
  if (!group || !["completed", "error"].includes(event.status)) return
  const code = event.result?.output?.exitCode
  if (group === "command" && event.status === "completed" && !Number.isInteger(code)) return
  const failed = event.status === "error" || (group === "command" && code !== 0)
  if (!failed && group === "read" && progress.names.size < 2 && typeof event.input?.path === "string") {
    const name = event.input.path.split(/[\\/]/).at(-1)
    if (/^[\w-][\w.-]{0,39}\.(?:[cm]?[jt]sx?|css|html|md|txt|rs|go|java|py|rb|toml|ya?ml|jsonc?|vue|svelte|cpp|c|h|cs)$/i.test(name) &&
        !/secret|password|private|token|credential|auth|key|\.env|[a-z\d]{20}/i.test(name)) progress.names.add(name)
  }
  const key = failed ? "error" : group
  progress.pending.set(key, 1 + (progress.pending.get(key) ?? 0))
}

function label(group, n, arabic, edited, names) {
  if (group === "read" && names.size === n) {
    const files = [...names].join(arabic ? " و" : " and ")
    if (arabic) return "قرأت " + files + (edited ? " بعد التعديل" : "")
    return "Read " + files + (edited ? " after the edit" : "")
  }
  if (arabic) {
    switch (group) {
      case "read": return (edited ? "قراءات بعد التعديل" : "قراءات مكتملة") + " (" + n + ")"
      case "search": return "عمليات بحث مكتملة (" + n + ")"
      case "change": return "عمليات تعديل مكتملة (" + n + ")"
      case "command": return "أوامر انتهت بنجاح (" + n + ")"
      case "script": return "عمليات تنفيذ مكتملة (" + n + ")"
      case "error": return "محاولات لم تنجح (" + n + ")"
    }
  }
  switch (group) {
    case "read":
      return (n === 1 ? "Finished reading" : "Completed " + n + " reads") + (edited ? " after the edit" : "")
    case "search": return n === 1 ? "Finished a search" : "Finished " + n + " searches"
    case "change": return n === 1 ? "Applied an edit" : "Applied " + n + " editing operations"
    case "command": return n === 1 ? "One command succeeded" : n + " commands succeeded"
    case "script": return n === 1 ? "Finished an in-memory task" : "Finished " + n + " in-memory tasks"
    case "error": return n === 1 ? "One tool call failed" : n + " tool calls failed"
  }
}

export function announce(progress, event, now = Date.now()) {
  if (!progress || !progress.pending.size || event.first) return
  const groups = progress.pending
  const phase = [...groups.keys()].sort().join(",")
  const edited = progress.edited
  if (groups.has("change")) progress.edited = true
  const names = progress.names
  progress.names = new Set()
  progress.pending = new Map()
  // One update per batch. Collapse consecutive batches of the same kind for 30s.
  if (now - progress.last < 30_000 && (phase === progress.phase || progress.sent >= 4)) return
  progress.last = now
  progress.phase = phase
  progress.sent++
  const parts = Array.from(groups, ([key, n]) => label(key, n, progress.arabic, edited, names))
  event.messages.push({
    text: "",
    description: "CozyCode · " + parts.join(" · ") + ".",
    metadata: { source: "cozycode", notice: "progress" },
  })
}

// Stock OpenCode also loads this profile. Strip only our empty display messages
// when the host constructs a request, including retries and history replay.
export function hideNotices(request) {
  const visible = request.messages.filter(m => {
    if (m.role !== "user" || m.metadata?.source !== "cozycode" || m.metadata.notice !== "progress") return true
    return m.content !== "" && !(Array.isArray(m.content) && m.content.every(p => p.type === "text" && p.text === ""))
  })
  if (visible.length !== request.messages.length) request.messages = visible
}
