import { exitCode, recoveryKind } from "./recovery.js"

// Summaries are local facts about completed tool calls. Never echo arguments,
// full paths, search patterns, command output or the model's private reasoning.
const quiet =
  /\b(?:no (?:progress|updates|commentary|chatter|narration)|(?:skip|without) (?:the )?(?:progress|updates|commentary)|(?:return|output|reply with|respond with|print|give me) only\b|only (?:return|output|reply|print|respond|give me|(?:the )?(?:final )?(?:answer|result|json|csv|xml|code))\b|(?:json|csv|xml|answer|result|final|code) only\b|just (?:the )?(?:answer|result|json|code)\b|(?:stay|work) silent(?:ly)?\b)|(?:بدون|من غير)\s+(?:شرح|تحديثات|تعليق)|(?:الإجابة|الاجابة|النتيجة|الرد) (?:فقط|بس)/i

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
  ["read", "read"],
  ["glob", "search"],
  ["grep", "search"],
  ["edit", "change"],
  ["write", "change"],
  ["patch", "change"],
  ["shell", "command"],
  ["execute", "script"],
])

// Subscribe only to the end of public text parts. Keep the message ID, never the
// text. Missing subscriptions on older hosts must not break the rest of the profile.
export function listenForText(ctx, turns) {
  if (!ctx.event?.subscribe) return
  const stop = new AbortController()
  const listen = async () => {
    const events = ctx.event.subscribe({ types: ["session.text.ended"], signal: stop.signal })
    for await (const { data } of events) {
      const progress = turns.get(data.sessionID)?.progress
      if (progress && data.text?.trim()) progress.speaker = data.assistantMessageID
    }
  }
  const task = listen().catch(() => {})
  return () => {
    stop.abort()
    return task
  }
}

export function tellUser(progress) {
  if (progress.reportFinding) {
    progress.reportFinding = false
    return "If more work is needed, start your next tool-calling reply with one sentence about what you found in the files and what you will do next. Stay factual and respect the requested format."
  }
  if (progress.reminder) {
    progress.reminder = false
    return "If more work is needed, put one short update in your next reply before its tools. Say what you learned or what failed and what you will check next. Respect the user's format."
  }
  return "For multi-step work, start with a short public update before tools. At a finding, failure or change of direction, state the evidence and next action in the same reply as the next calls. Skip routine narration. Respect the requested format."
}

function testCommand(event) {
  const cmd = event.tool === "shell" && event.input?.command
  return (
    typeof cmd === "string" &&
    /^\s*(?:(?:npm|bun|cargo|go|pnpm|yarn|dotnet)\s+(?:run\s+)?test\b|(?:pytest|vitest|jest)\b|node\s+--test\b)[^|;&\r\n]*$/.test(
      cmd,
    )
  )
}

const starting = {
  waiting: ["The model is still preparing its first response.", "النموذج لسه بيجهز أول رد."],
  read: ["I’m reading the requested files.", "بقرأ الملفات المطلوبة."],
  search: ["I’m looking for the relevant files and matches.", "بدوّر على الملفات والنتائج المطلوبة."],
  change: ["I’m starting the edit.", "ببدأ التعديل."],
  command: ["I’m running the first command.", "ببدأ أول أمر."],
  script: ["I’m starting the in-memory task.", "ببدأ المهمة في الذاكرة."],
}

// This separate field never enters the provider payload. The bundled runner
// picks at most one line, and only before the model supplies any public text.
export function beginning(progress, request) {
  if (!progress || progress.started || request.agent !== "build") return
  progress.started = true
  const lang = progress.arabic ? 1 : 0
  request.cozyProgress = { waiting: starting.waiting[lang] }
  for (const [tool, group] of groups) {
    if (request.tools[tool]) request.cozyProgress[tool] = starting[group][lang]
  }
}

