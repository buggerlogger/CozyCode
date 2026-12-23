// Identical harness guard for BOTH binaries. Never execute generated project code.
import { realpathSync } from "node:fs"
import { resolve, relative } from "node:path"

export default {
  id: "benchmark-fixture",
  async setup(ctx) {
    const root = realpathSync(ctx.location.directory)
    const files = new Set(JSON.parse(process.env.FIXTURE_FILES).map(name => resolve(root, name)))
    const target = process.env.FIXTURE_TARGET
    const allowed = new Set(["read", "glob", "grep", "skill"])
    if (target) allowed.add("edit")
    const dirs = new Set([root, ...[...files].map(file => resolve(file, ".."))])
    await ctx.session.hook("context", request => {
      for (const name of Object.keys(request.tools)) {
        if (!allowed.has(name)) delete request.tools[name]
      }
    })
    await ctx.tool.hook("execute.before", event => {
      const stop = () => { throw Error("The benchmark only permits direct fixture operations with relative paths.") }
      if (event.agent !== "build" || event.codemode || !allowed.has(event.tool)) stop()
      const args = event.input
      if (event.tool === "skill") {
        if (!JSON.parse(process.env.FIXTURE_SKILLS).includes(args?.id)) stop()
        return
      }
      // A model can copy the redacted C:\cozy-bench\project directory from its prompt.
      // Map that alias back to a relative path before applying the same allowlist.
      if (typeof args?.path === "string" && /^c:[\\/]cozy-bench[\\/]project(?:[\\/]|$)/i.test(args.path)) {
        args.path = relative("C:\\cozy-bench\\project", args.path) || "."
        event.input = args
      }
      const name = args?.path ?? "."
      if (typeof name !== "string" || /^(?:[\\/]|[a-z]:)|\.\./i.test(name)) stop()
      const file = resolve(root, name)
      if (!files.has(file) && !dirs.has(file)) stop()
      if (realpathSync(file) !== file) stop()
      if (event.tool === "edit" && (!target || file !== resolve(root, target))) stop()
      if (event.tool === "glob" || event.tool === "grep") {
        if (!dirs.has(file)) stop()
        for (const pattern of event.tool === "glob" ? [args.pattern] : [args.include]) {
          if (pattern && (typeof pattern !== "string" || /^(?:[\\/]|[a-z]:)|\.\./i.test(pattern))) stop()
        }
      }
    })
  },
}
