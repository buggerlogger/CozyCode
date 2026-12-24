// Turn-local recovery for repeated lookups. We never evaluate a shell expression,
// rewrite a command, probe the disk, or turn diagnostic text into instructions.
import path from "node:path"
import { diagnostics, exitCode } from "./recovery.js"

const reference = "cozy-request://"
const psLookup =
  /\b(?:Get-ChildItem|Get-Item|Get-Content|Test-Path|Resolve-Path)\b|\[(?:System\.)?IO\.Directory\]::(?:Exists|GetDirectories|EnumerateFileSystemEntries)/i
const changes =
  /\b(?:Add|Set|Remove|New|Clear|Copy|Move|Rename|Out|Start|Invoke|Update|Expand)-[a-z]|\b(?:mkdir|touch|install|cp|mv|rm|del|git|npm|bun|python|node|curl|wget)\s|>>?/i
const posixLookup = /^\s*(?:ls|stat|cat|head|tail|test)\s/
const drive = /^[a-z]:[\\/]/i
const windows = p => drive.test(p) || p.startsWith("\\\\")
const key = p =>
  windows(p) ? path.win32.normalize(p).toLowerCase().replace(/\\$/, "") : path.posix.normalize(p).replace(/\/$/, "")
const under = (p, root) => p === root || p.startsWith(root + (windows(root) ? "\\" : "/"))

function inspection(event) {
  if (event.tool !== "shell") return
  const cmd = event.input?.command
  if (typeof cmd !== "string" || cmd.length > 12000) return
  const plain = cmd.replace(/"[^"\r\n]*"|'[^'\r\n]*'/g, "")
  if (changes.test(plain)) return
  if (psLookup.test(plain) || posixLookup.test(plain)) return cmd
}