const outcomes = {
  spelling: [
    "The lookup lost part of the name. Your request has the full path.",
    "ناقص جزء من الاسم. المسار الكامل موجود في طلبك.",
  ],
  repeat: ["I skipped another lookup of the same missing path.", "تخطيت محاولة مكررة لنفس المسار المفقود."],
  resolved: ["I opened the exact path from your request.", "فتحت المسار الكامل الموجود في طلبك."],
  missing: [
    "The path was missing. The parent folder can confirm the spelling.",
    "المسار مش موجود. الخطوة الجاية مراجعة الاسم في المجلد الأساسي.",
  ],
  denied: ["Access was denied. I’ll respect that choice.", "الوصول مرفوض. هاحترم قرارك."],
  timeout: ["The operation timed out. It may still be running.", "انتهت مهلة العملية. ممكن تظل شغالة."],
  conflict: [
    "The edit failed to match. The current lines need another look.",
    "التعديل ما طابقش الملف. السطور الحالية محتاجة مراجعة.",
  ],
  quoting: ["Parsing failed. The command’s quoting needs a check.", "قراءة الأمر فشلت. علامات الاقتباس محتاجة مراجعة."],
  executable: ["The command failed because the executable was unavailable.", "الأمر فشل لأن البرنامج مش متاح."],
  tests: ["The check failed. The first error is a good place to start.", "الاختبار فشل. أول خطأ هو نقطة البداية."],
}

// Only compare a small replacement against a later, permitted read of the same
// file. Never display the replacement, the old text, or the file contents.
function evidence(progress, event, group) {
  const { path, newString, oldString } = event.input ?? {}
  if (group === "change" || group === "command" || group === "script") {
    progress.check = undefined
    if (
      event.tool === "edit" &&
      typeof path === "string" &&
      typeof newString === "string" &&
      newString.length >= 3 &&
      newString.length <= 512 &&
      newString.trim() &&
      !oldString?.includes?.(newString)
    ) {
      progress.check = { path, newString }
    }
  }
  const output = event.result?.output
  if (group === "read" && typeof path === "string" && progress.check?.path === path) {
    if (typeof output?.content === "string" && output.content.includes(progress.check.newString))
      progress.confirmed = true
    progress.check = undefined
  }
  if (event.tool === "read" && output?.type === "directory" && Array.isArray(output.entries)) {
    const n = output.entries.length
    progress.result = progress.arabic
      ? "عدد العناصر المعروضة في المجلد " + n + "."
      : "The folder listing returned " + n + (n === 1 ? " entry." : " entries.")
  }
  if (group === "search" && Array.isArray(output)) {
    const n = output.length
    const partial = !!event.result.metadata?.truncated
    progress.result = progress.arabic
      ? "عدد نتائج البحث المعروضة " + n + "."
      : !n && !partial
        ? "The search found no matches."
        : "The search returned " + n + (n === 1 ? " match" : " matches") + (partial ? " so far." : ".")
  }
}

