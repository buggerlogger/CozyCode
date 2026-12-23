// Classify local outcomes. Never interpolate potentially untrusted command text,
// output, file names, stack traces or server messages into a system instruction.
const corrections = {
  denied: "Access was denied. Respect the decision. Use an allowed source or tell the user what is blocked.",
  missing:
    "The requested path was missing. Confirm its location with glob or a directory read. A skipped write created nothing.",
  conflict:
    "The edit did not match the current file. Read the affected lines again and use a focused edit with unique context.",
  quoting:
    "The command failed to parse. Prefer a direct tool. Avoid nested shell quoting and use stdin for multiline input when needed.",
  executable:
    "The command was unavailable. Check the working directory, available executables and project scripts before choosing another command.",
  timeout: "The operation timed out. Check whether it is still running and narrow the next operation before retrying.",
  tests: "The check failed. Inspect the first failing diagnostic, address its cause and rerun the same check.",
  shell:
    "The command returned an error. Inspect the exit status and output before changing approach. Verify any partial changes.",
  tool: "The tool failed. Review its error and inputs before trying a different operation. Do not assume it succeeded.",
}

export function recoveryKind(event) {
  if (event.agent !== "build") return
  const shell = event.tool === "shell"
  const output = event.result?.output
  const code = output?.exitCode
  const codeFailed = event.tool === "execute" && (output?.error === true || event.result?.metadata?.error === true)
  if (!codeFailed && event.status !== "error" && !(shell && Number.isInteger(code) && code !== 0)) return
  const text = [
    event.error?.name,
    event.error?.message,
    event.error,
    event.result?.content,
    output?.output,
    output?.stdout,
    output?.stderr,
  ]
    .filter(x => typeof x === "string")
    .map(x => x.slice(0, 1600))
    .join("\n")
    .toLowerCase()
  if (/aborterror|operation (?:was )?cancelled|interrupted by user/.test(text)) return
  if (/denied|permission|eacces|not permitted|not allowed|rejected by user/.test(text)) return "denied"
  if (/timed? ?out|timeout/.test(text)) return "timeout"
  if (
    shell &&
    /syntaxerror|syntax error|parsererror|parse error|unterminated|unexpected token|unexpected eof|missing.*terminator/.test(
      text,
    )
  )
    return "quoting"
  if (shell && (code === 127 || /command not found|is not recognized|commandnotfound|executable not found/.test(text)))
    return "executable"
  if (/enoent|no such file|path not found|cannot find (?:the )?path|file not found|does not exist/.test(text))
    return "missing"
  if (event.tool === "edit" || event.tool === "patch") return "conflict"
  if (shell && /assertionerror|tests? failed|failed tests?|not ok [0-9]|failures?: [1-9]|error ts[0-9]/.test(text))
    return "tests"
  return shell ? "shell" : "tool"
}

export function rememberFailure(state, event) {
  const kind = recoveryKind(event)
  if (!kind) return
  state.corrections ??= new Set()
  if (kind === "denied" || state.corrections.size < 2) state.corrections.add(kind)
}

export function takeFeedback(state) {
  if (!state?.corrections?.size) return []
  const hints = [...state.corrections].map(kind => corrections[kind])
  state.corrections.clear()
  return hints
}
