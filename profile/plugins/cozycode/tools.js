import { createHash } from "node:crypto"

// Match the exact OpenCode 2.6.6 text before shortening it. A new upstream
// description, platform, provider override or custom tool keeps its own wording.
// Arguments, tool availability, execution and authorization are unchanged.
const known = new Map([
  ["edit", [
    "2d71b0c3a25dacc15b17d53795cc2dec2ef6bd07031a32765ccfe716a08a3ecd",
    "Replace unique oldString with newString. Keep indentation, omit read line numbers. Include context for uniqueness or replaceAll for every match. Use \\n to preserve LF/CRLF. Changing just \\r edits exact bytes. Fallback matching tolerates typographic variants then trailing whitespace. Missing or ambiguous matches fail.",
  ]],
  ["read", [
    "f32b56eed9b5c4f22f629e86740773a7fbd634b857631e832661a3d0b63970ad",
    "Read files (text, images, PDFs) or directories (one entry per line). Text has 1-based line number prefixes for reference only. Prefer one useful range via offset/limit. For large files, grep first.",
  ]],
  ["grep", [
    "7f673e0439d39f3baf03353a068df91bde20a9c189cc4e1625c18e2fd7c92400",
    "Find ripgrep regex or literal matches with paths, line numbers and previews. Narrow via path or include.",
  ]],
  ["question", [
    "f1f6cb9f895d229b244cc9f63ae76e904091f45b200d8777c1e21aaa6a4070ea",
    "Ask for missing decisions or preferences. Free text is automatic. Use multiple for multi-select. Put any recommendation first with (Recommended) appended to its label.",
  ]],
  ["shell", [
    "ea48240107c7ffcea8e343a5859f2b73c66f2abe819b94876b709e07b7adab96",
    "Windows PowerShell. Quote paths, set workdir and prefer dedicated tools. Use for commands, builds and tests. Large output is saved with a preview. Timed-out commands continue in background. Background calls return immediately and notify on finish. OPENCODE_SESSION_ID identifies this session.",
  ]],
  ["skill", [
    "54cd97d5d5285155f2471c4caf1ec1d67dae0abbeb668a2564b979bc21ccb270",
    "Load relevant specialized instructions and resources by an available or explicitly user-referenced skill ID.",
  ]],
  ["subagent", [
    "d6b210d8b570c907cf6457d0f6f919e4aa203d71f4ebed8ebcd79ebb8f940a8e",
    "Delegate substantial independent work. A new child has no context. Supply instructions and evidence. Returns sessionID immediately. Reuse it for follow-ups, which join a running task. A background-result arrives whenever the child goes idle. Never sleep, poll or check its progress. Continue unrelated work or tell the user and finish.\nexplore: read-only broad search of excerpts for conclusions, unsuitable for review or audit.\ngeneral: complex research and parallel multi-step tasks.",
  ]],
  ["webfetch", [
    "b958b70f4a4edd3ce9add115a5d127f6a7948e65f95c0793f11c871456d59d8c",
    "Read-only HTTP(S) fetch as Markdown (default), text or HTML. Prefer targeted tools. Large responses may show a preview with full output stored.",
  ]],
  ["write", [
    "95008cb3f8ec278237a45d408fc018cab46cc7280bc4b36f58a1ebab0ca78ba8",
    "Create or overwrite an entire file, creating missing parents. Use edit for partial changes.",
  ]],
  ["execute", [
    "b0f48da67331ac21467e926bbf7126e32344a78071b97f8b6933dda55fca13dc",
    "Send raw JavaScript without fences or wrappers. Fresh confined runtime per call with sessionID, fetch for HTTP, no imports, filesystem or timers. Other access only through tools. Use only Code Mode catalog or search results, never outside tools. Keep exact paths, signatures and bracket syntax. Await all needed calls or they are interrupted. Group independent work via Promise.allSettled and order dependencies. Prefer explicit return, else the final expression is returned.",
  ]],
])

export function shortenTools(tools) {
  for (const [name, [expected, description]] of known) {
    const tool = tools[name]
    if (typeof tool?.description !== "string" || tool.description.length > 2048) continue
    if (createHash("sha256").update(tool.description).digest("hex") !== expected) continue
    tools[name] = { ...tool, description }
  }
}