export function completed(progress, event, kind = recoveryKind(event)) {
  if (!progress || event.agent !== "build" || event.codemode) return
  const group = groups.get(event.tool)
  if (!group || !["completed", "error"].includes(event.status)) return
  progress.batch = event.messageID
  const code = exitCode(event)
  if (group === "command" && event.status === "completed" && !Number.isInteger(code)) return
  const failed = !!kind || event.status === "error" || (group === "command" && code !== 0)
  if (group === "command" && Number.isInteger(code)) progress.commands = (progress.commands ?? 0) + 1
  if (outcomes[kind] && !progress.problem) progress.problem = kind
  if (!failed) evidence(progress, event, group)
  if (testCommand(event) && !failed) progress.tested = true
  if (!failed && group === "read" && progress.names.size < 2 && typeof event.input?.path === "string") {
    const name = event.input.path.split(/[\\/]/).at(-1)
    if (
      /^[\w-][\w.-]{0,39}\.(?:[cm]?[jt]sx?|css|html|md|txt|rs|go|java|py|rb|toml|ya?ml|jsonc?|vue|svelte|cpp|c|h|cs)$/i.test(
        name,
      ) &&
      !/secret|password|private|token|credential|auth|key|\.env|[a-z\d]{20}/i.test(name)
    )
      progress.names.add(name)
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
      case "read":
        return (edited ? "قراءات بعد التعديل" : "قراءات مكتملة") + " (" + n + ")"
      case "search":
        return "عمليات بحث مكتملة (" + n + ")"
      case "change":
        return "عمليات تعديل مكتملة (" + n + ")"
      case "command":
        return "أوامر انتهت بنجاح (" + n + ")"
      case "script":
        return "عمليات تنفيذ مكتملة (" + n + ")"
      case "error":
        return "محاولات لم تنجح (" + n + ")"
    }
  }
  switch (group) {
    case "read":
      return (n === 1 ? "Finished reading" : "Completed " + n + " reads") + (edited ? " after the edit" : "")
    case "search":
      return n === 1 ? "Finished a search" : "Finished " + n + " searches"
    case "change":
      return n === 1 ? "Applied an edit" : "Applied " + n + " editing operations"
    case "command":
      return "Ran " + n + " shell command" + (n === 1 ? "" : "s")
    case "script":
      return n === 1 ? "Finished an in-memory task" : "Finished " + n + " in-memory tasks"
    case "error":
      return n === 1 ? "One tool call failed" : n + " tool calls failed"
  }
}

export function announce(progress, event, now = Date.now()) {
  if (!progress || (!progress.pending.size && !progress.problem) || event.first) return
  const groups = progress.pending
  const { problem, edited, names, tested, commands, arabic, confirmed, result } = progress
  const spoke = progress.batch && progress.speaker === progress.batch
  progress.silent = spoke ? 0 : (progress.silent ?? 0) + 1
  const firstEvidence = !progress.inspected && (groups.has("read") || groups.has("search"))
  progress.reportFinding = !problem && !progress.edited && firstEvidence
  if (firstEvidence) progress.inspected = true
  progress.reminder = !progress.reportFinding && (!!problem || progress.silent % 3 === 1)
  const phase = problem || (confirmed ? "confirmed" : tested ? "tests-passed" : [...groups.keys()].sort().join(","))
  if (groups.has("change")) progress.edited = true
  Object.assign(progress, {
    names: new Set(),
    pending: new Map(),
    problem: undefined,
    tested: false,
    commands: 0,
    confirmed: false,
    result: undefined,
  })
  // Collapse routine bursts but keep new failures and recoveries visible. A
  // rolling window lets a long turn keep reporting after its first eight batches.
  if (spoke && !problem && !commands && !tested && !confirmed) return
  if (now - progress.last < 30_000 && phase === progress.phase) return
  progress.window ??= now
  if (now - progress.window >= 300_000) {
    progress.window = now
    progress.sent = 0
  }
  if (!problem && !tested && !confirmed && (progress.sent >= 8 || (now - progress.last < 30_000 && progress.sent >= 4)))
    return
  progress.last = now
  progress.phase = phase
  progress.sent++
  const detail = outcomes[problem]?.[arabic ? 1 : 0]
  let summary
  if (result && !problem && groups.size === 1 && [...groups.values()][0] === 1) {
    summary = result
  } else if (tested && !problem && groups.size === 1 && groups.has("command")) {
    summary = arabic ? "اكتمل أمر الاختبار بنجاح." : "The test command passed."
  } else if (detail) {
    summary = detail
    if (commands)
      summary += arabic
        ? " · عدد الأوامر " + commands
        : " · Ran " + commands + " shell command" + (commands === 1 ? "" : "s")
  } else {
    const parts = Array.from(groups, ([key, n]) => label(key, n, arabic, edited, names))
    summary = parts.join(" · ") + "."
    if (confirmed) summary += arabic ? " النص الجديد موجود." : " The new text is there."
  }
  event.messages.push({
    text: "",
    description: "CozyCode · " + summary,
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
