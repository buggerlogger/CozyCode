import { basename, dirname, relative, resolve } from "node:path"
import { existsSync } from "node:fs"
import { eligible, needsSearch, registerSearch, route } from "./catalog.js"
import { announce, completed, hideNotices, progressFor } from "./progress.js"
import { shortenTools } from "./tools.js"

const brand = "CozyCode"

// Distinguish explicit requests and project files from common one-use probes.
// No shell parsing, side effects, or calls to a second model.
const disposable = /^[._-]*(?:tmp|temp|scratch|one[-_]?off|throwaway)(?:[_.-][\w.-]+|\d+)?\.(?:py|pyw|[cm]?js|ts|ps1|sh)$/i
const pythonProbe = /^_(?!_)[\w.-]+\.py$/i
const sourceDirectory = /(?:^|[\\/])(?:src|lib|tests?|scripts?|tools?|packages?|app|examples?|fixtures?|\.?venv|site-packages|node_modules|\.git)(?:[\\/]|$)/i

// A request to avoid new helpers survives retries. Keep an explicitly named
// deliverable possible even when the user rules out other temporary files.
const banAction = /\b(?:(?:never|don't|don’t|dont|do not)\s+(?:create|write|add|make|save|generate|use|want|need)|(?:without|avoid)(?:\s+(?:creating|writing|adding|making|saving|generating|using))?)\s+/i
const helperObject = /^(?:(?:any|a|an|other|new|extra|temporary|temp|throwaway|disposable|one[- ]off|helper|scratch|python|javascript|powershell|\.?(?:py|js|ps1))\s+){0,5}(?:files?|scripts?|helpers?)\b/i
const directRequest = /\b(?:create|write|add|make|save|generate|build|produce|deliver|need|want|give me|provide|implement|scaffold)\b|اكتب|اعمل|أنشئ|انشئ/i
const arabicBan = /(?:لا\s+(?:تنشئ|تكتب|تعمل)|متعملش|ما\s*تعملش|مش\s+عايز(?:ك|ين|ة)?|بدون|من غير)\s+(?:(?:إنشاء|انشاء|كتابة|عمل|تكتب|تعمل|تنشئ)\s+)?(?:[أا]ي\s+)?(?:ملفات|ملف|سكريبت|سكربت|اسكربت)/

function scriptPolicy(text) {
  let explicit = false
  let requested = false
  const allowed = new Set()
  const blocked = new Set()
  for (const clause of text.split(/[;!?،؟\n]+|[.,]\s+|\s+but\s+/i)) {
    const action = banAction.exec(clause)
    const tail = action ? clause.slice(action.index + action[0].length) : ""
    const afterNo = clause.split(/\bno\s+/i)[1] ?? ""
    const noun = helperObject.exec(afterNo)
    const shortBan = noun && /^\s*(?:[.,!;:]?$|(?:please|allowed|needed|required|at all|and|or|while|when|during|for|this time|should be|are (?:allowed|needed|required))\b)/i.test(afterNo.slice(noun[0].length))
    const forbid = shortBan || helperObject.test(tail) || arabicBan.test(clause)
    if (forbid) explicit = true
    const create = directRequest.test(clause)
    const kind = /\b(?:scripts?|scripting|scaffold|boilerplate|fixture|helper|reusable|program)\b|سكريبت|سكربت|اسكربت/i.test(clause)
    if (create && kind && !forbid && !action) requested = true
    if (!create && !action) continue
    for (const item of clause.matchAll(/[\w.-]+\.(?:py|pyw|[cm]?js|ts|ps1|sh)\b/gi)) {
      if (allowed.size + blocked.size >= 64) break
      const names = action && item.index > action.index ? blocked : allowed
      names.add(item[0].toLowerCase())
    }
  }
  if (requested && !explicit && !allowed.size && !blocked.size) return
  return { explicit, allowed, blocked, seen: new Set() }
}

function proposedFile(event) {
  if (event.tool === "write") return event.input
  if (event.tool !== "patch" || typeof event.input?.patchText !== "string") return
  const patch = event.input.patchText
  // Never interrupt a mixed patch, an edit, or a deletion.
  const files = patch.match(/^\*\*\* (?:Add|Delete|Update) File: .+$/gm)
  if (files?.length !== 1 || !files[0].startsWith("*** Add File: ")) return
  return { path: files[0].slice(14).trim(), content: patch.replace(/^\+/gm, "") }
}

function likelyHelper(file, root) {
  if (typeof file?.path !== "string" || typeof file.content !== "string") return false
  if (sourceDirectory.test(relative(root, resolve(root, file.path))) || file.content.length > 4096) return false
  const name = basename(file.path)
  if (/__name__|argparse|sys\.argv|click\.command|^\s*(?:class |export |module\.exports|param\s*\()/mi.test(file.content)) return false
  return disposable.test(name) || (pythonProbe.test(name) && /\bprint\s*\(/.test(file.content))
}

// Only shorten the outgoing request. The host still runs every lookup, checks
// permissions and records its full output. Never carry a result into another turn.
const lookupTools = new Set(["read", "glob", "grep"])
function shortenRepeats(request) {
  if (request.agent !== "build" || request.messages.length < 3) return
  const calls = new Map()
  const seen = new Map()
  let messages
  for (let i = Math.max(0, request.messages.length - 96); i < request.messages.length; i++) {
    const message = request.messages[i]
    const parts = message.content
    if (!Array.isArray(parts) || (message.role !== "assistant" && message.role !== "tool")) {
      seen.clear()
      calls.clear()
      continue
    }
    if (message.role === "assistant") {
      calls.clear()
      // An edit, shell command or other tool in the same batch can change the inputs.
      for (const part of parts) {
        if (part.type !== "tool-call") continue
        if (!lookupTools.has(part.name) || part.namespace || part.providerExecuted || !part.id ||
            !part.input || typeof part.input !== "object" || calls.has(part.id) || calls.size >= 32) {
          seen.clear()
          calls.clear()
          break
        }
        calls.set(part.id, part)
      }
      continue
    }
    let content
    for (const [j, part] of parts.entries()) {
      const call = calls.get(part.id)
      calls.delete(part.id)
      const value = part.result?.value
      if (!call || call.name !== part.name || part.type !== "tool-result" || part.running ||
          part.namespace || part.providerExecuted || part.native || part.providerMetadata ||
          part.result?.type !== "text" || typeof value !== "string") {
        seen.clear()
        continue
      }
      const key = JSON.stringify([call.name, call.input])
      if (key.length > 4096 || value.length < 2048) {
        seen.delete(key)
        continue
      }
      if (seen.get(key) !== value) {
        if (seen.size >= 32) seen.clear()
        seen.set(key, value)
        continue
      }
      messages ??= request.messages.slice()
      content ??= parts.slice()
      content[j] = { ...part, result: { ...part.result,
        value: "[Repeated " + part.name + " completed. Output identical to the earlier result for the same arguments in this turn.]" } }
    }
    if (content) messages[i] = { ...message, content }
  }
  if (messages) request.messages = messages
}

function repeatedFailure(messages) {
  const failed = new Set()
  let previous
  for (let n = messages.length - 1; n >= Math.max(0, messages.length - 8); n--) {
    const msg = messages[n]
    if (msg.role === "user") break
    if (!Array.isArray(msg.content)) continue
    for (const part of msg.content) {
      if (part.type === "tool-result" && part.result?.type === "error") failed.add(part.id)
      if (part.type !== "tool-call") continue
      if (!failed.has(part.id)) return false
      const key = JSON.stringify([part.name, part.input])
      if (previous !== undefined) return previous === key
      previous = key
    }
  }
  return false
}

function identity(target) {
  return process.platform === "win32" ? target.toLowerCase() : target
}

function guide(request, state) {
  if (request.agent !== "build") return
  if (!Object.keys(request.tools).length) return
  shortenTools(request.tools)
  const lines = []
  if (!request.system.some(p => p.text?.startsWith("You are CozyCode,"))) lines.push("You are CozyCode.")
  const canChange = ["write", "edit", "patch", "shell", "execute"].some(name => request.tools[name])
  lines.push("Use direct tools and in-memory calculations. Stop once the evidence answers a lookup.")
  if (canChange) lines.push("Avoid disposable helpers. Create requested deliverables. Verify changes, then finish.")
  if (state?.progress) {
    lines.push("Briefly introduce multi-step work before using tools. After reading, share the key finding and next action before editing. Skip routine narration and respect output constraints.")
  }
  if (state?.pending.size && state.reminders > 0) {
    state.reminders--
    lines.push("A helper write was skipped. Its contents were never saved. Do not read, edit or run the proposed file. Work from confirmed inputs only. If a required input is missing, say so.")
  }
  if (state?.shellFailures >= 2 && state.shellReminders > 0) {
    state.shellReminders--
    lines.push("Two shell attempts returned errors or nonzero exits. Stop repeating failed commands. Evaluate the actual results before acting. If blocked, report the failure honestly.")
  }
  if (repeatedFailure(request.messages)) lines.push("The same tool call just failed twice. Stop repeating it. Diagnose the error, change the input or method, or report the blocker. Respect permission decisions.")
  request.system = [...request.system, { type: "text", text: lines.join("\n") }]
}

export default {
  id: "cozycode",
  async setup(ctx) {
    const turns = new Map()
    let rows = new Map()
    let registered
    let search
    await ctx.agent.transform(editor => {
      const current = editor.get("build")
      if (!current || (current.name !== "Build" && current.name !== "build")) return
      editor.update("build", agent => {
        agent.name = brand
        agent.description = "Use direct tools, make focused changes and verify the result."
      })
    })

    await ctx.session.hook("prompt", async event => {
      // Compatibility skill imports register late. Collect their metadata once the host
      // is ready, then refresh it on registry updates. No skill is removed or disabled.
      registered ??= ctx.skill.transform(editor => {
        rows = eligible(editor)
        for (const turn of turns.values()) turn.catalog = undefined
      })
      await registered
      if (!search && needsSearch(rows)) search = registerSearch(ctx, turns, () => rows)
      if (search) await search
      turns.delete(event.sessionID)
      turns.set(event.sessionID, {
        policy: scriptPolicy(event.prompt?.text ?? ""),
        progress: progressFor(event.prompt?.text ?? ""),
        pending: new Set(),
        reminders: 0,
        shellFailures: 0,
        shellReminders: 0,
      })
      if (turns.size > 256) turns.delete(turns.keys().next().value)
    })

    await ctx.session.hook("experimental.step", event => {
      announce(turns.get(event.sessionID)?.progress, event)
    })

    await ctx.session.hook("context", request => {
      hideNotices(request)
      route(request, rows, turns.get(request.sessionID))
      shortenRepeats(request)
      guide(request, turns.get(request.sessionID))
    })
    for (const name of ["generate", "compaction"]) {
      await ctx.session.hook(name, request => {
        hideNotices(request)
        route(request, rows)
      })
    }

    // A soft reminder covers up to three distinct paths per prompt. An explicit
    // refusal of helper files also covers retries of new files in the project root.
    // Do not probe a path outside the active folder before host permission checks.
    // The host checks normal permissions on every actual call, including a retry.
    await ctx.tool.hook("execute.before", event => {
      // Older 2.0 hosts cannot turn a thrown error into a single rejected call.
      if (typeof event.codemode !== "boolean" || event.agent !== "build") return
      const state = turns.get(event.sessionID)
      if (!state) return
      if (event.tool === "read" || event.tool === "edit") {
        if (!state.pending.size || typeof event.input?.path !== "string") return
        const root = resolve(ctx.location.directory)
        const target = resolve(root, event.input.path)
        if (!state.pending.has(identity(target)) || identity(dirname(target)) !== identity(root)) return
        if (existsSync(target)) return
        throw new Error("The earlier write was skipped and this file is still absent. No file operation was performed. Stop using this path and report the missing input if it is required.")
      }
      const policy = state.policy
      if (!policy) return
      const file = proposedFile(event)
      if (!file) return
      const root = resolve(ctx.location.directory)
      if (!likelyHelper(file, root)) return
      const target = resolve(root, file.path)
      const key = identity(target)
      const inRoot = identity(dirname(target)) === identity(root)
      const name = basename(target).toLowerCase()
      if (policy.allowed.has(name) && !policy.blocked.has(name)) return
      const strict = inRoot && (policy.explicit || policy.blocked.has(name))
      if (!strict && (policy.seen.has(key) || policy.seen.size >= 3)) return
      if (inRoot && existsSync(target)) return
      if (policy.seen.size < 3) policy.seen.add(key)
      if (state.pending.size < 32) state.pending.add(key)
      state.reminders = 3
      if (strict) throw new Error("CozyCode skipped a likely disposable helper. The user asked to avoid new files or scripts. Nothing was written. Do not retry, rename, read or run it. Use existing inputs and direct tools.")
      throw new Error("CozyCode skipped a likely disposable helper. This call wrote no file. Do not read, edit or run it. Use existing inputs and direct tools. Only retry a write for a required deliverable. Normal permissions still apply.")
    })

    await ctx.tool.hook("execute.after", event => {
      if (typeof event.codemode !== "boolean" || event.agent !== "build") return
      const state = turns.get(event.sessionID)
      if (!state) return
      completed(state.progress, event)
      if (event.tool === "shell") {
        // A completed process can have a failing exit status. A running one has no exit code.
        const code = event.result?.output?.exitCode
        if (code === 0) state.shellFailures = 0
        else if (event.status === "error" || Number.isInteger(code)) {
          state.shellFailures++
          state.shellReminders = 2
        }
        return
      }
      if (!state.pending.size || event.status !== "completed") return
      const file = event.tool === "read" || event.tool === "edit" ? event.input : proposedFile(event)
      if (typeof file?.path === "string") state.pending.delete(identity(resolve(ctx.location.directory, file.path)))
    })
  },
}