// Only fold literal fragments. A variable, expression or substitution we don't
// recognize stays opaque. No part of this comparison is used as a command.
function literals(cmd) {
  const values = []
  const joined = cmd
    .replace(/['"]\s*\+\s*\[char\]\s*92\s*\+\s*['"]/gi, "\\")
    .replace(/['"]\s*\+\s*['"]/g, "")
    .replace(/\[(?:System\.)?IO\.Path\]::Combine\(([^()\r\n]{1,2048})\)/gi, (whole, args) =>
      /^(\s*("[^"]*"|'[^']*')\s*,)*\s*("[^"]*"|'[^']*')\s*$/.test(args)
        ? "'" +
          args
            .split(/\s*,\s*/)
            .map(s => s.trim().slice(1, -1))
            .join("\\") +
          "'"
        : whole,
    )
  for (const match of joined.matchAll(/"([^"\r\n]*)"|'([^'\r\n]*)'/g)) {
    const value = match[1] ?? match[2]
    if (value && !/[$\x60*?]/.test(value)) values.push(value)
    if (values.length >= 32) break
  }
  return values
}

function absent(event, cmd) {
  if (event.tool === "read") return event.input?.path
  if (!cmd) return
  const text = diagnostics(event)
  const target = /(?:cannot find (?:the )?path|could not find a part of the path)\s+['"]([^'"\r\n]+)['"]/i.exec(
    text,
  )?.[1]
  const values = literals(cmd)
  if (target) {
    // Don't trust a path printed by a script or file. Also require the attempted
    // path to be a literal input, or an exact join of literal arguments.
    if (values.some(value => key(value) === key(target))) return target
    if (/\bJoin-Path\b/i.test(cmd)) {
      const api = windows(target) ? path.win32 : path.posix
      if (values.some(root => key(root) === key(api.dirname(target))) && values.includes(api.basename(target)))
        return target
    }
    return
  }
  const names = values.filter(value => drive.test(value) || value.startsWith("/"))
  if (names.length === 1 && (!/\bJoin-Path\b/i.test(cmd) || values.length === 1)) return names[0]
}

// Match an absolute folder the user actually supplied, up to a dropped word
// before a space. Never infer a replacement from shell output or parent entries.
function original(prompt, raw) {
  if (!drive.test(raw) && !raw.startsWith("/")) return
  const win = drive.test(raw)
  const sep = win ? "\\" : "/"
  const p = win ? raw.replaceAll("/", "\\") : raw
  const gap = p.indexOf(sep + " ")
  if (gap < 1) return
  const base = p.slice(0, gap + 1)
  const tail = p.slice(gap + 1).split(sep)[0]
  if (!/^ [\p{L}\p{N}_. -]{1,90}$/u.test(tail) || tail.trimEnd() !== tail) return
  const source = (prompt ?? "").slice(0, 32000)
  const text = win ? source.replaceAll("/", "\\") : source
  // Use same-length ASCII folding for drive paths while preserving the original
  // spelling for read. Never use a shell-derived name as the replacement.
  const fold = value => (win ? value.replace(/[A-Z]/g, c => c.toLowerCase()) : value)
  const comparable = fold(text)
  const prefix = fold(base)
  const suffix = fold(tail)
  const matches = new Set()
  let at = 0
  while ((at = comparable.indexOf(prefix, at)) !== -1) {
    const start = at
    at += base.length
    if (start && /[\p{L}\p{N}_.:/\\-]/u.test(text[start - 1])) continue
    const offset = comparable.slice(at, at + 96 + suffix.length).indexOf(suffix)
    if (offset < 0) continue
    const end = at + offset
    if (end === at) return
    const name = text.slice(at, end)
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(name)) continue
    const rest = text.slice(end + tail.length)
    if (rest && !/^[\\/'"\x60)\],;:!?\r\n]|^\.(?:\s|$)|^\s+(?:and|then|to|for|please|with)\b|^\s*$/i.test(rest))
      continue
    const value = text.slice(start, end + tail.length)
    if (/[\x00-\x1f*?"<>|]|\.\.[\\/]/.test(value) || key(value) !== (win ? value.toLowerCase() : value)) continue
    matches.add(value)
  }
  if (matches.size === 1) return { value: [...matches][0], bad: key(base + tail), base: key(base), tail }
}

function matches(cmd, item) {
  const names = literals(cmd)
  if (names.some(name => under(key(name), item.bad))) return true
  if (!item.tail || !names.some(name => key(name) === item.base)) return false
  const sameTail = names.some(name =>
    windows(item.bad) ? name.toLowerCase() === item.tail.toLowerCase() : name === item.tail,
  )
  return (
    (/\bJoin-Path\b/i.test(cmd) && sameTail) ||
    /-(?:match|like|eq)\s*(?:""|'')/i.test(cmd) ||
    (sameTail && /-eq\s+['"]/i.test(cmd))
  )
}

function skip(state, item) {
  const count = ((item ? item.blocked : state.invalidRefs) ?? 0) + 1
  if (item) item.blocked = count
  else state.invalidRefs = count
  if (count >= 3) state.stalled = item ?? true
  state.focus = item
  state.repeatHint = true
  if (state.progress) state.progress.problem = "repeat"
  throw new Error("CozyCode skipped a repeated failed lookup. No operation ran. " + guidance(item))
}

function guidance(item) {
  if (item?.unavailable) return "The supplied path was unavailable. Respect any access decision and report the blocker."
  if (item?.ref)
    return (
      'Use read with path "' +
      item.ref +
      '" for the exact path in this request, or append /filename for a child. Normal permissions apply.'
    )
  return "Use the exact name from the parent listing or report the missing input. Never broaden a search with an empty filter."
}

export function recoveryGuide(state) {
  if (!state?.repeatHint) return []
  state.repeatHint = false
  const item = state.focus
  return [
    (item?.ref && !item.unavailable ? "A word was lost from the user's path. " : "") +
      "Stop retrying the same target. " +
      guidance(item),
  ]
}

export function checkStall(state) {
  if (state?.stalled)
    throw new Error(
      "CozyCode stopped this turn after skipping three repeated lookups. The model kept requesting the missing path. The conversation is saved.",
    )
}

// An explicit handle for read only. The built-in tool still resolves the path,
// requests permission, executes and records its result. No shell substitution.
function expand(state, event) {
  const p = event.input?.path
  if (typeof p !== "string" || !p.startsWith(reference)) return
  const [id, ...children] = p.slice(reference.length).split("/")
  const item = state.misses?.find(row => row.ref === reference + id)
  if (
    !item ||
    item.unavailable ||
    children.some(x => !x || x === "." || x === ".." || /[\x00-\x1f\\:*?"<>|]|[ .]$/.test(x))
  ) {
    skip(state, item)
  }
  const api = windows(item.value) ? path.win32 : path.posix
  const value = api.join(item.value, ...children)
  if (!under(key(value), key(item.value))) skip(state, item)
  event.input = { ...event.input, path: value }
}

export function preventLoop(state, event) {
  if (event.tool === "read") expand(state, event)
  if (
    ["edit", "write"].includes(event.tool) &&
    typeof event.input?.path === "string" &&
    event.input.path.startsWith(reference)
  )
    throw new Error(
      "This path reference is read-only. No change was made. Supply the verified file path for an authorized edit.",
    )
  if (!state.misses?.length) return
  const cmd = inspection(event)
  const p = event.tool === "read" && event.input?.path
  for (const item of state.misses) {
    if (!item.count || (!item.ref && item.count < 2)) continue
    if ((cmd && matches(cmd, item)) || (typeof p === "string" && under(key(p), item.bad))) skip(state, item)
  }
}

export function observeLookup(state, event, kind) {
  const cmd = inspection(event)
  const read = event.tool === "read"
  if (
    !kind &&
    event.status === "completed" &&
    (["edit", "write", "patch"].includes(event.tool) ||
      (event.tool === "shell" && !cmd && exitCode(event) === 0 && changes.test(event.input?.command ?? "")))
  ) {
    // An intervening change can make the original lookup valid.
    for (const item of state.misses ?? []) {
      item.count = 0
      item.blocked = 0
    }
    state.focus = undefined
    state.stalled = undefined
    state.invalidRefs = 0
    state.repeatHint = false
  }
  if (!read && !cmd) return
  if (read && typeof event.input?.path === "string") {
    const target = key(event.input.path)
    const match = state.misses?.find(row => row.value && under(target, key(row.value)))
    if (match) {
      if (!kind && event.status === "completed") {
        match.blocked = 0
        if (state.stalled === match) state.stalled = undefined
        if (state.focus === match) state.repeatHint = false
        if (!match.recovered && state.progress) state.progress.problem = "resolved"
        match.recovered = true
      } else if (kind && target === key(match.value)) {
        match.unavailable = true
        state.focus = match
        state.repeatHint = true
      }
    }
  }
  if (kind !== "missing") return
  const raw = absent(event, cmd)
  if (typeof raw !== "string" || !raw || raw.length > 1600) return
  const fromPrompt = original(state.args, raw)
  const bad = fromPrompt?.bad ?? key(raw)
  if (!bad || bad === "." || bad === ".." || /^[a-z]:$/i.test(bad)) return
  state.misses ??= []
  let item = state.misses.find(row => row.bad === bad)
  if (!item) {
    if (state.misses.length >= 12) return
    const api = windows(raw) ? path.win32 : path.posix
    const name = api.basename(raw)
    const gap = name.startsWith(" ") ? { base: key(api.dirname(raw)), tail: name } : {}
    item = { bad, count: 0, ...gap, ...fromPrompt }
    if (fromPrompt) item.ref = reference + (state.misses.length + 1)
    state.misses.push(item)
  }
  item.count++
  state.focus = item
  if (item.ref || item.count >= 2) {
    state.repeatHint = true
    if (state.progress) state.progress.problem = item.ref ? "spelling" : "missing"
  }
}
