import { homedir } from "node:os"
import { basename, join } from "node:path"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"

export const version = "0.2.0"
export const releases = "https://github.com/buggerlogger/CozyCode/releases"
const endpoint = "https://api.github.com/repos/buggerlogger/CozyCode/releases?per_page=30"
const interval = 6 * 60 * 60 * 1000
const retry = 30 * 60 * 1000
const valid = /^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})(?:-(alpha|beta|preview|rc)\.(0|[1-9]\d{0,7}))?$/

function order(tag) {
  const m = typeof tag === "string" && valid.exec(tag)
  if (!m) return
  return [+m[1], +m[2], +m[3], ["alpha", "beta", "preview", "rc", undefined].indexOf(m[4]), +(m[5] || 0)]
}
function newer(a, b) {
  const x = order(a),
    y = order(b)
  if (!x || !y) return false
  for (let i = 0; i < x.length; ++i) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

// Never follow release metadata URLs or run downloaded files. A release can
// advertise only its validated version under this repository's fixed origin.
export function pickRelease(rows, channel = "preview") {
  if (!Array.isArray(rows)) throw new Error("Expected public releases")
  let tag = "v" + version
  for (const row of rows) {
    if (row?.draft !== false || typeof row.prerelease !== "boolean" || !row.published_at) continue
    if (channel === "stable" && (row.prerelease || row.tag_name?.includes?.("-"))) continue
    if (newer(row.tag_name, tag)) tag = row.tag_name
  }
  return tag === "v" + version ? null : tag
}

export function releaseNote(tag, compact = false) {
  if (!newer(tag, "v" + version)) return
  const url = releases + "/tag/" + tag
  // Put the command before the URL so a narrow timeline still shows the action.
  return compact
    ? "CozyCode " + tag + " available. /updates · " + url
    : "CozyCode " + tag + " is available. Download and install the update from " + url
}

async function save(file, data) {
  const temp = file + "." + randomUUID()
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 })
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export function updateChannel(env = process.env) {
  if (/^(0|false|off)$/i.test(env.COZYCODE_UPDATES || "") || /^(1|true)$/i.test(env.OPENCODE_DISABLE_AUTOUPDATE || ""))
    return "off"
  return env.COZYCODE_UPDATES === "stable" ? "stable" : "preview"
}

export async function checkUpdates({
  channel = updateChannel(),
  now = Date.now(),
  request = globalThis.fetch,
  force = false,
  compact = false,
  directory = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "cozycode"),
} = {}) {
  if (channel === "off") return { disabled: true }
  const file = join(directory, channel === "stable" ? "stable.json" : "preview.json")
  let prior
  try {
    prior = JSON.parse(await readFile(file, "utf8"))
  } catch {}
  const age = now - prior?.time
  const ok = prior?.version === version && age >= 0 && age < 7 * 86400000
  const cached = ok && releaseNote(prior.tag, compact)
  if (!force && ok && age < (prior.failed ? retry : interval))
    return { message: cached || undefined, failed: prior.failed === true }
  const headers = { accept: "application/vnd.github+json", "user-agent": "CozyCode-release-check" }
  if (ok && typeof prior.etag === "string" && /^(W\/)?"[\w.-]{1,160}"$/.test(prior.etag))
    headers["if-none-match"] = prior.etag
  try {
    const response = await request(endpoint, {
      headers,
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(4000),
    })
    const unchanged = response.status === 304 && headers["if-none-match"]
    if (!unchanged && !response.ok) throw new Error("GitHub unavailable")
    const tag = unchanged ? prior.tag : pickRelease(await response.json(), channel)
    const etag = unchanged ? prior.etag : response.headers.get("etag")
    await mkdir(directory, { recursive: true, mode: 0o700 })
      .then(() => save(file, { version, time: now, tag, etag }))
      .catch(() => {})
    return { message: releaseNote(tag, compact) }
  } catch {
    // Short backoff for offline clients. Never extend a stale announcement indefinitely.
    await mkdir(directory, { recursive: true, mode: 0o700 })
      .then(() => save(file, { version, time: now, failed: true }))
      .catch(() => {})
    return { failed: true, message: cached || undefined }
  }
}

export function updateWatcher(check = checkUpdates, executable = process.execPath) {
  if (!/^(?:cozycode|opencode-cli)(?:\.exe)?$/i.test(basename(executable)) || updateChannel() === "off") return
  let due = 0,
    pending,
    announced
  function refresh(now) {
    if (now < due) return
    due = now + retry
    void check({ compact: true })
      .then(result => {
        pending = result.message
      })
      .catch(() => {})
  }
  refresh(Date.now())
  return event => {
    refresh(Date.now())
    if (!pending || pending === announced) return
    event.messages.push({
      text: "",
      description: "CozyCode · " + pending.replace(/^CozyCode /, ""),
      metadata: { source: "cozycode", notice: "progress", update: true },
    })
    announced = pending
  }
}
